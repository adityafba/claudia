export const RUN_STATUSES = [
  "queued",
  "running",
  "waiting_approval",
  "succeeded",
  "failed",
  "timeout",
  "interrupted",
  "deferred",
  "rejected",
  "expired",
  "blocked",
  "canceled",
] as const;

export type RunStatus = (typeof RUN_STATUSES)[number];

/** Status akhir: run tidak akan bergerak lagi. */
export const TERMINAL: ReadonlySet<RunStatus> = new Set(["succeeded", "failed", "rejected", "expired", "canceled"]);

/** Status yang dianggap "gagal sementara" dan bisa diulang. */
export const RETRYABLE: ReadonlySet<RunStatus> = new Set(["timeout", "interrupted", "deferred"]);

const T: Record<RunStatus, RunStatus[]> = {
  queued: ["running", "canceled", "blocked"],
  running: ["succeeded", "failed", "timeout", "interrupted", "deferred", "waiting_approval", "canceled", "blocked"],
  waiting_approval: ["succeeded", "rejected", "expired", "canceled"],
  timeout: ["queued", "failed"],
  interrupted: ["queued", "failed"],
  deferred: ["queued", "failed", "canceled"],
  blocked: ["queued", "canceled", "failed"],
  failed: [],
  succeeded: [],
  rejected: [],
  expired: [],
  canceled: [],
};

export function canTransition(from: RunStatus, to: RunStatus): boolean {
  return T[from].includes(to);
}

export class InvalidTransition extends Error {
  constructor(from: RunStatus, to: RunStatus) {
    super(`Perpindahan status run tidak sah: ${from} → ${to}`);
  }
}

export function assertTransition(from: RunStatus, to: RunStatus): void {
  if (!canTransition(from, to)) throw new InvalidTransition(from, to);
}

export const STATUS_LABEL: Record<RunStatus, string> = {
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
  blocked: "Terblokir (login)",
  canceled: "Dibatalkan",
};
