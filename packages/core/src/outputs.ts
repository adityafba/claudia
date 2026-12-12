/**
 * Berkas hasil misi (C4) dan pagar path untuk tool tabel (C5).
 * Hasil tinggal di `<persona>/hasil/` (tidak masuk git persona). Agent hanya boleh MENULIS di folder itu, dan hanya
 * MEMBACA tabel dari Arsip persona, Arsip Bersama, dan folder hasil — tidak pernah dari folder "jangan kirim ke AI".
 */
import fs from "node:fs";
import path from "node:path";
import { type DB, kvGet, kvSet, audit } from "./db.js";
import { personaDir } from "./persona/store.js";
import { knowledgeDir } from "./knowledge.js";
import { PRIVATE_KNOWLEDGE_DIR } from "./policy.js";
import { notifier, clip } from "./notify.js";
import { logger } from "./log.js";
import type { RunRow } from "./runs/repo.js";
import { TABLE_EXT, TableError, toCsv, writeXlsx, type Cell, type Sheet } from "./table/index.js";

export const OUTPUT_DIR = "hasil";
const MAX_OUTPUT_BYTES = 20 * 1024 * 1024;
const MAX_DELIVERED = 5;

export function outputDir(personaId: string): string {
  return path.join(personaDir(personaId), OUTPUT_DIR);
}

/** Pastikan `hasil/` tidak ikut ter-commit ke riwayat persona (data pemilik, bukan aturan). */
export function ensureOutputsGitignored(dir: string): void {
  const file = path.join(dir, ".gitignore");
  const cur = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  if (cur.split("\n").some((l) => l.trim() === `${OUTPUT_DIR}/`)) return;
  fs.writeFileSync(file, `${cur}${cur && !cur.endsWith("\n") ? "\n" : ""}${OUTPUT_DIR}/\n`);
}

/** Nama berkas hasil yang aman: tanpa folder, huruf/angka/._- saja, akhiran .csv/.xlsx. */
export function safeOutputName(name: string): string {
  const base = path.basename(String(name)).normalize("NFKC").replace(/[^\p{L}\p{N}._ -]/gu, "_").replace(/\s+/g, "-").trim();
  const ext = path.extname(base).toLowerCase();
  if (!base || base.startsWith(".") || ![".csv", ".xlsx"].includes(ext)) {
    throw new TableError("Nama berkas hasil harus berakhiran .csv atau .xlsx, tanpa folder.");
  }
  return base.slice(0, 120);
}

/** Path di dalam root yang sudah ada; menolak .., path absolut ke luar, dan symlink yang keluar dari root. */
function within(root: string, rel: string): string | null {
  const full = path.resolve(root, rel);
  if (full !== root && !full.startsWith(root + path.sep)) return null;
  if (!fs.existsSync(full)) return null;
  let realRoot: string;
  let real: string;
  try {
    realRoot = fs.realpathSync(root);
    real = fs.realpathSync(full);
  } catch {
    return null;
  }
  if (real !== realRoot && !real.startsWith(realRoot + path.sep)) return null;
  if (real.startsWith(path.join(realRoot, PRIVATE_KNOWLEDGE_DIR) + path.sep)) return null;
  return fs.statSync(real).isFile() ? real : null;
}

/**
 * Cari berkas tabel yang boleh dibaca agent persona ini. `file` boleh "knowledge/x.xlsx", "hasil/x.csv",
 * "bersama/x.xlsx", atau nama saja (dicari di Arsip persona, lalu hasil, lalu Arsip Bersama).
 */
export function resolveTableFile(personaId: string, file: string): string {
  const clean = String(file).replace(/\\/g, "/").replace(/^\.\/+/, "").trim();
  if (!clean || clean.includes("\0")) throw new TableError("Sebutkan nama berkas tabel.");
  if (!TABLE_EXT.includes(path.extname(clean).toLowerCase() as (typeof TABLE_EXT)[number])) {
    throw new TableError("Tool tabel hanya membaca .xlsx, .csv, atau .tsv.");
  }
  const roots: { prefix: string; dir: string }[] = [
    { prefix: "knowledge/", dir: knowledgeDir(personaId) },
    { prefix: `${OUTPUT_DIR}/`, dir: outputDir(personaId) },
    { prefix: "bersama/", dir: knowledgeDir("shared") },
  ];
  const segs = clean.split("/");
  if (segs.includes("..") || path.isAbsolute(clean)) throw new TableError("Berkas harus di Arsip atau folder hasil persona ini.");
  for (const r of roots) {
    if (clean.startsWith(r.prefix)) {
      const rest = clean.slice(r.prefix.length);
      if (rest.split("/")[0] === PRIVATE_KNOWLEDGE_DIR) throw new TableError("Berkas bertanda \"jangan kirim ke AI\" tidak bisa dibaca.");
      const hit = within(r.dir, rest);
      if (hit) return hit;
      throw new TableError(`Berkas ${clean} tidak ditemukan.`);
    }
  }
  if (segs.length === 1) for (const r of roots) {
    const hit = within(r.dir, clean);
    if (hit) return hit;
  }
  throw new TableError(`Berkas ${clean} tidak ditemukan di Arsip atau folder hasil persona ini.`);
}

