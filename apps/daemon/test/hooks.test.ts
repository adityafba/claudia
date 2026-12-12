import fs from "node:fs";
import path from "node:path";
import { createHmac } from "node:crypto";
import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { initHome, writePersona, loadPersona, mergeWithPack, JobSpecSchema, Worker, Scheduler, paths, type DB, type Config } from "@claudia/core";
import { buildServer } from "../src/server.js";

let db: DB;
let config: Config;
let app: ReturnType<typeof buildServer>;
let auth: Record<string, string>;
let secret: string;
let counter = 0;
beforeAll(async () => {
  ({ db, config } = initHome());
  writePersona(db, mergeWithPack({ id: "bot", name: "Bot", jobs: [
    JobSpecSchema.parse({ id: "issue", title: "Isu", prompt: "Rangkum", trigger: "event", event: { source: "webhook", max_per_hour: 2 } }),
    JobSpecSchema.parse({ id: "filter", title: "Saring", prompt: "Rangkum", trigger: "event", event: { source: "webhook", filter: { header: { "X-GitHub-Event": "issues" }, json_path_equals: { "$.issue.state": "open", "$.items[0].id": 1, active: true } } } }),
    JobSpecSchema.parse({ id: "mati", title: "Mati", prompt: "Rangkum", enabled: false, trigger: "event", event: { source: "webhook" } }),
    JobSpecSchema.parse({ id: "manual", title: "Manual", prompt: "Manual" }),
  ] }));
  const cfg = () => config;
  app = buildServer({ db, config: cfg, worker: new Worker({ db, config: cfg }), scheduler: new Scheduler({ db, config: cfg }), startedAt: new Date(), version: "test" });
  auth = { authorization: `Bearer ${config.apiToken}` };
  secret = (await app.inject({ method: "POST", url: "/api/hooks/bot/issue", headers: auth })).json().secret;
});
afterAll(async () => { await app.close(); db.close(); });
const send = (payload: string, headers: Record<string, string> = {}, job = "issue") => app.inject({ method: "POST", url: `/hooks/bot/${job}`,
  headers: { "content-type": "application/json", "x-claudia-delivery": `d-${counter++}`, ...headers }, payload });
const runs = () => (db.prepare("SELECT COUNT(*) AS n FROM runs").get() as { n: number }).n;

