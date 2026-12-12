/**
 * Fungsi murni untuk layar judul, HUD, dan tampilan daftar: teks status, menu, energi, konsol `@persona`,
 * pemilihan planet yang tampil (maks 6), dan ringkasan planet. Tanpa React dan tanpa `Date.now()`.
 */
import type { Energy, Galaxy, GalaxyJob, GalaxyPersona, StationSession } from "./types";

// ---------------------------------------------------------------------------
// Layar judul

export const IDLE_STATUS = "asisten kerjamu sedang berjaga";

/** Baris status di bawah logo: status nyata bila ada misi berjalan / keputusan, selain itu kalimat jaga. */
export function titleStatus(galaxy: Galaxy | null): string {
  if (!galaxy) return IDLE_STATUS;
  const parts: string[] = [];
  if (galaxy.paused) parts.push("semua misi dijeda");
  else if (galaxy.activeRuns.length > 0) parts.push(`${galaxy.activeRuns.length} misi berjalan`);
  if (galaxy.pendingApprovals.length > 0) parts.push(`${galaxy.pendingApprovals.length} menunggu keputusanmu`);
  return parts.length ? parts.join(" · ") : IDLE_STATUS;
}

export interface MenuItem {
  key: string;
  label: string;
  href: string;
  gold?: boolean;
}

export const TITLE_MENU: readonly MenuItem[] = [
  { key: "lanjutkan", label: "Lanjutkan", href: "/peta" },
  { key: "persona-baru", label: "Persona baru", href: "/persona-baru" },
  { key: "kru", label: "Kru", href: "/kru" },
  { key: "arsip", label: "Arsip", href: "/arsip" },
  { key: "pengaturan", label: "Pengaturan", href: "/pengaturan" },
];

/**
 * Menu layar judul.
 * - Belum ada persona → hanya "Mulai".
 * - Ada keputusan tertunda → item pertama emas "Keputusan menunggu (n)" menuju keputusan pertama; menu biasa tetap di bawahnya.
 * - Galaksi belum termuat (null) → menu biasa.
 */
export function titleMenu(galaxy: Galaxy | null): MenuItem[] {
  if (galaxy && galaxy.personas.length === 0) return [{ key: "mulai", label: "Mulai", href: "/persona-baru" }];
  const items = [...TITLE_MENU];
  const pending = galaxy?.pendingApprovals ?? [];
  if (pending.length > 0) {
    const first = [...pending].sort((a, b) => a.id - b.id)[0]!;
    items.unshift({
      key: "keputusan",
      label: `Keputusan menunggu (${pending.length})`,
      href: `/keputusan/${first.id}`,
      gold: true,
    });
  }
  return items;
}

// ---------------------------------------------------------------------------
// Energi

/** Jendela pemulihan setelah batas kuota tercapai (sama dengan `docs/05-galaksi-teknis.md`). */
export const ENERGY_RECOVERY_MS = 5 * 60 * 60 * 1000;
export const ENERGY_CRITICAL = 0.1;

export interface EnergyView {
  /** Teks bar HUD: "Energi ±72%" atau "energi habis, pulih ±3 jam". */
  label: string;
  /** 0..1, untuk lebar bar. */
  level: number;
  /** Emas bila ≤ 0.1 atau sedang habis. */
  critical: boolean;
  limited: boolean;
}

function durationText(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  if (minutes < 60) return `${minutes} menit`;
  return `${Math.ceil(minutes / 60)} jam`;
}

export function energyView(energy: Energy, nowMs: number): EnergyView {
  const raw = Number.isFinite(energy.level) ? energy.level : 0;
  let level = Math.min(1, Math.max(0, raw));
  const limitedMs = energy.limitedAt ? Date.parse(energy.limitedAt) : Number.NaN;
  const remaining = Number.isFinite(limitedMs) ? limitedMs + ENERGY_RECOVERY_MS - nowMs : -1;
  const limited = remaining > 0;
  if (limited) level = Math.min(level, ENERGY_CRITICAL);
  const label = limited ? `energi habis, pulih ±${durationText(remaining)}` : `Energi ±${Math.round(level * 100)}%`;
  return { label, level, critical: limited || level <= ENERGY_CRITICAL, limited };
}

// ---------------------------------------------------------------------------
// Konsol: awalan `@persona`

export type CommandResult =
  | { ok: true; persona: string; prompt: string }
  | { ok: false; error: string };

