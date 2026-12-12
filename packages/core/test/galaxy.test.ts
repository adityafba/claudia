import fs from "node:fs";
import path from "node:path";
import { describe, it, expect, beforeAll } from "vitest";
import {
  initHome, updateConfig, getRolePack, mergeWithPack, writePersona, enqueueRun, claimNextRun, requestApproval,
  kvSet, buildGalaxy, energyLevel, personaDir, type DB, type Config,
} from "../src/index.js";

let db: DB;
let config: Config;

const HOUR = 3_600_000;
const NOW = new Date("2026-12-11T06:00:00.000Z"); // Jumat 13:00 WIB

/** Sisipkan run selesai dengan token dan durasi tertentu. */
function seedRun(personaId: string, jobId: string | null, status: string, startedAt: Date, durMs: number, tin = 0, tout = 0): number {
  const r = db
    .prepare(
      `INSERT INTO runs(persona_id, job_id, source, prompt, status, started_at, finished_at, tokens_in, tokens_out)
       VALUES (?,?,?,?,?,?,?,?,?) RETURNING id`,
    )
    .get(personaId, jobId, "manual", "x", status, startedAt.toISOString(), new Date(startedAt.getTime() + durMs).toISOString(), tin, tout) as {
    id: number;
  };
  return r.id;
}

beforeAll(() => {
  ({ db } = initHome());
  config = updateConfig((c) => {
    c.claudeBin = process.env.FAKE_CLAUDE!;
    c.owner.name = "Aditya";
  });
  const spec = mergeWithPack(
    {
      id: "dosen",
      name: "Dosen",
      browser_profiles: [{ id: "siakad", label: "SIAKAD", login_url: "https://siakad.example.ac.id/login", sensitive: true }],
    },
    getRolePack("dosen"),
  );
  spec.jobs.find((j) => j.id === "input-nilai")!.requires_profiles = ["siakad"];
  // C2: misi bawaan mati sampai pemilik menyalakannya.
  spec.jobs.find((j) => j.id === "rekap-tugas-mingguan")!.enabled = true;
  writePersona(db, spec);
  writePersona(db, mergeWithPack({ id: "bisnis", name: "Bisnis" }, getRolePack("bisnis")));
});

describe("energyLevel", () => {
  const budget = 3_000_000;
  it("0 token → 1; ≥ anggaran → 0; proporsional dan dibulatkan 2 desimal", () => {
    expect(energyLevel(0, budget, null, NOW)).toBe(1);
    expect(energyLevel(budget, budget, null, NOW)).toBe(0);
    expect(energyLevel(budget * 5, budget, null, NOW)).toBe(0);
    expect(energyLevel(840_000, budget, null, NOW)).toBe(0.72);
    expect(energyLevel(1, budget, null, NOW)).toBe(1);
  });
  it("limitedAt < 5 jam membatasi level ke 0.1; ≥ 5 jam tidak", () => {
    const at = (ms: number) => new Date(NOW.getTime() - ms);
    expect(energyLevel(0, budget, at(4 * HOUR + 59 * 60_000), NOW)).toBe(0.1);
    expect(energyLevel(0, budget, at(5 * HOUR + 60_000), NOW)).toBe(1);
    expect(energyLevel(0, budget, at(5 * HOUR), NOW)).toBe(1);
    expect(energyLevel(budget, budget, at(HOUR), NOW)).toBe(0); // sudah di bawah 0.1: tidak dinaikkan
    expect(energyLevel(0, budget, at(HOUR).toISOString(), NOW)).toBe(0.1); // string ISO dari kv
  });
  it("anggaran tidak valid atau limitedAt rusak tidak melempar", () => {
    expect(energyLevel(10, 0, null, NOW)).toBe(0);
    expect(energyLevel(0, budget, "bukan-tanggal", NOW)).toBe(1);
  });
  it("ConfigSchema lama tanpa energyBudget24h memakai default", () => {
    expect(config.energyBudget24h).toBe(3_000_000);
  });
});

