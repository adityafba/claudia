/**
 * Fungsi murni untuk Log misi & Laporan misi (L8: `/log` dan `/log/[id]`).
 * Format durasi & energi (Bahasa Indonesia), matematika jendela penggeser waktu 7 hari,
 * pengelompokan aktivitas per jam, dan penggabungan langkah SSE tanpa duplikasi.
 */
import type {
  HourActivityBucket,
  RunListItemDto,
  RunStepDto,
  ScrubberWindow,
  ScrubberWindowHours,
  StatusTone,
} from "./types";

export const HOUR_MS = 3_600_000;
export const SCRUBBER_DAYS = 7;
export const SCRUBBER_HOURS = SCRUBBER_DAYS * 24; // 168 jam

/** Cadangan label status Bahasa Indonesia (selaras dengan `STATUS_LABEL` daemon). */
export const FALLBACK_STATUS_LABELS: Readonly<Record<string, string>> = {
  queued: "Antre",
  running: "Berjalan",
  waiting_approval: "Menunggu izin",
  succeeded: "Selesai",
  failed: "Gagal",
  timeout: "Waktu habis",
  interrupted: "Terputus",
  deferred: "Ditunda (kuota)",
  rejected: "Ditolak",
  expired: "Kedaluwarsa",
  blocked: "Stasiun terkunci",
  canceled: "Dibatalkan",
};

export const STATUS_FILTER_OPTIONS: readonly { value: string; label: string }[] = [
  { value: "", label: "Semua status" },
  { value: "running", label: "Berjalan" },
  { value: "queued", label: "Antre" },
  { value: "waiting_approval", label: "Menunggu izin" },
  { value: "succeeded", label: "Selesai" },
  { value: "failed", label: "Gagal" },
  { value: "timeout", label: "Waktu habis" },
  { value: "interrupted", label: "Terputus" },
  { value: "deferred", label: "Ditunda (kuota)" },
  { value: "blocked", label: "Stasiun terkunci" },
  { value: "rejected", label: "Ditolak" },
  { value: "expired", label: "Kedaluwarsa" },
  { value: "canceled", label: "Dibatalkan" },
];

const TERMINAL_STATUSES = new Set(["succeeded", "failed", "rejected", "expired", "canceled"]);
const CANCELLABLE_STATUSES = new Set(["queued", "running", "deferred", "blocked"]);
const LIVE_STATUSES = new Set(["queued", "running", "waiting_approval"]);

export function isTerminalStatus(status: string): boolean {
  return TERMINAL_STATUSES.has(status);
}

export function isLiveStatus(status: string): boolean {
  return LIVE_STATUSES.has(status);
}

export function isCancellableStatus(status: string): boolean {
  return CANCELLABLE_STATUSES.has(status);
}

/**
 * Ambil label status dalam Bahasa Indonesia — selalu utamakan `status_label` dari daemon.
 */
export function resolveStatusLabel(status: string, statusLabel?: string | null): string {
  if (statusLabel && statusLabel.trim()) return statusLabel.trim();
  return FALLBACK_STATUS_LABELS[status] ?? status;
}

/**
 * Nada warna status sesuai token desain.
 * Emas (`attention`) hanya untuk `waiting_approval` yang membutuhkan keputusan pemilik.
 */
export function statusTone(status: string): StatusTone {
  switch (status) {
    case "succeeded":
      return "ok";
    case "running":
      return "info";
    case "waiting_approval":
      return "attention";
    case "deferred":
    case "timeout":
    case "interrupted":
    case "blocked":
      return "warn";
    case "failed":
    case "rejected":
    case "expired":
      return "bad";
    default:
      return "muted";
  }
}

export function approvalStatusLabel(status: string): string {
  switch (status) {
    case "pending":
      return "Menunggu keputusanmu";
    case "approved":
      return "Disetujui";
    case "rejected":
      return "Ditolak";
    case "expired":
      return "Kedaluwarsa";
    default:
      return status;
  }
}

