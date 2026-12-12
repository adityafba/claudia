/** Tipe respons API daemon yang dipakai layar Pengaturan mudah (`/pengaturan`). */

export interface SettingsDto {
  owner: { name: string; defaultPersona?: string };
  timezone: string;
  concurrency: number;
  energyBudget24h: number;
  runs: { defaultTimeoutSec: number; approvalTtlHours: number };
  channels: {
    telegram: { enabled: boolean; allowlist: string[] };
    whatsapp: { enabled: boolean; allowlist: string[] };
  };
  telegramTokenSet: boolean;
  pinSet: boolean;
  secretStore: string;
  personas: string[];
  accounts: { autoSwitch: boolean };
  /** Fase U: putaran harian di HP (bisa tidak ada pada daemon lama) */
  daily?: DailyDto;
}

export interface DailyDto {
  reminderHours: number;
  morningBrief: { enabled: boolean; time: string };
  photos: "tanya" | "arsip" | "mati";
  webUrl: string;
}

export interface WhatsAppDto {
  status: "mati" | "menunggu-scan" | "tersambung" | "galat";
  message: string;
  qrDataUrl?: string;
  expiresAt?: string;
  paired: boolean;
}

export interface ClaudeAccountDto {
  id: string;
  label: string;
  email: string | null;
  order: number;
  active: boolean;
  running: boolean;
  paused: boolean;
  cooldown_until: string | null;
  signed_out_at: string | null;
  last_ok_at: string | null;
}

export interface AccountsDto {
  autoSwitch: boolean;
  activeId: string | null;
  accounts: ClaudeAccountDto[];
}

export interface HookDeliveryDto {
  id: number;
  received_at: string;
  status: string;
  run_id: number | null;
}

export interface HookDto {
  persona: string;
  job: string;
  title: string;
  url: string;
  enabled: boolean;
  created_at: string;
  rotated_at: string | null;
  deliveries: HookDeliveryDto[];
}

export interface DaemonJobDto {
  persona_id: string;
  persona_name?: string;
  id: string;
  title?: string;
  kind: string;
  enabled: number;
}

export interface UpdateStatusDto {
  state: {
    state: "idle" | "checking" | "applying" | "failed" | "done";
    message: string;
    at: string;
    action?: "update" | "rollback";
  };
  current: { version: string; commit: string };
  channel: "stable" | "main";
  autoCheck: boolean;
  autoInstall: boolean;
  source: { configured: boolean; url: string | null; hint?: string };
  lastCheckedAt: string | null;
  available: boolean;
  latest: { version: string; commit: string; ref: string } | null;
  notes: string[];
  checkError: string | null;
  busy: { running: number; waitingApproval: number };
  canRollback: boolean;
  previous: { version: string; commit: string } | null;
}

export interface ImportSourceDto {
  source: string;
  displayName: string;
  root: string;
  found: boolean;
  counts: {
    soul: boolean;
    profile: boolean;
    agents: number;
    jobs: number;
    skills: number;
  };
}

export interface RemoteStatusDto {
  orcaAvailable: boolean;
  computerUseEnabled: boolean;
  checks: { id: string; title: string; status: "ok" | "warn" | "fail" | "skip"; detail: string; fix?: string }[];
}
