/**
 * Fungsi murni untuk momen keputusan (L4): urai pratinjau data, hitung mundur, penjaga 1 detik, galat, dan pendapat add-on.
 * Tanpa React dan tanpa efek samping, agar mudah dites (`helpers.test.ts`).
 */

/* ---------- Bentuk data dari daemon ---------- */

export type ApprovalStatus = "pending" | "approved" | "rejected" | "expired" | "executed" | "uncertain";

/** Baris tabel `approvals` (`GET /api/approvals`). */
export interface ApprovalRow {
  id: number;
  run_id: number;
  persona_id: string;
  action: string;
  summary: string;
  preview_json: string | null;
  status: ApprovalStatus;
  decided_by: string | null;
  note: string | null;
  decided_at: string | null;
  expires_at: string;
  created_at: string;
}

export interface RunStepRow {
  kind: string;
  text: string;
}

/* ---------- Pratinjau data ---------- */

export interface TableModel {
  kind: "table";
  columns: string[];
  rows: string[][];
  /** Asal tabel: JSON (array objek) atau teks tabel markdown. */
  source: "json" | "markdown";
}
export interface TextModel {
  kind: "text";
  text: string;
}
/** Teks markdown yang berisi tabel di antara paragraf: ditampilkan berurutan. */
export interface MixedModel {
  kind: "mixed";
  blocks: (TableModel | TextModel)[];
}
export type PreviewModel = { kind: "empty" } | TableModel | TextModel | MixedModel;

function cell(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean" || typeof v === "bigint") return String(v);
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Array objek → tabel; kolom = gabungan kunci menurut urutan kemunculan. Selain itu `null`. */
function jsonTable(value: unknown): TableModel | null {
  if (!Array.isArray(value) || value.length === 0 || !value.every(isPlainObject)) return null;
  const columns: string[] = [];
  const seen = new Set<string>();
  for (const row of value) {
    for (const k of Object.keys(row)) {
      if (!seen.has(k)) {
        seen.add(k);
        columns.push(k);
      }
    }
  }
  if (columns.length === 0) return null;
  return { kind: "table", source: "json", columns, rows: value.map((row) => columns.map((c) => cell(row[c]))) };
}

const SEPARATOR_ROW = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const out: string[] = [];
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (ch === "\\" && s[i + 1] === "|") {
      cur += "|";
      i++;
    } else if (ch === "|") {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function isSeparator(line: string): boolean {
  return line.includes("|") && line.includes("-") && SEPARATOR_ROW.test(line);
}

/** Pecah teks menjadi blok teks dan tabel markdown (`| a | b |` + baris `|---|---|`). */
function markdownBlocks(text: string): (TableModel | TextModel)[] {
  const lines = text.split(/\r?\n/);
  const blocks: (TableModel | TextModel)[] = [];
  let buf: string[] = [];
  const flush = () => {
    const t = buf.join("\n").replace(/^\n+|\n+$/g, "");
    if (t.trim()) blocks.push({ kind: "text", text: t });
    buf = [];
  };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.includes("|") && i + 1 < lines.length && isSeparator(lines[i + 1]!) && !isSeparator(line)) {
      flush();
      const header = splitRow(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i]!.includes("|") && lines[i]!.trim() !== "") {
        rows.push(splitRow(lines[i]!));
        i++;
      }
      // Tidak ada data yang dipotong: kolom diperlebar bila ada baris yang lebih panjang dari header.
      const width = Math.max(header.length, ...rows.map((r) => r.length));
      const columns = Array.from({ length: width }, (_, c) => header[c] ?? "");
      blocks.push({ kind: "table", source: "markdown", columns, rows: rows.map((r) => Array.from({ length: width }, (_, c) => r[c] ?? "")) });
    } else {
      buf.push(line);
      i++;
    }
  }
  flush();
  return blocks;
}

/**
 * `preview_json` → model tampilan. Urutan: array objek JSON → tabel; teks bertabel markdown → tabel; selain itu teks
 * monospace. Isi tidak pernah dipotong.
 */
export function parsePreview(raw: string | null | undefined): PreviewModel {
  if (raw === null || raw === undefined || raw.trim() === "") return { kind: "empty" };
  const trimmed = raw.trim();
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      const value: unknown = JSON.parse(trimmed);
      const table = jsonTable(value);
      if (table) return table;
      // JSON satu baris dirapikan agar terbaca; yang sudah berbaris-baris dibiarkan apa adanya.
      return { kind: "text", text: trimmed.includes("\n") ? raw : JSON.stringify(value, null, 2) };
    } catch {
      // bukan JSON valid: perlakukan sebagai teks
    }
  }
  const blocks = markdownBlocks(raw);
  if (blocks.some((b) => b.kind === "table")) {
    if (blocks.length === 1) return blocks[0]!;
    return { kind: "mixed", blocks };
  }
  return { kind: "text", text: raw };
}

