import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  initHome, loadConfig, updateConfig, Worker, Scheduler, PersonaSpecSchema, writePersona, configureAddon,
  enqueueRun, transition, requestApproval, decideApproval, orcaClient, detectOrca, getApproval, directReadOnly,
  type DB, type RunRow,
} from "@claudia/core";
import { fakeOrca } from "../../../packages/core/test/orca-fixture.js";
import { buildServer } from "../src/server.js";
let db: DB;
let app: ReturnType<typeof buildServer>;
let headers: Record<string, string>;
const fake = fakeOrca({ bots: [{ id: "bot_demo", name: "Demo", purpose: "Membantu analisis" }] });
beforeAll(() => {
  ({ db } = initHome());
  updateConfig((cfg) => { cfg.orca.enabled = true; cfg.orca.manageRuntime = false; cfg.claudeBin = process.env.FAKE_CLAUDE!; });
  writePersona(db, PersonaSpecSchema.parse({ id: "tim", name: "Tim", addons: ["orca-konektor"] }));
  configureAddon(db, "orca-konektor", {}, ["tim"]);
  const config = () => loadConfig();
  app = buildServer({ db, config, worker: new Worker({ db, config }), scheduler: new Scheduler({ db, config }), startedAt: new Date(), version: "test",
    orcaDeps: { call: orcaClient({ bin: fake.bin, cwd: fake.dir }), readOnly: directReadOnly({ bin: fake.bin }), detected: () => detectOrca(fake.bin), pollMs: 20, bin: fake.bin } });
  headers = { authorization: `Bearer ${config().apiToken}` };
});
afterAll(async () => { await app.close(); });
function running(phase: "normal" | "dry" | "approved" = "normal"): RunRow {
  const run = enqueueRun(db, { personaId: "tim", source: "web", prompt: "Analisis", phase }); return transition(db, run.id, "running");
}
async function approved(text = "Pesan yang disetujui") {
  const original = running();
  const approval = await requestApproval(db, { runId: original.id, action: "Kirim Slack", summary: "Tujuan dan isi diperiksa",
    preview: { tool: "slack_post", ref: "#general", text }, ttlHours: 24 });
  transition(db, original.id, "waiting_approval", { session_id: "fake_session" });
  const result = decideApproval(db, approval.id, "approved", "owner");
  const run = transition(db, result.resumeRunId!, "running");
  return { run, approval, input: { tool: "slack_post", ref: "#general", text, approvalId: approval.id } };
}
const post = (url: string, payload: unknown) => app.inject({ method: "POST", url, headers, payload });