export function approvalStatusTone(status: string): StatusTone {
  switch (status) {
    case "pending":
      return "attention";
    case "approved":
      return "ok";
    case "rejected":
    case "expired":
      return "bad";
    default:
      return "muted";
  }
}

/**
 * Format durasi run dalam Bahasa Indonesia.
 * Bila `finishedAt` null dan `nowMs` diberikan (run sedang berjalan), hitung sampai `nowMs`.
 */
export function formatDurationId(
  startedAt: string | null | undefined,
  finishedAt: string | null | undefined,
  nowMs?: number,
): string {
  if (!startedAt) return "—";
  const start = Date.parse(startedAt);
  if (!Number.isFinite(start)) return "—";

  const end = finishedAt ? Date.parse(finishedAt) : nowMs;
  if (end === undefined || !Number.isFinite(end)) return "—";

  const diffMs = Math.max(0, end - start);
  if (diffMs < 1000) return "< 1 dtk";

  const totalSec = Math.floor(diffMs / 1000);
  if (totalSec < 60) return `${totalSec} dtk`;

  const totalMin = Math.floor(totalSec / 60);
  const remSec = totalSec % 60;
  if (totalMin < 60) {
    return remSec > 0 ? `${totalMin} mnt ${remSec} dtk` : `${totalMin} mnt`;
  }

  const hours = Math.floor(totalMin / 60);
  const remMin = totalMin % 60;
  return remMin > 0 ? `${hours} jam ${remMin} mnt` : `${hours} jam`;
}

/**
 * Format energi terpakai (`tokens_in + tokens_out`) dalam Bahasa Indonesia ramah awam:
 * mis. `"±12 rb token"`, `"±1,5 rb token"`, `"±450 token"`, `"±1,2 jt token"`, atau `"—"` bila 0.
 */
export function formatEnergyTokensId(tokensIn: number | null | undefined, tokensOut: number | null | undefined): string {
  const a = typeof tokensIn === "number" && Number.isFinite(tokensIn) && tokensIn > 0 ? tokensIn : 0;
  const b = typeof tokensOut === "number" && Number.isFinite(tokensOut) && tokensOut > 0 ? tokensOut : 0;
  const total = Math.round(a + b);
  if (total <= 0) return "—";

  if (total < 1_000) {
    return `±${total} token`;
  }
  if (total < 10_000) {
    const k = (total / 1_000).toFixed(1).replace(/\.0$/, "").replace(".", ",");
    return `±${k} rb token`;
  }
  if (total < 1_000_000) {
    const k = Math.round(total / 1_000);
    return `±${k} rb token`;
  }
  const m = (total / 1_000_000).toFixed(1).replace(/\.0$/, "").replace(".", ",");
  return `±${m} jt token`;
}

/** Ubah slug id misi menjadi judul rapi bila judul asli tidak tersedia. */
export function humanizeJobId(jobId: string): string {
  const words = jobId.split(/[-_]+/).filter(Boolean);
  if (words.length === 0) return jobId;
  return words
    .map((w, idx) => (idx === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w))
    .join(" ");
}

/** Ringkas perintah atau nama misi untuk baris tabel Log misi. */
export function shortMissionSummary(
  run: Pick<RunListItemDto, "job_id" | "prompt" | "source" | "title"> & { phase?: string },
  resolvedJobTitle?: string | null,
  maxLen = 76,
): { title: string; excerpt: string | null } {
  const firstLine = (run.prompt ?? "").replace(/\s+/g, " ").trim();
  const truncate = (s: string, lim: number) => (s.length > lim ? `${s.slice(0, lim - 1).trimEnd()}…` : s);

  if (run.phase === "approved" || run.source === "approval") {
    return { title: truncate(run.title?.trim() || "Lanjutan setelah izin", maxLen), excerpt: null };
  }

  if (run.job_id) {
    const title = resolvedJobTitle?.trim() || humanizeJobId(run.job_id);
    return {
      title,
      excerpt: firstLine ? truncate(firstLine, maxLen) : null,
    };
  }
  if (firstLine) {
    return { title: truncate(firstLine, maxLen), excerpt: null };
  }
  return { title: sourceLabelId(run.source), excerpt: null };
}

