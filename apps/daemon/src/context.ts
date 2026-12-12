import type { PrereqRouteDeps } from "./routes/prereqs.js";
import fs from "node:fs";
import type { UpdateRouteDeps } from "./routes/update.js";
import type { SessionRouteDeps } from "./routes/sessions.js";
import type { SpeechRouteDeps } from "./routes/speech.js";
import type { OrcaRouteDeps } from "./routes/orca.js";
import type { InboxRouteDeps } from "./routes/inbox.js";
import { loadConfig, paths, type Config, type DB, type Worker, type Scheduler } from "@claudia/core";

/** Konfigurasi dibaca ulang otomatis bila file berubah (tanpa restart daemon). */
export function liveConfig(initial: Config): () => Config {
  let cached = initial;
  let mtime = 0;
  return () => {
    try {
      const st = fs.statSync(paths().config);
      if (st.mtimeMs !== mtime) {
        cached = loadConfig();
        mtime = st.mtimeMs;
      }
    } catch {
      /* pakai yang terakhir valid */
    }
    return cached;
  };
}

export interface Ctx {
  db: DB;
  config: () => Config;
  worker: Worker;
  scheduler: Scheduler;
  startedAt: Date;
  version: string;
  /** commit pendek kode yang berjalan (untuk /api/health dan verifikasi pembaruan) */
  commit?: string;
  /** sinkronkan kanal chat sekarang, tanpa menunggu putaran 15 detik (diisi main.ts) */
  syncChannels?: () => Promise<void>;
  /** hanya untuk pengujian */
  updateDeps?: UpdateRouteDeps;
  sessionDeps?: SessionRouteDeps;
  prereqDeps?: PrereqRouteDeps;
  speechDeps?: SpeechRouteDeps;
  orcaDeps?: OrcaRouteDeps;
  inboxDeps?: InboxRouteDeps;
}
