import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  initHome, getRolePack, mergeWithPack, writePersona, loadConfig, updateConfig, openDb, kvGet, kvSet, paths, enqueueRun,
  checkForUpdate, applyUpdate, rollback, updateStatus, updateTick, checkAndStore, getUpdateState, setUpdateState,
  setUpdateSource, getUpdateSource, maskUrl, prepareTrialHome, readPrevious, updateNoticeText, pnpmVersionFrom,
  UpdateError, currentRelease,
  type UpdateDeps, type TrialResult, type CheckResult, type ServiceControl,
} from "../src/index.js";

vi.setConfig({ testTimeout: 90_000, hookTimeout: 90_000 });

const g = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } }).trim();

interface Fixture {
  root: string;
  remote: string;
  work: string;
  app: string;
  release: (version: string, subject: string, tag?: string) => string;
  home: string;
}

let fx: Fixture;
const savedHome = process.env.CLAUDIA_HOME;

/** Remote bare + working clone untuk membuat rilis + `app` (klon yang dipakai Claudia). Tanpa jaringan. */
function makeFixture(): Fixture {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "claudia-update-"));
  const remote = path.join(root, "remote.git");
  const work = path.join(root, "work");
  const app = path.join(root, "home", "app");
  const home = path.join(root, "home");
  fs.mkdirSync(home, { recursive: true });
  g(root, "init", "--bare", "--initial-branch=main", remote);
  g(root, "clone", "--quiet", remote, work);
  g(work, "config", "user.email", "t@example.com");
  g(work, "config", "user.name", "Tester");
  g(work, "checkout", "-q", "-b", "main");
  const release = (version: string, subject: string, tag?: string) => {
    fs.writeFileSync(
      path.join(work, "package.json"),
      JSON.stringify({ name: "claudia", version, packageManager: "pnpm@10.28.0" }) + "\n",
    );
    fs.writeFileSync(path.join(work, "CHANGELOG.txt"), `${version} ${subject}\n`);
    g(work, "add", "-A");
    g(work, "commit", "-q", "-m", subject);
    if (tag) g(work, "tag", tag);
    g(work, "push", "-q", "origin", "main", "--tags");
    return g(work, "rev-parse", "HEAD");
  };
  release("0.1.0", "Rilis awal", "v0.1.0");
  g(root, "clone", "--quiet", remote, app);
  return { root, remote, work, app, release, home };
}

const okTrial: TrialResult = {
  ok: true,
  migrations: { from: 3, to: 3 },
  doctor: { ok: 5, warn: 0, fail: 0, failed: [] },
  dryRun: { status: "skipped", detail: "uji" },
  warnings: [],
};

/** Layanan palsu; health memantulkan commit kode yang SEDANG ada di folder app (seolah daemon dimulai ulang dari situ). */
function fakeDeps(app: string, over: Partial<UpdateDeps> = {}): Partial<UpdateDeps> & { calls: string[] } {
  const calls: string[] = [];
  const services: ServiceControl = {
    restart: async () => (calls.push("restart"), { restarted: true }),
    stop: async () => void calls.push("stop"),
    start: async () => void calls.push("start"),
  };
  return {
    calls,
    buildSteps: async () => [{ label: "Bangun palsu", cmd: process.execPath, args: ["-e", "require('fs').writeFileSync('built.txt','ok')"], timeoutMs: 20_000 }],
    selfTest: async () => okTrial,
    services,
    health: async () => ({ ok: true, version: "x", commit: (await currentRelease(app)).commit.slice(0, 7) }),
    sleep: async () => undefined,
    healthTimeoutMs: 200,
    healthIntervalMs: 1,
    ...over,
  };
}

const pkgVersion = (dir: string) => JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")).version as string;

beforeEach(() => {
  fx = makeFixture();
  process.env.CLAUDIA_HOME = fx.home;
  initHome().db.close();
});

/** Persona minimal agar run bisa diantre (kunci asing runs.persona_id). */
function seedPersona(db: ReturnType<typeof openDb>) {
  writePersona(db, mergeWithPack({ id: "x", name: "X" }, getRolePack("umum")));
}

afterEach(() => {
  process.env.CLAUDIA_HOME = savedHome;
  fs.rmSync(fx.root, { recursive: true, force: true });
});

