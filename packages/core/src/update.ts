import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { paths, appRoot, writeFileAtomic } from "./paths.js";
import { loadConfig, updateConfig, type Config } from "./config.js";
import { type DB, openDb, kvGet, kvSet, nowIso, schemaVersion } from "./db.js";
import { logger } from "./log.js";
import { prepareTrialHome } from "./update-trial.js";

/**
 * Pembaruan Claudia (Fase G).
 *
 * Alur `applyUpdate`: ambil versi baru ke folder sandingan `app.next` (clone baru pada commit target) → pasang dependensi
 * dan bangun DI SITU → uji migrasi pada SALINAN database dengan kode baru + doctor + dry-run satu job → tukar folder
 * (`app` → `app.prev`, `app.next` → `app`) → mulai ulang layanan → tunggu `/api/health` melaporkan commit baru (maks 60 dtk).
 * Gagal di langkah mana pun sebelum penukaran: versi lama tidak pernah disentuh. Gagal sesudahnya: tukar balik otomatis.
 * Tepat satu versi sebelumnya disimpan (`app.prev`) untuk `claudia rollback`.
 *
 * Semua proses anak dijalankan lewat `spawn` dengan array argumen (tanpa shell). Tidak ada rahasia yang disentuh;
 * URL sumber disamarkan bila memuat kredensial.
 */

export type UpdateChannel = "stable" | "main";

export interface ReleaseInfo {
  /** versi dari package.json (tanpa awalan v) */
  version: string;
  commit: string;
}

export interface LatestInfo extends ReleaseInfo {
  /** nama tag (mis. v0.1.1) atau "main" */
  ref: string;
}

export interface CheckResult {
  channel: UpdateChannel;
  current: ReleaseInfo;
  latest: LatestInfo;
  available: boolean;
  /** subjek commit di antara versi sekarang dan terbaru (maks 20) */
  notes: string[];
  checkedAt: string;
  /** URL sumber, kredensial disamarkan */
  source: string;
}

export type UpdateErrorCode =
  | "not-git" | "no-source" | "bad-source" | "fetch" | "no-release" | "busy" | "build" | "smoke" | "health" | "swap" | "nothing-to-rollback";

/** Galat dengan pesan Bahasa Indonesia yang siap ditampilkan ke pemilik. */
export class UpdateError extends Error {
  constructor(message: string, public code: UpdateErrorCode) {
    super(message);
    this.name = "UpdateError";
  }
}

export const SERVICE_LABELS = ["dev.claudia.daemon", "dev.claudia.web"] as const;
export const NO_SOURCE_MESSAGE = "Sumber pembaruan belum diatur. Atur dengan: claudia update --sumber <url-git>";

/* ------------------------------------------------------------------ util */

export interface RunResult {
  ok: boolean;
  code: number | null;
  /** keluaran gabungan (maks ±64 KB terakhir); kosong bila diarahkan ke log */
  out: string;
  timedOut: boolean;
}

/** Jalankan perintah tanpa shell, dengan batas waktu. `logFd` mengarahkan stdout+stderr ke berkas log. */
export function runCmd(
  cmd: string,
  args: string[],
  opts: { cwd?: string; timeoutMs: number; env?: NodeJS.ProcessEnv; logFd?: number },
): Promise<RunResult> {
  return new Promise((resolve) => {
    let out = "";
    let timedOut = false;
    let settled = false;
    const done = (r: RunResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(r);
    };
    let child;
    try {
      child = spawn(cmd, args, {
        cwd: opts.cwd,
        env: { ...process.env, ...opts.env },
        stdio: opts.logFd !== undefined ? ["ignore", opts.logFd, opts.logFd] : ["ignore", "pipe", "pipe"],
        shell: false,
      });
    } catch (e) {
      return resolve({ ok: false, code: null, out: (e as Error).message, timedOut: false });
    }
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 5000).unref();
    }, opts.timeoutMs);
    const collect = (b: Buffer) => {
      out += b.toString("utf8");
      if (out.length > 65_536) out = out.slice(-65_536);
    };
    child.stdout?.on("data", collect);
    child.stderr?.on("data", collect);
    child.on("error", (e) => done({ ok: false, code: null, out: e.message, timedOut }));
    child.on("close", (code) => done({ ok: code === 0 && !timedOut, code, out: out.trim(), timedOut }));
  });
}

const GIT_ENV: NodeJS.ProcessEnv = {
  GIT_TERMINAL_PROMPT: "0",
  GIT_ASKPASS: "echo",
  LC_ALL: "C",
  // hanya protokol umum; `ext::` (menjalankan perintah) dan sejenisnya tidak boleh
  GIT_ALLOW_PROTOCOL: "file:git:http:https:ssh",
};

function git(dir: string, args: string[], timeoutMs = 30_000, logFd?: number): Promise<RunResult> {
  return runCmd("git", ["-C", dir, ...args], { timeoutMs, env: GIT_ENV, logFd });
}

/** Samarkan kredensial di URL (https://user:token@host/…) sebelum dicatat atau ditampilkan. */
export function maskUrl(url: string): string {
  return url.replace(/\/\/[^/@\s]+@/g, "//***@");
}

export function updateLogFile(): string {
  return path.join(paths().logs, "update.log");
}

export function updateLog(msg: string): void {
  try {
    fs.mkdirSync(paths().logs, { recursive: true });
    fs.appendFileSync(updateLogFile(), `${new Date().toISOString()} ${maskUrl(msg)}\n`);
  } catch {
    /* log tidak boleh menggagalkan pembaruan */
  }
}