/* ---------- Hitung mundur ---------- */

const MENIT = 60;
const JAM = 3600;
const HARI = 86_400;

/** Sisa waktu dalam Bahasa Indonesia: "3 jam 12 menit", "5 menit 20 detik", "12 detik". Kosong bila sudah lewat. */
export function formatRemaining(ms: number): string {
  const total = Math.floor(ms / 1000);
  if (!(total > 0)) return "";
  const d = Math.floor(total / HARI);
  const h = Math.floor((total % HARI) / JAM);
  const m = Math.floor((total % JAM) / MENIT);
  const s = total % MENIT;
  const parts: string[] = [];
  if (d > 0) {
    parts.push(`${d} hari`);
    if (h > 0) parts.push(`${h} jam`);
  } else if (h > 0) {
    parts.push(`${h} jam`);
    if (m > 0) parts.push(`${m} menit`);
  } else if (m > 0) {
    parts.push(`${m} menit`);
    if (s > 0) parts.push(`${s} detik`);
  } else {
    parts.push(`${s} detik`);
  }
  return parts.join(" ");
}

/** "kedaluwarsa dalam 3 jam 12 menit", atau "sudah kedaluwarsa" bila waktunya lewat. */
export function expiryLabel(expiresAtMs: number, nowMs: number): string {
  const text = formatRemaining(expiresAtMs - nowMs);
  return text ? `kedaluwarsa dalam ${text}` : "sudah kedaluwarsa";
}

export function isExpired(expiresAtIso: string, nowMs: number): boolean {
  const t = Date.parse(expiresAtIso);
  return Number.isFinite(t) && t <= nowMs;
}

/* ---------- Penjaga ---------- */

/** Tombol keputusan tidak aktif selama 1 detik pertama agar tidak tersentuh tidak sengaja. */
export const GUARD_MS = 1000;

/** Sisa ms penjaga sejak kartu terbuka (0 = sudah aktif). */
export function guardRemaining(openedAtMs: number, nowMs: number, guardMs = GUARD_MS): number {
  return Math.max(0, Math.min(guardMs, openedAtMs + guardMs - nowMs));
}

export type BlockReason = "guard" | "busy" | "expired" | "closed";

/** Boleh memutuskan sekarang? Dipakai untuk status tombol dan lagi di dalam penangan klik (jangan hanya andalkan `disabled`). */
export function decisionBlock(s: {
  openedAtMs: number | null;
  nowMs: number;
  submitting: boolean;
  expired: boolean;
  closed?: boolean;
}): BlockReason | null {
  if (s.closed) return "closed";
  if (s.expired) return "expired";
  if (s.submitting) return "busy";
  if (s.openedAtMs === null || guardRemaining(s.openedAtMs, s.nowMs) > 0) return "guard";
  return null;
}

/** Cegah kirim ganda: `enter()` hanya berhasil sekali sampai `leave()`. */
export function createSubmitLock() {
  let held = false;
  return {
    enter(): boolean {
      if (held) return false;
      held = true;
      return true;
    },
    leave(): void {
      held = false;
    },
    get held(): boolean {
      return held;
    },
  };
}

/* ---------- Catatan & galat ---------- */

/** Catatan wajib diisi (tidak kosong setelah dipangkas) untuk "Setujui dengan catatan". */
export function validateNote(note: string): string | null {
  return note.trim() === "" ? "Tulis catatan dulu sebelum menyetujui." : null;
}

export type DecideErrorKind = "already" | "expired" | "notfound" | "network" | "other";

/** Galat dari `POST /approvals/:id/decide` → pesan Bahasa Indonesia untuk pemilik. */
export function describeDecideError(message: string): { kind: DecideErrorKind; text: string } {
  const m = message.toLowerCase();
  if (m.includes("kedaluwarsa")) return { kind: "expired", text: "Permintaan ini sudah kedaluwarsa, jadi tidak bisa diputuskan lagi." };
  if (/\bsudah (approved|rejected|executed|expired|uncertain|diputuskan)\b/.test(m) || m.includes("http 409"))
    return { kind: "already", text: "Permintaan ini sudah diputuskan lebih dulu (mungkin lewat chat). Memuat keadaan terbaru…" };
  if (m.includes("tidak ditemukan") || m.includes("http 404")) return { kind: "notfound", text: "Permintaan ini tidak ditemukan." };
  if (m.includes("failed to fetch") || m.includes("networkerror") || m.includes("daemon claudia tidak berjalan") || m.includes("load failed"))
    return { kind: "network", text: "Claudia belum bisa dihubungi. Periksa sambungan, lalu coba lagi." };
  return { kind: "other", text: message.trim() || "Keputusan belum tercatat. Coba lagi." };
}