describe("checkForUpdate", () => {
  it("kanal stable: tag v* terbaru, bukan commit main yang belum bertanda", async () => {
    let r = await checkForUpdate({ appDir: fx.app, channel: "stable" });
    expect(r.available).toBe(false);
    expect(r.current.version).toBe("0.1.0");

    fx.release("0.1.1", "Perbaiki rekap tugas", "v0.1.1");
    fx.release("0.1.2", "Perbaiki jadwal", "v0.1.2-beta.1"); // prarilis diabaikan
    fx.release("0.1.3", "Belum dirilis"); // tanpa tag
    r = await checkForUpdate({ appDir: fx.app, channel: "stable" });
    expect(r.available).toBe(true);
    expect(r.latest.ref).toBe("v0.1.1");
    expect(r.latest.version).toBe("0.1.1");
    expect(r.notes).toEqual(["Perbaiki rekap tugas"]);
    expect(r.source).toBe(fx.remote);
  });

  it("memilih versi tertinggi secara semver (v0.10.0 > v0.9.0)", async () => {
    fx.release("0.9.0", "Sembilan", "v0.9.0");
    fx.release("0.10.0", "Sepuluh", "v0.10.0");
    const r = await checkForUpdate({ appDir: fx.app, channel: "stable" });
    expect(r.latest.ref).toBe("v0.10.0");
  });

  it("kanal main: HEAD main di remote, versi dari package.json di commit itu", async () => {
    const c1 = fx.release("0.2.0", "Fitur A");
    const c2 = fx.release("0.2.0", "Fitur B");
    const r = await checkForUpdate({ appDir: fx.app, channel: "main" });
    expect(r.available).toBe(true);
    expect(r.latest.commit).toBe(c2);
    expect(r.latest.ref).toBe("main");
    expect(r.latest.version).toBe("0.2.0");
    expect(r.notes).toEqual(["Fitur B", "Fitur A"]);
    expect(c1).not.toBe(c2);
  });

  it("tidak menawarkan versi lebih lama saat app sudah di depan tag", async () => {
    fx.release("0.1.1", "Rilis", "v0.1.1");
    fx.release("0.1.2", "Setelah rilis");
    g(fx.app, "pull", "--quiet");
    const r = await checkForUpdate({ appDir: fx.app, channel: "stable" });
    expect(r.available).toBe(false);
  });

  it("tanpa remote origin: pesan sumber belum diatur; --sumber memperbaikinya", async () => {
    g(fx.app, "remote", "remove", "origin");
    await expect(checkForUpdate({ appDir: fx.app, channel: "stable" })).rejects.toMatchObject({ code: "no-source", message: expect.stringContaining("Sumber pembaruan belum diatur") });
    const src = await getUpdateSource(fx.app);
    expect(src.configured).toBe(false);
    expect(src.hint).toContain("claudia update --sumber");
    await setUpdateSource(fx.remote, fx.app);
    expect((await getUpdateSource(fx.app)).configured).toBe(true);
    expect((await checkForUpdate({ appDir: fx.app, channel: "stable" })).available).toBe(false);
  });

  it("bukan repo git, URL sumber tidak aman, dan remote tak terjangkau memberi pesan jelas", async () => {
    const plain = path.join(fx.root, "plain");
    fs.mkdirSync(plain);
    await expect(checkForUpdate({ appDir: plain, channel: "stable" })).rejects.toMatchObject({ code: "not-git" });
    await expect(setUpdateSource("--upload-pack=evil", fx.app)).rejects.toMatchObject({ code: "bad-source" });
    await expect(setUpdateSource("ext::sh -c touch /tmp/x", fx.app)).rejects.toMatchObject({ code: "bad-source" });
    g(fx.app, "remote", "set-url", "origin", path.join(fx.root, "tidak-ada.git"));
    await expect(checkForUpdate({ appDir: fx.app, channel: "stable", fetchTimeoutMs: 10_000 })).rejects.toMatchObject({ code: "fetch" });
  });

  it("kanal stable tanpa tag v* memberi saran", async () => {
    g(fx.work, "tag", "-d", "v0.1.0");
    g(fx.work, "push", "-q", "origin", ":refs/tags/v0.1.0");
    g(fx.app, "tag", "-d", "v0.1.0");
    await expect(checkForUpdate({ appDir: fx.app, channel: "stable" })).rejects.toMatchObject({ code: "no-release" });
  });

  it("URL dengan kredensial disamarkan", () => {
    expect(maskUrl("https://user:ghp_secret@github.com/a/b.git")).toBe("https://***@github.com/a/b.git");
    expect(maskUrl("git@github.com:a/b.git")).toBe("git@github.com:a/b.git");
  });
});

