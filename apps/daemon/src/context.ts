import fs from "node:fs";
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
}