function slug(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Cari persona dari teks setelah `@`: cocok dengan id, atau nama (tanpa beda huruf besar/kecil dan spasi). */
export function findPersona(personas: readonly GalaxyPersona[], handle: string): GalaxyPersona | undefined {
  const h = handle.toLowerCase();
  return (
    personas.find((p) => p.id.toLowerCase() === h) ??
    personas.find((p) => slug(p.name) === slug(handle)) ??
    personas.find((p) => slug(p.name).replace(/-/g, "") === slug(handle).replace(/-/g, ""))
  );
}

/** Persona bawaan konsol: pilihan pemilik bila masih ada, selain itu persona pertama. */
export function defaultPersonaId(personas: readonly GalaxyPersona[], preferred?: string | null): string | null {
  if (preferred && personas.some((p) => p.id === preferred)) return preferred;
  return personas[0]?.id ?? null;
}

/**
 * Urai masukan konsol. `@dosen rekap tugas` → persona `dosen`, perintah `rekap tugas`.
 * Tanpa awalan → persona bawaan. Pesan galat dalam Bahasa Indonesia.
 */
export function parseCommand(
  input: string,
  personas: readonly GalaxyPersona[],
  fallbackPersona: string | null,
): CommandResult {
  const text = input.trim();
  if (!text) return { ok: false, error: "Tulis perintah atau pertanyaan dulu." };
  if (personas.length === 0) return { ok: false, error: "Belum ada persona. Buat dulu lewat menu Persona baru." };

  const m = /^@([^\s]+)\s*([\s\S]*)$/.exec(text);
  if (!m) {
    const persona = defaultPersonaId(personas, fallbackPersona);
    if (!persona) return { ok: false, error: "Pilih persona dulu." };
    return { ok: true, persona, prompt: text };
  }
  const handle = m[1]!;
  const found = findPersona(personas, handle);
  if (!found) {
    const names = personas.map((p) => `@${p.id}`).join(", ");
    return { ok: false, error: `Persona @${handle} tidak ada. Pilih salah satu: ${names}.` };
  }
  const prompt = m[2]!.trim();
  if (!prompt) return { ok: false, error: `Tulis perintahnya setelah @${found.id}.` };
  return { ok: true, persona: found.id, prompt };
}

// ---------------------------------------------------------------------------
// Planet yang tampil di peta (maks 6) dan "sabuk"

export const MAX_VISIBLE_PLANETS = 6;

/**
 * Pilih persona yang tampil sebagai planet. Persona dengan keputusan tertunda didahulukan, lalu urutan asli.
 * Hasil `visible` tetap dalam urutan asli agar sudut planet stabil; sisanya masuk `belt`.
 */
export function selectVisiblePersonas(
  galaxy: Pick<Galaxy, "personas" | "pendingApprovals">,
  max = MAX_VISIBLE_PLANETS,
): { visible: GalaxyPersona[]; belt: GalaxyPersona[] } {
  const { personas } = galaxy;
  if (personas.length <= max) return { visible: [...personas], belt: [] };
  const pending = new Set(galaxy.pendingApprovals.map((a) => a.personaId));
  const ranked = personas
    .map((p, i) => ({ p, i, score: pending.has(p.id) ? 1 : 0 }))
    .sort((a, b) => b.score - a.score || a.i - b.i);
  const keep = new Set(ranked.slice(0, Math.max(0, max)).map((r) => r.p.id));
  return {
    visible: personas.filter((p) => keep.has(p.id)),
    belt: personas.filter((p) => !keep.has(p.id)),
  };
}

/**
 * Galaksi untuk scene: hanya planet yang tampil; komet milik persona di sabuk (atau persona yang tidak dikenal)
 * tidak digambar. Keputusan tetap semua (beacon emas tidak boleh hilang).
 */
export function sceneGalaxy(galaxy: Galaxy, visible: readonly GalaxyPersona[]): Galaxy {
  const ids = new Set(visible.map((p) => p.id));
  const activeRuns = galaxy.activeRuns.filter((r) => ids.has(r.personaId));
  if (visible.length === galaxy.personas.length && activeRuns.length === galaxy.activeRuns.length) return galaxy;
  return { ...galaxy, personas: [...visible], activeRuns };
}

// ---------------------------------------------------------------------------
// Ringkasan dan label

export function planetSummary(persona: GalaxyPersona, galaxy: Pick<Galaxy, "activeRuns" | "pendingApprovals">): string {
  if (!persona.ok) return "Persona bermasalah — buka Ruang mesin";
  const active = persona.jobs.filter((j) => j.enabled).length;
  const running = galaxy.activeRuns.filter((r) => r.personaId === persona.id).length;
  const waiting = galaxy.pendingApprovals.filter((a) => a.personaId === persona.id).length;
  const parts = [active ? `${active} misi aktif` : "belum ada misi aktif"];
  if (running) parts.push(`${running} berjalan`);
  if (waiting) parts.push(`${waiting} menunggu keputusan`);
  return parts.join(" · ");
}

export const SESSION_LABEL: Readonly<Record<StationSession, string>> = {
  active: "Sudah masuk",
  expired: "Terkunci — perlu masuk ulang",
  error: "Bermasalah",
  unknown: "Belum masuk",
};

export const CLASS_LABEL: Readonly<Record<string, string>> = {
  dosen: "Dosen",
  bisnis: "Bisnis",
  developer: "Developer",
  umum: "Umum",
};

const DAY = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
const MONTH = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

/** Waktu singkat lokal: "Sen 14 Des 08.00". `null` bila tidak valid. */
export function shortTime(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return null;
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${DAY[d.getDay()]} ${d.getDate()} ${MONTH[d.getMonth()]} ${hh}.${mm}`;
}

/** Jadwal misi untuk daftar: "Setiap Senin · berikutnya Sen 14 Des 08.00", "Pemicu: webhook · terakhir …", atau "Manual". */
export function jobSchedule(
  job: Pick<GalaxyJob, "label" | "nextAt" | "enabled" | "trigger" | "lastEventAt">,
): string {
  const base = job.trigger === "event" ? job.label || "Pemicu: webhook" : job.label;
  if (!job.enabled) return `${base} · nonaktif`;
  if (job.trigger === "event") {
    const last = shortTime(job.lastEventAt);
    return last ? `${base} · terakhir ${last}` : base;
  }
  const next = shortTime(job.nextAt);
  return next ? `${base} · berikutnya ${next}` : base;
}

/** "berjalan 3 menit" dari `startedAt`. */
export function elapsedText(startedAt: string, nowMs: number): string {
  const t = Date.parse(startedAt);
  if (!Number.isFinite(t)) return "baru mulai";
  const min = Math.floor(Math.max(0, nowMs - t) / 60_000);
  if (min < 1) return "baru mulai";
  if (min < 60) return `berjalan ${min} menit`;
  return `berjalan ${Math.floor(min / 60)} jam`;
}

// ---------------------------------------------------------------------------
// Log misi ringkas (3 baris terakhir)

/** Status run dalam bahasa layar (glosarium docs/03: kuota → energi, blocked → stasiun terkunci). */
export const RUN_STATUS_TEXT: Readonly<Record<string, string>> = {
  queued: "Antre",
  running: "Berjalan",
  waiting_approval: "Menunggu keputusan",
  succeeded: "Selesai",
  failed: "Gagal",
  timeout: "Terlalu lama",
  interrupted: "Terputus",
  deferred: "Ditunda, energi menipis",
  rejected: "Ditolak",
  expired: "Kedaluwarsa",
  blocked: "Stasiun terkunci",
  canceled: "Dibatalkan",
};

/** Baris dari `GET /api/runs?limit=` yang dipakai log ringkas. */
export interface RecentRun {
  id: number;
  title?: string;
  phase?: string;
  source?: string;
  persona_id: string;
  job_id: string | null;
  prompt: string;
  status: string;
}

export interface LogLine {
  key: string;
  runId: number;
  who: string;
  text: string;
  /** `step` = langkah langsung dari SSE; `run` = ringkasan run terbaru. */
  source: "step" | "run";
  status?: string;
}

function clip(s: string, n: number): string {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > n ? `${one.slice(0, n - 1)}…` : one;
}

/**
 * Tiga baris terakhir log misi: langkah langsung terbaru (SSE) lebih dulu, sisanya diisi run terbaru.
 * Urutan keluaran: terlama → terbaru (baris terakhir = paling baru).
 */
export function missionLogLines(
  steps: Readonly<Record<number, readonly { kind: string; text: string; at: number }[]>>,
  runs: readonly RecentRun[],
  galaxy: Pick<Galaxy, "personas" | "activeRuns"> | null,
  max = 3,
): LogLine[] {
  const name = (pid: string | undefined) =>
    (pid && galaxy?.personas.find((p) => p.id === pid)?.name) || pid || "Claudia";
  const personaOfRun = (id: number) =>
    galaxy?.activeRuns.find((r) => r.id === id)?.personaId ?? runs.find((r) => r.id === id)?.persona_id;
  const jobTitle = (pid: string, jid: string | null) =>
    jid ? galaxy?.personas.find((p) => p.id === pid)?.jobs.find((j) => j.id === jid)?.title : undefined;

  const live = Object.entries(steps)
    .flatMap(([id, list]) => list.map((s, i) => ({ runId: Number(id), i, ...s })))
    .filter((s) => s.text.trim())
    .sort((a, b) => b.at - a.at || b.runId - a.runId || b.i - a.i)
    .slice(0, max)
    .map<LogLine>((s) => ({
      key: `s${s.runId}-${s.i}`,
      runId: s.runId,
      who: name(personaOfRun(s.runId)),
      text: clip(s.text, 120),
      source: "step",
    }));

  const usedRuns = new Set(live.map((l) => l.runId));
  const fill = runs
    .filter((r) => !usedRuns.has(r.id))
    .slice(0, Math.max(0, max - live.length))
    .map<LogLine>((r) => ({
      key: `r${r.id}`,
      runId: r.id,
      who: name(r.persona_id),
      text: `${clip(r.phase === "approved" || r.source === "approval" ? r.title || "Lanjutan setelah izin" : jobTitle(r.persona_id, r.job_id) ?? r.title ?? r.prompt, 80)} — ${RUN_STATUS_TEXT[r.status] ?? r.status}`,
      source: "run",
      status: r.status,
    }));

  // `runs` terbaru lebih dulu (ORDER BY id DESC); tampilkan terlama → terbaru, langkah langsung paling bawah.
  return [...fill.reverse(), ...live.reverse()];
}
