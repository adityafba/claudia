import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { paths, writeFileAtomic } from "./paths.js";
import { type DB, nowIso, tx, kvGet, kvSet, audit } from "./db.js";
import { claudeEnv } from "./runner/claude.js";

/**
 * Akun Claude terkelola (ADR-10, docs/10-akun-claude.md). Satu folder `CLAUDE_CONFIG_DIR` per akun; Claudia hanya
 * menyimpan metadata (tanpa token). `account_id = null` di run berarti akun sistem (`~/.claude`), perilaku lama.
 * Email adalah metadata identitas: jangan pernah ditulis ke log, audit, atau event.
 */
export interface ClaudeAccount {
  id: string;
  label: string;
  email: string | null;
  org_uuid: string | null;
  home: string;
  order_idx: number;
  paused: number;
  cooldown_until: string | null;
  signed_out_at: string | null;
  last_ok_at: string | null;
  created_at: string;
}

export const ACTIVE_ACCOUNT_KEY = "claude.active_account";
/** Cooldown bila Claude tidak menyebut waktu reset (sama dengan bawaan Orca). */
export const DEFAULT_COOLDOWN_MS = 5 * 3_600_000;

const ACCOUNT_ID_RE = /^[a-zA-Z0-9_-]+$/;
const LABEL_RE = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,39}$/u;

/* ---------------- baca ---------------- */

export function listAccounts(db: DB): ClaudeAccount[] {
  return db.prepare("SELECT * FROM claude_accounts ORDER BY order_idx, created_at").all() as unknown as ClaudeAccount[];
}

export function hasAccounts(db: DB): boolean {
  return !!db.prepare("SELECT 1 FROM claude_accounts LIMIT 1").get();
}

export function getAccount(db: DB, id: string): ClaudeAccount | undefined {
  return db.prepare("SELECT * FROM claude_accounts WHERE id = ?").get(id) as ClaudeAccount | undefined;
}

/** Cari akun dari id atau label (tanpa membedakan huruf besar/kecil). Melempar dengan pesan Indonesia bila tidak ada. */
export function findAccount(db: DB, ref: string): ClaudeAccount {
  const a =
    getAccount(db, ref) ??
    (db.prepare("SELECT * FROM claude_accounts WHERE lower(label) = lower(?)").get(ref) as ClaudeAccount | undefined);
  if (!a) throw new Error(`Akun Claude "${ref}" tidak ditemukan. Lihat daftar dengan: claudia akun daftar`);
  return a;
}

/** Akun aktif: pilihan di kv bila masih ada, selain itu akun pertama menurut urutan. */
export function activeAccount(db: DB): ClaudeAccount | undefined {
  const all = listAccounts(db);
  const id = kvGet(db, ACTIVE_ACCOUNT_KEY);
  return all.find((a) => a.id === id) ?? all[0];
}

/** Akun yang sedang dipakai run berjalan (batas 1 run per akun). */
export function busyAccountIds(db: DB): Set<string> {
  const rows = db
    .prepare("SELECT DISTINCT account_id AS id FROM runs WHERE status = 'running' AND account_id IS NOT NULL")
    .all() as { id: string }[];
  return new Set(rows.map((r) => r.id));
}

export interface EligibleOptions {
  busy?: Set<string>;
  /** abaikan cooldown (mis. untuk menilai apakah masih ada akun yang login) */
  ignoreCooldown?: boolean;
}

export function isEligible(a: ClaudeAccount, now: Date, o: EligibleOptions = {}): boolean {
  if (a.paused || a.signed_out_at) return false;
  if (!o.ignoreCooldown && a.cooldown_until && new Date(a.cooldown_until).getTime() > now.getTime()) return false;
  return !o.busy?.has(a.id);
}

export interface PickOptions {
  exclude?: string[];
  /**
   * true (bawaan): akun aktif bila layak, selain itu akun layak berikutnya menurut urutan (berputar).
   * false: hanya akun aktif (mode tanpa pindah otomatis).
   */
  rotate?: boolean;
  /** anggap akun yang sedang menjalankan run tetap layak (akan bebas sebentar lagi) */
  ignoreBusy?: boolean;
  ignoreCooldown?: boolean;
}

