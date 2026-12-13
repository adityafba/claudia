import { describe, it, expect, beforeAll } from "vitest";
import {
  initHome, updateConfig, getRolePack, mergeWithPack, writePersona, enqueueRun, claimNextRun, transition, kvSet,
  buildGalaxy, Worker, Scheduler, type DB, type Config,
} from "@claudia/core";
import { buildServer } from "../src/server.js";
import { liveConfig } from "../src/context.js";

let db: DB;
let cfg: Config;
let app: ReturnType<typeof buildServer>;
let auth: Record<string, string>;

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;

beforeAll(() => {
  ({ db } = initHome());
  cfg = updateConfig((c) => {
    c.claudeBin = process.env.FAKE_CLAUDE!;
    c.owner.name = "Aditya";
  });
  writePersona(db, mergeWithPack({ id: "dosen", name: "Dosen" }, getRolePack("dosen")));
  writePersona(db, mergeWithPack({ id: "bisnis", name: "Bisnis" }, getRolePack("bisnis")));
  const config = liveConfig(cfg);
  app = buildServer({ db, config, worker: new Worker({ db, config }), scheduler: new Scheduler({ db, config }), startedAt: new Date(), version: "test" });
  auth = { authorization: `Bearer ${cfg.apiToken}` };
});

describe("GET /api/galaxy", () => {
  it("menolak tanpa token atau dengan token salah", async () => {
    expect((await app.inject({ url: "/api/galaxy" })).statusCode).toBe(401);
    expect((await app.inject({ url: "/api/galaxy", headers: { authorization: "Bearer salah" } })).statusCode).toBe(401);
  });

  it("bentuk respons untuk 2 persona", async () => {
    const run = enqueueRun(db, { personaId: "dosen", jobId: "input-nilai", source: "manual", prompt: "x" });
    claimNextRun(db, 4);
    const res = await app.inject({ url: "/api/galaxy", headers: auth });
    expect(res.statusCode).toBe(200);
    const g = res.json();
    expect(Object.keys(g).sort()).toEqual(["activeRuns", "energy", "now", "owner", "paused", "pendingApprovals", "personas"]);
    expect(g.owner).toEqual({ name: "Aditya" });
    expect(g.paused).toBeNull();
    expect(g.energy).toEqual({ runs24h: 1, tokens24h: 0, limitedAt: null, level: 1 });
    expect(g.personas.map((p: { id: string }) => p.id)).toEqual(["bisnis", "dosen"]);
    const dosen = g.personas.find((p: { id: string }) => p.id === "dosen");
    expect(Object.keys(dosen).sort()).toEqual(["agents", "id", "jobs", "knowledgeCount", "name", "ok", "rolePack", "stations"]);
    const job = dosen.jobs.find((j: { id: string }) => j.id === "rekap-tugas-mingguan");
    expect(Object.keys(job).sort()).toEqual(
      ["cron", "enabled", "id", "label", "lastStatus", "medianDurationMs", "nextAt", "prevAt", "title", "trigger"],
    );
    expect(job.trigger).toBe("schedule");
    expect(job.label).toBe("Senin pukul 07:00");
    expect(Date.parse(job.prevAt)).toBeLessThan(Date.parse(g.now));
    expect(Date.parse(g.now)).toBeLessThan(Date.parse(job.nextAt));
    expect(dosen.jobs.find((j: { id: string }) => j.id === "input-nilai")).toMatchObject({ trigger: "manual", cron: null, nextAt: null, prevAt: null });
    expect(g.activeRuns).toHaveLength(1);
    expect(g.activeRuns[0]).toMatchObject({ id: run.id, personaId: "dosen", jobId: "input-nilai", phase: "normal" });
    transition(db, run.id, "succeeded");
  });

  it("jeda otomasi dan energi dari kv", async () => {
    kvSet(db, "worker.paused_reason", "Login Claude habis");
    kvSet(db, "quota.limited_at", new Date(Date.now() - 3_600_000).toISOString());
    const g = (await app.inject({ url: "/api/galaxy", headers: auth })).json();
    expect(g.paused).toBe("Login Claude habis");
    expect(g.energy.level).toBe(0.1);
    db.prepare("DELETE FROM kv WHERE key IN ('worker.paused_reason','quota.limited_at')").run();
  });
});