export function sourceLabelId(source: string): string {
  switch (source) {
    case "schedule":
      return "Terjadwal";
    case "manual":
      return "Manual";
    case "web":
      return "Konsol";
    case "chat":
      return "Pesan chat";
    case "approval":
      return "Setelah keputusan";
    case "catchup":
      return "Susulan";
    case "event":
      return "Pemicu otomatis";
    default:
      return "Sistem";
  }
}

export function phaseBadgeLabel(phase: string): string | null {
  if (phase === "dry") return "Uji coba";
  if (phase === "approved") return "Setelah izin";
  return null;
}

export function formatStepKindLabel(kind: string): string {
  switch (kind) {
    case "teks":
      return "Catatan kru";
    case "tool":
      return "Alat";
    case "hasil":
      return "Hasil alat";
    case "error":
      return "Kendala";
    case "sistem":
      return "Sistem";
    default:
      return kind;
  }
}

const OUTCOME_LABEL_ID: Record<string, string> = {
  success: "berhasil",
  error: "gagal",
  timeout: "waktu habis",
  rate_limited: "kuota habis",
  auth_required: "perlu login ulang",
  spawn_failed: "Claude tidak bisa dijalankan",
  aborted: "dibatalkan",
};

/** Langkah "sistem" dari runner berisi kata mentah (`start`, `end: success`); tampilkan dalam Bahasa Indonesia. */
export function formatStepText(kind: string, text: string): string {
  if (kind !== "sistem") return text;
  if (text === "start") return "Misi dimulai";
  const m = /^end(?:: ([a-z_]+))?(?: — ([\s\S]*))?$/.exec(text);
  if (!m) return text;
  const outcome = m[1] ? (OUTCOME_LABEL_ID[m[1]] ?? m[1]) : null;
  return `Misi berakhir${outcome ? `: ${outcome}` : ""}${m[2] ? ` — ${m[2]}` : ""}`;
}

/** Selaraskan waktu jangkar ke batas jam atas agar kisi 168 jam rapi. */
export function alignAnchorToHourEnd(nowMs: number): number {
  if (!Number.isFinite(nowMs)) return 0;
  return Math.ceil(nowMs / HOUR_MS) * HOUR_MS;
}

/** Posisi maksimum slider (dalam jam dari 7 hari lalu) untuk lebar jendela tertentu. */
export function maxScrubberPosition(windowHours: ScrubberWindowHours, totalHours = SCRUBBER_HOURS): number {
  return Math.max(0, totalHours - windowHours);
}

/**
 * Hitung rentang ISO `{ since, until }` dari posisi penggeser waktu.
 * `position = 0` adalah jendela paling lama (7 hari lalu);
 * `position = totalHours - windowHours` adalah jendela terbaru (berakhir di `anchorMs`).
 */
export function computeScrubberWindow(
  anchorMs: number,
  position: number,
  windowHours: ScrubberWindowHours,
  totalHours = SCRUBBER_HOURS,
): ScrubberWindow {
  const maxPos = maxScrubberPosition(windowHours, totalHours);
  const clamped = Number.isFinite(position) ? Math.min(Math.max(Math.round(position), 0), maxPos) : maxPos;
  const timelineStartMs = anchorMs - totalHours * HOUR_MS;
  const startMs = timelineStartMs + clamped * HOUR_MS;
  const endMs = startMs + windowHours * HOUR_MS;
  return {
    startMs,
    endMs,
    since: new Date(startMs).toISOString(),
    until: new Date(endMs).toISOString(),
  };
}

