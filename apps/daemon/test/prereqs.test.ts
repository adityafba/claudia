import { beforeAll, afterAll, describe, it, expect, vi } from "vitest";
import { initHome, Worker, Scheduler, prereqContext, checkPrereqs, type PrereqProgress, type DB } from "@claudia/core";
import { buildServer } from "../src/server.js";

let app: ReturnType<typeof buildServer>;
let db: DB;
let auth: Record<string, string>;
let finish: (() => void) | undefined;
const items = checkPrereqs(prereqContext({ home: "/fake", dataHome: "/fake", exists: () => false, probe: () => ({ ok: false, out: "" }) }));
const prepare = vi.fn(async (opts: { id?: string; onProgress?: (event: PrereqProgress) => void }) => {
  opts.onProgress?.({ id: opts.id!, name: "Claude Code", state: "installing", detail: "Sedang dipasang…" });
  await new Promise<void>((resolve) => { finish = resolve; });
  opts.onProgress?.({ id: opts.id!, name: "Claude Code", state: "ready", detail: "Sudah siap" });
  return [];
});
beforeAll(() => {
  const initialized = initHome(); db = initialized.db;
  const cfg = initialized.config;
  const config = () => cfg;
  auth = { authorization: `Bearer ${cfg.apiToken}` };
  app = buildServer({ db, config, worker: new Worker({ db, config }), scheduler: new Scheduler({ db, config }), startedAt: new Date(), version: "test", prereqDeps: { check: () => items, prepare } });
});
afterAll(async () => { finish?.(); await app.close(); });

describe("API perlengkapan", () => {
  it("memerlukan token, menampilkan tujuan, menolak perintah bebas dan langkah manual", async () => {
    expect((await app.inject({ url: "/api/prereqs" })).statusCode).toBe(401);
    expect((await app.inject({ url: "/api/prereqs", headers: auth })).json().items.find((p: { id: string }) => p.id === "poppler").purpose).toContain("PDF");
    for (const payload of [{ id: "../shell" }, { id: "claude", command: "rm" }, {}]) {
      expect((await app.inject({ method: "POST", url: "/api/prereqs/install", headers: auth, payload })).statusCode).toBe(400);
    }
    const manual = await app.inject({ method: "POST", url: "/api/prereqs/install", headers: auth, payload: { id: "homebrew" } });
    expect(manual.statusCode).toBe(409);
    expect(manual.json().instructions).toContain("kata sandi");
    expect(prepare).not.toHaveBeenCalled();
  });
  it("mengembalikan 202, dapat dipantau, dan mencegah dua pemasangan bersamaan", async () => {
    expect((await app.inject({ method: "POST", url: "/api/prereqs/install", headers: auth, payload: { id: "claude" } })).statusCode).toBe(202);
    await new Promise((resolve) => setImmediate(resolve));
    const status = (await app.inject({ url: "/api/prereqs", headers: auth })).json();
    expect(status.active).toBe(true);
    expect(status.progress.claude.state).toBe("installing");
    expect((await app.inject({ method: "POST", url: "/api/prereqs/install", headers: auth, payload: { id: "chrome" } })).statusCode).toBe(409);
    finish!(); await new Promise((resolve) => setImmediate(resolve));
    const done = (await app.inject({ url: "/api/prereqs", headers: auth })).json();
    expect(done.active).toBe(false); expect(done.progress.claude.state).toBe("ready");
  });
});