export function pickAccount(db: DB, now: Date, o: PickOptions = {}): ClaudeAccount | null {
  const all = listAccounts(db);
  if (!all.length) return null;
  const activeId = kvGet(db, ACTIVE_ACCOUNT_KEY);
  const start = Math.max(0, all.findIndex((a) => a.id === activeId));
  const rotated = [...all.slice(start), ...all.slice(0, start)];
  const candidates = o.rotate === false ? rotated.slice(0, 1) : rotated;
  const busy = o.ignoreBusy ? undefined : busyAccountIds(db);
  const exclude = new Set(o.exclude ?? []);
  return candidates.find((a) => !exclude.has(a.id) && isEligible(a, now, { busy, ignoreCooldown: o.ignoreCooldown })) ?? null;
}

/** Cooldown paling awal yang masih berlaku di antara akun yang bisa dipakai (untuk not_before run yang menunggu). */
export function earliestCooldown(db: DB, now: Date): Date | null {
  const r = db
    .prepare(
      `SELECT MIN(cooldown_until) AS t FROM claude_accounts
       WHERE paused = 0 AND signed_out_at IS NULL AND cooldown_until IS NOT NULL AND cooldown_until > ?`,
    )
    .get(nowIso(now)) as { t: string | null };
  return r.t ? new Date(r.t) : null;
}

/* ---------------- pemilihan akun untuk run ---------------- */

interface RunForAccount {
  id: number;
  resume_session_id: string | null;
  parent_run_id: number | null;
}

/**
 * Akun yang WAJIB dipakai run lanjutan (`--resume`): transcript sesi ada di folder akun asal.
 * undefined = tidak terikat; null = terikat ke akun sistem; string = id akun.
 */
export function boundAccountId(db: DB, run: RunForAccount): string | null | undefined {
  if (!run.resume_session_id) return undefined;
  if (run.parent_run_id) {
    const p = db.prepare("SELECT account_id FROM runs WHERE id = ?").get(run.parent_run_id) as
      | { account_id: string | null }
      | undefined;
    if (p) return p.account_id;
  }
  const s = db
    .prepare("SELECT account_id FROM runs WHERE session_id = ? AND id <> ? ORDER BY id DESC LIMIT 1")
    .get(run.resume_session_id, run.id) as { account_id: string | null } | undefined;
  return s ? s.account_id : undefined;
}

export type AccountChoice = { accountId: string | null } | { wait: true; notBefore?: string };

/**
 * Pilih akun untuk run yang akan diambil worker. Dipanggil di dalam transaksi `claimNextRun`.
 * Tanpa akun terdaftar → akun sistem (perilaku lama).
 */
export function chooseAccountForRun(db: DB, run: RunForAccount, now: Date, o: { autoSwitch?: boolean } = {}): AccountChoice {
  if (!hasAccounts(db)) return { accountId: null };
  const bound = boundAccountId(db, run);
  if (bound === null) return { accountId: null };
  if (bound !== undefined) {
    const acc = getAccount(db, bound);
    if (acc) {
      // Run lanjutan tidak pernah pindah akun; bila akunnya belum layak, run menunggu.
      if (isEligible(acc, now, { busy: busyAccountIds(db) })) return { accountId: acc.id };
      const cooling = acc.cooldown_until && new Date(acc.cooldown_until) > now ? acc.cooldown_until : undefined;
      return { wait: true, notBefore: cooling };
    }
    // akun asal sudah dihapus: sesi tidak bisa dilanjutkan di mana pun; biarkan run memakai akun biasa
  }
  const acc = pickAccount(db, now, { rotate: !!o.autoSwitch });
  return acc ? { accountId: acc.id } : { wait: true };
}

/* ---------------- ubah ---------------- */

export function setAccountPaused(db: DB, id: string, paused: boolean, actor = "owner"): void {
  db.prepare("UPDATE claude_accounts SET paused = ? WHERE id = ?").run(paused ? 1 : 0, id);
  audit(db, actor, paused ? "akun.dijeda" : "akun.dilanjutkan", id);
}

export function setActiveAccount(db: DB, id: string, actor = "owner"): void {
  if (!getAccount(db, id)) throw new Error("Akun Claude tidak ditemukan.");
  kvSet(db, ACTIVE_ACCOUNT_KEY, id);
  audit(db, actor, "akun.aktif", id);
}