const pkgVersion = (file: string): string => {
  try {
    return String(JSON.parse(fs.readFileSync(file, "utf8")).version ?? "");
  } catch {
    return "";
  }
};

const stripV = (tag: string) => tag.replace(/^v/, "");

/** `v0.2.1` untuk rilis, `main abc1234` untuk kanal main. */
export function releaseLabel(l: Pick<LatestInfo, "version" | "commit" | "ref">): string {
  return l.ref === "main" ? `main ${l.commit.slice(0, 7)}` : `v${l.version}`;
}

/* ------------------------------------------------------------- sumber & versi */

async function mustBeGit(appDir: string): Promise<void> {
  const r = await git(appDir, ["rev-parse", "--git-dir"]);
  if (!r.ok) throw new UpdateError("Folder aplikasi bukan repo git, jadi tidak bisa diperbarui. Jalankan ulang install.sh.", "not-git");
}

/** URL `origin` repo aplikasi (apa adanya), atau null bila belum ada. */
async function rawSource(appDir: string): Promise<string | null> {
  const r = await git(appDir, ["remote", "get-url", "origin"]);
  const url = r.ok ? r.out.trim() : "";
  if (!url) return null;
  return path.isAbsolute(url) || /^[a-z][a-z0-9+.-]*:|@/i.test(url) ? url : path.resolve(appDir, url);
}

export async function getUpdateSource(appDir = appRoot()): Promise<{ configured: boolean; url: string | null; hint?: string }> {
  const url = await rawSource(appDir);
  return url ? { configured: true, url: maskUrl(url) } : { configured: false, url: null, hint: NO_SOURCE_MESSAGE };
}

const SCP_RE = /^[\w.-]+@[\w.-]+:\S+$/;

/** Hanya transport git HTTPS/SSH atau path lokal absolut; tidak menerima helper ext::/opsi git. */
export function validUpdateSource(value: string): boolean {
  const u = value.trim();
  if (!u || /[\r\n\0]/.test(u) || u.startsWith("-")) return false;
  if (path.isAbsolute(u)) return true;
  if (SCP_RE.test(u)) return true;
  try {
    const parsed = new URL(u);
    return /^(https:|ssh:)$/.test(parsed.protocol) && !!parsed.hostname && parsed.pathname.length > 1 && !/\s/.test(u);
  } catch { return false; }
}

/** Atur remote `origin` repo aplikasi: `claudia update --sumber <url>`. */
export async function setUpdateSource(url: string, appDir = appRoot()): Promise<string> {
  const u = url.trim();
  if (!validUpdateSource(u)) throw new UpdateError("Alamat sumber tidak valid. Gunakan URL git HTTPS/SSH atau path lokal absolut. Contoh: https://github.com/pemilik/claudia.git", "bad-source");
  await mustBeGit(appDir);
  const had = await rawSource(appDir);
  const r = await git(appDir, ["remote", had ? "set-url" : "add", "origin", "--", u]);
  if (!r.ok) throw new UpdateError(`Gagal mengatur sumber pembaruan: ${maskUrl(r.out)}`, "bad-source");
  updateLog(`sumber pembaruan diatur: ${u}`);
  return maskUrl(u);
}

export async function currentRelease(appDir = appRoot()): Promise<ReleaseInfo> {
  const r = await git(appDir, ["rev-parse", "HEAD"]);
  return { version: pkgVersion(path.join(appDir, "package.json")), commit: r.ok ? r.out.trim() : "" };
}

async function isAncestor(dir: string, a: string, b: string): Promise<boolean> {
  return (await git(dir, ["merge-base", "--is-ancestor", a, b])).ok;
}

const STABLE_TAG = /^v\d+\.\d+\.\d+$/;

async function resolveLatest(appDir: string, channel: UpdateChannel, fetchTimeoutMs: number): Promise<LatestInfo> {
  const f = await git(appDir, ["fetch", "--quiet", "--tags", "--force", "origin"], fetchTimeoutMs);
  if (!f.ok) {
    const why = f.timedOut ? "waktu habis" : maskUrl(f.out.split("\n").slice(-2).join(" ").trim()) || "tidak ada jawaban";
    throw new UpdateError(`Tidak bisa menghubungi sumber pembaruan (${why}). Periksa koneksi internet lalu coba lagi.`, "fetch");
  }
  if (channel === "main") {
    const c = await git(appDir, ["rev-parse", "--verify", "--quiet", "refs/remotes/origin/main^{commit}"]);
    if (!c.ok) throw new UpdateError("Cabang main tidak ditemukan di sumber pembaruan.", "no-release");
    const commit = c.out.trim();
    const pj = await git(appDir, ["show", `${commit}:package.json`]);
    let version = "";
    try {
      version = String(JSON.parse(pj.out).version ?? "");
    } catch {
      /* versi tak terbaca: biarkan kosong */
    }
    return { version, commit, ref: "main" };
  }
  const tags = await git(appDir, ["tag", "--list", "v*", "--sort=-v:refname"]);
  const tag = tags.out.split("\n").map((t) => t.trim()).find((t) => STABLE_TAG.test(t));
  if (!tag) {
    throw new UpdateError("Belum ada rilis bertanda v* di sumber pembaruan. Ganti kanal ke main (claudia update --kanal main) atau tunggu rilis.", "no-release");
  }
  const c = await git(appDir, ["rev-parse", "--verify", `refs/tags/${tag}^{commit}`]);
  return { version: stripV(tag), commit: c.out.trim(), ref: tag };
}

