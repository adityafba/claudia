import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { paths } from "./paths.js";
import type { DB } from "./db.js";

/** Akhiran arsip yang dikunci sandi. */
export const ENCRYPTED_SUFFIX = ".enc";
export const MIN_PASSPHRASE = 8;
const MAGIC = "CLAUDIA-CADANGAN-1";
const TAG_BYTES = 16;
const CHUNK = 1024 * 1024;
/** scrypt: N=2^15, r=8, p=1 (≈32 MB memori per percobaan tebak sandi). */
const KDF = { N: 32768, r: 8, p: 1 } as const;

function deriveKey(passphrase: string, salt: Buffer, kdf: { N: number; r: number; p: number }): Buffer {
  return crypto.scryptSync(passphrase.normalize("NFKC"), salt, 32, { ...kdf, maxmem: 256 * 1024 * 1024 });
}

function checkPassphrase(passphrase: string): void {
  if (passphrase.length < MIN_PASSPHRASE) throw new Error(`Sandi cadangan minimal ${MIN_PASSPHRASE} karakter.`);
}

/**
 * Kunci satu berkas dengan AES-256-GCM; kunci diturunkan dari sandi lewat scrypt. Sandi tidak pernah disimpan:
 * tanpa sandi itu arsip tidak bisa dibuka oleh siapa pun, termasuk Claudia.
 * Bentuk berkas: satu baris JSON (versi, parameter scrypt, salt, iv) + isi terenkripsi + tag 16 byte.
 * Baris pembuka ikut diautentikasi, jadi parameternya tidak bisa diubah diam-diam.
 */
export function encryptFile(src: string, dest: string, passphrase: string): void {
  checkPassphrase(passphrase);
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const header = Buffer.from(JSON.stringify({ claudia: MAGIC, kdf: "scrypt", ...KDF, salt: salt.toString("base64"), iv: iv.toString("base64") }) + "\n");
  const cipher = crypto.createCipheriv("aes-256-gcm", deriveKey(passphrase, salt, KDF), iv);
  cipher.setAAD(header);
  const input = fs.openSync(src, "r");
  const output = fs.openSync(dest, "w", 0o600);
  try {
    fs.writeSync(output, header);
    const buf = Buffer.allocUnsafe(CHUNK);
    for (let n = fs.readSync(input, buf, 0, CHUNK, null); n > 0; n = fs.readSync(input, buf, 0, CHUNK, null)) {
      fs.writeSync(output, cipher.update(buf.subarray(0, n)));
    }
    fs.writeSync(output, cipher.final());
    fs.writeSync(output, cipher.getAuthTag());
  } finally {
    fs.closeSync(input);
    fs.closeSync(output);
  }
}

function readHeader(file: string): { header: Buffer; meta: { N: number; r: number; p: number; salt: string; iv: string } } | null {
  const fd = fs.openSync(file, "r");
  try {
    const head = Buffer.alloc(512);
    const n = fs.readSync(fd, head, 0, head.length, 0);
    const end = head.subarray(0, n).indexOf(0x0a);
    if (end < 0 || head[0] !== 0x7b) return null;
    const header = head.subarray(0, end + 1);
    const meta = JSON.parse(header.toString("utf8"));
    return meta?.claudia === MAGIC && meta.kdf === "scrypt" ? { header: Buffer.from(header), meta } : null;
  } catch {
    return null;
  } finally {
    fs.closeSync(fd);
  }
}

/** true bila berkas ini arsip Claudia yang dikunci sandi. */
export function isEncryptedArchive(file: string): boolean {
  return readHeader(file) !== null;
}

