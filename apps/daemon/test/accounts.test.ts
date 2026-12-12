import crypto from "node:crypto";
import { describe, it, expect, beforeAll } from "vitest";
import {
  initHome, updateConfig, loadConfig, Worker, Scheduler, prepareAccountDir, registerAccount, listAccounts, getAccount,
  runDoctor, type DB, type Config, type ClaudeAccount,
} from "@claudia/core";
import { buildServer } from "../src/server.js";
import { liveConfig } from "../src/context.js";

let db: DB;
let cfg: Config;
let app: ReturnType<typeof buildServer>;
let auth: Record<string, string>;
let a: ClaudeAccount;
let b: ClaudeAccount;

const mk = (label: string, email: string) => {
  const id = crypto.randomUUID();
  return registerAccount(db, { id, label, home: prepareAccountDir(id), identity: { email, orgUuid: "org-1" } });
};

beforeAll(() => {
  ({ db } = initHome());
  cfg = updateConfig((c) => { c.claudeBin = process.env.FAKE_CLAUDE!; });
  const config = liveConfig(cfg);
  app = buildServer({ db, config, worker: new Worker({ db, config }), scheduler: new Scheduler({ db, config }), startedAt: new Date(), version: "test" });
  auth = { authorization: `Bearer ${cfg.apiToken}` };
  a = mk("Utama", "andi@gmail.com");
  b = mk("Kedua", "budi@kantor.id");
});

describe("API akun Claude", () => {
  it("butuh token; daftar akun dengan email disamarkan", async () => {
    expect((await app.inject({ url: "/api/accounts" })).statusCode).toBe(401);
    const r = await app.inject({ url: "/api/accounts", headers: auth });
    expect(r.statusCode).toBe(200);
    const body = r.json();
    expect(body.autoSwitch).toBe(false);
    expect(body.activeId).toBe(a.id);
    expect(body.accounts.map((x: { label: string }) => x.label)).toEqual(["Utama", "Kedua"]);
    expect(body.accounts[0]).toMatchObject({ email: "a***@gmail.com", order: 0, active: true, paused: false, running: false });
    expect(r.body).not.toContain("andi@gmail.com");
    expect(r.body).not.toContain("home");
  });

  it("jeda, lanjut, dan urutan", async () => {
    expect((await app.inject({ method: "POST", url: `/api/accounts/${a.id}/pause`, headers: auth })).statusCode).toBe(200);
    expect(getAccount(db, a.id)!.paused).toBe(1);
    expect((await app.inject({ method: "POST", url: `/api/accounts/${a.id}/resume`, headers: auth })).statusCode).toBe(200);
    expect(getAccount(db, a.id)!.paused).toBe(0);
    expect((await app.inject({ method: "POST", url: "/api/accounts/tidak-ada/pause", headers: auth })).statusCode).toBe(404);
    const ord = await app.inject({ method: "PUT", url: "/api/accounts/order", headers: auth, payload: { ids: [b.id, a.id] } });
    expect(ord.statusCode).toBe(200);
    expect(listAccounts(db).map((x) => x.label)).toEqual(["Kedua", "Utama"]);
    const badOrd = await app.inject({ method: "PUT", url: "/api/accounts/order", headers: auth, payload: { ids: [b.id] } });
    expect(badOrd.statusCode).toBe(400);
    expect(badOrd.json().error).toMatch(/semua akun/);
  });

  it("sakelar pindah otomatis di pengaturan", async () => {
    expect((await app.inject({ url: "/api/settings", headers: auth })).json().accounts).toEqual({ autoSwitch: false });
    const put = await app.inject({ method: "PUT", url: "/api/settings", headers: auth, payload: { accounts: { autoSwitch: true } } });
    expect(put.statusCode).toBe(200);
    expect(loadConfig().accounts.autoSwitch).toBe(true);
    expect((await app.inject({ method: "PUT", url: "/api/settings", headers: auth, payload: { accounts: { autoSwitch: "ya" } } })).statusCode).toBe(400);
  });

  it("doctor: satu pemeriksaan per akun, tanpa email", () => {
    const checks = runDoctor({ db, quick: true }).filter((c) => c.id.startsWith("akun-"));
    expect(checks).toHaveLength(2);
    // folder ada (0700) tetapi belum ada .claude.json → belum login
    expect(checks.every((c) => c.status === "fail" && c.detail === "belum login")).toBe(true);
    expect(checks[0]!.fix).toMatch(/^claudia akun login /);
    expect(JSON.stringify(checks.map(({ autofix, ...x }) => x))).not.toContain("@");
  });
});
