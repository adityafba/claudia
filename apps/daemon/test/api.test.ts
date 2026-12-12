import { describe, it, expect, beforeAll } from "vitest";
import {
  initHome, updateConfig, getRolePack, mergeWithPack, writePersona, enqueueRun, claimNextRun, Worker, Scheduler,
  transition, requestApproval, decideApproval, getRun, runTitle, markExecuting, markExecuted, events,
  type DB, type Config,
} from "@claudia/core";
import { buildServer } from "../src/server.js";
import { handleMessage } from "../src/gateway/commands.js";
import { liveConfig } from "../src/context.js";

let db: DB;
let cfg: Config;
let app: ReturnType<typeof buildServer>;
let auth: Record<string, string>;

beforeAll(() => {
  ({ db } = initHome());
  cfg = updateConfig((c) => { c.claudeBin = process.env.FAKE_CLAUDE!; });
  writePersona(db, mergeWithPack({ id: "dosen", name: "Dosen" }, getRolePack("dosen")));
  const config = liveConfig(cfg);
  app = buildServer({ db, config, worker: new Worker({ db, config }), scheduler: new Scheduler({ db, config }), startedAt: new Date(), version: "test" });
  auth = { authorization: `Bearer ${cfg.apiToken}` };
});

describe("API daemon", () => {
  it("judul lanjutan konsisten di daftar, detail, galaxy dan event; hanya aksi yang diizinkan", async () => {
    const parent = enqueueRun(db, { personaId: "dosen", source: "manual", prompt: "Kirim laporan" });
    transition(db, parent.id, "running");
    const a = await requestApproval(db, { runId: parent.id, action: "Kirim laporan", summary: "Uji", ttlHours: 24 });
    const b = await requestApproval(db, { runId: parent.id, action: "Simpan arsip", summary: "Uji", ttlHours: 24 });
    const rejected = await requestApproval(db, { runId: parent.id, action: "Hapus arsip", summary: "Uji", ttlHours: 24 });
    transition(db, parent.id, "waiting_approval");
    decideApproval(db, a.id, "approved", "uji");
    decideApproval(db, b.id, "approved", "uji");
    const { resumeRunId } = decideApproval(db, rejected.id, "rejected", "uji");
    const title = "Lanjutan setelah izin: Kirim laporan; Simpan arsip";
    const detail = (await app.inject({ url: `/api/runs/${resumeRunId}`, headers: auth })).json();
    expect(detail.run.title).toBe(title);
    expect(detail.run.prompt).toContain("Keputusan pemilik");
    const runs = (await app.inject({ url: "/api/runs", headers: auth })).json();
    expect(runs.find((r: { id: number }) => r.id === resumeRunId).title).toBe(title);
    const seen: unknown[] = [];
    const off = events.on((e) => { if (e.type === "run.started") seen.push(e.data); });
    try { transition(db, resumeRunId!, "running"); } finally { off(); }
    expect(seen).toEqual([expect.objectContaining({ id: resumeRunId, title, phase: "approved", source: "approval" })]);
    const galaxy = (await app.inject({ url: "/api/galaxy", headers: auth })).json();
    expect(galaxy.activeRuns.find((r: { id: number }) => r.id === resumeRunId).title).toBe(title);
    markExecuting(db, a.id);
    markExecuted(db, a.id);
    markExecuting(db, b.id);
    expect(runTitle(db, getRun(db, resumeRunId!)!)).toBe(title); // executed + uncertain tetap terbaca
    expect(runTitle(db, { ...parent, phase: "approved", parent_run_id: null })).toBe("Lanjutan setelah izin");
    expect(runTitle(db, { ...parent, source: "approval", parent_run_id: parent.id })).toBe(title);
    transition(db, resumeRunId!, "succeeded");
  });
  it("menolak tanpa token, health terbuka", async () => {
    expect((await app.inject({ url: "/api/overview" })).statusCode).toBe(401);
    expect((await app.inject({ url: "/api/overview", headers: { authorization: "Bearer salah" } })).statusCode).toBe(401);
    expect((await app.inject({ url: "/api/health" })).json().ok).toBe(true);
  });
  it("ringkasan, persona, job", async () => {
    const o = (await app.inject({ url: "/api/overview", headers: auth })).json();
    expect(o.personas[0].id).toBe("dosen");
    const jobs = (await app.inject({ url: "/api/jobs", headers: auth })).json();
    expect(jobs.find((j: { id: string }) => j.id === "rekap-tugas-mingguan").schedule_label).toBe("Senin pukul 07:00");
  });
  it("role pack memuat gagasan otomasi untuk kartu kelas", async () => {
    const packs = (await app.inject({ url: "/api/rolepacks", headers: auth })).json();
    const dosen = packs.find((p: { id: string }) => p.id === "dosen");
    expect(dosen.automationIdeas.length).toBeGreaterThan(0);
  });
  it("YAML persona tidak valid ditolak tanpa menulis apa pun", async () => {
    const r = await app.inject({ method: "PUT", url: "/api/personas/dosen/yaml", headers: auth, payload: { yaml: "id: dosen\nname: 5\njobs: [{id: X}]" } });
    expect(r.statusCode).toBe(400);
    expect(r.json().error).toMatch(/tidak valid/);
  });
  it("internal: approval hanya untuk run yang berjalan; eksekusi hanya dari run fase approved", async () => {
    const run = enqueueRun(db, { personaId: "dosen", source: "manual", prompt: "x" });
    const bad = await app.inject({ method: "POST", url: "/internal/approvals", headers: auth, payload: { runId: run.id, action: "Kirim", summary: "s" } });
    expect(bad.statusCode).toBe(409);
    claimNextRun(db, 4);
    const ok = await app.inject({ method: "POST", url: "/internal/approvals", headers: auth, payload: { runId: run.id, action: "Kirim", summary: "s" } });
    expect(ok.statusCode).toBe(200);
    const id = ok.json().id;
    const steal = await app.inject({ method: "POST", url: `/internal/approvals/${id}/executing`, headers: auth, payload: { runId: run.id } });
    expect(steal.statusCode).toBe(403);
    const dec = await app.inject({ method: "POST", url: `/api/approvals/${id}/decide`, headers: auth, payload: { decision: "approved" } });
    expect(dec.statusCode).toBe(200);
  });
  it("daftar run bisa difilter rentang waktu; tanggal tidak valid ditolak", async () => {
    const before = new Date(Date.now() - 1000).toISOString();
    const run = enqueueRun(db, { personaId: "dosen", source: "manual", prompt: "rentang" });
    const inRange = (await app.inject({ url: `/api/runs?since=${encodeURIComponent(before)}&limit=200`, headers: auth })).json();
    expect(inRange.some((r: { id: number }) => r.id === run.id)).toBe(true);
    const past = (await app.inject({ url: `/api/runs?until=${encodeURIComponent(before)}&limit=200`, headers: auth })).json();
    expect(past.some((r: { id: number }) => r.id === run.id)).toBe(false);
    const bad = await app.inject({ url: "/api/runs?since=kemarin", headers: auth });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toMatch(/tanggal ISO/);
  });
  it("arsip bisa dicari teks penuh", async () => {
    const add = await app.inject({
      method: "POST", url: "/api/knowledge/dosen", headers: auth,
      payload: { name: "silabus.md", base64: Buffer.from("Silabus algoritma pemrograman semester ganjil").toString("base64") },
    });
    expect(add.statusCode).toBe(200);
    const hit = (await app.inject({ url: "/api/knowledge/dosen/search?q=algoritma", headers: auth })).json();
    expect(hit.results[0].title).toMatch(/silabus/);
    expect((await app.inject({ url: "/api/knowledge/dosen/search?q=", headers: auth })).json().results).toEqual([]);
  });
  it("setel PIN sekali; ganti PIN butuh PIN lama", async () => {
    expect((await app.inject({ method: "POST", url: "/api/auth/set-pin", headers: auth, payload: { pin: "2468" } })).statusCode).toBe(200);
    expect((await app.inject({ method: "POST", url: "/api/auth/set-pin", headers: auth, payload: { pin: "1357" } })).statusCode).toBe(403);
    expect((await app.inject({ method: "POST", url: "/api/auth/verify-pin", headers: auth, payload: { pin: "2468" } })).json().ok).toBe(true);
    expect((await app.inject({ method: "POST", url: "/api/auth/verify-pin", headers: auth, payload: { pin: "0000" } })).json().ok).toBe(false);
  });
});

describe("perintah chat", () => {
  const deps = () => ({ db, config: () => cfg, worker: new Worker({ db, config: () => cfg }) });
  it("pesan biasa diantre ke persona aktif", () => {
    expect(handleMessage(deps(), "telegram", "42", "rangkum tugas")).toMatch(/Sedang dikerjakan/);
    const r = db.prepare("SELECT * FROM runs WHERE chat_ref = 'telegram:42'").get() as { persona_id: string };
    expect(r.persona_id).toBe("dosen");
  });
  it("perintah bawaan", () => {
    expect(handleMessage(deps(), "telegram", "42", "/jobs")).toContain("rekap-tugas-mingguan");
    expect(handleMessage(deps(), "telegram", "42", "/persona bukan")).toMatch(/tidak ada/);
    expect(handleMessage(deps(), "telegram", "42", "/approve 9999")).toMatch(/tidak ditemukan/);
    expect(handleMessage(deps(), "telegram", "42", "/xyz")).toMatch(/belum dikenal/);
  });
});