describe("buildGalaxy", () => {
  it("bentuk dasar, jadwal mingguan di Asia/Jakarta, job manual null", () => {
    const g = buildGalaxy(db, config, NOW);
    expect(g.now).toBe(NOW.toISOString());
    expect(g.owner).toEqual({ name: "Aditya" });
    expect(g.paused).toBeNull();
    expect(g.personas.map((p) => p.id)).toEqual(["bisnis", "dosen"]);

    const dosen = g.personas.find((p) => p.id === "dosen")!;
    expect(dosen).toMatchObject({ name: "Dosen", rolePack: "dosen", ok: true });
    expect(dosen.stations).toEqual([{ id: "siakad", label: "SIAKAD", session: "unknown" }]);
    expect(dosen.agents.length).toBeGreaterThan(0);
    expect(dosen.agents[0]).toEqual({ id: expect.any(String), name: expect.any(String) });

    const weekly = dosen.jobs.find((j) => j.id === "rekap-tugas-mingguan")!;
    expect(weekly).toMatchObject({
      trigger: "schedule",
      cron: "0 7 * * 1",
      label: "Senin pukul 07:00",
      enabled: true,
      lastStatus: null,
      medianDurationMs: null,
      prevAt: "2026-12-07T00:00:00.000Z", // Senin 07:00 WIB
      nextAt: "2026-12-14T00:00:00.000Z",
    });
    expect(Date.parse(weekly.prevAt!)).toBeLessThan(NOW.getTime());
    expect(NOW.getTime()).toBeLessThan(Date.parse(weekly.nextAt!));

    const manual = dosen.jobs.find((j) => j.id === "input-nilai")!;
    expect(manual).toMatchObject({ trigger: "manual", cron: null, nextAt: null, prevAt: null, label: "Manual", lastStatus: null });
  });

  it("prevAt memakai zona waktu konfigurasi dan tepat pada kemunculan", () => {
    const daily = buildGalaxy(db, config, NOW).personas.find((p) => p.id === "bisnis")!.jobs.find((j) => j.id === "rekap-harian")!;
    expect(daily.cron).toBe("0 21 * * *");
    expect(daily.prevAt).toBe("2026-12-10T14:00:00.000Z"); // 21:00 WIB kemarin
    expect(daily.nextAt).toBe("2026-12-11T14:00:00.000Z");
    const onTick = buildGalaxy(db, config, new Date("2026-12-11T14:00:00.000Z")).personas.find((p) => p.id === "bisnis")!.jobs.find((j) => j.id === "rekap-harian")!;
    expect(onTick.prevAt).toBe("2026-12-11T14:00:00.000Z");
    expect(onTick.nextAt).toBe("2026-12-12T14:00:00.000Z");
  });

  it("lastStatus, medianDurationMs (maks 10 run succeeded terakhir), energi, jeda", () => {
    const t = (h: number) => new Date(NOW.getTime() - h * HOUR);
    seedRun("dosen", "rekap-tugas-mingguan", "failed", t(30), 1000); // lama, di luar 24 jam
    for (const d of [10_000, 20_000, 30_000, 40_000]) seedRun("dosen", "rekap-tugas-mingguan", "succeeded", t(20), d, 100_000, 50_000);
    seedRun("dosen", "rekap-tugas-mingguan", "failed", t(2), 5_000, 10_000, 2_000);
    // 12 run sukses berdurasi 1..12 detik: hanya 10 terbaru (3..12 detik) yang masuk median
    for (let i = 0; i < 12; i++) seedRun("bisnis", "rekap-harian", "succeeded", t(100 + i), (i + 1) * 1000);
    seedRun("dosen", null, "succeeded", t(1), 1000, 1_000, 500); // run tanpa job: tidak mengganggu job mana pun

    kvSet(db, "quota.limited_at", t(1).toISOString());
    kvSet(db, "worker.paused_reason", "Login Claude habis");

    const g = buildGalaxy(db, config, NOW);
    const weekly = g.personas.find((p) => p.id === "dosen")!.jobs.find((j) => j.id === "rekap-tugas-mingguan")!;
    expect(weekly.lastStatus).toBe("failed");
    expect(weekly.medianDurationMs).toBe(25_000); // median 10,20,30,40 detik; run failed diabaikan
    const daily = g.personas.find((p) => p.id === "bisnis")!.jobs.find((j) => j.id === "rekap-harian")!;
    expect(daily.lastStatus).toBe("succeeded");
    expect(daily.medianDurationMs).toBe(7_500); // median 3..12 detik

    expect(g.paused).toBe("Login Claude habis");
    expect(g.energy.runs24h).toBe(6); // 4 sukses + 1 gagal + 1 tanpa job; run 30 jam dan 100+ jam lalu tidak dihitung
    expect(g.energy.tokens24h).toBe(4 * 150_000 + 12_000 + 1_500);
    expect(g.energy.limitedAt).toBe(t(1).toISOString());
    expect(g.energy.level).toBe(0.1); // 1 − 613.5k/3M = 0.80 → dibatasi kuota

    kvSet(db, "quota.limited_at", t(6).toISOString()); // sudah lewat 5 jam → tidak dibatasi
    expect(buildGalaxy(db, config, NOW).energy.level).toBe(0.8);
    expect(buildGalaxy(db, { ...config, energyBudget24h: 613_500 }, NOW).energy.level).toBe(0);
  });

  it("run aktif dan approval tertunda", async () => {
    const run = enqueueRun(db, { personaId: "dosen", jobId: "input-nilai", source: "manual", prompt: "x", priority: 99 });
    const claimed = claimNextRun(db, 4)!;
    expect(claimed.id).toBe(run.id);
    await requestApproval(db, { runId: run.id, action: "Input nilai kelas A", summary: "s", ttlHours: 24 });

    const g = buildGalaxy(db, config, new Date());
    expect(g.activeRuns).toEqual([
      { id: run.id, title: "x", personaId: "dosen", jobId: "input-nilai", agent: "asisten-nilai", stationIds: ["siakad"], startedAt: expect.any(String), phase: "normal" },
    ]);
    expect(g.pendingApprovals).toHaveLength(1);
    expect(g.pendingApprovals[0]).toEqual({
      id: expect.any(Number), personaId: "dosen", action: "Input nilai kelas A", expiresAt: expect.any(String), createdAt: expect.any(String),
    });
  });
});

