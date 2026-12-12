/**
 * Tipe data untuk respons `GET /api/galaxy` (lihat `docs/02-api.md`).
 * Dipakai oleh modul pemetaan layout murni, scene 3D, store, dan tampilan daftar.
 */

export type StationSession = "active" | "expired" | "error" | "unknown";

export type RunPhase = "normal" | "approved" | "dry";

export type JobTrigger = "schedule" | "manual" | "event";

/** Kunci warna kelas persona pada `docs/design-tokens.json` (`color.class`). */
export type ClassColorKey = "dosen" | "bisnis" | "developer" | "umum";

export interface GalaxyOwner {
  name: string;
}

export interface Energy {
  runs24h: number;
  tokens24h: number;
  limitedAt: string | null;
  /** Perkiraan sisa energi dalam rentang 0..1 (lihat `docs/05-galaksi-teknis.md`). */
  level: number;
}

export interface GalaxyAgent {
  id: string;
  name: string;
}

export interface GalaxyJob {
  id: string;
  title: string;
  enabled: boolean;
  trigger?: JobTrigger;
  cron?: string | null;
  label: string;
  nextAt?: string | null;
  prevAt?: string | null;
  lastStatus?: string | null;
  /** Waktu kejadian webhook terakhir yang diterima pada sesi ini (ISO). */
  lastEventAt?: string | null;
  /** Opsional: median durasi run (ms) untuk perhitungan kemajuan komet. */
  medianDurationMs?: number | null;
}

export interface GalaxyStation {
  id: string;
  label: string;
  session: StationSession;
}

export interface GalaxyPersona {
  id: string;
  name: string;
  rolePack: string;
  ok: boolean;
  error?: string;
  agents: GalaxyAgent[];
  jobs: GalaxyJob[];
  stations: GalaxyStation[];
  knowledgeCount: number;
}

export interface ActiveRun {
  id: number;
  title?: string;
  personaId: string;
  jobId?: string | null;
  agent?: string | null;
  stationIds: string[];
  startedAt: string;
  phase: RunPhase;
  /** Opsional: median durasi job (ms) jika dikirim daemon. */
  medianDurationMs?: number | null;
}

export interface PendingApproval {
  id: number;
  personaId: string;
  action: string;
  expiresAt: string;
  /** Opsional: waktu pembuatan approval (ISO) untuk animasi perjalanan beacon. */
  createdAt?: string | null;
}

export interface Galaxy {
  now: string;
  owner: GalaxyOwner;
  energy: Energy;
  paused: string | null;
  personas: GalaxyPersona[];
  activeRuns: ActiveRun[];
  pendingApprovals: PendingApproval[];
}