describe("applyUpdate: tukar folder", () => {
  it("memasang versi baru di sandingan, menukar, menyimpan satu versi sebelumnya", async () => {
    fx.release("0.1.1", "Perbaiki A", "v0.1.1");
    const deps = fakeDeps(fx.app);
    const steps: string[] = [];
    const r = await applyUpdate({ appDir: fx.app, channel: "stable", deps, onProgress: (m) => steps.push(m) });
    expect(r.status).toBe("updated");
    expect(r.healthVerified).toBe(true);
    expect(pkgVersion(fx.app)).toBe("0.1.1");
    expect(fs.readFileSync(path.join(fx.app, "built.txt"), "utf8")).toBe("ok"); // dibangun di sandingan lalu ikut tertukar
    expect(pkgVersion(`${fx.app}.prev`)).toBe("0.1.0");
    expect(fs.existsSync(`${fx.app}.next`)).toBe(false);
    expect(deps.calls).toEqual(["restart"]);
    const meta = readPrevious()!;
    expect(meta.version).toBe("0.1.0");
    expect(meta.toVersion).toBe("0.1.1");
    expect(fs.existsSync(meta.dbBackup!)).toBe(true);
    expect(steps.join("|")).toContain("Menguji versi baru");
    expect(g(fx.app, "status", "--porcelain")).toBe("?? built.txt"); // tidak ada perubahan selain hasil bangun
    const db = openDb();
    expect(getUpdateState(db)).toMatchObject({ state: "done" });
    db.close();
    expect(fs.readFileSync(path.join(paths().logs, "update.log"), "utf8")).toContain("selesai: v0.1.1");
    // pembaruan kedua mengganti app.prev (tepat satu versi sebelumnya)
    fx.release("0.1.2", "Perbaiki B", "v0.1.2");
    await applyUpdate({ appDir: fx.app, channel: "stable", deps: fakeDeps(fx.app) });
    expect(pkgVersion(`${fx.app}.prev`)).toBe("0.1.1");
    expect(readPrevious()!.version).toBe("0.1.1");
  });

  it("sudah terbaru: tidak menyentuh apa pun dan tidak memulai ulang", async () => {
    const deps = fakeDeps(fx.app);
    const r = await applyUpdate({ appDir: fx.app, channel: "stable", deps });
    expect(r.status).toBe("uptodate");
    expect(deps.calls).toEqual([]);
    expect(fs.existsSync(`${fx.app}.prev`)).toBe(false);
  });

  it("verifikasi /api/health gagal: tukar balik otomatis ke versi lama dan mulai ulang lagi", async () => {
    fx.release("0.1.1", "Rusak", "v0.1.1");
    const old = (await currentRelease(fx.app)).commit.slice(0, 7);
    const deps = fakeDeps(fx.app, { health: async () => ({ ok: true, commit: old }) }); // daemon baru tidak pernah naik
    await expect(applyUpdate({ appDir: fx.app, channel: "stable", deps })).rejects.toMatchObject({ code: "health", message: expect.stringContaining("kembali ke versi lama") });
    expect(pkgVersion(fx.app)).toBe("0.1.0");
    expect(fs.existsSync(`${fx.app}.prev`)).toBe(false);
    expect(fs.existsSync(`${fx.app}.next`)).toBe(false);
    expect(fs.existsSync(`${fx.app}.failed`)).toBe(false);
    expect(readPrevious()).toBeNull();
    expect(deps.calls).toEqual(["restart", "restart"]);
    const db = openDb();
    expect(getUpdateState(db)).toMatchObject({ state: "failed" });
    db.close();
  });

  it("health tidak menjawab sama sekali: tukar balik", async () => {
    fx.release("0.1.1", "Mati", "v0.1.1");
    let n = 0;
    const deps = fakeDeps(fx.app, { health: async () => (++n <= 1000 ? null : null) });
    await expect(applyUpdate({ appDir: fx.app, channel: "stable", deps })).rejects.toBeInstanceOf(UpdateError);
    expect(pkgVersion(fx.app)).toBe("0.1.0");
  });

  it("build gagal: versi lama tak tersentuh, sandingan dibersihkan, layanan tidak dimulai ulang", async () => {
    fx.release("0.1.1", "Tak bisa dibangun", "v0.1.1");
    const deps = fakeDeps(fx.app, {
      buildSteps: async () => [{ label: "Membangun", cmd: process.execPath, args: ["-e", "console.error('BOOM tsc'); process.exit(3)"], timeoutMs: 20_000 }],
    });
    await expect(applyUpdate({ appDir: fx.app, channel: "stable", deps })).rejects.toMatchObject({ code: "build", message: expect.stringContaining("BOOM tsc") });
    expect(pkgVersion(fx.app)).toBe("0.1.0");
    expect(fs.existsSync(`${fx.app}.next`)).toBe(false);
    expect(fs.existsSync(`${fx.app}.prev`)).toBe(false);
    expect(deps.calls).toEqual([]);
  });

  it("uji coba (migrasi/doctor/dry-run) gagal: versi lama tetap", async () => {
    fx.release("0.1.1", "Migrasi rusak", "v0.1.1");
    const bad: TrialResult = { ...okTrial, ok: false, doctor: { ok: 1, warn: 0, fail: 1, failed: ["Database"] } };
    const deps = fakeDeps(fx.app, { selfTest: async () => bad });
    await expect(applyUpdate({ appDir: fx.app, channel: "stable", deps })).rejects.toMatchObject({ code: "smoke", message: expect.stringContaining("Database") });
    expect(pkgVersion(fx.app)).toBe("0.1.0");
    expect(fs.existsSync(`${fx.app}.next`)).toBe(false);
    expect(deps.calls).toEqual([]);
  });

  it("layanan tidak terpasang: tetap tertukar, verifikasi dilewati dengan peringatan", async () => {
    fx.release("0.1.1", "Tanpa launchd", "v0.1.1");
    const deps = fakeDeps(fx.app);
    deps.services = { ...deps.services!, restart: async () => ({ restarted: false, note: "Layanan belum terpasang." }) };
    const r = await applyUpdate({ appDir: fx.app, channel: "stable", deps });
    expect(r.healthVerified).toBe(false);
    expect(r.warnings).toContain("Layanan belum terpasang.");
    expect(pkgVersion(fx.app)).toBe("0.1.1");
  });

  it("dua pembaruan bersamaan ditolak oleh kunci", async () => {
    fx.release("0.1.1", "A", "v0.1.1");
    fs.writeFileSync(path.join(fx.home, ".update.lock"), String(process.ppid)); // proses lain yang hidup
    await expect(applyUpdate({ appDir: fx.app, channel: "stable", deps: fakeDeps(fx.app) })).rejects.toMatchObject({ code: "busy" });
  });
});

