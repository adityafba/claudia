import fs from "node:fs";
import path from "node:path";
import pino, { type Logger } from "pino";
import { paths } from "./paths.js";

let root: Logger | undefined;

/**
 * Logger terstruktur JSON. Ditulis ke ~/claudia/logs/claudia-YYYY-MM-DD.log
 * (rotasi harian sederhana) dan ke stdout bila CLAUDIA_LOG_STDOUT=1.
 */
export function logger(): Logger {
  if (root) return root;
  const level = process.env.CLAUDIA_LOG_LEVEL ?? "info";
  if (process.env.CLAUDIA_LOG_SILENT === "1") {
    root = pino({ level: "silent" });
    return root;
  }
  const dir = paths().logs;
  fs.mkdirSync(dir, { recursive: true });
  const day = new Date().toISOString().slice(0, 10);
  const file = path.join(dir, `claudia-${day}.log`);
  const streams: pino.StreamEntry[] = [{ stream: pino.destination({ dest: file, mkdir: true, sync: false }) }];
  if (process.env.CLAUDIA_LOG_STDOUT === "1") streams.push({ stream: process.stdout });
  root = pino({ level, base: { app: "claudia" } }, pino.multistream(streams));
  return root;
}

export function setLogger(l: Logger): void {
  root = l;
}

/** Hapus file log lebih tua dari N hari. */
export function pruneLogs(days: number, dir = paths().logs): number {
  if (!fs.existsSync(dir)) return 0;
  const cutoff = Date.now() - days * 86_400_000;
  let n = 0;
  for (const f of fs.readdirSync(dir)) {
    const full = path.join(dir, f);
    try {
      const st = fs.statSync(full);
      if (st.isFile() && st.mtimeMs < cutoff) {
        fs.unlinkSync(full);
        n++;
      }
    } catch {
      /* abaikan file yang hilang di tengah jalan */
    }
  }
  return n;
}