describe("webhook daemon", () => {
  it("daftar misi menyertakan nama persona dan judul dari file untuk pemilih pemicu", async () => {
    const r = await app.inject({ url: "/api/jobs", headers: auth });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toContainEqual(expect.objectContaining({ persona_id: "bot", persona_name: "Bot", id: "issue", title: "Isu", kind: "event" }));
    const original = loadPersona("bot");
    try {
      writePersona(db, { ...original, name: "Bot Berganti", jobs: original.jobs.map((j) => j.id === "issue" ? { ...j, title: "Isu terbaru" } : j) });
      expect((await app.inject({ url: "/api/jobs", headers: auth })).json().find((j: { id: string }) => j.id === "issue")).toMatchObject({ persona_name: "Bot Berganti", title: "Isu terbaru" });
    } finally { writePersona(db, original); }
  });
  it("menerima HMAC GitHub byte asli dan duplikat tanpa run tambahan", async () => {
    const payload = '{ "action": "opened" }';
    const signature = `sha256=${createHmac("sha256", secret).update(payload).digest("hex")}`;
    const headers = { "x-hub-signature-256": signature, "x-github-delivery": "github-1", "x-github-event": "issues" };
    const before = runs();
    const response = await send(payload, headers);
    expect(response.statusCode).toBe(202);
    const run = db.prepare("SELECT * FROM runs WHERE id = ?").get(response.json().runId)!;
    expect(run.source).toBe("event");
    expect(run.chat_ref).toBe("hook:bot/issue");
    expect(run.prompt).toContain("DATA DARI LUAR");
    const duplicate = await send(payload, headers);
    expect(duplicate.statusCode).toBe(200);
    expect(duplicate.json()).toEqual({ duplicate: true });
    expect(runs()).toBe(before + 1);
    expect(JSON.stringify(db.prepare("SELECT * FROM audit_log").all())).not.toContain(signature);
  });
  it("menolak tanda tangan salah dan menerima Bearer; batas per jam hanya menghitung accepted", async () => {
    const bad = await send("{}", { "x-hub-signature-256": `sha256=${"0".repeat(64)}` });
    expect(bad.statusCode).toBe(401);
    expect(bad.json()).toEqual({ error: "Verifikasi pemicu gagal." });
    expect((await send("{}", { authorization: `Bearer ${secret}` })).statusCode).toBe(202);
    expect((await send("{}", { authorization: `Bearer ${secret}` })).statusCode).toBe(429);
    const statuses = db.prepare("SELECT status FROM hook_deliveries").all().map((r) => r.status);
    expect(statuses).toEqual(["accepted", "duplicate", "rejected", "accepted", "limited"]);
  });
  it("menyaring header tanpa peka kapital dan JSON bertipe, termasuk muatan bukan JSON", async () => {
    const key = (await app.inject({ method: "POST", url: "/api/hooks/bot/filter", headers: auth })).json().secret;
    const headers = { authorization: `Bearer ${key}`, "x-github-event": "issues" };
    const before = runs();
    for (const payload of ['{"issue":{"state":"closed"}}', "bukan json", '{"issue":{"state":"open"},"items":[{"id":"1"}],"active":true}']) {
      const response = await send(payload, headers, "filter");
      expect(response.statusCode).toBe(202);
      expect(response.json()).toEqual({ filtered: true });
    }
    expect((await send('{"issue":{"state":"open"},"items":[{"id":1}],"active":true}', { ...headers, "x-github-event": "push" }, "filter")).json()).toEqual({ filtered: true });
    expect(runs()).toBe(before);
    expect((await send('{"issue":{"state":"open"},"items":[{"id":1}],"active":true}', headers, "filter")).json().runId).toBeTypeOf("number");
  });
  it("menolak body >1 MB sebelum memverifikasi; API JSON tetap berfungsi", async () => {
    const large = await send("x".repeat(1024 * 1024 + 1), { authorization: `Bearer ${secret}` });
    expect(large.statusCode).toBe(413);
    expect(large.json().error).toBe("Muatan webhook terlalu besar. Maksimal 1 MB.");
    expect((await app.inject({ method: "POST", url: "/api/runs", headers: auth, payload: { persona: "bot", prompt: "tes API" } })).statusCode).toBe(200);
  });
  it("memakai hash body bila id delivery tidak ada, terpisah per job", async () => {
    const created = await app.inject({ method: "POST", url: "/api/hooks/bot/filter/rotate", headers: auth });
    const headers = { authorization: `Bearer ${created.json().secret}`, "content-type": "text/plain", "x-github-event": "issues" };
    const payload = '{"issue":{"state":"open"},"items":[{"id":1}],"active":true,"note":"hash"}';
    const before = runs();
    const request = () => app.inject({ method: "POST", url: "/hooks/bot/filter", headers, payload });
    expect((await request()).statusCode).toBe(202);
    const duplicate = await request();
    expect(duplicate.statusCode).toBe(200);
    expect(duplicate.json()).toEqual({ duplicate: true });
    expect(runs()).toBe(before + 1);
  });
  it("API dan internal tetap butuh token, path palsu tidak membypass autentikasi", async () => {
    for (const url of ["/api/runs", "/api/hooks", "/hooks/../api/overview", "/hooks/..%2Fapi/overview", "/hooks/%2e%2e/api/overview", "/hooks//api/overview", "/internal/knowledge/search"]) {
      const response = await app.inject({ method: "POST", url, payload: "{}", headers: { "content-type": "application/json" } });
      // Sebagian path cocok pola webhook, tetapi id tidak valid dan tidak bisa mencapai API.
      expect([400, 401, 404]).toContain(response.statusCode);
      expect(response.json()).toHaveProperty("error");
      expect(response.json()).not.toHaveProperty("owner");
    }
    expect((await app.inject({ url: "/api/runs" })).statusCode).toBe(401);
    expect((await app.inject({ url: "/api/hooks" })).statusCode).toBe(401);
    expect((await app.inject({ url: "/hooks/..%2Fapi/overview" })).statusCode).toBe(401);
  });
  it("persona/job/pemicu hilang 404, job nonaktif 409", async () => {
    expect((await send("{}", {}, "hilang")).statusCode).toBe(404);
    expect((await send("{}", {}, "manual")).statusCode).toBe(404);
    expect((await send("{}", {}, "mati")).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: "/hooks/tidak-ada/issue", payload: "{}" })).statusCode).toBe(404);
    await app.inject({ method: "POST", url: "/api/hooks/bot/mati", headers: auth });
    expect((await send("{}", {}, "mati")).statusCode).toBe(409);
  });
  it("kelola pemicu memvalidasi id, menampilkan rahasia sekali, merotasi dan menghapus", async () => {
    expect((await app.inject({ method: "POST", url: "/api/hooks/BOT/issue", headers: auth })).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: "/api/hooks/bot/issue", headers: auth })).statusCode).toBe(409);
    const rotated = await app.inject({ method: "POST", url: "/api/hooks/bot/issue/rotate", headers: auth });
    expect(rotated.headers["cache-control"]).toBe("no-store");
    const next = rotated.json().secret;
    expect(next).not.toBe(secret);
    expect((await send("{}", { authorization: `Bearer ${secret}` })).statusCode).toBe(401);
    const list = await app.inject({ url: "/api/hooks", headers: auth });
    expect(list.body).not.toContain(secret);
    expect(list.body).not.toContain(next);
    const hook = list.json().find((h: { job: string }) => h.job === "issue");
    expect(hook.title).toBe("Isu");
    expect(hook.rotated_at).toBeTruthy();
    expect(hook.deliveries.length).toBeLessThanOrEqual(10);
    const audit = JSON.stringify(db.prepare("SELECT * FROM audit_log").all());
    for (const value of [secret, next]) {
      expect(audit).not.toContain(value);
      for (const file of fs.readdirSync(paths().logs)) expect(fs.readFileSync(path.join(paths().logs, file), "utf8")).not.toContain(value);
    }
    expect((await app.inject({ method: "DELETE", url: "/api/hooks/bot/issue", headers: auth })).statusCode).toBe(200);
    expect((await send("{}", { authorization: `Bearer ${next}` })).statusCode).toBe(404);
  });
});
