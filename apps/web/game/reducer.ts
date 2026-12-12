/**
 * Reducer murni untuk event SSE `GET /api/events` (lihat `docs/02-api.md`).
 * Tanpa React dan tanpa efek samping: dipakai oleh store, tes, dan kelak tampilan daftar.
 */
import type { ActiveRun, Galaxy, StationSession } from "./types";

export type StepKind = "teks" | "tool" | "hasil" | "error" | "sistem";

/** Event dari daemon. Bentuk `data` mengikuti tabel event di `docs/02-api.md`. */
export type GalaxyEvent =
  | { type: "run.started"; data: { id: number; personaId: string; jobId?: string | null; stationIds?: string[]; source?: string; phase?: ActiveRun["phase"]; title?: string } }
  | { type: "run.step"; data: { id: number; kind: StepKind | string; text: string } }
  | { type: "run.finished"; data: { id: number; status: string; personaId: string } }
  | { type: "approval.created"; data: { id: number; personaId: string; action: string; expiresAt: string } }
  | { type: "approval.decided"; data: { id: number; status: string } }
  | { type: "profile.session"; data: { id: string; status: string } }
  | { type: "worker.paused"; data: { reason?: string } }
  | { type: "worker.resumed"; data: { reason?: string } }
  | { type: "heartbeat"; data: { now?: string } };

export type GalaxyEventType = GalaxyEvent["type"];

export const GALAXY_EVENT_TYPES: readonly GalaxyEventType[] = [
  "run.started",
  "run.step",
  "run.finished",
  "approval.created",
  "approval.decided",
  "profile.session",
  "worker.paused",
  "worker.resumed",
  "heartbeat",
];

export interface ApplyContext {
  /** Waktu event diterima (ISO); dipakai sebagai `startedAt`/`createdAt`. */
  now?: string;
  /**
   * Job milik run yang sudah tidak ada di `activeRuns` (mis. run yang menunggu keputusan lalu selesai).
   * Store mengingatnya dari `run.started`.
   */
  jobIdForRun?: (runId: number) => string | null | undefined;
  titleForRun?: (runId: number) => string | undefined;
}

const SESSIONS: readonly StationSession[] = ["active", "expired", "error", "unknown"];

/** Teks jeda bawaan bila daemon tidak mengirim alasan. */
export const DEFAULT_PAUSE_REASON = "Dijeda oleh pemilik.";

/**
 * Terapkan satu event ke snapshot galaksi. Mengembalikan objek baru bila ada perubahan,
 * atau `galaxy` yang sama bila event tidak mengubah snapshot. `null` tetap `null`.
 */
export function applyEvent(galaxy: Galaxy | null, event: GalaxyEvent, ctx: ApplyContext = {}): Galaxy | null {
  if (!galaxy) return galaxy;
  const now = ctx.now ?? new Date().toISOString();

  switch (event.type) {
    case "run.started": {
      const d = event.data;
      const jobId = d.jobId ?? null;
      const job = jobId ? findJob(galaxy, d.personaId, jobId) : undefined;
      const run: ActiveRun = {
        id: d.id,
        personaId: d.personaId,
        jobId,
        agent: null,
        stationIds: d.stationIds ?? [],
        startedAt: now,
        phase: d.phase ?? (d.source === "approval" ? "approved" : "normal"),
        ...(d.title ? { title: d.title } : {}),
        medianDurationMs: job?.medianDurationMs ?? null,
      };
      const personas =
        d.source === "event" && jobId && job
          ? galaxy.personas.map((p) =>
              p.id !== d.personaId
                ? p
                : { ...p, jobs: p.jobs.map((j) => (j.id === jobId ? { ...j, lastEventAt: now } : j)) },
            )
          : galaxy.personas;
      return { ...galaxy, personas, activeRuns: [...galaxy.activeRuns.filter((r) => r.id !== d.id), run] };
    }

    case "run.finished": {
      const d = event.data;
      const active = galaxy.activeRuns.find((r) => r.id === d.id);
      const jobId = active?.jobId ?? ctx.jobIdForRun?.(d.id) ?? null;
      const activeRuns = active ? galaxy.activeRuns.filter((r) => r.id !== d.id) : galaxy.activeRuns;
      if (!active && !jobId) return galaxy;
      const personas = jobId
        ? galaxy.personas.map((p) =>
            p.id !== d.personaId
              ? p
              : { ...p, jobs: p.jobs.map((j) => (j.id === jobId ? { ...j, lastStatus: d.status } : j)) },
          )
        : galaxy.personas;
      return { ...galaxy, activeRuns, personas };
    }

    case "approval.created": {
      const d = event.data;
      const approval = { id: d.id, personaId: d.personaId, action: d.action, expiresAt: d.expiresAt, createdAt: now };
      return {
        ...galaxy,
        pendingApprovals: [...galaxy.pendingApprovals.filter((a) => a.id !== d.id), approval],
      };
    }

    case "approval.decided": {
      if (!galaxy.pendingApprovals.some((a) => a.id === event.data.id)) return galaxy;
      return { ...galaxy, pendingApprovals: galaxy.pendingApprovals.filter((a) => a.id !== event.data.id) };
    }

    case "profile.session": {
      const { id, status } = event.data;
      const session: StationSession = (SESSIONS as readonly string[]).includes(status)
        ? (status as StationSession)
        : "unknown";
      let changed = false;
      const personas = galaxy.personas.map((p) => {
        if (!p.stations.some((s) => s.id === id && s.session !== session)) return p;
        changed = true;
        return { ...p, stations: p.stations.map((s) => (s.id === id ? { ...s, session } : s)) };
      });
      return changed ? { ...galaxy, personas } : galaxy;
    }

    case "worker.paused":
      return { ...galaxy, paused: event.data.reason?.trim() || DEFAULT_PAUSE_REASON };

    case "worker.resumed":
      return galaxy.paused === null ? galaxy : { ...galaxy, paused: null };

    case "run.step":
    case "heartbeat":
      return galaxy;
  }
}