/** Susun ulang urutan rotasi. `ids` wajib memuat semua akun tepat sekali. */
export function setAccountOrder(db: DB, ids: string[]): void {
  tx(db, () => {
    const all = listAccounts(db).map((a) => a.id);
    if (ids.length !== all.length || new Set(ids).size !== ids.length || !ids.every((id) => all.includes(id))) {
      throw new Error("Urutan harus memuat semua akun tepat satu kali.");
    }
    ids.forEach((id, i) => db.prepare("UPDATE claude_accounts SET order_idx = ? WHERE id = ?").run(i, id));
    audit(db, "owner", "akun.urutan", undefined, ids);
  });
}

export function setAccountCooldown(db: DB, id: string, until: Date): void {
  db.prepare("UPDATE claude_accounts SET cooldown_until = ? WHERE id = ?").run(nowIso(until), id);
}

export function markAccountSignedOut(db: DB, id: string): void {
  db.prepare("UPDATE claude_accounts SET signed_out_at = ? WHERE id = ?").run(nowIso(), id);
  audit(db, "system", "akun.keluar", id);
}

export function markAccountOk(db: DB, id: string): void {
  db.prepare("UPDATE claude_accounts SET last_ok_at = ? WHERE id = ?").run(nowIso(), id);
}

/* ---------------- folder & pendaftaran ---------------- */

export function accountDir(id: string): string {
  if (!ACCOUNT_ID_RE.test(id)) throw new Error("Id akun tidak sah.");
  return path.join(paths().claudeAccounts, id);
}

/** Buat `accounts/claude/<id>/home` dengan mode 0700 (juga folder induknya). Mengembalikan path home. */
export function prepareAccountDir(id: string): string {
  const dir = accountDir(id);
  const home = path.join(dir, "home");
  const chain = [path.dirname(paths().claudeAccounts), paths().claudeAccounts, dir, home];
  for (const d of chain) {
    fs.mkdirSync(d, { recursive: true, mode: 0o700 });
    fs.chmodSync(d, 0o700);
  }
  return home;
}

export interface OauthIdentity {
  email: string;
  orgUuid: string | null;
}

/** Baca identitas login dari `<home>/.claude.json` (`oauthAccount`). Tidak membaca token apa pun. */
export function readOauthIdentity(home: string): OauthIdentity | null {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(home, ".claude.json"), "utf8")) as {
      oauthAccount?: { emailAddress?: unknown; organizationUuid?: unknown };
    };
    const email = j.oauthAccount?.emailAddress;
    if (typeof email !== "string" || !email) return null;
    const org = j.oauthAccount?.organizationUuid;
    return { email, orgUuid: typeof org === "string" && org ? org : null };
  } catch {
    return null;
  }
}

/** `a***@gmail.com` — untuk API/UI. */
export function maskEmail(email: string | null): string | null {
  if (!email) return null;
  const at = email.indexOf("@");
  if (at < 1) return "***";
  return `${email[0]}***${email.slice(at)}`;
}

function sameIdentity(a: ClaudeAccount, i: OauthIdentity): boolean {
  return (a.email ?? "").toLowerCase() === i.email.toLowerCase() && (a.org_uuid ?? null) === i.orgUuid;
}

export function validateLabel(db: DB, label: string, exceptId?: string): string {
  const l = label.trim();
  if (!LABEL_RE.test(l)) throw new Error("Label akun 1–40 karakter: huruf, angka, spasi, titik, minus, atau garis bawah.");
  const dup = db.prepare("SELECT id FROM claude_accounts WHERE lower(label) = lower(?)").get(l) as { id: string } | undefined;
  if (dup && dup.id !== exceptId) throw new Error(`Label "${l}" sudah dipakai akun lain.`);
  return l;
}

/** Simpan akun yang sudah login. Menolak duplikat (email + organisasi sama). */
export function registerAccount(db: DB, a: { id: string; label: string; home: string; identity: OauthIdentity }): ClaudeAccount {
  return tx(db, () => {
    const label = validateLabel(db, a.label);
    const dup = listAccounts(db).find((x) => sameIdentity(x, a.identity));
    if (dup) throw new Error(`Akun Claude ini sudah terdaftar sebagai "${dup.label}".`);
    const order = (db.prepare("SELECT COALESCE(MAX(order_idx), -1) + 1 AS n FROM claude_accounts").get() as { n: number }).n;
    writeFileAtomic(path.join(accountDir(a.id), "profile.json"), JSON.stringify({ version: 1, accountId: a.id }) + "\n", 0o600);
    db.prepare(
      `INSERT INTO claude_accounts(id, label, email, org_uuid, home, order_idx, created_at) VALUES (?,?,?,?,?,?,?)`,
    ).run(a.id, label, a.identity.email, a.identity.orgUuid, a.home, order, nowIso());
    audit(db, "owner", "akun.ditambah", a.id, { label });
    return getAccount(db, a.id)!;
  });
}