/** Buka arsip terkunci ke `dest`. Isi baru dipakai setelah tag cocok; sandi salah atau arsip rusak → `dest` dihapus. */
export function decryptFile(src: string, dest: string, passphrase: string): void {
  const h = readHeader(src);
  if (!h) throw new Error("Berkas ini bukan cadangan Claudia yang dikunci sandi.");
  const { N, r, p } = h.meta;
  // Parameter dari berkas dibatasi supaya arsip palsu tidak bisa memaksa pemakaian memori berlebihan.
  if (![N, r, p].every(Number.isInteger) || N < 16384 || N > 1048576 || r !== 8 || p < 1 || p > 4) throw new Error("Arsip cadangan rusak.");
  const size = fs.statSync(src).size;
  const bodyEnd = size - TAG_BYTES;
  if (bodyEnd < h.header.length) throw new Error("Arsip cadangan rusak.");
  const decipher = crypto.createDecipheriv("aes-256-gcm", deriveKey(passphrase, Buffer.from(h.meta.salt, "base64"), { N, r, p }), Buffer.from(h.meta.iv, "base64"));
  decipher.setAAD(h.header);
  const input = fs.openSync(src, "r");
  const output = fs.openSync(dest, "w", 0o600);
  let ok = false;
  try {
    const tag = Buffer.alloc(TAG_BYTES);
    fs.readSync(input, tag, 0, TAG_BYTES, bodyEnd);
    decipher.setAuthTag(tag);
    const buf = Buffer.allocUnsafe(CHUNK);
    for (let pos = h.header.length; pos < bodyEnd; ) {
      const n = fs.readSync(input, buf, 0, Math.min(CHUNK, bodyEnd - pos), pos);
      if (n <= 0) break;
      fs.writeSync(output, decipher.update(buf.subarray(0, n)));
      pos += n;
    }
    fs.writeSync(output, decipher.final());
    ok = true;
  } catch {
    throw new Error("Sandi salah, atau arsip cadangan rusak.");
  } finally {
    fs.closeSync(input);
    fs.closeSync(output);
    if (!ok) fs.rmSync(dest, { force: true });
  }
}

export interface BackupOptions {
  includeBrowserProfiles?: boolean;
  dest?: string;
  /** kunci arsip dengan sandi ini (tidak disimpan di mana pun) */
  passphrase?: string;
  /** folder kedua (disk luar, folder cloud) tempat salinan arsip ditaruh; wajib bersama `passphrase` */
  secondDir?: string;
}

export interface BackupResult {
  file: string;
  encrypted: boolean;
  /** arsip profil browser (bila diminta) */
  browserFile?: string;
  /** salinan di lokasi kedua */
  copies: string[];
}

function checkSecondDir(dir: string): string {
  const full = path.resolve(dir);
  let st: fs.Stats;
  try {
    st = fs.statSync(full);
  } catch {
    throw new Error(`Lokasi kedua tidak ditemukan: ${full}. Sambungkan disknya atau buat foldernya dulu.`);
  }
  if (!st.isDirectory()) throw new Error(`Lokasi kedua harus berupa folder: ${full}`);
  const home = path.resolve(paths().home);
  if (full === home || full.startsWith(home + path.sep)) throw new Error("Lokasi kedua harus di luar folder data Claudia.");
  try {
    fs.accessSync(full, fs.constants.W_OK);
  } catch {
    throw new Error(`Lokasi kedua tidak bisa ditulisi: ${full}`);
  }
  return full;
}

/**
 * Cadangkan database dengan VACUUM INTO (konsisten walau daemon berjalan), lalu arsipkan data pemilik ke .tar.gz.
 * Profil browser (cookie login) dikecualikan kecuali diminta, karena sesi login sebaiknya tidak ikut tersebar.
 * Arsip memuat config.json (token API) dan seluruh isi persona: dengan `passphrase` arsip dikunci (AES-256-GCM),
 * dan hanya arsip terkunci yang boleh disalin ke lokasi kedua.
 */
