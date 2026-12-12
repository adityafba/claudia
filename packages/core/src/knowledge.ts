import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { paths, assertId } from "./paths.js";
import { type DB, audit } from "./db.js";
import { personaDir } from "./persona/store.js";
import { PRIVATE_KNOWLEDGE_DIR } from "./policy.js";

const TEXT_EXT = new Set([".md", ".txt", ".csv", ".tsv", ".json", ".yaml", ".yml", ".html", ".htm"]);
const MAX_BYTES = 50 * 1024 * 1024;

export function knowledgeDir(personaId: string | "shared"): string {
  return personaId === "shared" ? paths().sharedKnowledge : path.join(personaDir(personaId), "knowledge");
}

function safeName(name: string): string {
  const base = path.basename(name).normalize("NFKC").replace(/[^\p{L}\p{N}._ -]/gu, "_").trim();
  if (!base || base === "." || base === "..") throw new Error("Nama file tidak valid.");
  return base.slice(0, 180);
}

/** Pengubah Excel → teks (table/to-text.js), dijalankan sebagai proses anak supaya extractText tetap sinkron. */
const SHEET_TO_TEXT = fileURLToPath(new URL("./table/to-text.js", import.meta.url));

/**
 * Ambil teks dari dokumen: teks biasa langsung, Excel (.xlsx) per lembar sebagai CSV, PDF lewat pdftotext,
 * Office lewat textutil (macOS). Gagal = teks kosong (dokumen tetap tersimpan, hanya tidak bisa dicari).
 */
