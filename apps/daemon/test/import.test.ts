import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { initHome, Worker, Scheduler, paths, loadPersona, type DB, type Config } from "@claudia/core";
import { buildServer } from "../src/server.js";

const FAKE_KEY = "sk-ant-api03-DAEMONfakeKEY1234567890abcdef";
let db: DB;
let config: Config;
let app: ReturnType<typeof buildServer>;
let auth: Record<string, string>;

beforeAll(() => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "claudia-import-api-"));
  const put = (rel: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(home, rel)), { recursive: true });
    fs.writeFileSync(path.join(home, rel), text);
  };
  put(".hermes/SOUL.md", `You are Hermes. Be brief. Key ${FAKE_KEY}.\n`);
  put(".hermes/cron/jobs.json", JSON.stringify({ jobs: [{ id: "a", name: "Pagi", prompt: "Ringkas", schedule: { kind: "cron", expr: "0 7 * * *" } }] }));
  put(".claude/agents/penulis.md", "---\nname: penulis\ndescription: Menulis draf.\ntools: Write\n---\nTulis draf rapi.\n");
  process.env.CLAUDIA_IMPORT_HOME = home;
  ({ db, config } = initHome());
  const cfg = () => config;
  app = buildServer({ db, config: cfg, worker: new Worker({ db, config: cfg }), scheduler: new Scheduler({ db, config: cfg }), startedAt: new Date(), version: "test" });
  auth = { authorization: `Bearer ${config.apiToken}` };
});
afterAll(async () => {
  delete process.env.CLAUDIA_IMPORT_HOME;
  await app.close();
  db.close();
});

const post = (url: string, payload: unknown) => app.inject({ method: "POST", url, headers: auth, payload: payload as object });

describe("API impor persona", () => {
  it("butuh token; daftar sumber dengan jumlah", async () => {
    expect((await app.inject({ url: "/api/import/sources" })).statusCode).toBe(401);
    const r = await app.inject({ url: "/api/import/sources", headers: auth });
    expect(r.statusCode).toBe(200);
    const by = Object.fromEntries(r.json().map((s: { source: string }) => [s.source, s]));
    expect(by.hermes.found).toBe(true);
    expect(by.hermes.counts.jobs).toBe(1);
    expect(by.openclaw.found).toBe(false);
    expect(by["claude-agents"].counts.agents).toBe(1);
  });

  it("pratinjau tidak menulis; masukan salah ditolak dengan pesan Indonesia", async () => {
    const r = await post("/api/import/preview", { source: "hermes", personaId: "hermes", personaName: "Hermes" });
    expect(r.statusCode).toBe(200);
    const body = r.json();
    expect(body.exists).toBe(false);
    expect(body.jobs).toEqual([{ id: "a", title: "Pagi", schedule: "0 7 * * *", trigger: "schedule", enabled: false }]);
    expect(body.rules).toContain("Gaya kerja: Be brief.");
    expect(r.body).not.toContain(FAKE_KEY);
    expect(fs.existsSync(path.join(paths().personas, "hermes"))).toBe(false);
    const bad = await post("/api/import/preview", { source: "lain", personaId: "Bukan Id", personaName: "" });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toMatch(/Masukan impor tidak valid: source: pilih salah satu/);
    const pack = await post("/api/import/preview", { source: "hermes", personaId: "x", personaName: "X", rolePack: "tidak-ada" });
    expect(pack.statusCode).toBe(400);
    expect(pack.json().error).toMatch(/tidak ditemukan/);
  });

  it("terapkan membuat persona; id yang sama ditolak 409 kecuali overwrite", async () => {
    const r = await post("/api/import/apply", { source: "claude-agents", personaId: "tulis", personaName: "Tulis" });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ ok: true, personaId: "tulis", committed: true, overwritten: false });
    expect(loadPersona("tulis").agents.map((a) => a.id)).toEqual(["penulis"]);
    const again = await post("/api/import/apply", { source: "hermes", personaId: "tulis", personaName: "Tulis" });
    expect(again.statusCode).toBe(409);
    expect(again.json().error).toMatch(/sudah ada/);
    expect((await post("/api/import/preview", { source: "hermes", personaId: "tulis", personaName: "Tulis" })).json().exists).toBe(true);
    const over = await post("/api/import/apply", { source: "hermes", personaId: "tulis", personaName: "Tulis", overwrite: true });
    expect(over.statusCode).toBe(200);
    expect(over.json().overwritten).toBe(true);
    const p = loadPersona("tulis");
    expect(p.jobs.every((j) => !j.enabled)).toBe(true);
    expect(fs.readFileSync(path.join(paths().personas, "tulis", "persona.yaml"), "utf8")).not.toContain(FAKE_KEY);
  });
});