describe("rollback", () => {
  async function updated() {
    fx.release("0.1.1", "Perbaiki A", "v0.1.1");
    const db = openDb();
    kvSet(db, "marker", "sebelum");
    db.close();
    await applyUpdate({ appDir: fx.app, channel: "stable", deps: fakeDeps(fx.app) });
  }

  it("mengembalikan folder lama; database tidak dipulihkan bila skema sama", async () => {
    await updated();
    const db = openDb();
    kvSet(db, "marker", "sesudah");
    db.close();
    const deps = fakeDeps(fx.app);
    const r = await rollback({ appDir: fx.app, deps });
    expect(r.to.version).toBe("0.1.0");
    expect(r.dbRestored).toBe(false);
    expect(pkgVersion(fx.app)).toBe("0.1.0");
    expect(fs.existsSync(`${fx.app}.prev`)).toBe(false);
    expect(fs.existsSync(`${fx.app}.bad`)).toBe(false);
    expect(readPrevious()).toBeNull();
    expect(deps.calls).toEqual(["restart"]);
    const d2 = openDb();
    expect(kvGet(d2, "marker")).toBe("sesudah");
    d2.close();
    await expect(rollback({ appDir: fx.app, deps })).rejects.toMatchObject({ code: "nothing-to-rollback" });
  });

  it("restoreDb=yes memulihkan cadangan database pra-pembaruan (dan menyimpan salinan sebelum rollback)", async () => {
    await updated();
    const db = openDb();
    kvSet(db, "marker", "sesudah");
    db.close();
    const deps = fakeDeps(fx.app);
    const r = await rollback({ appDir: fx.app, restoreDb: "yes", deps });
    expect(r.dbRestored).toBe(true);
    expect(deps.calls).toEqual(["stop", "start"]);
    const d2 = openDb();
    expect(kvGet(d2, "marker")).toBe("sebelum");
    d2.close();
    expect(fs.existsSync(`${paths().db}.before-rollback`)).toBe(true);
  });

  it("restoreDb=auto memulihkan bila skema berubah sejak sebelum pembaruan", async () => {
    await updated();
    const meta = readPrevious()!;
    fs.writeFileSync(path.join(fx.home, ".previous-version"), JSON.stringify({ ...meta, schemaBefore: 0 }));
    const r = await rollback({ appDir: fx.app, deps: fakeDeps(fx.app) });
    expect(r.dbRestored).toBe(true);
  });
});