/* ---------- Status akhir ---------- */

export const FINAL_STATE_LABEL: Record<ApprovalStatus, string> = {
  pending: "Menunggu keputusan",
  approved: "Disetujui",
  rejected: "Ditolak",
  expired: "Kedaluwarsa",
  executed: "Disetujui dan sudah dijalankan",
  uncertain: "Disetujui, tetapi hasil eksekusi belum pasti",
};

const DECIDER: Record<string, string> = { web: "lewat web", telegram: "lewat Telegram", whatsapp: "lewat WhatsApp", cli: "lewat terminal" };

export function describeDecider(by: string | null): string {
  if (!by) return "";
  return DECIDER[by] ?? `oleh ${by}`;
}

/* ---------- Pendapat add-on ---------- */

export interface Opinion {
  source: "Pendapat kedua" | "Dewan keputusan";
  /** Model/provider bila diketahui, mis. "openai". */
  provider?: string;
  verdict?: "SETUJU" | "RAGU" | "TIDAK SETUJU";
  text: string;
}

const OPINION_TOOL = /second[-_]?opinion|dewan/i;
const OPINION_KEY = /pendapat|opini|opinion|dewan|second[-_ ]?opinion/i;

function parseVerdict(text: string): Opinion["verdict"] {
  const m = /VERDICT:\s*(TIDAK SETUJU|SETUJU|RAGU)/i.exec(text);
  return m ? (m[1]!.toUpperCase() as Opinion["verdict"]) : undefined;
}

function toOpinion(source: Opinion["source"], rawText: string): Opinion | null {
  let text = rawText.trim();
  if (!text) return null;
  let provider: string | undefined;
  const head = /^Pendapat kedua \(([^)\n]+)\):\s*/.exec(text);
  if (head) {
    provider = head[1];
    text = text.slice(head[0].length).trim();
  }
  return { source, provider, verdict: parseVerdict(text), text };
}

/** Pendapat dari langkah run: hasil tool `mcp__second-opinion__*` (atau dewan). Hasil galat dilewati. */
export function opinionsFromSteps(steps: readonly RunStepRow[]): Opinion[] {
  const out: Opinion[] = [];
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i]!;
    if (s.kind !== "tool") continue;
    const name = s.text.split(/\s/, 1)[0] ?? "";
    if (!name.startsWith("mcp__") || !OPINION_TOOL.test(name)) continue;
    // Hasil tool ada di langkah "hasil"/"error" berikutnya sebelum tool lain dipanggil.
    for (let j = i + 1; j < steps.length; j++) {
      const r = steps[j]!;
      if (r.kind === "tool") break;
      if (r.kind === "error") break;
      if (r.kind === "hasil") {
        const o = toOpinion(/dewan/i.test(name) ? "Dewan keputusan" : "Pendapat kedua", r.text);
        if (o && !/^Gagal meminta pendapat kedua/i.test(o.text)) out.push(o);
        break;
      }
    }
  }
  return out;
}

/** Pendapat yang agent sertakan di pratinjau (objek JSON dengan kunci seperti `pendapat_kedua` / `dewan`). */
export function opinionsFromPreview(raw: string | null | undefined): Opinion[] {
  if (!raw) return [];
  const t = raw.trim();
  if (!t.startsWith("{")) return [];
  try {
    const v: unknown = JSON.parse(t);
    if (!isPlainObject(v)) return [];
    const out: Opinion[] = [];
    for (const [k, val] of Object.entries(v)) {
      if (!OPINION_KEY.test(k) || val === null || val === undefined) continue;
      const text = typeof val === "string" ? val : JSON.stringify(val, null, 2);
      const o = toOpinion(/dewan/i.test(k) ? "Dewan keputusan" : "Pendapat kedua", text);
      if (o) out.push(o);
    }
    return out;
  } catch {
    return [];
  }
}

/** Pratinjau tanpa kunci pendapat, supaya tidak tampil dua kali (tabel/teks + bagian pendapat). */
export function previewWithoutOpinions(raw: string | null | undefined): string | null | undefined {
  if (!raw) return raw;
  const t = raw.trim();
  if (!t.startsWith("{")) return raw;
  try {
    const v: unknown = JSON.parse(t);
    if (!isPlainObject(v)) return raw;
    const keys = Object.keys(v).filter((k) => OPINION_KEY.test(k));
    if (keys.length === 0) return raw;
    const rest = Object.fromEntries(Object.entries(v).filter(([k]) => !keys.includes(k)));
    return Object.keys(rest).length === 0 ? null : JSON.stringify(rest, null, 2);
  } catch {
    return raw;
  }
}

export function collectOpinions(preview: string | null | undefined, steps: readonly RunStepRow[]): Opinion[] {
  return [...opinionsFromPreview(preview), ...opinionsFromSteps(steps)];
}