export function extractText(file: string): string {
  const ext = path.extname(file).toLowerCase();
  if (TEXT_EXT.has(ext)) return fs.readFileSync(file, "utf8");
  if (ext === ".xlsx") {
    const r = spawnSync(process.execPath, [SHEET_TO_TEXT, file], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 120_000 });
    return r.status === 0 ? r.stdout : "";
  }
  if (ext === ".pdf") {
    const r = spawnSync("pdftotext", ["-layout", file, "-"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    if (r.status === 0) return r.stdout;
  }
  if ([".docx", ".doc", ".rtf", ".odt", ".pages"].includes(ext) && process.platform === "darwin") {
    const r = spawnSync("textutil", ["-convert", "txt", "-stdout", file], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    if (r.status === 0) return r.stdout;
  }
  return "";
}

/**
 * Tempat dokumen bertanda "jangan kirim ke AI". File tool Claude Code ditolak membaca folder ini (aturan tolak di
 * policy.ts), isinya tidak diindeks, dan namanya tidak ditulis ke INDEX.md, jadi tool MCP `search_knowledge` tidak
 * pernah mengembalikannya. Dokumen itu hanya tersimpan untuk pemilik.
 */
function privateDir(personaId: string | "shared"): string {
  return path.join(knowledgeDir(personaId), PRIVATE_KNOWLEDGE_DIR);
}

export function addKnowledge(
  db: DB,
  personaId: string | "shared",
  fileName: string,
  data: Buffer,
  note?: string,
  opts: { private?: boolean } = {},
): { path: string; indexed: boolean; private: boolean } {
  if (personaId !== "shared") assertId(personaId, "persona");
  if (data.length > MAX_BYTES) throw new Error("File terlalu besar (maks 50 MB).");
  const dir = knowledgeDir(personaId);
  fs.mkdirSync(dir, { recursive: true });
  const name = safeName(fileName);
  if (opts.private) {
    fs.mkdirSync(privateDir(personaId), { recursive: true, mode: 0o700 });
    const full = path.join(privateDir(personaId), name);
    fs.writeFileSync(full, data, { mode: 0o600 });
    // Salinan lama yang masih terbuka untuk AI dibuang supaya tandanya sungguh berlaku.
    forgetPublic(db, personaId, name);
    audit(db, "owner", "knowledge.add", `${personaId}/${name}`, { private: true });
    return { path: full, indexed: false, private: true };
  }
  const full = path.join(dir, name);
  fs.writeFileSync(full, data);
  fs.rmSync(path.join(privateDir(personaId), name), { force: true });
  const text = extractText(full);
  indexDoc(db, personaId, full, name, text);
  appendIndex(dir, name, note);
  audit(db, "owner", "knowledge.add", `${personaId}/${name}`);
  return { path: full, indexed: text.length > 0, private: false };
}

/** Hapus jejak dokumen dari bagian yang bisa dijangkau AI: berkas, indeks pencarian, dan baris di INDEX.md. */
function forgetPublic(db: DB, personaId: string | "shared", name: string): void {
  const dir = knowledgeDir(personaId);
  const full = path.join(dir, name);
  fs.rmSync(full, { force: true });
  db.prepare("DELETE FROM knowledge_fts WHERE path = ?").run(full);
  const idx = path.join(dir, "INDEX.md");
  if (!fs.existsSync(idx)) return;
  const cur = fs.readFileSync(idx, "utf8");
  const next = cur.split("\n").filter((l) => !l.startsWith(`- [${name}](`)).join("\n");
  if (next !== cur) fs.writeFileSync(idx, next);
}

/** Ubah tanda "jangan kirim ke AI" pada dokumen yang sudah ada. */
export function setKnowledgePrivate(db: DB, personaId: string | "shared", fileName: string, priv: boolean): { private: boolean; indexed: boolean } {
  if (personaId !== "shared") assertId(personaId, "persona");
  const name = safeName(fileName);
  const pub = path.join(knowledgeDir(personaId), name);
  const hidden = path.join(privateDir(personaId), name);
  if (priv) {
    if (!fs.existsSync(pub)) {
      if (fs.existsSync(hidden)) return { private: true, indexed: false };
      throw new Error("Dokumen tidak ditemukan.");
    }
    fs.mkdirSync(privateDir(personaId), { recursive: true, mode: 0o700 });
    fs.copyFileSync(pub, hidden);
    fs.chmodSync(hidden, 0o600);
    forgetPublic(db, personaId, name);
    audit(db, "owner", "knowledge.private", `${personaId}/${name}`, { private: true });
    return { private: true, indexed: false };
  }
  if (!fs.existsSync(hidden)) {
    if (fs.existsSync(pub)) return { private: false, indexed: true };
    throw new Error("Dokumen tidak ditemukan.");
  }
  fs.renameSync(hidden, pub);
  const text = extractText(pub);
  indexDoc(db, personaId, pub, name, text);
  appendIndex(knowledgeDir(personaId), name);
  audit(db, "owner", "knowledge.private", `${personaId}/${name}`, { private: false });
  return { private: false, indexed: text.length > 0 };
}

function indexDoc(db: DB, personaId: string, full: string, title: string, text: string): void {
  db.prepare("DELETE FROM knowledge_fts WHERE path = ?").run(full);
  db.prepare("INSERT INTO knowledge_fts(persona_id, path, title, body) VALUES (?,?,?,?)").run(personaId, full, title, text.slice(0, 2_000_000));
}

function appendIndex(dir: string, name: string, note?: string): void {
  const idx = path.join(dir, "INDEX.md");
  const line = `- [${name}](./${encodeURI(name)})${note ? ` — ${note.replace(/\n/g, " ")}` : ""}\n`;
  const cur = fs.existsSync(idx) ? fs.readFileSync(idx, "utf8") : "# Knowledge\n\n";
  if (!cur.includes(`[${name}]`)) fs.writeFileSync(idx, cur.endsWith("\n") ? cur + line : cur + "\n" + line);
}

export interface KnowledgeDoc {
  name: string;
  size: number;
  modified: string;
  /** true = bertanda "jangan kirim ke AI" */
  private: boolean;
}

export function listKnowledge(personaId: string | "shared"): KnowledgeDoc[] {
  const read = (dir: string, priv: boolean): KnowledgeDoc[] =>
    !fs.existsSync(dir)
      ? []
      : fs
          .readdirSync(dir, { withFileTypes: true })
          .filter((d) => d.isFile() && d.name !== "INDEX.md" && d.name !== ".DS_Store")
          .map((d) => {
            const st = fs.statSync(path.join(dir, d.name));
            return { name: d.name, size: st.size, modified: st.mtime.toISOString(), private: priv };
          });
  return [...read(knowledgeDir(personaId), false), ...read(privateDir(personaId), true)].sort((a, b) => a.name.localeCompare(b.name));
}

export function removeKnowledge(db: DB, personaId: string | "shared", name: string): void {
  const safe = safeName(name);
  forgetPublic(db, personaId, safe);
  fs.rmSync(path.join(privateDir(personaId), safe), { force: true });
  audit(db, "owner", "knowledge.remove", `${personaId}/${name}`);
}

/** Pecah kueri bebas menjadi term FTS5 berkutip (aman dari sintaks FTS), maksimal 12 term. */
export function ftsTerms(query: string): string[] {
  return query
    .normalize("NFKC")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length > 1)
    .slice(0, 12)
    .map((t) => `"${t.replace(/"/g, "")}"*`);
}

/** Cari knowledge persona + shared. Kueri dibersihkan agar aman untuk sintaks FTS5. */
export function searchKnowledge(db: DB, personaId: string, query: string, limit = 8): { title: string; path: string; snippet: string }[] {
  const terms = ftsTerms(query);
  if (terms.length === 0) return [];
  return db
    .prepare(
      `SELECT title, path, snippet(knowledge_fts, 3, '«', '»', ' … ', 24) AS snippet
       FROM knowledge_fts WHERE knowledge_fts MATCH ? AND persona_id IN (?, 'shared') AND path NOT LIKE ?
       ORDER BY rank LIMIT ?`,
    )
    // Dokumen "jangan kirim ke AI" memang tidak diindeks; saringan ini pengaman bila indeks lama masih memuatnya.
    .all(terms.join(" OR "), personaId, `%/knowledge/${PRIVATE_KNOWLEDGE_DIR}/%`, limit) as { title: string; path: string; snippet: string }[];
}

/** Bangun ulang indeks dari file di disk (dipakai doctor --fix dan restore). */
export function reindexAll(db: DB, personaIds: string[]): number {
  db.exec("DELETE FROM knowledge_fts");
  let n = 0;
  for (const pid of ["shared", ...personaIds]) {
    for (const f of listKnowledge(pid).filter((d) => !d.private)) {
      const full = path.join(knowledgeDir(pid), f.name);
      indexDoc(db, pid, full, f.name, extractText(full));
      n++;
    }
  }
  return n;
}
