/** Fase R (ADR-16): rute peta halaman, opsi klik per misi, dan tool station_pages untuk agent. */
import { describe, it, expect, beforeAll, vi } from "vitest";
import {
  initHome, updateConfig, getRolePack, mergeWithPack, writePersona, loadPersona, enqueueRun, claimNextRun, transition, nowIso,
  Worker, Scheduler, STATION_READING, type DB, type Config,
} from "@claudia/core";
import { buildServer } from "../src/server.js";
import { liveConfig } from "../src/context.js";

vi.setConfig({ testTimeout: 120_000 });

let db: DB;
let cfg: Config;
let app: ReturnType<typeof buildServer>;
let auth: Record<string, string>;

const call = (method: "GET" | "POST" | "DELETE", url: string, body?: unknown) =>
  app.inject({ method, url, headers: { ...auth, ...(body === undefined ? {} : { "content-type": "application/json" }) }, payload: body === undefined ? undefined : JSON.stringify(body) });

beforeAll(() => {
  ({ db } = initHome());
  cfg = updateConfig((c) => { c.claudeBin = process.env.FAKE_CLAUDE!; });
  const spec = mergeWithPack(
    {
      id: "dosen", name: "Dosen",
      browser_profiles: [{ id: "siakad", label: "SIAKAD", login_url: "https://siakad.example.ac.id/login", sensitive: true }] as never,
      jobs: [{ id: "rekap-nilai", title: "Rekap nilai", prompt: "Rekap nilai.", requires_profiles: [] }] as never,
    },
    getRolePack("dosen"),
  );
  writePersona(db, spec);
  const config = liveConfig(cfg);
  app = buildServer({ db, config, worker: new Worker({ db, config }), scheduler: new Scheduler({ db, config }), startedAt: new Date(), version: "test" });
  auth = { authorization: `Bearer ${cfg.apiToken}` };
});

describe("peta halaman lewat API", () => {
  it("pemilik menempel alamat; alamat di luar stasiun ditolak dengan pesan Indonesia", async () => {
    const added = await call("POST", "/api/profiles/siakad/pages", { url: "https://siakad.example.ac.id/nilai/rekap" });
    expect(added.statusCode).toBe(200);
    expect(added.json()).toEqual({ name: "Rekap", url: "https://siakad.example.ac.id/nilai/rekap" });

    const outside = await call("POST", "/api/profiles/siakad/pages", { url: "https://evil.example.com/x", name: "Titipan" });
    expect(outside.statusCode).toBe(400);
    expect(outside.json().error).toMatch(/di luar situs stasiun/);
    expect((await call("POST", "/api/profiles/siakad/pages", { url: "x" })).statusCode).toBe(400);
    expect((await call("POST", "/api/profiles/tidak-ada/pages", { url: "https://siakad.example.ac.id/a" })).statusCode).toBe(404);
    expect(loadPersona("dosen").browser_profiles[0]!.pages).toHaveLength(1);

    // Detail persona (dipakai layar Stasiun) memuat daftar itu.
    const detail = (await call("GET", "/api/personas/dosen")).json();
    expect(detail.spec.browser_profiles[0].pages).toEqual([{ name: "Rekap", url: "https://siakad.example.ac.id/nilai/rekap" }]);
  });

  it("tool station_pages hanya untuk run yang sedang berjalan, dan membaca persona tepercaya", async () => {
    const run = enqueueRun(db, { personaId: "dosen", source: "manual", prompt: "x", priority: 99 });
    expect((await call("POST", "/internal/stations/pages", { runId: run.id })).statusCode).toBe(409);
    const claimed = claimNextRun(db, 9)!;
    const res = (await call("POST", "/internal/stations/pages", { runId: claimed.id })).json();
    expect(res.stations).toEqual([
      { id: "siakad", label: "SIAKAD", server: "playwright-siakad", sensitive: true, clicks: false, pages: [{ name: "Rekap", url: "https://siakad.example.ac.id/nilai/rekap" }] },
    ]);
    transition(db, claimed.id, "canceled", { finished_at: nowIso() });

    const removed = await call("DELETE", "/api/profiles/siakad/pages", { url: "https://siakad.example.ac.id/nilai/rekap" });
    expect(removed.json()).toEqual({ ok: true });
    expect((await call("DELETE", "/api/profiles/siakad/pages", { url: "https://siakad.example.ac.id/nilai/rekap" })).statusCode).toBe(400);
  });
});

describe("opsi klik per misi dan penjelasan", () => {
  it("menyalakan butuh stasiun sensitif; penjelasan dan keadaan stasiun tersedia untuk Pengaturan", async () => {
    const noStation = await call("POST", "/api/jobs/dosen/rekap-nilai/browse", { enabled: true });
    expect(noStation.statusCode).toBe(400);
    expect(noStation.json().error).toMatch(/Pilih dulu stasiun sensitif/);

    const before = (await call("GET", "/api/stations/reading")).json();
    expect(before.help).toEqual(JSON.parse(JSON.stringify(STATION_READING)));
    expect(before.stations).toEqual([
      { personaId: "dosen", personaName: "Dosen", stationId: "siakad", label: "SIAKAD", pages: 0, missions: 0, browseMissions: [] },
    ]);

    const on = await call("POST", "/api/jobs/dosen/rekap-nilai/browse", { enabled: true, station: "siakad" });
    expect(on.json()).toEqual({ ok: true, browseClicks: true, stations: ["siakad"] });
    const after = (await call("GET", "/api/stations/reading")).json();
    expect(after.stations).toEqual([
      { personaId: "dosen", personaName: "Dosen", stationId: "siakad", label: "SIAKAD", pages: 0, missions: 1, browseMissions: ["Rekap nilai"] },
    ]);
    expect((await call("POST", "/api/jobs/dosen/rekap-nilai/browse", { enabled: false })).json()).toMatchObject({ browseClicks: false });
    expect((await call("POST", "/api/jobs/dosen/tidak-ada/browse", { enabled: true })).statusCode).toBe(400);
    expect((await call("POST", "/api/jobs/tidak-ada/rekap-nilai/browse", { enabled: true })).statusCode).toBe(404);
  });
});