describe("buildGalaxy: persona berubah di disk", () => {
  it("perubahan persona terlihat di panggilan berikutnya (cache mengikuti file)", () => {
    writePersona(db, mergeWithPack({ id: "umum", name: "Umum Lama" }, getRolePack("umum")));
    expect(buildGalaxy(db, config, NOW).personas.find((p) => p.id === "umum")!.name).toBe("Umum Lama");
    writePersona(db, mergeWithPack({ id: "umum", name: "Umum Baru" }, getRolePack("umum")));
    expect(buildGalaxy(db, config, NOW).personas.find((p) => p.id === "umum")!.name).toBe("Umum Baru");
  });

  it("persona.yaml yang dirusak di disk tidak dipakai: versi tersimpan tetap tampil (ADR-15)", () => {
    writePersona(db, mergeWithPack({ id: "rusak", name: "Rusak" }, getRolePack("umum")));
    fs.writeFileSync(path.join(personaDir("rusak"), "persona.yaml"), "id: rusak\nname: 5\njobs: [{id: X}]\n");
    const p = buildGalaxy(db, config, NOW).personas.find((x) => x.id === "rusak")!;
    expect(p).toMatchObject({ id: "rusak", name: "Rusak", ok: true });
  });

  it("persona tanpa riwayat yang filenya rusak tetap terdaftar dengan ok=false", () => {
    fs.mkdirSync(personaDir("yatim"), { recursive: true });
    fs.writeFileSync(path.join(personaDir("yatim"), "persona.yaml"), "id: yatim\nname: 5\njobs: [{id: X}]\n");
    const p = buildGalaxy(db, config, NOW).personas.find((x) => x.id === "yatim")!;
    expect(p).toMatchObject({ id: "yatim", name: "yatim", rolePack: "?", ok: false, agents: [], jobs: [] });
    fs.rmSync(personaDir("yatim"), { recursive: true, force: true });
  });
});