describe("status, penyimpanan hasil, dan state", () => {
  it("checkAndStore menulis cache + config.update; updateStatus membacanya tanpa jaringan", async () => {
    fx.release("0.1.1", "Perbaiki A", "v0.1.1");
    const db = openDb();
    const r = await checkAndStore(db, { appDir: fx.app, channel: "stable" });
    expect(r.available).toBe(true);
    const cfg = loadConfig();
    expect(cfg.update.available).toBe("0.1.1");
    expect(cfg.update.lastCheckedAt).toBe(r.checkedAt);
    const st = await updateStatus(db, cfg, { appDir: fx.app });
    expect(st).toMatchObject({ available: true, channel: "stable", autoCheck: true, autoInstall: false, canRollback: false });
    expect(st.latest?.version).toBe("0.1.1");
    expect(st.notes).toEqual(["Perbaiki A"]);
    expect(st.state.state).toBe("idle");
    db.close();
  });

  it("gagal periksa menyimpan galat tetapi tidak merusak hasil lama", async () => {
    const db = openDb();
    g(fx.app, "remote", "remove", "origin");
    await expect(checkAndStore(db, { appDir: fx.app, channel: "stable" })).rejects.toBeInstanceOf(UpdateError);
    const st = await updateStatus(db, loadConfig(), { appDir: fx.app });
    expect(st.checkError).toContain("Sumber pembaruan belum diatur");
    expect(st.source.configured).toBe(false);
    db.close();
  });

  it("hasil periksa dari versi lain dianggap basi (sesudah pembaruan tidak lagi 'tersedia')", async () => {
    fx.release("0.1.1", "A", "v0.1.1");
    const db = openDb();
    await checkAndStore(db, { appDir: fx.app, channel: "stable" });
    await applyUpdate({ appDir: fx.app, channel: "stable", deps: fakeDeps(fx.app) });
    const st = await updateStatus(db, loadConfig(), { appDir: fx.app });
    expect(st.available).toBe(false);
    expect(st.canRollback).toBe(true);
    expect(st.previous?.version).toBe("0.1.0");
    db.close();
  });

  it("state 'applying' dari proses yang sudah mati terbaca gagal", () => {
    const db = openDb();
    setUpdateState(db, { state: "applying", message: "Membangun…", pid: 2_147_483_000, at: new Date(Date.now() - 60_000).toISOString() });
    expect(getUpdateState(db)).toMatchObject({ state: "failed" });
    setUpdateState(db, { state: "applying", message: "Membangun…", pid: process.pid });
    expect(getUpdateState(db).state).toBe("applying");
    db.close();
  });

  it("pnpmVersionFrom membaca packageManager", () => {
    expect(pnpmVersionFrom(fx.work)).toBe("10.28.0");
    expect(pnpmVersionFrom(fx.root)).toBeNull();
  });
});

describe("prepareTrialHome", () => {
  it("menyalin data tanpa menyentuh asli, membatalkan run antre, mengalihkan port API", () => {
    const db = openDb();
    seedPersona(db);
    const run = enqueueRun(db, { personaId: "x", source: "manual", prompt: "kerja nyata" });
    const port = loadConfig().apiPort;
    const dir = prepareTrialHome(db);
    expect(dir.startsWith(fx.home)).toBe(true);
    const copy = openDb(path.join(dir, "claudia.db"));
    expect((copy.prepare("SELECT status FROM runs WHERE id = ?").get(run.id) as { status: string }).status).toBe("canceled");
    copy.close();
    expect((db.prepare("SELECT status FROM runs WHERE id = ?").get(run.id) as { status: string }).status).toBe("queued");
    const cfg = JSON.parse(fs.readFileSync(path.join(dir, "config.json"), "utf8"));
    expect(cfg.apiPort).not.toBe(port);
    expect(fs.statSync(path.join(dir, "config.json")).mode & 0o777).toBe(0o600);
    db.close();
  });
});