function findJob(galaxy: Galaxy, personaId: string, jobId: string) {
  return galaxy.personas.find((p) => p.id === personaId)?.jobs.find((j) => j.id === jobId);
}

// ---------------------------------------------------------------------------
// Transmisi: kalimat pendek berbahasa Indonesia untuk pemilik (glosarium di docs/03-desain-rasi.md).

export type TransmissionKind = "info" | "ok" | "warn" | "bad" | "decision";

export interface TransmissionDraft {
  text: string;
  kind: TransmissionKind;
}

/** Status akhir run → kalimat transmisi. `waiting_approval` sengaja tidak ada: `approval.created` sudah mengabarkannya. */
const RUN_FINISHED: Record<string, { verb: string; kind: TransmissionKind }> = {
  succeeded: { verb: "Misi selesai", kind: "ok" },
  failed: { verb: "Misi gagal", kind: "bad" },
  timeout: { verb: "Misi terlalu lama, akan dicoba lagi", kind: "warn" },
  interrupted: { verb: "Misi terputus, akan dicoba lagi", kind: "warn" },
  deferred: { verb: "Misi ditunda, energi menipis", kind: "warn" },
  blocked: { verb: "Stasiun terkunci, misi menunggu", kind: "warn" },
  rejected: { verb: "Misi dihentikan, keputusan ditolak", kind: "info" },
  expired: { verb: "Keputusan kedaluwarsa, misi berhenti", kind: "warn" },
  canceled: { verb: "Misi dibatalkan", kind: "info" },
};

/**
 * Kalimat transmisi untuk satu event, dihitung dari snapshot SEBELUM event diterapkan
 * (agar nama misi dari run yang baru selesai masih bisa ditemukan). `null` = tidak perlu transmisi.
 */
export function describeEvent(galaxy: Galaxy | null, event: GalaxyEvent, ctx: ApplyContext = {}): TransmissionDraft | null {
  switch (event.type) {
    case "run.started": {
      const d = event.data;
      if (d.source !== "event") return null;
      const jobTitle = galaxy && d.jobId ? findJob(galaxy, d.personaId, d.jobId)?.title : undefined;
      return { text: `Kejadian masuk: ${jobTitle || d.jobId || personaName(galaxy, d.personaId)}`, kind: "info" };
    }
    case "run.finished": {
      const d = event.data;
      const entry = RUN_FINISHED[d.status];
      if (!entry) return null;
      const jobId = galaxy?.activeRuns.find((r) => r.id === d.id)?.jobId ?? ctx.jobIdForRun?.(d.id) ?? null;
      const active = galaxy?.activeRuns.find((r) => r.id === d.id);
      const title = active?.title ?? ctx.titleForRun?.(d.id);
      const jobTitle = title?.startsWith("Lanjutan setelah izin") ? title : galaxy && jobId ? findJob(galaxy, d.personaId, jobId)?.title : undefined;
      const who = personaName(galaxy, d.personaId);
      return { text: `${entry.verb} — ${jobTitle ? `${who}: ${jobTitle}` : who}`, kind: entry.kind };
    }
    case "approval.created":
      return { text: `Keputusan baru: ${event.data.action}`, kind: "decision" };
    case "profile.session": {
      const { id, status } = event.data;
      if (status !== "expired" && status !== "error") return null;
      const label = stationLabel(galaxy, id);
      return status === "expired"
        ? { text: `Stasiun ${label} terkunci — perlu masuk ulang`, kind: "warn" }
        : { text: `Stasiun ${label} bermasalah`, kind: "bad" };
    }
    case "worker.paused":
      return { text: `Semua misi dijeda. ${event.data.reason?.trim() || DEFAULT_PAUSE_REASON}`, kind: "warn" };
    case "worker.resumed":
      return { text: "Misi berjalan lagi", kind: "ok" };
    default:
      return null;
  }
}

function personaName(galaxy: Galaxy | null, personaId: string): string {
  return galaxy?.personas.find((p) => p.id === personaId)?.name ?? personaId;
}

function stationLabel(galaxy: Galaxy | null, stationId: string): string {
  for (const p of galaxy?.personas ?? []) {
    const s = p.stations.find((x) => x.id === stationId);
    if (s) return s.label;
  }
  return stationId;
}
