import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { beforeAll, afterAll, describe, it, expect, vi } from "vitest";
import { initHome, Worker, Scheduler, loadConfig, openDb, kvGet, kvSet, maskUrl, setUpdateState, getUpdateState, paths, type DB, type Config } from "@claudia/core";
import { buildServer } from "../src/server.js";
import { liveConfig } from "../src/context.js";

vi.setConfig({ testTimeout: 90_000, hookTimeout: 90_000 });

const g = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

let root: string;
let remote: string;
let work: string;
let appDir: string;
let db: DB;
let config: Config;
let app: ReturnType<typeof buildServer>;
let auth: Record<string, string>;
const spawned: { cmd: string; args: string[]; env: NodeJS.ProcessEnv }[] = [];

function release(version: string, subject: string, tag?: string) {
  fs.writeFileSync(path.join(work, "package.json"), JSON.stringify({ name: "claudia", version }) + "\n");
  fs.writeFileSync(path.join(work, "CHANGELOG.txt"), `${version} ${subject}\n`);
  g(work, "add", "-A");
  g(work, "commit", "-q", "-m", subject);
  if (tag) g(work, "tag", tag);
  g(work, "push", "-q", "origin", "main", "--tags");
}

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "claudia-update-api-"));
  remote = path.join(root, "remote.git");
  work = path.join(root, "work");
  appDir = path.join(root, "app");
  g(root, "init", "--bare", "--initial-branch=main", remote);
  g(root, "clone", "--quiet", remote, work);
  g(work, "config", "user.email", "t@example.com");
  g(work, "config", "user.name", "Tester");
  g(work, "checkout", "-q", "-b", "main");
  release("0.1.0", "Rilis awal", "v0.1.0");
  g(root, "clone", "--quiet", remote, appDir);

  ({ db, config } = initHome());
  const cfg = liveConfig(config);
  app = buildServer({
    db, config: cfg, worker: new Worker({ db, config: cfg }), scheduler: new Scheduler({ db, config: cfg }),
    startedAt: new Date(), version: "0.1.0", commit: "abc1234",
    updateDeps: {
      appDir,
      cliPath: "/app/apps/cli/dist/main.js",
      spawnDetached: (cmd, args, env) => (spawned.push({ cmd, args, env }), { pid: process.pid }),
    },
  });
  auth = { authorization: `Bearer ${config.apiToken}` };
});

afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const get = async (url: string) => app.inject({ url, headers: auth });
const send = async (method: "POST" | "PUT", url: string, payload: unknown = {}) => app.inject({ method, url, headers: auth, payload: payload as object });