/** Periksa pembaruan: `git fetch --tags` (dengan batas waktu), bandingkan dengan versi terpasang. Tidak mengubah apa pun. */
export async function checkForUpdate(opts: { appDir?: string; channel?: UpdateChannel; fetchTimeoutMs?: number } = {}): Promise<CheckResult> {
  const appDir = opts.appDir ?? appRoot();
  const channel = opts.channel ?? loadConfig().update.channel;
  await mustBeGit(appDir);
  const source = await rawSource(appDir);
  if (!source) throw new UpdateError(NO_SOURCE_MESSAGE, "no-source");
  const current = await currentRelease(appDir);
  const latest = await resolveLatest(appDir, channel, opts.fetchTimeoutMs ?? 60_000);
  const available = latest.commit !== current.commit && !(await isAncestor(appDir, latest.commit, current.commit));
  let notes: string[] = [];
  if (available) {
    const log = await git(appDir, ["log", "--no-merges", "--format=%s", "--max-count=20", `${current.commit}..${latest.commit}`]);
    notes = log.ok ? log.out.split("\n").map((s) => s.trim()).filter(Boolean) : [];
  }
  return { channel, current, latest, available, notes, checkedAt: new Date().toISOString(), source: maskUrl(source) };
}

/* ------------------------------------------------------------------- pnpm */

