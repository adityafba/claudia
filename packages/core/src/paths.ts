import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * Semua lokasi data Claudia diturunkan dari satu akar (CLAUDIA_HOME, default ~/claudia).
 * Kode aplikasi sendiri ada di ~/claudia/app dan tidak pernah dicampur dengan data.
 */
export function claudiaHome(): string {
  const env = process.env.CLAUDIA_HOME;
  if (env && env.trim()) return path.resolve(env);
  return path.join(os.homedir(), "claudia");
}

export interface Paths {
  home: string;
  config: string;
  db: string;
  shared: string;
  sharedKnowledge: string;
  personas: string;
  browserProfiles: string;
  addons: string;
  runs: string;
  logs: string;
  backups: string;
  interviews: string;
  /** folder akun Claude terkelola: <id>/home = CLAUDE_CONFIG_DIR akun itu */
  claudeAccounts: string;
  secretsFallback: string;
  /** salinan berkas aturan persona yang berubah di luar Claudia (lihat persona/guard.ts) */
  quarantine: string;
  /** sesi WhatsApp (Baileys); setara kunci akun, hanya pemilik yang boleh membukanya */
  whatsappAuth: string;
}

export function paths(home = claudiaHome()): Paths {
  return {
    home,
    config: path.join(home, "config.json"),
    db: path.join(home, "claudia.db"),
    shared: path.join(home, "shared"),
    sharedKnowledge: path.join(home, "shared", "knowledge"),
    personas: path.join(home, "personas"),
    browserProfiles: path.join(home, "browser-profiles"),
    addons: path.join(home, "addons"),
    runs: path.join(home, "runs"),
    logs: path.join(home, "logs"),
    backups: path.join(home, "backups"),
    interviews: path.join(home, "interviews"),
    claudeAccounts: path.join(home, "accounts", "claude"),
    secretsFallback: path.join(home, ".secrets.json"),
    quarantine: path.join(home, "karantina"),
    whatsappAuth: path.join(home, "whatsapp-auth"),
  };
}

/** Membuat semua folder data. Aman dipanggil berulang kali (idempoten). */
export function ensureDirs(p: Paths = paths()): void {
  for (const dir of [
    p.home,
    p.shared,
    p.sharedKnowledge,
    p.personas,
    p.browserProfiles,
    p.addons,
    p.runs,
    p.logs,
    p.backups,
    p.interviews,
  ]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  // Folder data berisi token, database, dan sesi login: pengguna lain di Mac ini tidak boleh masuk.
  if ((fs.statSync(p.home).mode & 0o077) !== 0) fs.chmodSync(p.home, 0o700);
}

/** Lokasi repo aplikasi (untuk role-packs dan add-on bawaan). */
export function appRoot(): string {
  if (process.env.CLAUDIA_APP_ROOT) return path.resolve(process.env.CLAUDIA_APP_ROOT);
  // dist/paths.js -> packages/core/dist -> repo root
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, "..", "..", "..");
}

/** Tulis file secara atomik: tulis ke file sementara lalu rename. */
export function writeFileAtomic(file: string, data: string | Buffer, mode?: number): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, data, mode !== undefined ? { mode } : undefined);
  fs.renameSync(tmp, file);
}

/** Validasi id sederhana (persona, profil, job, add-on) agar aman dipakai sebagai nama folder. */
export const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;
export function assertId(id: string, what = "id"): string {
  if (!ID_PATTERN.test(id)) {
    throw new Error(`${what} tidak valid: "${id}". Gunakan huruf kecil, angka, dan tanda minus.`);
  }
  return id;
}
