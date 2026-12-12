import fs from "node:fs";
import path from "node:path";
import { paths, writeFileAtomic, assertId } from "./paths.js";
import { type DB, nowIso, audit, tx } from "./db.js";
import { loadConfig } from "./config.js";
import { listPersonaIds, personaDir } from "./persona/store.js";
import { redactSecrets, REDACTED } from "./importers/redact.js";
import { ftsTerms } from "./knowledge.js";
import type { RunRow } from "./runs/repo.js";

/**
 * Ingatan Claudia (Fase K, ADR-13, docs/14-konteks-ingatan.md).
 *
 * - Sumber kebenaran: tabel `memories` (+ `memories_fts`). Bukan bagian spesifikasi persona.
 * - Ingatan yang DISEMATKAN dirender ke `personas/<id>/ingatan.md` (dimuat CLAUDE.md lewat `@ingatan.md`, juga di sesi
 *   interaktif) dan `shared/INGATAN.md` (tampilan bersama). File ini hasil generator, tidak di-commit ke git supaya
 *   "lupakan" benar-benar menghapus.
 * - Ingatan lain (belum disematkan) + jejak misi masuk ringkasan per run (`buildMemoryDigest`) dan bisa dicari agent.
 * - Rahasia tidak pernah disimpan: masukan pemilik/agent yang berisi password/PIN/OTP/token ditolak; jejak otomatis disunting.
 */

export const MEMORY_KINDS = ["fakta", "preferensi", "keputusan", "jejak"] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];
export type MemoryScope = "owner" | "persona";
export type MemoryStatus = "aktif" | "usulan";
export type MemorySource = "pemilik" | "agent" | "run" | "chat" | "interview";

export const KIND_LABEL: Record<MemoryKind, string> = {
  fakta: "Fakta",
  preferensi: "Preferensi",
  keputusan: "Keputusan",
  jejak: "Jejak misi",
};

export interface MemoryRow {
  id: number;
  scope: MemoryScope;
  persona_id: string | null;
  kind: MemoryKind;
  text: string;
  source: MemorySource;
  status: MemoryStatus;
  pinned: number;
  job_id: string | null;
  run_id: number | null;
  created_at: string;
  updated_at: string;
  forgotten_at: string | null;
}

export class MemoryError extends Error {}

export const MEMORY_TEXT_MAX = 1000;
const JEJAK_MAX = 600;
const LINE_MAX = 300;

/* ---------------- rahasia ---------------- */

const CREDENTIAL_WORD = String.raw`(?:password|passwd|passcode|kata\s*sandi|sandi|\bpin\b|\botp\b|kode\s+(?:otp|verifikasi|akses))`;
const CREDENTIAL_VALUE = String.raw`(?:nya)?[^\n:=]{0,30}?(?:[:=]|\badalah\b|\bialah\b|\bis\b)\s*\S+`;
const credentialRe = (flags: string) => new RegExp(`${CREDENTIAL_WORD}${CREDENTIAL_VALUE}`, flags);
const pinDigitsRe = (flags: string) => new RegExp(String.raw`\b(?:pin|otp|kode)\b\D{0,25}\d{4,8}\b`, flags);

/** true bila teks tampak memuat password/PIN/OTP/token (dipakai untuk MENOLAK masukan pemilik atau agent). */
export function looksLikeCredential(text: string): boolean {
  return credentialRe("iu").test(text) || pinDigitsRe("iu").test(text) || redactSecrets(text) !== text;
}