export function backupArchive(db: DB, opts: BackupOptions = {}): BackupResult {
  const p = paths();
  if (opts.passphrase !== undefined) checkPassphrase(opts.passphrase);
  if (opts.secondDir && !opts.passphrase) throw new Error("Salinan ke lokasi kedua wajib dikunci sandi. Tambahkan --sandi.");
  const second = opts.secondDir ? checkSecondDir(opts.secondDir) : null;
  fs.mkdirSync(p.backups, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dbCopy = path.join(p.backups, `claudia-${stamp}.db`);
  db.exec(`VACUUM INTO '${dbCopy.replace(/'/g, "''")}'`);
  const out = opts.dest ?? path.join(p.backups, `claudia-backup-${stamp}.tar.gz`);
  const items = ["config.json", "shared", "personas", "addons"];
  const args = ["-czf", out];
  if (!opts.includeBrowserProfiles) args.push("--exclude", "browser-profiles");
  // file database cadangan ada di folder backups; tar dari dua akar
  const r = spawnSync("tar", [...args, "-C", p.home, ...items.filter((i) => fs.existsSync(path.join(p.home, i))), "-C", p.backups, path.basename(dbCopy)], {
    encoding: "utf8",
  });
  fs.rmSync(dbCopy, { force: true });
  if (r.status !== 0) throw new Error(`Backup gagal: ${r.stderr}`);
  fs.chmodSync(out, 0o600);
  const plain = [out];
  if (opts.includeBrowserProfiles) {
    const browser = out.replace(/\.tar\.gz$/, "") + "-browser.tar.gz";
    const r2 = spawnSync("tar", ["-czf", browser, "-C", p.home, "browser-profiles"]);
    if (r2.status !== 0) throw new Error("Backup profil browser gagal.");
    fs.chmodSync(browser, 0o600);
    plain.push(browser);
  }
  let files = plain;
  if (opts.passphrase) {
    files = [];
    try {
      for (const f of plain) {
        encryptFile(f, f + ENCRYPTED_SUFFIX, opts.passphrase);
        files.push(f + ENCRYPTED_SUFFIX);
      }
    } finally {
      // Arsip polos hanya antara; jangan pernah tertinggal di samping arsip terkunci.
      for (const f of plain) fs.rmSync(f, { force: true });
    }
  }
  const copies: string[] = [];
  if (second) {
    for (const f of files) {
      const to = path.join(second, path.basename(f));
      fs.copyFileSync(f, to);
      fs.chmodSync(to, 0o600);
      copies.push(to);
    }
  }
  return { file: files[0]!, encrypted: !!opts.passphrase, browserFile: files[1], copies };
}

/** Bentuk lama: mengembalikan path arsip utama saja. */
export function backup(db: DB, opts: BackupOptions = {}): string {
  return backupArchive(db, opts).file;
}

/** Cadangan harian otomatis untuk database saja; simpan N hari terakhir. */
export function dailyDbBackup(db: DB, keepDays: number): string | null {
  const p = paths();
  fs.mkdirSync(p.backups, { recursive: true });
  const day = new Date().toISOString().slice(0, 10);
  const file = path.join(p.backups, `daily-${day}.db`);
  if (fs.existsSync(file)) return null;
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  fs.chmodSync(file, 0o600);
  const files = fs
    .readdirSync(p.backups)
    .filter((f) => /^daily-\d{4}-\d{2}-\d{2}\.db$/.test(f))
    .sort();
  while (files.length > keepDays) fs.rmSync(path.join(p.backups, files.shift()!), { force: true });
  return file;
}

/** Pulihkan dari arsip backup. Daemon harus dihentikan dulu. Arsip terkunci butuh `passphrase`. */
export function restore(archive: string, opts: { passphrase?: string } = {}): void {
  const p = paths();
  if (!fs.existsSync(archive)) throw new Error(`Arsip ${archive} tidak ditemukan.`);
  const staging = fs.mkdtempSync(path.join(p.home, ".restore-"));
  fs.chmodSync(staging, 0o700);
  let tarFile = archive;
  try {
    if (isEncryptedArchive(archive)) {
      if (!opts.passphrase) throw new Error("Arsip ini dikunci sandi. Jalankan: claudia restore <arsip> --sandi");
      tarFile = path.join(staging, ".arsip.tar.gz");
      decryptFile(archive, tarFile, opts.passphrase);
    }
    const r = spawnSync("tar", ["-xzf", tarFile, "-C", staging], { encoding: "utf8" });
    if (r.status !== 0) throw new Error(`Gagal membuka arsip: ${r.stderr}`);
  } catch (e) {
    fs.rmSync(staging, { recursive: true, force: true });
    throw e;
  }
  if (tarFile !== archive) fs.rmSync(tarFile, { force: true });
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