describe("PUT /api/settings energyBudget24h", () => {
  it("default, bolak-balik, dan memengaruhi level energi", async () => {
    const get = async () => (await app.inject({ url: "/api/settings", headers: auth })).json();
    expect((await get()).energyBudget24h).toBe(3_000_000);
    const put = await app.inject({ method: "PUT", url: "/api/settings", headers: auth, payload: { energyBudget24h: 1_500_000 } });
    expect(put.statusCode).toBe(200);
    expect((await get()).energyBudget24h).toBe(1_500_000);
    db.prepare(
      "INSERT INTO runs(persona_id, job_id, source, prompt, status, started_at, tokens_in, tokens_out) VALUES ('dosen', NULL, 'manual', 'x', 'succeeded', ?, 600000, 150000)",
    ).run(new Date().toISOString());
    expect((await app.inject({ url: "/api/galaxy", headers: auth })).json().energy.level).toBe(0.5); // 1 − 750k/1.5M
    db.prepare("DELETE FROM runs WHERE job_id IS NULL").run();
  });

  it("menolak nilai tidak valid dengan pesan Indonesia", async () => {
    for (const bad of [0, -5, 1.5, "banyak"]) {
      const r = await app.inject({ method: "PUT", url: "/api/settings", headers: auth, payload: { energyBudget24h: bad } });
      expect(r.statusCode).toBe(400);
      expect(r.json().error).toMatch(/^energyBudget24h: harus /);
    }
    expect((await app.inject({ url: "/api/settings", headers: auth })).json().energyBudget24h).toBe(1_500_000);
  });
});

describe("performa /api/galaxy (7 persona × 6 job)", () => {
  it("median < 50 ms dan JSON < 20 KB", async () => {
    const base = getRolePack("dosen");
    const schedules = ["Senin 07:00", "setiap hari 21:00", "Senin-Jumat 07:30", "Minggu 19:00", undefined, undefined];
    for (let p = 1; p <= 7; p++) {
      const spec = mergeWithPack(
        {
          id: `uji-${p}`,
          name: `Persona uji ${p}`,
          browser_profiles: [
            { id: `situs-${p}-a`, label: `Situs ${p}A`, login_url: "https://a.example.com/login", sensitive: true },
            { id: `situs-${p}-b`, label: `Situs ${p}B`, login_url: "https://b.example.com/login", sensitive: false },
          ],
        },
        base,
      );
      const tpl = spec.jobs[0]!;
      spec.jobs = schedules.map((s, i) => ({
        ...tpl,
        id: `job-${i + 1}`,
        title: `Job nomor ${i + 1}`,
        trigger: s ? ("schedule" as const) : ("manual" as const),
        schedule: s,
        requires_profiles: [`situs-${p}-a`],
      }));
      writePersona(db, spec);
    }
    // riwayat: 7 × 6 job × 20 run
    const ins = db.prepare(
      "INSERT INTO runs(persona_id, job_id, source, prompt, status, started_at, finished_at, tokens_in, tokens_out) VALUES (?,?,?,?,?,?,?,?,?)",
    );
    for (let p = 1; p <= 7; p++)
      for (let j = 1; j <= 6; j++)
        for (let k = 0; k < 20; k++) {
          const start = new Date(Date.now() - (k + 1) * 3_600_000);
          ins.run(`uji-${p}`, `job-${j}`, "schedule", "x", k % 5 === 0 ? "failed" : "succeeded", start.toISOString(), new Date(start.getTime() + 60_000).toISOString(), 1000, 500);
        }
    ins.run("uji-1", "job-1", "schedule", "x", "running", new Date().toISOString(), null, 0, 0);
    ins.run("uji-2", "job-2", "schedule", "x", "running", new Date().toISOString(), null, 0, 0);

    const config = liveConfig(cfg)();
    // Waktu CPU proses (bukan jam dinding): tetap menangkap kode yang lambat, tidak ikut gagal saat mesin sibuk
    // karena gerbang paralel atau pengindeksan Spotlight.
    const cpuMs = () => { const u = process.cpuUsage(); return (u.user + u.system) / 1000; };
    const time = (fn: () => unknown) => {
      const t = cpuMs();
      fn();
      return cpuMs() - t;
    };
    for (let i = 0; i < 5; i++) buildGalaxy(db, config); // pemanasan
    const direct = Array.from({ length: 20 }, () => time(() => buildGalaxy(db, config)));

    const viaHttp: number[] = [];
    let body = "";
    for (let i = 0; i < 25; i++) {
      const t = cpuMs();
      const res = await app.inject({ url: "/api/galaxy", headers: auth });
      if (i >= 5) viaHttp.push(cpuMs() - t);
      body = res.body;
    }
    const g = JSON.parse(body);
    const bytes = Buffer.byteLength(body);
    console.log(`PERF galaxy: buildGalaxy median=${median(direct).toFixed(2)}ms, inject median=${median(viaHttp).toFixed(2)}ms, JSON=${bytes} bytes`);

    expect(g.personas.filter((p: { id: string }) => p.id.startsWith("uji-"))).toHaveLength(7);
    expect(g.personas.find((p: { id: string }) => p.id === "uji-3").jobs).toHaveLength(6);
    expect(g.activeRuns).toHaveLength(2);
    expect(median(direct)).toBeLessThan(50);
    expect(median(viaHttp)).toBeLessThan(50);
    // 7 persona × 6 job (data uji) — dosen & bisnis dari tes sebelumnya ikut terhitung di respons
    expect(bytes).toBeLessThan(20 * 1024);
  });
});