/** Sunting rahasia dari teks otomatis (jejak misi): pola token umum + "password: …" / "PIN 1234". */
export function redactMemoryText(text: string): string {
  return redactSecrets(text).replace(credentialRe("giu"), REDACTED).replace(pinDigitsRe("giu"), REDACTED);
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

/** Validasi teks masukan pemilik/agent. Melempar MemoryError (pesan Bahasa Indonesia). */
export function checkMemoryText(raw: string): string {
  const text = oneLine(raw ?? "");
  if (text.length < 3) throw new MemoryError("Isi ingatan terlalu pendek.");
  if (text.length > MEMORY_TEXT_MAX) throw new MemoryError(`Isi ingatan terlalu panjang (maksimal ${MEMORY_TEXT_MAX} karakter).`);
  if (looksLikeCredential(text)) {
    throw new MemoryError("Ingatan tidak boleh berisi password, PIN, kode OTP, atau token. Login selalu dilakukan manual oleh pemilik.");
  }
  return text;
}

function cleanJejak(raw: string): string {
  return clip(oneLine(redactMemoryText(raw ?? "")), JEJAK_MAX);
}

/* ---------------- CRUD ---------------- */

export interface AddMemoryInput {
  scope: MemoryScope;
  personaId?: string | null;
  kind: MemoryKind;
  text: string;
  source: MemorySource;
  pinned?: boolean;
  status?: MemoryStatus;
  jobId?: string | null;
  runId?: number | null;
  actor?: string;
}

export function getMemory(db: DB, id: number): MemoryRow | undefined {
  return db.prepare("SELECT * FROM memories WHERE id = ?").get(id) as MemoryRow | undefined;
}

function scopePersona(scope: MemoryScope, personaId: string | null | undefined): string | null {
  if (scope === "owner") return null;
  if (scope !== "persona") throw new MemoryError("Cakupan ingatan harus pemilik atau persona.");
  return assertId(personaId ?? "", "persona");
}

function indexFts(db: DB, id: number, text: string): void {
  db.prepare("DELETE FROM memories_fts WHERE rowid = ?").run(id);
  if (text) db.prepare("INSERT INTO memories_fts(rowid, text) VALUES (?, ?)").run(id, text);
}

/** Tambah satu ingatan. Duplikat persis (cakupan, persona, jenis, teks sama) tidak digandakan. */
export function addMemory(db: DB, i: AddMemoryInput): MemoryRow {
  const personaId = scopePersona(i.scope, i.personaId);
  if (!MEMORY_KINDS.includes(i.kind)) throw new MemoryError("Jenis ingatan tidak dikenal.");
  const text = i.kind === "jejak" ? cleanJejak(i.text) : checkMemoryText(i.text);
  if (!text) throw new MemoryError("Isi ingatan kosong.");
  const status: MemoryStatus = i.status ?? "aktif";
  const pinned = i.pinned && status === "aktif" ? 1 : 0;
  const row = tx(db, () => {
    const dup = db
      .prepare("SELECT * FROM memories WHERE forgotten_at IS NULL AND scope = ? AND persona_id IS ? AND kind = ? AND text = ?")
      .get(i.scope, personaId, i.kind, text) as MemoryRow | undefined;
    if (dup) {
      if (pinned && !dup.pinned) db.prepare("UPDATE memories SET pinned = 1, status = 'aktif', updated_at = ? WHERE id = ?").run(nowIso(), dup.id);
      return getMemory(db, dup.id)!;
    }
    const r = db
      .prepare(
        `INSERT INTO memories(scope, persona_id, kind, text, source, status, pinned, job_id, run_id)
         VALUES (?,?,?,?,?,?,?,?,?) RETURNING *`,
      )
      .get(i.scope, personaId, i.kind, text, i.source, status, pinned, i.jobId ?? null, i.runId ?? null) as unknown as MemoryRow;
    indexFts(db, r.id, text);
    // Isi ingatan sengaja tidak ditulis ke audit: "lupakan" harus benar-benar menghapus.
    audit(db, i.actor ?? i.source, "memory.add", String(r.id), { scope: i.scope, persona: personaId, kind: i.kind, status });
    return r;
  });
  if (row.pinned || row.status === "usulan") safeRender(db, row);
  return row;
}

export interface MemoryPatch {
  text?: string;
  kind?: Exclude<MemoryKind, "jejak">;
  pinned?: boolean;
  /** hanya "aktif": pemilik mengonfirmasi usulan */
  status?: "aktif";
}

export function updateMemory(db: DB, id: number, patch: MemoryPatch, actor = "pemilik"): MemoryRow {
  const row = getMemory(db, id);
  if (!row || row.forgotten_at) throw new MemoryError("Ingatan tidak ditemukan.");
  if (patch.kind && (row.kind === "jejak" || !MEMORY_KINDS.includes(patch.kind) || patch.kind === ("jejak" as string))) {
    throw new MemoryError("Jenis ingatan ini tidak bisa diubah.");
  }
  const text = patch.text === undefined ? row.text : row.kind === "jejak" ? cleanJejak(patch.text) : checkMemoryText(patch.text);
  // Menyematkan usulan = pemilik menyetujuinya.
  const status = patch.status === "aktif" || patch.pinned ? "aktif" : row.status;
  const pinned = patch.pinned === undefined ? row.pinned : patch.pinned ? 1 : 0;
  tx(db, () => {
    db.prepare("UPDATE memories SET text = ?, kind = ?, status = ?, pinned = ?, updated_at = ? WHERE id = ?").run(
      text,
      patch.kind ?? row.kind,
      status,
      status === "aktif" ? pinned : 0,
      nowIso(),
      id,
    );
    indexFts(db, id, text);
    audit(db, actor, "memory.update", String(id), { fields: Object.keys(patch) });
  });
  const out = getMemory(db, id)!;
  if (row.pinned || out.pinned || row.status !== out.status) safeRender(db, out);
  return out;
}

/** Lupakan satu ingatan: isinya dihapus (bukan sekadar disembunyikan); baris tersisa tanpa teks sebagai catatan audit. */
export function forgetMemory(db: DB, id: number, actor = "pemilik"): boolean {
  const row = getMemory(db, id);
  if (!row || row.forgotten_at) return false;
  tx(db, () => {
    db.prepare("UPDATE memories SET text = '', pinned = 0, forgotten_at = ?, updated_at = ? WHERE id = ?").run(nowIso(), nowIso(), id);
    indexFts(db, id, "");
    audit(db, actor, "memory.forget", String(id));
  });
  if (row.pinned || row.status === "usulan") safeRender(db, row);
  return true;
}

/** Pratinjau ingatan yang cocok dengan "Lupakan semua tentang X" (semua kata kueri harus muncul / AND). */
export function previewForgetMatching(db: DB, about: string, o: { personaId?: string | null } = {}): MemoryRow[] {
  return matchMemories(db, about, { personaId: o.personaId ?? null, mode: "all", limit: 1000 });
}

/**
 * "Lupakan semua tentang X": semua kata kueri harus muncul (AND), supaya "Budi Santoso" tidak menghapus semua "Budi".
 * personaId kosong = semua persona + pemilik; berisi = persona itu + ingatan pemilik.
 */
export function forgetMatching(db: DB, about: string, o: { personaId?: string | null; actor?: string } = {}): number {
  const rows = previewForgetMatching(db, about, { personaId: o.personaId ?? null });
  let n = 0;
  for (const r of rows) if (forgetMemory(db, r.id, o.actor ?? "pemilik")) n++;
  if (n) audit(db, o.actor ?? "pemilik", "memory.forget_matching", undefined, { count: n });
  return n;
}

/** Hapus ingatan sebuah persona saat persona dihapus (bukan untuk penggunaan biasa). */
export function forgetPersonaMemories(db: DB, personaId: string): number {
  const ids = db.prepare("SELECT id FROM memories WHERE persona_id = ? AND forgotten_at IS NULL").all(personaId) as { id: number }[];
  for (const r of ids) forgetMemory(db, r.id, "system");
  return ids.length;
}

function matchMemories(
  db: DB,
  query: string,
  o: { personaId: string | null; mode: "all" | "any"; limit: number; activeOnly?: boolean },
): MemoryRow[] {
  const terms = ftsTerms(query);
  if (!terms.length) return [];
  const where = [
    "m.forgotten_at IS NULL",
    o.activeOnly ? "m.status = 'aktif'" : "1",
    o.personaId ? "(m.scope = 'owner' OR m.persona_id = ?)" : "1",
  ].join(" AND ");
  const args: (string | number)[] = [terms.join(o.mode === "all" ? " " : " OR ")];
  if (o.personaId) args.push(o.personaId);
  args.push(o.limit);
  return db
    .prepare(`SELECT m.* FROM memories_fts f JOIN memories m ON m.id = f.rowid WHERE memories_fts MATCH ? AND ${where} ORDER BY rank LIMIT ?`)
    .all(...args) as unknown as MemoryRow[];
}

export interface MemoryFilter {
  /** "owner" = hanya ingatan pemilik; id persona = ingatan persona itu (+ pemilik bila includeOwner) */
  personaId?: string | "owner";
  includeOwner?: boolean;
  includeForgotten?: boolean;
  kind?: MemoryKind;
  status?: MemoryStatus;
  q?: string;
  limit?: number;
}

export function listMemories(db: DB, f: MemoryFilter = {}): MemoryRow[] {
  const limit = Math.min(Math.max(f.limit ?? 200, 1), 1000);
  if (f.q?.trim()) {
    const rows = matchMemories(db, f.q, { personaId: null, mode: "any", limit: 1000 });
    return rows.filter((r) => matchesFilter(r, f)).slice(0, limit);
  }
  const where: string[] = f.includeForgotten ? ["1"] : ["forgotten_at IS NULL"];
  const args: (string | number)[] = [];
  if (f.personaId === "owner") where.push("scope = 'owner'");
  else if (f.personaId) {
    where.push(f.includeOwner ? "(scope = 'owner' OR persona_id = ?)" : "persona_id = ?");
    args.push(f.personaId);
  }
  if (f.kind) (where.push("kind = ?"), args.push(f.kind));
  if (f.status) (where.push("status = ?"), args.push(f.status));
  args.push(limit);
  return db
    .prepare(
      `SELECT * FROM memories WHERE ${where.join(" AND ")} ORDER BY forgotten_at IS NOT NULL ASC, pinned DESC, status = 'usulan' DESC, updated_at DESC, id DESC LIMIT ?`,
    )
    .all(...args) as unknown as MemoryRow[];
}

function matchesFilter(r: MemoryRow, f: MemoryFilter): boolean {
  if (f.personaId === "owner" && r.scope !== "owner") return false;
  if (f.personaId && f.personaId !== "owner" && r.persona_id !== f.personaId && !(f.includeOwner && r.scope === "owner")) return false;
  if (f.kind && r.kind !== f.kind) return false;
  if (f.status && r.status !== f.status) return false;
  return true;
}

/** Pencarian untuk agent: ingatan aktif milik persona + pemilik, urut relevansi. */
export function searchMemories(db: DB, personaId: string, query: string, limit = 8): MemoryRow[] {
  return matchMemories(db, query, { personaId, mode: "any", limit: Math.min(Math.max(limit, 1), 30), activeOnly: true });
}

export function memoryStats(db: DB): { total: number; owner: number; persona: number; pinned: number; usulan: number; jejak: number; forgotten: number; chars: number } {
  const r = db
    .prepare(
      `SELECT
         SUM(forgotten_at IS NULL) AS total,
         SUM(forgotten_at IS NULL AND scope = 'owner') AS owner,
         SUM(forgotten_at IS NULL AND scope = 'persona') AS persona,
         SUM(forgotten_at IS NULL AND pinned = 1) AS pinned,
         SUM(forgotten_at IS NULL AND status = 'usulan') AS usulan,
         SUM(forgotten_at IS NULL AND kind = 'jejak') AS jejak,
         SUM(forgotten_at IS NOT NULL) AS forgotten,
         SUM(LENGTH(text)) AS chars
       FROM memories`,
    )
    .get() as Record<string, number | null>;
  const n = (k: string) => Number(r[k] ?? 0);
  return { total: n("total"), owner: n("owner"), persona: n("persona"), pinned: n("pinned"), usulan: n("usulan"), jejak: n("jejak"), forgotten: n("forgotten"), chars: n("chars") };
}

/** Ekspor ingatan aktif (JSON) untuk pemilik. */
export function exportMemories(db: DB): { exportedAt: string; memories: Omit<MemoryRow, "forgotten_at">[] } {
  const rows = db.prepare("SELECT * FROM memories WHERE forgotten_at IS NULL ORDER BY id").all() as unknown as MemoryRow[];
  return { exportedAt: nowIso(), memories: rows.map(({ forgotten_at: _f, ...r }) => r) };
}

/* ---------------- ringkasan per run ---------------- */

export interface DigestOptions {
  jobId?: string | null;
  /** run chat: jejak yang dipakai adalah jejak obrolan */
  chat?: boolean;
  budgetChars: number;
}

/**
 * Ringkasan ingatan untuk prompt sistem run headless. Urutan: keputusan & preferensi (koreksi pemilik menang),
 * jejak misi yang sama (3 terbaru), lalu fakta. Ingatan yang disematkan TIDAK diulang (sudah ada di ingatan.md).
 * Mengembalikan "" bila tidak ada isi atau anggaran 0.
 */
export function buildMemoryDigest(db: DB, personaId: string, o: DigestOptions): string {
  const budget = Math.floor(o.budgetChars);
  if (budget <= 0) return "";
  const base = "forgotten_at IS NULL AND status = 'aktif' AND pinned = 0 AND (scope = 'owner' OR persona_id = ?)";
  const notes = db
    .prepare(`SELECT text FROM memories WHERE ${base} AND kind IN ('keputusan','preferensi') ORDER BY updated_at DESC, id DESC LIMIT 20`)
    .all(personaId) as { text: string }[];
  const jejakWhere = o.jobId ? "AND job_id = ?" : o.chat ? "AND source = 'chat'" : "";
  const jejakArgs = o.jobId ? [personaId, o.jobId] : [personaId];
  const jejak = db
    .prepare(
      `SELECT text FROM memories WHERE forgotten_at IS NULL AND kind = 'jejak' AND persona_id = ? ${jejakWhere}
       ORDER BY created_at DESC, id DESC LIMIT 3`,
    )
    .all(...jejakArgs) as { text: string }[];
  const facts = db
    .prepare(`SELECT text FROM memories WHERE ${base} AND kind = 'fakta' ORDER BY updated_at DESC, id DESC LIMIT 20`)
    .all(personaId) as { text: string }[];
  if (!notes.length && !jejak.length && !facts.length) return "";

  const head = "INGATAN CLAUDIA (ringkas; ingatan yang disematkan ada di ingatan.md):";
  const foot = "Cari ingatan lain dengan mcp__claudia__memory_search sebelum menebak; usulkan hal penting dengan mcp__claudia__memory_add.";
  const out: string[] = [head];
  let used = head.length + foot.length + 2;
  if (used > budget) return "";
  let carry = 0;
  const sections: [string, { text: string }[], number][] = [
    ["Keputusan & preferensi pemilik:", notes, 0.45],
    ["Jejak misi sebelumnya (terbaru dulu):", jejak, 0.35],
    ["Fakta lain:", facts, 1],
  ];
  for (const [title, rows, share] of sections) {
    let room = Math.min(budget - used, Math.floor((budget - head.length - foot.length) * share) + carry);
    const lines: string[] = [];
    let cost = title.length + 1;
    for (const r of rows) {
      const line = `- ${clip(r.text, LINE_MAX)}`;
      if (cost + line.length + 1 > room) break;
      lines.push(line);
      cost += line.length + 1;
    }
    if (lines.length) {
      out.push(title, ...lines);
      used += cost;
      room -= cost;
    }
    carry = Math.max(0, room);
  }
  if (out.length === 1) return "";
  out.push(foot);
  return out.join("\n");
}

/**
 * Ingatan baru (bukan jejak) sejak `since`, untuk run chat yang melanjutkan sesi: prompt sistem sesi lama direkam
 * sekali oleh Claude Code (system-prompt snapshot), jadi ingatan baru disisipkan di awal pesan pemilik.
 */
export function memoriesSince(db: DB, personaId: string, since: string, limit = 5): string {
  const rows = db
    .prepare(
      `SELECT text FROM memories WHERE forgotten_at IS NULL AND status = 'aktif' AND kind != 'jejak'
         AND (scope = 'owner' OR persona_id = ?) AND updated_at > ? ORDER BY updated_at DESC LIMIT ?`,
    )
    .all(personaId, since, limit) as { text: string }[];
  if (!rows.length) return "";
  return ["[Ingatan baru dari pemilik sejak percakapan ini dimulai]", ...rows.map((r) => `- ${clip(r.text, LINE_MAX)}`), ""].join("\n");
}

/* ---------------- jejak misi ---------------- */

const VERDICT: Record<string, string> = {
  approved: "disetujui",
  rejected: "ditolak",
  expired: "kedaluwarsa",
  executed: "sudah dikerjakan",
  uncertain: "hasil tidak pasti",
  pending: "menunggu",
};

function localDate(): string {
  let tz = "Asia/Jakarta";
  try {
    tz = loadConfig().timezone;
  } catch {
    /* konfigurasi belum ada (tes) */
  }
  try {
    return new Date().toLocaleDateString("id-ID", { timeZone: tz, day: "numeric", month: "short", year: "numeric" });
  } catch {
    return nowIso().slice(0, 10);
  }
}

function summarizeResult(text: string | null): string {
  if (!text) return "";
  const lines = text
    .split("\n")
    .map((l) => l.replace(/^#+\s*/, "").replace(/[*_`>|]/g, "").trim())
    .filter((l) => l && !/^[-:| ]+$/.test(l));
  return clip(oneLine(lines.join(" · ")), 320);
}

/**
 * Tulis (atau perbarui) jejak misi untuk satu run yang sudah selesai: ringkasan hasil, keputusan approval, dan catatan
 * pemilik. Dry-run tidak dicatat. Jejak lama melebihi `keep` per job dihapus (kecuali disematkan).
 */
export function recordRunJejak(db: DB, run: RunRow, o: { keep?: number } = {}): MemoryRow | null {
  if (run.phase === "dry") return null;
  const approvals = db
    .prepare("SELECT id, action, status, note FROM approvals WHERE run_id IN (?, ?) ORDER BY id")
    .all(run.id, run.parent_run_id ?? -1) as { id: number; action: string; status: string; note: string | null }[];
  const parts: string[] = [];
  if (run.source === "chat" && !run.job_id) parts.push(`pemilik: "${clip(oneLine(run.prompt), 120)}"`);
  if (run.status === "failed") parts.push(`gagal: ${clip(oneLine(run.error ?? "tanpa keterangan"), 160)}`);
  else if (run.status === "rejected") parts.push("permintaan izin ditolak pemilik");
  else if (run.status === "expired") parts.push("permintaan izin kedaluwarsa tanpa keputusan");
  else {
    const res = summarizeResult(run.result_text);
    if (res) parts.push(res);
  }
  for (const a of approvals) {
    parts.push(`izin #${a.id} (${clip(a.action, 80)}) ${VERDICT[a.status] ?? a.status}${a.note ? `, catatan pemilik: ${clip(oneLine(a.note), 160)}` : ""}`);
  }
  if (!parts.length) return null;
  const label = run.job_id ? `Misi ${run.job_id}` : run.source === "chat" ? "Obrolan" : `Run #${run.id}`;
  const text = `${localDate()} · ${label} (run #${run.id}): ${parts.join("; ")}`;
  const source: MemorySource = run.source === "chat" ? "chat" : "run";
  const existing = db
    .prepare("SELECT id FROM memories WHERE kind = 'jejak' AND run_id = ? AND forgotten_at IS NULL")
    .get(run.id) as { id: number } | undefined;
  const row = existing
    ? updateMemory(db, existing.id, { text }, "system")
    : addMemory(db, { scope: "persona", personaId: run.persona_id, kind: "jejak", text, source, jobId: run.job_id, runId: run.id, actor: "system" });
  pruneJejak(db, run.persona_id, run.job_id, source, o.keep ?? 20);
  return row;
}

function pruneJejak(db: DB, personaId: string, jobId: string | null, source: MemorySource, keep: number): void {
  const old = db
    .prepare(
      `SELECT id FROM memories WHERE kind = 'jejak' AND pinned = 0 AND forgotten_at IS NULL AND persona_id = ?
         AND job_id IS ? AND source = ? ORDER BY created_at DESC, id DESC LIMIT -1 OFFSET ?`,
    )
    .all(personaId, jobId, source, keep) as { id: number }[];
  if (!old.length) return;
  tx(db, () => {
    for (const r of old) {
      db.prepare("DELETE FROM memories WHERE id = ?").run(r.id);
      db.prepare("DELETE FROM memories_fts WHERE rowid = ?").run(r.id);
    }
  });
}

/* ---------------- interview ---------------- */

const RULE_WORD = /\b(jangan|wajib|harus|selalu|tidak boleh|minta izin|approval|sebelum|lebih suka|tolong)\b/i;

/** Tebakan jenis untuk ingatan bebas (chat "ingat: …"): kalimat aturan/permintaan = preferensi, lainnya fakta. */
export function guessMemoryKind(text: string): "fakta" | "preferensi" {
  return RULE_WORD.test(text) ? "preferensi" : "fakta";
}

/**
 * Benih ingatan dari ringkasan babak interview (yang sudah bisa diedit pemilik). Babak pertama (identitas) dicatat sebagai
 * ingatan PEMILIK berstatus usulan: pemilik memutuskan di Pengaturan apakah berlaku untuk semua persona. Babak lain
 * menjadi ingatan persona. Butir yang tampak berisi rahasia dilewati.
 */
export function seedFromInterview(db: DB, personaId: string, summaries: Record<string, string>): number {
  const stages = Object.keys(summaries)
    .map(Number)
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => a - b);
  let n = 0;
  for (const stage of stages) {
    const items = (summaries[String(stage)] ?? "")
      .split("\n")
      .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim())
      .filter((l) => l.length >= 8)
      .slice(0, 12);
    for (const text of items) {
      const owner = stage === stages[0];
      try {
        addMemory(db, {
          scope: owner ? "owner" : "persona",
          personaId: owner ? null : personaId,
          kind: RULE_WORD.test(text) ? "preferensi" : "fakta",
          text,
          source: "interview",
          status: owner ? "usulan" : "aktif",
          actor: "generator",
        });
        n++;
      } catch {
        /* butir tidak layak (pendek, terlalu panjang, atau tampak rahasia) */
      }
    }
  }
  return n;
}

/* ---------------- file ingatan (CLAUDE.md) ---------------- */

const GENERATED = "<!-- claudia-generated: true — dibuat dari ingatan Claudia. Ubah lewat web UI (Ingatan), bukan di sini. -->";

function fileBudget(): number {
  try {
    return loadConfig().memory.fileChars;
  } catch {
    return 4000;
  }
}

function pinnedLines(db: DB, scope: MemoryScope, personaId: string | null): string[] {
  const rows = db
    .prepare(
      `SELECT kind, text FROM memories WHERE forgotten_at IS NULL AND status = 'aktif' AND pinned = 1 AND scope = ? AND persona_id IS ?
       ORDER BY updated_at DESC, id DESC`,
    )
    .all(scope, personaId) as { kind: MemoryKind; text: string }[];
  return rows.map((r) => `- ${r.kind === "fakta" ? "" : `(${KIND_LABEL[r.kind].toLowerCase()}) `}${r.text}`);
}

function fitLines(lines: string[], room: number): { kept: string[]; dropped: number; used: number } {
  const kept: string[] = [];
  let used = 0;
  for (const l of lines) {
    if (used + l.length + 1 > room) break;
    kept.push(l);
    used += l.length + 1;
  }
  return { kept, dropped: lines.length - kept.length, used };
}

/** Isi `personas/<id>/ingatan.md`: ingatan pemilik + persona yang disematkan, dalam anggaran karakter. */
export function renderPersonaMemoryFile(db: DB, personaId: string, budget = fileBudget()): string {
  const owner = fitLines(pinnedLines(db, "owner", null), Math.floor(budget * 0.5));
  const persona = fitLines(pinnedLines(db, "persona", personaId), budget - owner.used);
  const dropped = owner.dropped + persona.dropped;
  return [
    GENERATED,
    "# Ingatan",
    "",
    "Hal yang pemilik minta untuk selalu diingat. Ikuti ini; bila bertentangan dengan permintaan saat ini, tanyakan dulu.",
    "Ingatan lain bisa dicari dengan `mcp__claudia__memory_search`. Usulkan hal penting baru dengan `mcp__claudia__memory_add`.",
    "",
    "## Tentang pemilik (berlaku untuk semua persona)",
    ...(owner.kept.length ? owner.kept : ["- (belum ada)"]),
    "",
    "## Persona ini",
    ...(persona.kept.length ? persona.kept : ["- (belum ada)"]),
    ...(dropped ? ["", `(${dropped} ingatan lain tidak dimuat karena batas ukuran; cari dengan memory_search.)`] : []),
    "",
  ].join("\n");
}

function renderSharedFile(db: DB): string {
  const lines = pinnedLines(db, "owner", null);
  const usulan = (db.prepare("SELECT COUNT(*) AS n FROM memories WHERE forgotten_at IS NULL AND scope = 'owner' AND status = 'usulan'").get() as { n: number }).n;
  return [
    GENERATED,
    "# Ingatan pemilik",
    "",
    "Berlaku untuk semua persona. Setiap persona memuatnya lewat `ingatan.md` di foldernya.",
    "",
    ...(lines.length ? lines : ["- (belum ada)"]),
    ...(usulan ? ["", `${usulan} usulan menunggu keputusan pemilik di Pengaturan → Ingatan pemilik.`] : []),
    "",
  ].join("\n");
}

/** Pastikan file ingatan tidak masuk git persona (supaya "lupakan" tidak tertinggal di riwayat). */
export function ensureMemoryGitignored(dir: string): void {
  const file = path.join(dir, ".gitignore");
  const cur = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  if (cur.split("\n").some((l) => l.trim() === "ingatan.md")) return;
  fs.writeFileSync(file, `${cur}${cur && !cur.endsWith("\n") ? "\n" : ""}ingatan.md\n`);
}

/** Tulis ulang `shared/INGATAN.md` dan `ingatan.md` persona (semua persona bila personaIds kosong). */
export function renderMemoryFiles(db: DB, personaIds?: string[]): void {
  const p = paths();
  fs.mkdirSync(p.shared, { recursive: true });
  writeFileAtomic(path.join(p.shared, "INGATAN.md"), renderSharedFile(db));
  for (const id of personaIds ?? listPersonaIds()) {
    const dir = personaDir(id);
    if (!fs.existsSync(path.join(dir, "persona.yaml"))) continue;
    // `.gitignore` termasuk berkas aturan yang dijaga (persona/guard.ts): hanya writePersona() yang mengubahnya,
    // tepat sebelum commit. gitCommit() sendiri tidak pernah memasukkan ingatan.md, jadi tidak perlu disentuh di sini.
    writeFileAtomic(path.join(dir, "ingatan.md"), renderPersonaMemoryFile(db, id));
  }
}

function safeRender(db: DB, row: Pick<MemoryRow, "scope" | "persona_id">): void {
  try {
    renderMemoryFiles(db, row.scope === "owner" ? undefined : [row.persona_id!]);
  } catch {
    /* file ingatan gagal ditulis: data tetap aman di database; doctor --fix menulis ulang */
  }
}
