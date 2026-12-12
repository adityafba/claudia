import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { galaxyFixture } from "./fixtures.test-util";
import {
  createGalaxyStore,
  MAX_STEPS_PER_RUN,
  MAX_TRANSMISSIONS,
  PREFS_KEY,
  TRANSMISSION_LIFE_MS,
  type StoreDeps,
} from "./store";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    data,
  };
}

function makeStore(deps: StoreDeps = {}) {
  return createGalaxyStore({
    fetchGalaxy: async () => galaxyFixture(),
    storage: null,
    prefersReducedMotion: () => false,
    transmissionLifeMs: TRANSMISSION_LIFE_MS,
    ...deps,
  });
}

describe("token", () => {
  it("TRANSMISSION_LIFE_MS sama dengan docs/design-tokens.json", () => {
    const tokens = JSON.parse(readFileSync(resolve(__dirname, "../../../docs/design-tokens.json"), "utf8"));
    expect(tokens.motion.transmissionLifeMs).toBe(TRANSMISSION_LIFE_MS);
  });
});

describe("transmisi", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("paling banyak 3; yang terlama dibuang", () => {
    const s = makeStore();
    for (let i = 1; i <= 5; i++) s.getState().transmit({ text: `T${i}`, kind: "info" });
    expect(s.getState().transmissions.map((t) => t.text)).toEqual(["T3", "T4", "T5"]);
    expect(MAX_TRANSMISSIONS).toBe(3);
  });

  it("yang disematkan tidak tergeser selama masih ada yang tidak disematkan", () => {
    const s = makeStore();
    const first = s.getState().transmit({ text: "penting", kind: "decision" });
    s.getState().pinTransmission(first);
    for (let i = 1; i <= 4; i++) s.getState().transmit({ text: `T${i}`, kind: "info" });
    expect(s.getState().transmissions.map((t) => t.text)).toEqual(["penting", "T3", "T4"]);
  });

  it("hilang sendiri setelah transmissionLifeMs", () => {
    const s = makeStore();
    s.getState().transmit({ text: "halo", kind: "info" });
    vi.advanceTimersByTime(TRANSMISSION_LIFE_MS - 1);
    expect(s.getState().transmissions).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(s.getState().transmissions).toHaveLength(0);
  });

  it("yang disematkan tidak hilang; dilepas → hitung ulang dari awal", () => {
    const s = makeStore();
    const id = s.getState().transmit({ text: "halo", kind: "info" });
    vi.advanceTimersByTime(TRANSMISSION_LIFE_MS / 2);
    s.getState().pinTransmission(id);
    vi.advanceTimersByTime(TRANSMISSION_LIFE_MS * 3);
    expect(s.getState().transmissions.map((t) => t.pinned)).toEqual([true]);
    s.getState().pinTransmission(id, false);
    vi.advanceTimersByTime(TRANSMISSION_LIFE_MS - 1);
    expect(s.getState().transmissions).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(s.getState().transmissions).toHaveLength(0);
  });

  it("ditutup manual membatalkan timer", () => {
    const s = makeStore();
    const id = s.getState().transmit({ text: "halo", kind: "info" });
    s.getState().dismissTransmission(id);
    expect(s.getState().transmissions).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("ingest", () => {
  it("menerapkan event, menyimpan langkah (maks 50/run), dan membuat transmisi", async () => {
    let t = 1_000;
    const s = makeStore({ now: () => t });
    await s.getState().refreshGalaxy();
    for (let i = 0; i < MAX_STEPS_PER_RUN + 5; i++) {
      s.getState().ingest({ type: "run.step", data: { id: 41, kind: "teks", text: `langkah ${i}` } });
    }
    const steps = s.getState().steps[41]!;
    expect(steps).toHaveLength(MAX_STEPS_PER_RUN);
    expect(steps[0]!.text).toBe("langkah 5");

    s.getState().ingest({ type: "approval.created", data: { id: 9, personaId: "dosen", action: "Kirim nilai", expiresAt: "z" } });
    expect(s.getState().galaxy!.pendingApprovals.map((a) => a.id)).toEqual([7, 9]);
    expect(s.getState().transmissions.at(-1)).toMatchObject({ text: "Keputusan baru: Kirim nilai", kind: "decision" });

    t = 5_000;
    s.getState().ingest({ type: "heartbeat", data: {} });
    expect(s.getState().lastHeartbeatAt).toBe(5_000);
  });

  it("run yang menunggu keputusan lalu selesai tetap memperbarui misinya", async () => {
    const s = makeStore();
    await s.getState().refreshGalaxy();
    s.getState().ingest({ type: "run.started", data: { id: 50, personaId: "bisnis", jobId: "laporan", stationIds: [] } });
    s.getState().ingest({ type: "run.finished", data: { id: 50, status: "waiting_approval", personaId: "bisnis" } });
    expect(s.getState().transmissions).toHaveLength(0);
    s.getState().ingest({ type: "run.finished", data: { id: 50, status: "succeeded", personaId: "bisnis" } });
    expect(s.getState().galaxy!.personas[1]!.jobs[0]!.lastStatus).toBe("succeeded");
    expect(s.getState().transmissions[0]!.text).toBe("Misi selesai — Bisnis: Laporan harian");
  });

  it("event webhook menyimpan lastEventAt, mengirim transmisi, dan bertahan saat galaksi dimuat ulang", async () => {
    const t = Date.parse("2026-12-11T08:00:00.000Z");
    const s = makeStore({ now: () => t });
    await s.getState().refreshGalaxy();
    s.getState().ingest({
      type: "run.started",
      data: { id: 77, personaId: "dosen", jobId: "rekap", stationIds: [], source: "event" },
    });
    expect(s.getState().galaxy!.personas[0]!.jobs[0]!.lastEventAt).toBe("2026-12-11T08:00:00.000Z");
    expect(s.getState().transmissions.at(-1)).toMatchObject({
      text: "Kejadian masuk: Rekap tugas mingguan",
      kind: "info",
    });
    await s.getState().refreshGalaxy();
    expect(s.getState().galaxy!.personas[0]!.jobs[0]!.lastEventAt).toBe("2026-12-11T08:00:00.000Z");
  });

  it("refreshGalaxy menyimpan pesan galat tanpa melempar", async () => {
    const s = makeStore({ fetchGalaxy: async () => Promise.reject(new Error("Daemon tidak menjawab.")) });
    await s.getState().refreshGalaxy();
    expect(s.getState().galaxyError).toBe("Daemon tidak menjawab.");
    expect(s.getState().galaxy).toBeNull();
  });
});

describe("preferensi", () => {
  it("bawaan reducedMotion mengikuti prefers-reduced-motion", () => {
    const s = makeStore({ prefersReducedMotion: () => true });
    s.getState().loadPrefs();
    expect(s.getState().prefs).toEqual({ reducedMotion: true, sound: false, volume: 0.35, listView: false });
  });

  it("disimpan ke dan dibaca dari storage", () => {
    const storage = memoryStorage();
    const a = makeStore({ storage });
    a.getState().setPref("listView", true);
    a.getState().setPref("reducedMotion", false);
    const b = makeStore({ storage, prefersReducedMotion: () => true });
    b.getState().loadPrefs();
    expect(b.getState().prefs).toEqual({ reducedMotion: false, sound: false, volume: 0.35, listView: true });
  });

  it("storage rusak atau melempar tidak menggagalkan", () => {
    const throwing = {
      getItem: () => {
        throw new Error("diblokir");
      },
      setItem: () => {
        throw new Error("penuh");
      },
    };
    const s = makeStore({ storage: throwing });
    expect(() => s.getState().loadPrefs()).not.toThrow();
    expect(() => s.getState().setPref("sound", true)).not.toThrow();
    expect(s.getState().prefs.sound).toBe(true);

    const bad = makeStore({ storage: memoryStorage({ [PREFS_KEY]: "{bukan json" }) });
    bad.getState().loadPrefs();
    expect(bad.getState().prefs.listView).toBe(false);
  });
});