describe("API mesin bantuan, executable palsu saja", () => {
  it("API dan internal membutuhkan autentikasi; settings tidak membocorkan rahasia", async () => {
    expect((await app.inject({ url: "/api/orca" })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/internal/orca/delegate", payload: {} })).statusCode).toBe(401);
    const r = await app.inject({ url: "/api/orca", headers });
    expect(r.statusCode).toBe(200); expect(r.json().bots[0].id).toBe("bot_demo");
    expect(r.body.includes(loadConfig().apiToken)).toBe(false);
    expect((await app.inject({ method: "PUT", url: "/api/orca", headers, payload: { enabled: true, dailyCap: -1 } })).statusCode).toBe(400);
  });
  it("pemilik mengatur cap, menyiapkan proposal dan memverifikasi tautan tanpa membuat bot", async () => {
    expect((await app.inject({ method: "PUT", url: "/api/orca", headers, payload: { enabled: true, dailyCap: 3, manageRuntime: false, personaCaps: { tim: 2 } } })).statusCode).toBe(200);
    expect(loadConfig().orca.personaCaps.tim).toBe(2);
    expect((await app.inject({ url: "/api/personas/tim/orca-proposal", headers })).json().creationSupported).toBe(false);
    const link = (botId: string, confirmed = true) => app.inject({ method: "PUT", url: "/api/personas/tim/orca-link", headers, payload: { botId, confirmed } });
    expect((await link("bot_demo", false)).statusCode).toBe(400);
    expect((await link("missing")).statusCode).toBe(400);
    expect((await link("bot_demo")).statusCode).toBe(200);
    expect(fake.calls().some((c) => c.args[0] === "bot" && c.args[1] === "create")).toBe(false);
  });
  it("delegasi menunggu di daemon dan mengembalikan hasil worker palsu", async () => {
    const run = running(); const r = await post("/internal/orca/delegate", { runId: run.id, agent: "codex", task: "Analisis jadwal ini", timeoutMin: 1 });
    expect(r.statusCode).toBe(200); expect(r.json().status).toBe("succeeded"); expect(r.json().result).toContain("Hasil kajian");
    expect(r.body.includes(loadConfig().apiToken)).toBe(false);
  });
  it("baca tersedia, dry menolak delegasi, normal/dry menolak Slack sebelum CLI", async () => {
    const run = running();
    expect((await post("/internal/orca/connector", { runId: run.id, input: { tool: "gmail_search", query: "from:sam", limit: 3 } })).statusCode).toBe(200);
    const before = fake.calls().length;
    for (const phase of ["normal", "dry"] as const) {
      const r = running(phase);
      expect((await post("/internal/orca/connector", { runId: r.id, input: { tool: "slack_post", ref: "#general", text: "Tanpa izin", approvalId: 1 } })).statusCode).toBe(403);
    }
    const dry = running("dry");
    expect((await post("/internal/orca/delegate", { runId: dry.id, agent: "codex", task: "Analisis jadwal", timeoutMin: 1 })).statusCode).toBe(400);
    expect(fake.calls()).toHaveLength(before);
  });
  it("approved hanya isi/tujuan yang disetujui, hanya sekali, diaudit", async () => {
    const a = await approved();
    const send = (input: unknown) => post("/internal/orca/connector", { runId: a.run.id, input });
    expect((await send({ ...a.input, text: "Teks berbeda" })).statusCode).toBe(403);
    expect((await send({ ...a.input, ref: "#other" })).statusCode).toBe(403);
    expect((await send(a.input)).statusCode).toBe(200);
    expect(getApproval(db, a.approval.id)?.status).toBe("executed");
    expect((await send(a.input)).statusCode).toBe(403);
    expect(fake.calls().filter((c) => c.args[0] === "slack" && c.args[1] === "post")).toHaveLength(1);
    const audit = db.prepare("SELECT action FROM audit_log WHERE action='orca.slack-post.selesai'").all(); expect(audit).toHaveLength(1);
  });
  it("kegagalan kirim menjadi uncertain dan tidak bisa diulang", async () => {
    const a = await approved("Hasil belum pasti"); fake.state({ fail: "runtime_unavailable" });
    const payload = { runId: a.run.id, input: a.input };
    expect((await post("/internal/orca/connector", payload)).statusCode).toBe(409);
    expect(getApproval(db, a.approval.id)?.status).toBe("uncertain");
    fake.state({}); expect((await post("/internal/orca/connector", payload)).statusCode).toBe(403);
  });
  it("pemilik menyambungkan Gmail dari Claudia, callback asing ditolak dan tidak dicatat", async () => {
    expect((await app.inject({ method: "POST", url: "/api/orca/google/connect" })).statusCode).toBe(401);
    const start = await post("/api/orca/google/connect", {}); expect(start.statusCode).toBe(200);
    const id = start.json().id;
    await vi.waitFor(async () => expect((await app.inject({ url: "/api/orca/google/connect", headers })).json().url).toContain("accounts.google.com"), { timeout: 5000 });
    const status = await app.inject({ url: "/api/orca/google/connect", headers }); expect(status.json().url).toContain("accounts.google.com");
    expect((await post("/api/orca/google/callback", { id, callback: "https://evil.example/?code=x&state=fake-state" })).statusCode).toBe(400);
    expect((await post("/api/orca/google/callback", { id, callback: "http://127.0.0.1:5678/callback?code=fake-code&state=fake-state" })).statusCode).toBe(200);
    await vi.waitFor(async () => expect((await app.inject({ url: "/api/orca/google/connect", headers })).json().status).toBe("connected"), { timeout: 5000 });
    expect((await app.inject({ url: "/api/orca/google/connect", headers })).json().status).toBe("connected");
    const rows = db.prepare("SELECT detail FROM audit_log WHERE action='orca.gmail-login'").all();
    expect(JSON.stringify(rows)).not.toContain("fake-code"); expect(JSON.stringify(rows)).not.toContain("fake-state");
  });
  it("akses sambungan dipilih di Claudia dan benar-benar dicabut dari tool persona", async () => {
    const set = (enabled: boolean) => app.inject({ method: "PUT", url: "/api/personas/tim/orca-connectors", headers, payload: { enabled } });
    expect((await set(false)).statusCode).toBe(200);
    const run = running();
    expect((await post("/internal/orca/connector", { runId: run.id, input: { tool: "gmail_read", ref: "gmail:thread:1", offset: 0 } })).statusCode).toBe(403);
    expect((await set(true)).statusCode).toBe(200);
    expect((await app.inject({ url: "/api/orca", headers })).json().connectorPersonaIds).toContain("tim");
    expect((await post("/internal/orca/connector", { runId: run.id, input: { tool: "gmail_read", ref: "gmail:thread:1", offset: 0 } })).statusCode).toBe(200);
  });
});