describe("API pembaruan", () => {
  it("PUT sumber memerlukan token, memvalidasi HTTPS/SSH/path absolut, dan menghapus cache sumber lama", async () => {
    expect((await app.inject({ method: "PUT", url: "/api/update/source", payload: { url: remote } })).statusCode).toBe(401);
    for (const url of ["", "repo/relatif", "http://example.com/a.git", "file:///tmp/a.git", "ext::sh -c evil", "--upload-pack=x", "https://", "https://example.com/a\n.git"]) {
      const r = await send("PUT", "/api/update/source", { url });
      expect(r.statusCode, url).toBe(400);
      expect(r.json().error).toMatch(/sumber/i);
    }
    expect((await send("PUT", "/api/update/source", {})).statusCode).toBe(400);
    for (const url of ["https://github.com/pemilik/claudia.git", "ssh://git@github.com/pemilik/claudia.git", "git@github.com:pemilik/claudia.git", remote]) {
      kvSet(db, "update.check", "hasil sumber lama");
      const r = await send("PUT", "/api/update/source", { url: ` ${url} ` });
      expect(r.statusCode, r.body).toBe(200);
      expect(r.json().source).toEqual({ configured: true, url: maskUrl(url) });
      expect(g(appDir, "remote", "get-url", "origin")).toBe(url);
    }
    setUpdateState(db, { state: "applying", message: "Uji", pid: process.pid });
    expect((await send("PUT", "/api/update/source", { url: remote })).statusCode).toBe(409);
    setUpdateState(db, { state: "idle", message: "" });
    expect(kvGet(db, "update.check")).toBe("");
  });
  it("wajib token; /api/health memuat versi dan commit", async () => {
    expect((await app.inject({ url: "/api/update" })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/api/update/apply", payload: {} })).statusCode).toBe(401);
    const h = (await app.inject({ url: "/api/health" })).json();
    expect(h).toMatchObject({ ok: true, version: "0.1.0", commit: "abc1234" });
  });

  it("GET /api/update: status awal tanpa menyentuh jaringan", async () => {
    const r = await get("/api/update");
    expect(r.statusCode).toBe(200);
    const s = r.json();
    expect(s).toMatchObject({
      state: { state: "idle" }, channel: "stable", autoCheck: true, autoInstall: false, available: false, latest: null,
      canRollback: false, previous: null, busy: { running: 0, waitingApproval: 0 },
    });
    expect(s.current.version).toBe("0.1.0");
    expect(s.source).toEqual({ configured: true, url: remote });
  });

  it("POST /api/update/check menemukan rilis baru dan GET menyajikan catatan dari cache", async () => {
    release("0.1.1", "Perbaiki rekap tugas", "v0.1.1");
    const r = await send("POST", "/api/update/check");
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ available: true, error: null, latest: { version: "0.1.1", ref: "v0.1.1" }, notes: ["Perbaiki rekap tugas"] });
    expect(kvGet(db, "update.check")).toContain("0.1.1");
    expect(loadConfig().update.available).toBe("0.1.1");
    const s = (await get("/api/update")).json();
    expect(s.available).toBe(true);
    expect(s.lastCheckedAt).toBeTruthy();
    expect(s.state.state).toBe("idle");
  });

  it("tanpa remote origin: status memberi petunjuk, check mengembalikan pesan, apply ditolak", async () => {
    g(appDir, "remote", "rename", "origin", "asal");
    const s = (await get("/api/update")).json();
    expect(s.source).toMatchObject({ configured: false, url: null });
    expect(s.source.hint).toContain("claudia update --sumber");
    const c = (await send("POST", "/api/update/check")).json();
    expect(c.error).toContain("Sumber pembaruan belum diatur");
    const a = await send("POST", "/api/update/apply");
    expect(a.statusCode).toBe(409);
    expect(a.json().error).toContain("Sumber pembaruan belum diatur");
    expect(spawned).toHaveLength(0);
    g(appDir, "remote", "rename", "asal", "origin");
  });

  it("PUT /api/update/settings mengubah kanal dan sakelar; masukan salah ditolak", async () => {
    const r = await send("PUT", "/api/update/settings", { channel: "main", autoInstall: true, autoCheck: false });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ channel: "main", autoInstall: true, autoCheck: false, available: false });
    expect(loadConfig().update).toMatchObject({ channel: "main", autoInstall: true, autoCheck: false });
    expect((await send("PUT", "/api/update/settings", { channel: "nightly" })).statusCode).toBe(400);
    await send("PUT", "/api/update/settings", { channel: "stable", autoInstall: false, autoCheck: true });
  });

  it("POST /api/update/apply: 202, proses terlepas dijalankan, state applying di kv; kedua kali 409", async () => {
    const r = await send("POST", "/api/update/apply");
    expect(r.statusCode).toBe(202);
    expect(r.json()).toMatchObject({ state: "applying" });
    expect(spawned).toHaveLength(1);
    expect(spawned[0]!.cmd).toBe(process.execPath);
    expect(spawned[0]!.args).toEqual(["/app/apps/cli/dist/main.js", "update", "--ya"]);
    expect(spawned[0]!.env.CLAUDIA_HOME).toBe(paths().home);
    const s = (await get("/api/update")).json();
    expect(s.state).toMatchObject({ state: "applying", action: "update" });
    expect(JSON.parse(kvGet(db, "update.state")!).state).toBe("applying");

    const again = await send("POST", "/api/update/apply");
    expect(again.statusCode).toBe(409);
    expect((await send("POST", "/api/update/check")).statusCode).toBe(409);
    expect(spawned).toHaveLength(1);

    // proses terlepas selesai (ditulisnya sendiri ke kv); UI yang polling melihat 'done'
    setUpdateState(db, { state: "done", message: "Claudia diperbarui ke v0.1.1.", action: "update" });
    expect((await get("/api/update")).json().state).toMatchObject({ state: "done", message: expect.stringContaining("v0.1.1") });
  });

  it("apply dengan skipDryRun meneruskan --tanpa-uji-kering", async () => {
    spawned.length = 0;
    const r = await send("POST", "/api/update/apply", { skipDryRun: true });
    expect(r.statusCode).toBe(202);
    expect(spawned[0]!.args).toEqual(["/app/apps/cli/dist/main.js", "update", "--ya", "--tanpa-uji-kering"]);
    setUpdateState(db, { state: "failed", message: "Build gagal. Versi lama tetap.", action: "update" });
    expect((await get("/api/update")).json().state).toMatchObject({ state: "failed", message: "Build gagal. Versi lama tetap." });
  });

  it("state 'applying' dari proses mati terbaca gagal supaya UI tidak macet", async () => {
    setUpdateState(db, { state: "applying", message: "Membangun…", pid: 2_147_483_000, at: new Date(Date.now() - 120_000).toISOString() });
    expect((await get("/api/update")).json().state.state).toBe("failed");
    expect(getUpdateState(db).state).toBe("failed");
    expect((await send("POST", "/api/update/apply")).statusCode).toBe(202); // bisa dicoba lagi
    setUpdateState(db, { state: "idle", message: "" });
  });

  it("rollback: 409 tanpa versi sebelumnya; 202 dengan app.prev + metadata", async () => {
    spawned.length = 0;
    expect((await send("POST", "/api/update/rollback")).statusCode).toBe(409);
    fs.mkdirSync(`${appDir}.prev`);
    fs.writeFileSync(
      path.join(paths().home, ".previous-version"),
      JSON.stringify({ version: "0.1.0", commit: "a".repeat(40), toVersion: "0.1.1", toCommit: "b".repeat(40), dbBackup: null, schemaBefore: 1, schemaAfter: 1, at: new Date().toISOString() }),
    );
    const s = (await get("/api/update")).json();
    expect(s).toMatchObject({ canRollback: true, previous: { version: "0.1.0" } });
    const r = await send("POST", "/api/update/rollback", { restoreDb: "yes" });
    expect(r.statusCode).toBe(202);
    expect(spawned[0]!.args).toEqual(["/app/apps/cli/dist/main.js", "rollback", "--ya", "--db"]);
    expect((await get("/api/update")).json().state).toMatchObject({ state: "applying", action: "rollback" });
    expect((await send("POST", "/api/update/rollback", { restoreDb: "mungkin" })).statusCode).toBe(400);
  });

  it("db/config tetap utuh: tidak ada rahasia di respons", async () => {
    const text = (await get("/api/update")).body;
    expect(text).not.toContain(config.apiToken);
    openDb().close();
  });
});
