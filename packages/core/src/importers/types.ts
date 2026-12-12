export const IMPORT_SOURCES = ["hermes", "openclaw", "claude-agents"] as const;
export type ImportSource = (typeof IMPORT_SOURCES)[number];

export interface ImportAgent {
  id: string;
  name: string;
  description: string;
  instructions: string;
}

export interface ImportJob {
  id: string;
  title: string;
  /** Jadwal asli dari aplikasi sumber (cron, interval, atau teks); dipetakan saat planImport. */
  schedule?: string;
  prompt: string;
}

/** Bentuk netral hasil baca satu aplikasi sumber. Semua teks sudah lewat redactSecrets(). */
export interface ImportBundle {
  source: ImportSource;
  displayName: string;
  /** folder sumber yang dibaca (hanya untuk ditampilkan) */
  root: string;
  soul?: string;
  userProfile?: string;
  agents: ImportAgent[];
  jobs: ImportJob[];
  skills: { name: string; path: string }[];
  notes: string[];
}

export interface SourceInfo {
  source: ImportSource;
  displayName: string;
  root: string;
  found: boolean;
  counts: { soul: boolean; profile: boolean; agents: number; jobs: number; skills: number };
}

export interface ImportOptions {
  /** folder rumah yang dipindai (bawaan: CLAUDIA_IMPORT_HOME atau os.homedir()) */
  home?: string;
}

export const LIMITS = {
  soulBytes: 20 * 1024,
  agentBytes: 20 * 1024,
  profileBytes: 20 * 1024,
  jobPromptBytes: 8 * 1024,
  maxJobs: 30,
  maxAgents: 50,
  /** berkas lebih besar dari ini tidak dibaca sama sekali */
  maxFileBytes: 2 * 1024 * 1024,
} as const;