/**
 * Kelompokkan run dalam rentang `totalHours` (bawaan 168 jam = 7 hari) ke bar aktivitas per jam.
 * Indeks 0 = jam tertua, indeks `totalHours - 1` = jam terbaru.
 */
export function bucketRunsByHour(
  runs: readonly Pick<RunListItemDto, "created_at" | "status">[],
  anchorMs: number,
  totalHours = SCRUBBER_HOURS,
): HourActivityBucket[] {
  const timelineStartMs = anchorMs - totalHours * HOUR_MS;
  const buckets: HourActivityBucket[] = Array.from({ length: totalHours }, (_, i) => ({
    index: i,
    startMs: timelineStartMs + i * HOUR_MS,
    endMs: timelineStartMs + (i + 1) * HOUR_MS,
    total: 0,
    failed: 0,
    attention: 0,
  }));

  for (const run of runs) {
    const t = Date.parse(run.created_at);
    if (!Number.isFinite(t)) continue;
    const offset = t - timelineStartMs;
    if (offset < 0 || offset >= totalHours * HOUR_MS) continue;
    const idx = Math.min(totalHours - 1, Math.floor(offset / HOUR_MS));
    const b = buckets[idx]!;
    b.total += 1;
    if (run.status === "failed" || run.status === "rejected" || run.status === "expired") {
      b.failed += 1;
    } else if (run.status === "waiting_approval") {
      b.attention += 1;
    }
  }

  return buckets;
}

/** Format rentang jendela waktu ke label Bahasa Indonesia yang ringkas dan jelas. */
export function formatWindowLabelId(startMs: number, endMs: number, timeZone?: string): string {
  const startDate = new Date(startMs);
  const endDate = new Date(endMs);
  const tzOpt = timeZone ? { timeZone } : {};

  const dayFmt = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", ...tzOpt });
  const timeFmt = new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit", hour12: false, ...tzOpt });

  const startDay = dayFmt.format(startDate);
  const endDay = dayFmt.format(endDate);
  const startTime = timeFmt.format(startDate);
  const endTime = timeFmt.format(endDate);

  if (startDay === endDay) {
    return `${startDay}, ${startTime} – ${endTime}`;
  }
  return `${startDay} ${startTime} – ${endDay} ${endTime}`;
}

/**
 * Gabungkan langkah awal (dari `GET /runs/:id`) dengan langkah siaran ulang + baru dari SSE
 * (`/runs/:id/stream`, yang memulai pembacaan log dari offset 0) tanpa menduplikasi langkah awal.
 */
export function mergeRunSteps(initial: readonly RunStepDto[], streamed: readonly RunStepDto[]): RunStepDto[] {
  if (streamed.length === 0) return [...initial];
  if (initial.length === 0) return [...streamed];

  // Cek apakah `streamed` dimulai dari awal log yang sama dengan `initial`.
  const overlap = Math.min(initial.length, streamed.length);
  let prefixMatches = true;
  for (let i = 0; i < overlap; i++) {
    if (initial[i]!.kind !== streamed[i]!.kind || initial[i]!.text !== streamed[i]!.text) {
      prefixMatches = false;
      break;
    }
  }
  if (prefixMatches) {
    return streamed.length >= initial.length ? [...streamed] : [...initial];
  }

  // Fallback bila hanya sebagian ujung yang bertumpuk.
  for (let shift = Math.min(initial.length, streamed.length); shift > 0; shift--) {
    let ok = true;
    for (let i = 0; i < shift; i++) {
      const a = initial[initial.length - shift + i]!;
      const b = streamed[i]!;
      if (a.kind !== b.kind || a.text !== b.text) {
        ok = false;
        break;
      }
    }
    if (ok) {
      return [...initial, ...streamed.slice(shift)];
    }
  }

  return [...initial, ...streamed];
}
