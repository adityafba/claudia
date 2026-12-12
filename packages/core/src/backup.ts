import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { paths } from "./paths.js";
import type { DB } from "./db.js";

/**
 * Cadangkan database dengan VACUUM INTO (konsisten walau daemon berjalan),
 * lalu arsipkan data pemilik ke .tar.gz. Profil browser (cookie login) dikecualikan
 * kecuali diminta, karena sesi login sebaiknya tidak ikut tersebar.
 */
export function backup(db: DB, opts: { includeBrowserProfiles?: boolean; dest?: string } = {}): string {
  const p = paths();
  fs.mkdirSync(p.backups, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dbCopy = path.join(p.backups, `claudia-${stamp}.db`);
  db.exec(`VACUUM INTO '${dbCopy.replace(/'/g, "''")}'`);
  const out = opts.dest ?? path.join(p.backups, `claudia-backup-${stamp}.tar.gz`);
  const items = ["config.json", "shared", "personas", "addons", path.basename(dbCopy)];
  const args = ["-czf", out];
  if (!opts.includeBrowserProfiles) args.push("--exclude", "browser-profiles");
  // file database cadangan ada di folder backups; tar dari dua akar
  const r = spawnSync("tar", [...args, "-C", p.home, ...items.slice(0, 4).filter((i) => fs.existsSync(path.join(p.home, i))), "-C", p.backups, path.basename(dbCopy)], {
    encoding: "utf8",
  });
  fs.rmSync(dbCopy, { force: true });
  if (r.status !== 0) throw new Error(`Backup gagal: ${r.stderr}`);
  if (opts.includeBrowserProfiles) {
    const r2 = spawnSync("tar", ["-czf", out.replace(/\.tar\.gz$/, "-browser.tar.gz"), "-C", p.home, "browser-profiles"]);
    if (r2.status !== 0) throw new Error("Backup profil browser gagal.");
  }
  return out;
}

/** Cadangan harian otomatis untuk database saja; simpan N hari terakhir. */
export function dailyDbBackup(db: DB, keepDays: number): string | null {
  const p = paths();
  fs.mkdirSync(p.backups, { recursive: true });
  const day = new Date().toISOString().slice(0, 10);
  const file = path.join(p.backups, `daily-${day}.db`);
  if (fs.existsSync(file)) return null;
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  const files = fs
    .readdirSync(p.backups)
    .filter((f) => /^daily-\d{4}-\d{2}-\d{2}\.db$/.test(f))
    .sort();
  while (files.length > keepDays) fs.rmSync(path.join(p.backups, files.shift()!), { force: true });
  return file;
}

/** Pulihkan dari arsip backup. Daemon harus dihentikan dulu. */
export function restore(archive: string): void {
  const p = paths();
  if (!fs.existsSync(archive)) throw new Error(`Arsip ${archive} tidak ditemukan.`);
  const staging = fs.mkdtempSync(path.join(p.home, ".restore-"));
  const r = spawnSync("tar", ["-xzf", archive, "-C", staging], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`Gagal membuka arsip: ${r.stderr}`);
  const dbFile = fs.readdirSync(staging).find((f) => f.endsWith(".db"));
  if (!dbFile) throw new Error("Arsip tidak berisi database.");
  // simpan kondisi sekarang sebelum ditimpa
  if (fs.existsSync(p.db)) fs.copyFileSync(p.db, `${p.db}.before-restore`);
  for (const item of ["config.json", "shared", "personas", "addons"]) {
    const src = path.join(staging, item);
    if (!fs.existsSync(src)) continue;
    fs.rmSync(path.join(p.home, item), { recursive: true, force: true });
    fs.renameSync(src, path.join(p.home, item));
  }
  for (const ext of ["", "-wal", "-shm"]) fs.rmSync(p.db + ext, { force: true });
  fs.renameSync(path.join(staging, dbFile), p.db);
  fs.rmSync(staging, { recursive: true, force: true });
}