/** Catat berkas hasil milik sebuah run supaya ikut diantar saat run selesai. */
export function recordRunOutput(db: DB, runId: number, name: string): void {
  const key = `outputs.run.${runId}`;
  const cur = JSON.parse(kvGet(db, key) ?? "[]") as string[];
  if (!cur.includes(name)) kvSet(db, key, JSON.stringify([...cur, name].slice(-20)));
}

/**
 * Tulis berkas hasil ke `<persona>/hasil/`. Satu-satunya jalan tulis tool tabel: nama disaring, folder dipastikan
 * berada di dalam folder persona, dan symlink yang sudah ada di tujuan ditolak.
 */
export function writeOutput(db: DB, personaId: string, name: string, sheets: Sheet[], opts: { runId?: number; actor?: string } = {}): { name: string; path: string; bytes: number } {
  const safe = safeOutputName(name);
  const dir = outputDir(personaId);
  fs.mkdirSync(dir, { recursive: true });
  const realDir = fs.realpathSync(dir);
  const realPersona = fs.realpathSync(personaDir(personaId));
  if (!realDir.startsWith(realPersona + path.sep)) throw new TableError("Folder hasil tidak berada di dalam folder persona.");
  const full = path.join(realDir, safe);
  if (fs.existsSync(full) && fs.lstatSync(full).isSymbolicLink()) throw new TableError("Berkas tujuan tidak boleh berupa tautan.");
  const data = path.extname(safe).toLowerCase() === ".xlsx" ? Buffer.from(writeXlsx(sheets)) : Buffer.from(toCsv(sheets[0]?.rows ?? []), "utf8");
  if (data.length > MAX_OUTPUT_BYTES) throw new TableError("Berkas hasil terlalu besar (maks 20 MB).");
  const tmp = `${full}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data, { mode: 0o600 });
  fs.renameSync(tmp, full);
  if (opts.runId) recordRunOutput(db, opts.runId, safe);
  audit(db, opts.actor ?? "system", "output.write", `${personaId}/${safe}`, { bytes: data.length });
  return { name: safe, path: full, bytes: data.length };
}

export interface OutputFile {
  name: string;
  size: number;
  modified: string;
}

export function listOutputs(personaId: string): OutputFile[] {
  const dir = outputDir(personaId);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isFile() && !d.name.startsWith(".") && !d.name.endsWith(".tmp"))
    .map((d) => {
      const st = fs.statSync(path.join(dir, d.name));
      return { name: d.name, size: st.size, modified: st.mtime.toISOString() };
    })
    .sort((a, b) => b.modified.localeCompare(a.modified));
}

/** Path berkas hasil untuk diunduh pemilik; menolak nama di luar folder hasil. */
export function outputPath(personaId: string, name: string): string {
  const dir = outputDir(personaId);
  const hit = fs.existsSync(dir) ? within(dir, path.basename(name)) : null;
  if (!hit || path.basename(name) !== name) throw new TableError("Berkas hasil tidak ditemukan.");
  return hit;
}

/** Berkas hasil sebuah run: yang dicatat tool tabel + berkas lain di hasil/ yang berubah selama run berjalan. */
export function runOutputs(db: DB, run: Pick<RunRow, "id" | "persona_id" | "started_at" | "finished_at">): string[] {
  const recorded = JSON.parse(kvGet(db, `outputs.run.${run.id}`) ?? "[]") as string[];
  // Tanpa kelonggaran di awal: berkas dari run sebelumnya tidak boleh ikut terkirim sebagai hasil run ini.
  const from = run.started_at ? Date.parse(run.started_at) : Number.POSITIVE_INFINITY;
  const to = run.finished_at ? Date.parse(run.finished_at) + 1000 : Date.now();
  const touched = listOutputs(run.persona_id)
    .filter((f) => Date.parse(f.modified) >= from && Date.parse(f.modified) <= to)
    .map((f) => f.name);
  return [...new Set([...recorded, ...touched])].filter((n) => {
    try {
      outputPath(run.persona_id, n);
      return true;
    } catch {
      return false;
    }
  });
}

/** Kirim berkas hasil run ke kanal chat pemilik (Telegram/WhatsApp). Tidak pernah menggagalkan run. */
export async function deliverRunOutputs(db: DB, run: RunRow, caption: string): Promise<string[]> {
  const sent: string[] = [];
  try {
    for (const name of runOutputs(db, run).slice(0, MAX_DELIVERED)) {
      const file = outputPath(run.persona_id, name);
      if (fs.statSync(file).size > MAX_OUTPUT_BYTES) continue;
      await notifier.ownerFile({ name, data: fs.readFileSync(file), caption: clip(caption, 900) });
      sent.push(name);
    }
  } catch (e) {
    logger().warn({ run: run.id, err: (e as Error).message }, "berkas hasil tidak terkirim");
  }
  return sent;
}

export type { Cell };