/** Versi pnpm dari `packageManager` di package.json (mis. "pnpm@10.28.0+sha512…" → "10.28.0"). */
export function pnpmVersionFrom(dir: string): string | null {
  try {
    const pm = String(JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")).packageManager ?? "");
    return /^pnpm@(\d+\.\d+\.\d+)/.exec(pm)?.[1] ?? null;
  } catch {
    return null;
  }
}

export interface PnpmCmd {
  cmd: string;
  prefix: string[];
  via: "corepack" | "npx";
}

/** `corepack pnpm` bila ada, selain itu `npx -y pnpm@<versi>`. Tidak pernah memakai pnpm global begitu saja. */
export async function resolvePnpm(dir: string): Promise<PnpmCmd> {
  const want = pnpmVersionFrom(dir);
  const env = { COREPACK_ENABLE_DOWNLOAD_PROMPT: "0" };
  const matches = (r: RunResult) => r.ok && (!want || r.out.split("\n").pop()?.trim() === want);
  const cp = await runCmd("corepack", ["pnpm", "--version"], { cwd: dir, timeoutMs: 120_000, env });
  if (matches(cp)) return { cmd: "corepack", prefix: ["pnpm"], via: "corepack" };
  if (want) {
    const nx = await runCmd("npx", ["-y", `pnpm@${want}`, "--version"], { cwd: dir, timeoutMs: 180_000, env });
    if (matches(nx)) return { cmd: "npx", prefix: ["-y", `pnpm@${want}`], via: "npx" };
  }
  throw new UpdateError(
    `pnpm${want ? ` ${want}` : ""} tidak tersedia. Pasang Node dengan corepack (corepack enable) atau pastikan npx bisa mengunduh pnpm, lalu coba lagi.`,
    "build",
  );
}

export interface BuildStep {
  label: string;
  cmd: string;
  args: string[];
  timeoutMs: number;
}

async function defaultBuildSteps(dir: string): Promise<BuildStep[]> {
  const p = await resolvePnpm(dir);
  return [
    { label: "Memasang dependensi", cmd: p.cmd, args: [...p.prefix, "install", "--frozen-lockfile"], timeoutMs: 15 * 60_000 },
    { label: "Membangun versi baru", cmd: p.cmd, args: [...p.prefix, "build"], timeoutMs: 30 * 60_000 },
  ];
}

/* ------------------------------------------------------------------ state */

export type UpdateRunState = "idle" | "checking" | "applying" | "failed" | "done";

export interface UpdateState {
  state: UpdateRunState;
  message: string;
  at: string;
  pid?: number;
  action?: "update" | "rollback";
  from?: string;
  to?: string;
}

const STATE_KEY = "update.state";
const CHECK_KEY = "update.check";
const CHECK_ERR_KEY = "update.check_error";

function alive(pid: number | undefined): boolean {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

export function setUpdateState(db: DB, s: Omit<UpdateState, "at"> & { at?: string }): UpdateState {
  const full: UpdateState = { ...s, at: s.at ?? nowIso() };
  kvSet(db, STATE_KEY, JSON.stringify(full));
  return full;
}

/** Keadaan terakhir. Proses yang sudah mati tidak boleh terlihat "sedang memperbarui" selamanya. */
export function getUpdateState(db: DB): UpdateState {
  const raw = kvGet(db, STATE_KEY);
  if (!raw) return { state: "idle", message: "", at: nowIso() };
  let s: UpdateState;
  try {
    s = JSON.parse(raw) as UpdateState;
  } catch {
    return { state: "idle", message: "", at: nowIso() };
  }
  const age = Date.now() - new Date(s.at).getTime();
  if ((s.state === "applying" || s.state === "checking") && s.pid && !alive(s.pid) && age > 15_000) {
    return {
      ...s,
      state: s.state === "checking" ? "idle" : "failed",
      message: s.state === "checking" ? "" : "Proses pembaruan berhenti di tengah jalan. Versi lama masih dipakai; rincian ada di logs/update.log.",
    };
  }
  return s;
}

export function getCachedCheck(db: DB): CheckResult | null {
  const raw = kvGet(db, CHECK_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as CheckResult;
  } catch {
    return null;
  }
}

/** Periksa lalu simpan hasilnya (kv + config.update) supaya UI dan pemberitahuan memakai hasil yang sama. */
export async function checkAndStore(db: DB, opts: { appDir?: string; channel?: UpdateChannel; check?: typeof checkForUpdate } = {}): Promise<CheckResult> {
  const busy = getUpdateState(db).state === "applying";
  if (!busy) setUpdateState(db, { state: "checking", message: "Memeriksa pembaruan…", pid: process.pid });
  try {
    const r = await (opts.check ?? checkForUpdate)({ appDir: opts.appDir, channel: opts.channel });
    kvSet(db, CHECK_KEY, JSON.stringify(r));
    kvSet(db, CHECK_ERR_KEY, "");
    updateConfig((c) => {
      c.update.lastCheckedAt = r.checkedAt;
      c.update.available = r.available ? r.latest.version || r.latest.commit.slice(0, 7) : undefined;
    });
    updateLog(`cek (${r.channel}): sekarang ${r.current.commit.slice(0, 7)}, terbaru ${r.latest.commit.slice(0, 7)} ${r.latest.ref}, tersedia=${r.available}`);
    return r;
  } catch (e) {
    kvSet(db, CHECK_ERR_KEY, JSON.stringify({ message: (e as Error).message, code: (e as UpdateError).code ?? null, at: nowIso() }));
    updateLog(`cek gagal: ${(e as Error).message}`);
    throw e;
  } finally {
    if (!busy) setUpdateState(db, { state: "idle", message: "" });
  }
}

export interface UpdateStatus {
  state: UpdateState;
  current: ReleaseInfo;
  channel: UpdateChannel;
  autoCheck: boolean;
  autoInstall: boolean;
  source: { configured: boolean; url: string | null; hint?: string };
  lastCheckedAt: string | null;
  available: boolean;
  latest: LatestInfo | null;
  notes: string[];
  /** galat pemeriksaan terakhir (mis. tanpa internet), bila ada */
  checkError: string | null;
  /** run yang sedang berjalan / menunggu izin: pembaruan akan memutus yang berjalan */
  busy: { running: number; waitingApproval: number };
  canRollback: boolean;
  previous: { version: string; commit: string } | null;
}

/** Ringkasan untuk `GET /api/update`: hanya membaca hasil pemeriksaan terakhir, tidak menyentuh jaringan. */
export async function updateStatus(db: DB, cfg: Config, opts: { appDir?: string; current?: ReleaseInfo } = {}): Promise<UpdateStatus> {
  const appDir = opts.appDir ?? appRoot();
  const current = opts.current ?? (await currentRelease(appDir));
  const cached = getCachedCheck(db);
  const fresh = cached && cached.current.commit === current.commit && cached.channel === cfg.update.channel ? cached : null;
  let checkError: string | null = null;
  try {
    const raw = kvGet(db, CHECK_ERR_KEY);
    checkError = raw ? (JSON.parse(raw) as { message: string }).message : null;
  } catch {
    checkError = null;
  }
  const count = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
  const prev = readPrevious();
  return {
    state: getUpdateState(db),
    current,
    channel: cfg.update.channel,
    autoCheck: cfg.update.autoCheck,
    autoInstall: cfg.update.autoInstall,
    source: await getUpdateSource(appDir).catch(() => ({ configured: false, url: null, hint: NO_SOURCE_MESSAGE })),
    lastCheckedAt: cfg.update.lastCheckedAt ?? cached?.checkedAt ?? null,
    available: !!fresh?.available,
    latest: fresh?.latest ?? null,
    notes: fresh?.available ? fresh.notes : [],
    checkError,
    busy: {
      running: count("SELECT COUNT(*) AS n FROM runs WHERE status = 'running'"),
      waitingApproval: count("SELECT COUNT(*) AS n FROM runs WHERE status = 'waiting_approval'") + count("SELECT COUNT(*) AS n FROM approvals WHERE status = 'pending'"),
    },
    canRollback: !!prev && fs.existsSync(prevDir(appDir)),
    previous: prev ? { version: prev.version, commit: prev.commit } : null,
  };
}

/* ------------------------------------------------------- folder & metadata */

const stagingDir = (appDir: string) => `${appDir}.next`;
const prevDir = (appDir: string) => `${appDir}.prev`;

export interface PreviousMeta {
  version: string;
  commit: string;
  /** versi/commit yang dipasang oleh pembaruan itu */
  toVersion: string;
  toCommit: string;
  dbBackup: string | null;
  schemaBefore: number;
  schemaAfter: number;
  at: string;
}

const prevFile = () => path.join(paths().home, ".previous-version");

export function readPrevious(): PreviousMeta | null {
  try {
    return JSON.parse(fs.readFileSync(prevFile(), "utf8")) as PreviousMeta;
  } catch {
    return null;
  }
}

function rmrf(p: string): void {
  fs.rmSync(p, { recursive: true, force: true, maxRetries: 3 });
}

/** Kunci pembaruan: hanya satu pembaruan/rollback dalam satu waktu. */
function acquireLock(): () => void {
  const file = path.join(paths().home, ".update.lock");
  fs.mkdirSync(paths().home, { recursive: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(file, "wx");
      fs.writeSync(fd, String(process.pid));
      fs.closeSync(fd);
      return () => rmrf(file);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      const pid = Number(fs.readFileSync(file, "utf8")) || 0;
      if (pid && pid !== process.pid && alive(pid)) throw new UpdateError("Pembaruan lain sedang berjalan. Tunggu sampai selesai.", "busy");
      rmrf(file); // sisa proses yang mati
    }
  }
  throw new UpdateError("Pembaruan lain sedang berjalan. Tunggu sampai selesai.", "busy");
}

/* --------------------------------------------------------- layanan & health */

export interface ServiceControl {
  restart(): Promise<{ restarted: boolean; note?: string }>;
  stop(): Promise<void>;
  start(): Promise<void>;
}

const uid = () => process.getuid?.() ?? 501;
const agentsDir = () => path.join(os.homedir(), "Library", "LaunchAgents");

/**
 * Kendali layanan. Di macOS: launchctl untuk layanan yang SUDAH terdaftar (yang belum terpasang dilewati).
 * Untuk pengembangan/uji: CLAUDIA_SERVICE_CMD = jalur skrip yang dipanggil dengan satu argumen restart|stop|start.
 */
export function defaultServiceControl(): ServiceControl {
  const custom = process.env.CLAUDIA_SERVICE_CMD;
  if (custom) {
    const call = async (action: string) => {
      const r = await runCmd(custom, [action], { timeoutMs: 60_000 });
      if (!r.ok) throw new UpdateError(`Perintah layanan (${action}) gagal: ${r.out.slice(-200)}`, "swap");
    };
    return { restart: async () => (await call("restart"), { restarted: true }), stop: () => call("stop"), start: () => call("start") };
  }
  const registered = async (label: string) => (await runCmd("launchctl", ["print", `gui/${uid()}/${label}`], { timeoutMs: 10_000 })).ok;
  return {
    async restart() {
      if (process.platform !== "darwin") return { restarted: false, note: "Bukan macOS; layanan latar belakang tidak dikelola. Mulai ulang daemon secara manual." };
      let any = false;
      for (const l of SERVICE_LABELS) {
        if (!(await registered(l))) continue;
        await runCmd("launchctl", ["kickstart", "-k", `gui/${uid()}/${l}`], { timeoutMs: 30_000 });
        any = true;
      }
      return any ? { restarted: true } : { restarted: false, note: "Layanan belum terpasang (claudia service install). Mulai ulang daemon secara manual." };
    },
    async stop() {
      if (process.platform !== "darwin") return;
      for (const l of SERVICE_LABELS) await runCmd("launchctl", ["bootout", `gui/${uid()}/${l}`], { timeoutMs: 30_000 });
    },
    async start() {
      if (process.platform !== "darwin") return;
      for (const l of SERVICE_LABELS) {
        const f = path.join(agentsDir(), `${l}.plist`);
        if (fs.existsSync(f)) await runCmd("launchctl", ["bootstrap", `gui/${uid()}`, f], { timeoutMs: 30_000 });
      }
    },
  };
}

export interface HealthInfo {
  ok?: boolean;
  version?: string;
  commit?: string;
}

async function fetchHealth(cfg: Config): Promise<HealthInfo | null> {
  try {
    const res = await fetch(`http://${cfg.apiHost}:${cfg.apiPort}/api/health`, { signal: AbortSignal.timeout(3000) });
    return res.ok ? ((await res.json()) as HealthInfo) : null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ uji coba */

export interface TrialResult {
  ok: boolean;
  migrations: { from: number; to: number };
  doctor: { ok: number; warn: number; fail: number; failed: string[] };
  dryRun: { status: "ok" | "skipped" | "failed" | "uncertain"; detail: string };
  warnings: string[];
  /** galat tak terduga (mis. migrasi gagal) */
  error?: string;
}

export interface UpdateDeps {
  buildSteps: (dir: string) => Promise<BuildStep[]>;
  /** uji kode baru pada SALINAN data; default menjalankan `claudia update-selftest` dari folder baru */
  selfTest: (ctx: { stagingDir: string; skipDryRun: boolean; logFd: number }) => Promise<TrialResult>;
  services: ServiceControl;
  health: () => Promise<HealthInfo | null>;
  sleep: (ms: number) => Promise<void>;
  healthTimeoutMs: number;
  healthIntervalMs: number;
}

export function defaultDeps(): UpdateDeps {
  return {
    buildSteps: defaultBuildSteps,
    selfTest: defaultSelfTest,
    services: defaultServiceControl(),
    health: () => fetchHealth(loadConfig()),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    healthTimeoutMs: 60_000,
    healthIntervalMs: 1500,
  };
}

/** Pemeriksaan asap di folder baru, dijalankan sebagai proses terpisah dengan CLAUDIA_HOME = salinan data. */
async function defaultSelfTest(ctx: { stagingDir: string; skipDryRun: boolean; logFd: number }): Promise<TrialResult> {
  const db = openDb();
  let trial: string;
  try {
    trial = prepareTrialHome(db);
  } finally {
    db.close();
  }
  try {
    const cli = path.join(ctx.stagingDir, "apps", "cli", "dist", "main.js");
    if (!fs.existsSync(cli)) throw new UpdateError("Hasil bangun versi baru tidak lengkap (CLI tidak ditemukan).", "smoke");
    const r = await runCmd(process.execPath, [cli, "update-selftest", ...(ctx.skipDryRun ? ["--tanpa-uji-kering"] : [])], {
      cwd: ctx.stagingDir,
      timeoutMs: 8 * 60_000,
      env: { CLAUDIA_HOME: trial, CLAUDIA_APP_ROOT: ctx.stagingDir, CLAUDIA_LOG_SILENT: "1" },
    });
    const line = r.out.split("\n").reverse().find((l) => l.startsWith("{\"claudiaSelfTest\""));
    if (!line) throw new UpdateError(`Uji coba versi baru tidak menghasilkan laporan${r.timedOut ? " (waktu habis)" : ""}: ${r.out.slice(-400)}`, "smoke");
    return (JSON.parse(line) as { claudiaSelfTest: TrialResult }).claudiaSelfTest;
  } finally {
    rmrf(trial);
  }
}

/* -------------------------------------------------------------------- apply */

export interface ApplyOptions {
  appDir?: string;
  channel?: UpdateChannel;
  /** lewati dry-run job (doctor dan uji migrasi tetap jalan) */
  skipDryRun?: boolean;
  onProgress?: (msg: string) => void;
  deps?: Partial<UpdateDeps>;
  /** untuk uji: ganti pemeriksaan */
  check?: typeof checkForUpdate;
}

export interface UpdateApplyResult {
  status: "updated" | "uptodate";
  from: ReleaseInfo;
  to: ReleaseInfo;
  warnings: string[];
  /** false bila layanan tidak terdaftar sehingga verifikasi /api/health dilewati */
  healthVerified: boolean;
}

function backupDbTo(db: DB, file: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
}

function pruneBackups(dir: string, keep: number): void {
  const files = fs.readdirSync(dir).filter((f) => /^pre-update-.*\.db$/.test(f)).sort();
  while (files.length > keep) rmrf(path.join(dir, files.shift()!));
}

function logTail(file: string, fromSize: number): string {
  try {
    const buf = fs.readFileSync(file);
    return buf.subarray(Math.min(fromSize, buf.length)).toString("utf8").trim().split("\n").slice(-12).join("\n");
  } catch {
    return "";
  }
}

async function waitHealthy(deps: UpdateDeps, expectCommit: string): Promise<boolean> {
  const deadline = Date.now() + deps.healthTimeoutMs;
  for (;;) {
    const h = await deps.health();
    if (h && h.ok !== false && h.commit && h.commit.length >= 7 && expectCommit.startsWith(h.commit)) return true;
    if (Date.now() >= deadline) return false;
    await deps.sleep(deps.healthIntervalMs);
  }
}

function swap(appDir: string): void {
  const next = stagingDir(appDir);
  const prev = prevDir(appDir);
  rmrf(prev);
  fs.renameSync(appDir, prev);
  try {
    fs.renameSync(next, appDir);
  } catch (e) {
    fs.renameSync(prev, appDir); // kembalikan segera: `app` tidak boleh hilang
    throw e;
  }
}

function swapBack(appDir: string): void {
  const failed = `${appDir}.failed`;
  rmrf(failed);
  fs.renameSync(appDir, failed);
  fs.renameSync(prevDir(appDir), appDir);
  rmrf(failed);
}

/**
 * Perbarui Claudia ke versi terbaru kanal terpilih. Melempar UpdateError (pesan Indonesia) bila gagal;
 * dalam kasus itu versi lama tetap terpasang dan berjalan.
 */
export async function applyUpdate(opts: ApplyOptions = {}): Promise<UpdateApplyResult> {
  const appDir = opts.appDir ?? appRoot();
  const deps: UpdateDeps = { ...defaultDeps(), ...opts.deps };
  const warnings: string[] = [];
  const unlock = acquireLock();
  const db = openDb();
  let from: ReleaseInfo = { version: "", commit: "" };
  let target: LatestInfo | undefined;
  const step = (msg: string) => {
    updateLog(msg);
    opts.onProgress?.(msg);
    setUpdateState(db, { state: "applying", message: msg, pid: process.pid, action: "update", from: from.version, to: target ? releaseLabel(target) : undefined });
  };
  let logFd: number | undefined;
  try {
    step("Memeriksa pembaruan…");
    const check = await (opts.check ?? checkForUpdate)({ appDir, channel: opts.channel });
    from = check.current;
    target = check.latest;
    kvSet(db, CHECK_KEY, JSON.stringify(check));
    if (!check.available) {
      setUpdateState(db, { state: "done", message: "Claudia sudah versi terbaru.", action: "update" });
      return { status: "uptodate", from, to: check.current, warnings, healthVerified: false };
    }
    const label = releaseLabel(check.latest);
    step(`Memperbarui ${from.version} → ${label}`);
    updateLog(`dari ${from.commit} ke ${check.latest.commit} (${check.channel})`);

    // 1. cadangan database sebelum apa pun
    const schemaBefore = schemaVersion(db);
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const dbBackup = path.join(paths().backups, `pre-update-${stamp}.db`);
    backupDbTo(db, dbBackup);
    pruneBackups(paths().backups, 3);
    step("Database dicadangkan.");

    // 2. versi baru ke folder sandingan
    const next = stagingDir(appDir);
    rmrf(next);
    const source = await rawSource(appDir);
    fs.mkdirSync(paths().logs, { recursive: true });
    logFd = fs.openSync(updateLogFile(), "a");
    const logStart = fs.fstatSync(logFd).size;
    step("Mengunduh versi baru…");
    const clone = await runCmd("git", ["clone", "--quiet", "--no-checkout", "--", source!, next], { timeoutMs: 10 * 60_000, env: GIT_ENV, logFd });
    if (!clone.ok) throw new UpdateError(`Gagal mengunduh versi baru. ${maskUrl(logTail(updateLogFile(), logStart))}`.trim(), "fetch");
    const co = await git(next, ["checkout", "--quiet", "--detach", check.latest.commit], 120_000, logFd);
    if (!co.ok) throw new UpdateError("Versi baru tidak ditemukan di sumber pembaruan.", "fetch");

    // 3. pasang + bangun di sandingan
    for (const s of await deps.buildSteps(next)) {
      step(`${s.label}…`);
      const before = fs.fstatSync(logFd).size;
      const r = await runCmd(s.cmd, s.args, { cwd: next, timeoutMs: s.timeoutMs, env: { CI: "1", NEXT_TELEMETRY_DISABLED: "1", COREPACK_ENABLE_DOWNLOAD_PROMPT: "0" }, logFd });
      if (!r.ok) {
        throw new UpdateError(`${s.label} gagal${r.timedOut ? " (waktu habis)" : ""}. ${logTail(updateLogFile(), before)}`.trim(), "build");
      }
    }

    // 4. uji coba pada salinan data dengan kode baru
    step("Menguji versi baru pada salinan data…");
    const trial = await deps.selfTest({ stagingDir: next, skipDryRun: !!opts.skipDryRun, logFd });
    warnings.push(...trial.warnings);
    updateLog(`uji coba: migrasi ${trial.migrations.from}→${trial.migrations.to}, doctor gagal=${trial.doctor.fail}, dry-run=${trial.dryRun.status} ${trial.dryRun.detail}`);
    if (!trial.ok) {
      const why = [
        trial.error ?? "",
        trial.doctor.fail ? `doctor gagal: ${trial.doctor.failed.join(", ")}` : "",
        trial.dryRun.status === "failed" ? `dry-run job gagal: ${trial.dryRun.detail}` : "",
        !trial.error && !trial.doctor.fail && trial.dryRun.status !== "failed" ? "uji coba tidak lulus" : "",
      ].filter(Boolean).join("; ");
      throw new UpdateError(`Versi baru gagal uji coba (${why}).`, "smoke");
    }

    // 5. tukar folder, mulai ulang, verifikasi
    step("Menukar ke versi baru…");
    const meta: PreviousMeta = {
      version: from.version, commit: from.commit, toVersion: check.latest.version, toCommit: check.latest.commit,
      dbBackup, schemaBefore, schemaAfter: trial.migrations.to, at: nowIso(),
    };
    try {
      swap(appDir);
    } catch (e) {
      throw new UpdateError(`Gagal menukar folder aplikasi: ${(e as Error).message}`, "swap");
    }
    writeFileAtomic(prevFile(), JSON.stringify(meta, null, 2) + "\n");
    let healthVerified = false;
    try {
      step("Memulai ulang layanan…");
      const rs = await deps.services.restart();
      if (rs.restarted) {
        step("Menunggu versi baru siap…");
        if (!(await waitHealthy(deps, check.latest.commit))) throw new UpdateError("Versi baru tidak menjawab /api/health dalam batas waktu.", "health");
        healthVerified = true;
      } else if (rs.note) {
        warnings.push(rs.note);
      }
    } catch (e) {
      updateLog(`verifikasi gagal: ${(e as Error).message}; menukar kembali`);
      step("Versi baru bermasalah; kembali ke versi lama…");
      swapBack(appDir);
      rmrf(prevFile());
      await deps.services.restart().catch(() => undefined);
      const back = await waitHealthy({ ...deps, healthTimeoutMs: Math.min(deps.healthTimeoutMs, 30_000) }, from.commit).catch(() => false);
      throw new UpdateError(
        `Versi baru tidak berjalan baik (${(e as Error).message}). Claudia kembali ke versi lama${back ? " dan sudah berjalan lagi" : "; periksa dengan: claudia doctor"}.`,
        "health",
      );
    }

    updateConfig((c) => {
      c.update.available = undefined;
    });
    const to: ReleaseInfo = { version: check.latest.version, commit: check.latest.commit };
    setUpdateState(db, { state: "done", message: `Claudia diperbarui ke ${label}.`, action: "update", from: from.version, to: label });
    updateLog(`selesai: ${label}`);
    return { status: "updated", from, to, warnings, healthVerified };
  } catch (e) {
    rmrf(stagingDir(appDir));
    const msg = (e as Error).message;
    updateLog(`GAGAL: ${msg}`);
    setUpdateState(db, { state: "failed", message: msg, action: "update", from: from.version, to: target ? releaseLabel(target) : undefined });
    throw e;
  } finally {
    if (logFd !== undefined) fs.closeSync(logFd);
    db.close();
    unlock();
  }
}

/* ----------------------------------------------------------------- rollback */

export interface RollbackOptions {
  appDir?: string;
  /** auto: pulihkan database hanya bila skemanya berubah oleh pembaruan; yes/no memaksa */
  restoreDb?: "auto" | "yes" | "no";
  onProgress?: (msg: string) => void;
  deps?: Partial<UpdateDeps>;
}

export interface RollbackResult {
  to: ReleaseInfo;
  dbRestored: boolean;
  healthVerified: boolean;
  warnings: string[];
}

/** Kembali ke versi sebelum pembaruan terakhir (`app.prev`), memulihkan cadangan database bila perlu. */
export async function rollback(opts: RollbackOptions = {}): Promise<RollbackResult> {
  const appDir = opts.appDir ?? appRoot();
  const deps: UpdateDeps = { ...defaultDeps(), ...opts.deps };
  const warnings: string[] = [];
  const unlock = acquireLock();
  const db = openDb();
  const step = (msg: string) => {
    updateLog(msg);
    opts.onProgress?.(msg);
    setUpdateState(db, { state: "applying", message: msg, pid: process.pid, action: "rollback" });
  };
  let dbOpen = true;
  try {
    const meta = readPrevious();
    if (!meta || !fs.existsSync(prevDir(appDir))) {
      throw new UpdateError("Tidak ada versi sebelumnya untuk dikembalikan. (Hanya satu versi sebelumnya yang disimpan, dan hanya setelah claudia update.)", "nothing-to-rollback");
    }
    const schemaNow = schemaVersion(db);
    const mode = opts.restoreDb ?? "auto";
    const backupOk = !!meta.dbBackup && fs.existsSync(meta.dbBackup);
    const restore = mode !== "no" && backupOk && (mode === "yes" || schemaNow > meta.schemaBefore);
    if (mode === "yes" && !backupOk) throw new UpdateError("Cadangan database sebelum pembaruan tidak ditemukan.", "nothing-to-rollback");
    step(`Kembali ke ${meta.version}${restore ? " dan memulihkan database" : ""}…`);

    if (restore) {
      db.close();
      dbOpen = false;
      await deps.services.stop();
      const p = paths();
      fs.copyFileSync(p.db, `${p.db}.before-rollback`);
      for (const ext of ["-wal", "-shm"]) rmrf(p.db + ext);
      fs.copyFileSync(meta.dbBackup!, p.db);
    } else if (mode !== "no" && schemaNow > meta.schemaBefore && !backupOk) {
      warnings.push("Skema database berubah tetapi cadangannya tidak ada; database dibiarkan apa adanya.");
    }

    const bad = `${appDir}.bad`;
    rmrf(bad);
    fs.renameSync(appDir, bad);
    try {
      fs.renameSync(prevDir(appDir), appDir);
    } catch (e) {
      fs.renameSync(bad, appDir);
      throw new UpdateError(`Gagal menukar folder aplikasi: ${(e as Error).message}`, "swap");
    }
    rmrf(prevFile());

    let healthVerified = false;
    let restarted = true;
    if (restore) await deps.services.start();
    else {
      const rs = await deps.services.restart();
      restarted = rs.restarted;
      if (!rs.restarted && rs.note) warnings.push(rs.note);
    }
    if (restarted) {
      healthVerified = await waitHealthy(deps, meta.commit);
      if (!healthVerified) warnings.push("Versi lama belum menjawab /api/health; periksa dengan: claudia doctor");
    }
    rmrf(bad);
    const to: ReleaseInfo = { version: meta.version, commit: meta.commit };
    if (!dbOpen) {
      const db2 = openDb();
      setUpdateState(db2, { state: "done", message: `Claudia dikembalikan ke v${meta.version}.`, action: "rollback" });
      db2.close();
    } else {
      setUpdateState(db, { state: "done", message: `Claudia dikembalikan ke v${meta.version}.`, action: "rollback" });
    }
    updateConfig((c) => {
      c.update.available = undefined;
    });
    updateLog(`rollback selesai: ${meta.version} ${meta.commit}`);
    return { to, dbRestored: restore, healthVerified, warnings };
  } catch (e) {
    updateLog(`rollback GAGAL: ${(e as Error).message}`);
    try {
      const d = dbOpen ? db : openDb();
      setUpdateState(d, { state: "failed", message: (e as Error).message, action: "rollback" });
      if (!dbOpen) d.close();
    } catch {
      /* abaikan */
    }
    throw e;
  } finally {
    if (dbOpen) db.close();
    unlock();
  }
}

/* ------------------------------------------------------ pemeriksaan harian */

export interface UpdateTickDeps {
  db: DB;
  config: () => Config;
  /** default: checkAndStore */
  check?: () => Promise<CheckResult>;
  notify: (text: string) => Promise<void>;
  /** mulai pembaruan (dilepas dari daemon); dipanggil tanpa menunggu hasil */
  apply: () => void;
}

const QUIET_START = 3 * 60 + 30; // 03:30 waktu lokal
const QUIET_END = 6 * 60;

function localParts(now: Date, tz: string): { date: string; minutes: number } {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  } catch {
    parts = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  }
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return { date: `${g("year")}-${g("month")}-${g("day")}`, minutes: Number(g("hour")) * 60 + Number(g("minute")) };
}

export function updateNoticeText(r: Pick<CheckResult, "latest" | "notes">): string {
  const n = r.notes.length;
  const count = n === 0 ? "" : ` — ${n >= 20 ? "20+" : n} perbaikan`;
  return `Pembaruan Claudia tersedia: ${releaseLabel(r.latest)}${count}. Buka Pengaturan → Pembaruan.`;
}

/**
 * Dipanggil scheduler tiap tick. Sekali sehari setelah 03:30 (waktu lokal) memeriksa pembaruan; memberi tahu pemilik SEKALI per versi;
 * bila autoInstall menyala, memasang di jam sepi (03:30–06:00) saat tidak ada run berjalan dan tidak ada yang menunggu izin.
 */
export async function updateTick(deps: UpdateTickDeps, now = new Date()): Promise<void> {
  const { db } = deps;
  const cfg = deps.config();
  if (!cfg.update.autoCheck) return;
  const { date, minutes } = localParts(now, cfg.timezone);
  if (minutes < QUIET_START) return;
  if (getUpdateState(db).state === "applying") return;

  if (kvGet(db, "update.auto_day") !== date) {
    kvSet(db, "update.auto_day", date); // sekali sehari, juga bila gagal
    try {
      const r = await (deps.check ?? (() => checkAndStore(db)))();
      const key = `${r.channel}:${r.latest.ref === "main" ? r.latest.commit : r.latest.version}`;
      if (r.available && kvGet(db, "update.notified") !== key) {
        kvSet(db, "update.notified", key);
        await deps.notify(updateNoticeText(r));
      }
    } catch (e) {
      logger().warn({ err: (e as Error).message }, "cek pembaruan harian gagal");
    }
  }

  if (!cfg.update.autoInstall || minutes >= QUIET_END) return;
  const cached = getCachedCheck(db);
  if (!cached?.available) return;
  const key = `${cached.channel}:${cached.latest.commit}`;
  if (kvGet(db, "update.auto_install_try") === key) return; // satu percobaan per versi
  const n = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
  const busy = n("SELECT COUNT(*) AS n FROM runs WHERE status IN ('running','waiting_approval')") + n("SELECT COUNT(*) AS n FROM approvals WHERE status = 'pending'");
  if (busy > 0) return;
  kvSet(db, "update.auto_install_try", key);
  updateLog(`autoInstall: memulai pembaruan ke ${releaseLabel(cached.latest)}`);
  deps.apply();
}