/** Jalankan login resmi `claude auth login --claudeai` di folder akun, interaktif di terminal pemilik. */
export type LoginRunner = (bin: string, home: string) => Promise<number | null>;

export const runClaudeLogin: LoginRunner = (bin, home) =>
  new Promise((resolve) => {
    const child = spawn(bin, ["auth", "login", "--claudeai"], { stdio: "inherit", env: claudeEnv({ configDir: home }) });
    child.once("error", () => resolve(null));
    child.once("close", (code) => resolve(code));
  });

/**
 * `claudia akun tambah`: buat folder, pemilik login manual, baca identitas, daftarkan.
 * Gagal di langkah mana pun → folder baru dihapus. Claudia tidak pernah menyentuh token.
 */
export async function addAccount(
  db: DB,
  o: { bin: string; label?: string; login?: LoginRunner },
): Promise<ClaudeAccount> {
  const n = listAccounts(db).length + 1;
  const label = validateLabel(db, o.label ?? `akun-${n}`);
  const id = crypto.randomUUID();
  const home = prepareAccountDir(id);
  try {
    const code = await (o.login ?? runClaudeLogin)(o.bin, home);
    if (code !== 0) throw new Error(`Login tidak selesai (kode ${code ?? "?"}). Akun tidak ditambahkan.`);
    const identity = readOauthIdentity(home);
    if (!identity) throw new Error("Login selesai tetapi data akun tidak ditemukan di folder akun. Akun tidak ditambahkan.");
    return registerAccount(db, { id, label, home, identity });
  } catch (e) {
    fs.rmSync(accountDir(id), { recursive: true, force: true });
    throw e;
  }
}

/** `claudia akun login`: login ulang akun yang sudah ada (mis. setelah keluar). Folder tidak dihapus bila gagal. */
export async function reloginAccount(db: DB, ref: string, o: { bin: string; login?: LoginRunner }): Promise<ClaudeAccount> {
  const acc = findAccount(db, ref);
  prepareAccountDir(acc.id);
  const code = await (o.login ?? runClaudeLogin)(o.bin, acc.home);
  if (code !== 0) throw new Error(`Login tidak selesai (kode ${code ?? "?"}).`);
  const identity = readOauthIdentity(acc.home);
  if (!identity) throw new Error("Login selesai tetapi data akun tidak ditemukan di folder akun.");
  return tx(db, () => {
    const dup = listAccounts(db).find((x) => x.id !== acc.id && sameIdentity(x, identity));
    if (dup) {
      markAccountSignedOut(db, acc.id);
      throw new Error(`Login memakai akun yang sudah terdaftar sebagai "${dup.label}". Ulangi dengan akun yang benar.`);
    }
    db.prepare("UPDATE claude_accounts SET email = ?, org_uuid = ?, signed_out_at = NULL WHERE id = ?").run(
      identity.email,
      identity.orgUuid,
      acc.id,
    );
    audit(db, "owner", "akun.login", acc.id, { label: acc.label });
    return getAccount(db, acc.id)!;
  });
}

/** Hapus akun dari daftar. Folder (berisi sesi Claude) hanya dihapus bila diminta. */
export function removeAccount(db: DB, ref: string, o: { deleteFolder?: boolean } = {}): ClaudeAccount {
  const acc = findAccount(db, ref);
  tx(db, () => {
    if (busyAccountIds(db).has(acc.id)) throw new Error(`Akun "${acc.label}" sedang menjalankan run. Coba lagi setelah selesai.`);
    db.prepare("DELETE FROM claude_accounts WHERE id = ?").run(acc.id);
    if (kvGet(db, ACTIVE_ACCOUNT_KEY) === acc.id) kvSet(db, ACTIVE_ACCOUNT_KEY, "");
    audit(db, "owner", "akun.dihapus", acc.id, { label: acc.label, folder: !!o.deleteFolder });
  });
  if (o.deleteFolder) {
    const dir = accountDir(acc.id);
    const marker = path.join(dir, "profile.json");
    let owned = false;
    try {
      owned = JSON.parse(fs.readFileSync(marker, "utf8")).accountId === acc.id;
    } catch {
      owned = false;
    }
    if (owned) fs.rmSync(dir, { recursive: true, force: true });
  }
  return acc;
}
