import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const LOCAL_SESSION_FILE = ".local-session";
export const LOCAL_SESSION_MAX_AGE_MS = 30_000;

export type LocalSessionResult = "ok" | "missing" | "expired" | "mismatch" | "unsafe";

/**
 * Tukar token sekali pakai yang ditulis Claudia.app di `$CLAUDIA_HOME/.local-session` (0600, umur ≤ 30 detik).
 * File SELALU dihapus begitu dibaca, cocok atau tidak, sehingga token tidak bisa ditebak berulang.
 * Hanya proses lokal yang bisa menulis file ini; akses jarak jauh (tailscale) tidak punya jalan ke sana.
 */
export function consumeLocalSessionToken(home: string, presented: string, now = Date.now()): LocalSessionResult {
  const file = path.join(home, LOCAL_SESSION_FILE);
  let stat: fs.Stats;
  let content: string;
  try {
    stat = fs.lstatSync(file);
    if (!stat.isFile()) {
      fs.rmSync(file, { force: true, recursive: false });
      return "unsafe";
    }
    content = fs.readFileSync(file, "utf8").trim();
  } catch {
    return "missing";
  } finally {
    fs.rmSync(file, { force: true });
  }
  // File boleh dibaca orang lain di mesin → tolak (aplikasi wajib menulis 0600).
  if ((stat.mode & 0o077) !== 0) return "unsafe";
  if (now - stat.mtimeMs > LOCAL_SESSION_MAX_AGE_MS || stat.mtimeMs - now > 5_000) return "expired";
  if (content.length < 32 || presented.length !== content.length) return "mismatch";
  return crypto.timingSafeEqual(Buffer.from(content), Buffer.from(presented)) ? "ok" : "mismatch";
}