describe("updateTick: cek harian, notifikasi sekali per versi, autoInstall", () => {
  const WIB = (hhmm: string, day = "2026-12-12") => new Date(`${day}T${hhmm}:00+07:00`);
  const result = (version: string, notes = ["a", "b", "c"]): CheckResult => ({
    channel: "stable",
    current: { version: "0.1.0", commit: "a".repeat(40) },
    latest: { version, commit: `${version}`.padEnd(40, "b"), ref: `v${version}` },
    available: true,
    notes,
    checkedAt: new Date().toISOString(),
    source: "x",
  });

  function harness(r: () => CheckResult) {
    const db = openDb();
    const sent: string[] = [];
    let applies = 0;
    let checks = 0;
    const deps = {
      db,
      config: () => loadConfig(),
      check: async () => {
        checks++;
        const x = r();
        kvSet(db, "update.check", JSON.stringify(x));
        return x;
      },
      notify: async (t: string) => void sent.push(t),
      apply: () => void applies++,
    };
    return { db, deps, sent, count: () => ({ applies, checks }) };
  }

  it("tidak memeriksa sebelum 03:30 lokal; sekali sehari sesudahnya; notifikasi sekali per versi", async () => {
    const h = harness(() => result("0.2.1"));
    await updateTick(h.deps, WIB("03:00"));
    expect(h.count().checks).toBe(0);
    await updateTick(h.deps, WIB("03:31"));
    await updateTick(h.deps, WIB("03:32"));
    await updateTick(h.deps, WIB("15:00"));
    expect(h.count().checks).toBe(1);
    expect(h.sent).toEqual(["Pembaruan Claudia tersedia: v0.2.1 — 3 perbaikan. Buka Pengaturan → Pembaruan."]);
    await updateTick(h.deps, WIB("03:40", "2026-12-13")); // hari berikutnya, versi sama: cek lagi tetapi tidak notifikasi lagi
    expect(h.count().checks).toBe(2);
    expect(h.sent).toHaveLength(1);
    await updateTick({ ...h.deps, check: async () => result("0.2.2", []) }, WIB("03:40", "2026-12-14"));
    expect(h.sent).toHaveLength(2);
    expect(h.sent[1]).toBe("Pembaruan Claudia tersedia: v0.2.2. Buka Pengaturan → Pembaruan.");
    h.db.close();
  });

  it("autoCheck mati: tidak melakukan apa pun", async () => {
    updateConfig((c) => void (c.update.autoCheck = false));
    const h = harness(() => result("0.2.1"));
    await updateTick(h.deps, WIB("04:00"));
    expect(h.count().checks).toBe(0);
    h.db.close();
  });

  it("autoInstall hanya di jam sepi, tanpa run berjalan / menunggu izin, sekali per versi", async () => {
    updateConfig((c) => void (c.update.autoInstall = true));
    const h = harness(() => result("0.2.1"));
    seedPersona(h.db);
    const running = enqueueRun(h.db, { personaId: "x", source: "manual", prompt: "p" });
    h.db.prepare("UPDATE runs SET status = 'running' WHERE id = ?").run(running.id);
    await updateTick(h.deps, WIB("03:45"));
    expect(h.count().applies).toBe(0); // ada run berjalan
    h.db.prepare("UPDATE runs SET status = 'succeeded' WHERE id = ?").run(running.id);
    await updateTick(h.deps, WIB("03:50"));
    expect(h.count().applies).toBe(1);
    await updateTick(h.deps, WIB("03:55"));
    expect(h.count().applies).toBe(1); // satu percobaan per versi
    h.db.close();
  });

  it("autoInstall tidak jalan di luar jam sepi dan menunggu bila ada approval pending", async () => {
    updateConfig((c) => void (c.update.autoInstall = true));
    const h = harness(() => result("0.2.1"));
    await updateTick(h.deps, WIB("09:00"));
    expect(h.count().applies).toBe(0);
    h.db.close();
    const h2 = harness(() => result("0.2.1"));
    seedPersona(h2.db);
    const run = enqueueRun(h2.db, { personaId: "x", source: "manual", prompt: "p" });
    h2.db.prepare("UPDATE runs SET status = 'waiting_approval' WHERE id = ?").run(run.id);
    await updateTick(h2.deps, WIB("04:00", "2026-12-13"));
    expect(h2.count().applies).toBe(0);
    h2.db.close();
  });

  it("teks pemberitahuan: kanal main memakai commit pendek", () => {
    expect(updateNoticeText({ latest: { version: "0.1.0", commit: "abcdef1234", ref: "main" }, notes: ["x"] })).toBe(
      "Pembaruan Claudia tersedia: main abcdef1 — 1 perbaikan. Buka Pengaturan → Pembaruan.",
    );
  });
});
