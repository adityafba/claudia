import { describe, expect, it } from "vitest";
import { applyEvent, DEFAULT_PAUSE_REASON, describeEvent, GALAXY_EVENT_TYPES, type GalaxyEvent } from "./reducer";
import { galaxyFixture } from "./fixtures.test-util";

const NOW = "2026-12-11T07:00:00.000Z";

it("judul dan fase lanjutan dipertahankan hingga transmisi selesai", () => {
  const title = "Lanjutan setelah izin: Kirim nilai";
  const next = applyEvent(galaxyFixture(), { type: "run.started", data: { id: 50, personaId: "dosen", jobId: "input-nilai", phase: "approved", source: "approval", title } })!;
  expect(next.activeRuns.find((r) => r.id === 50)).toMatchObject({ title, phase: "approved" });
  const finished = { type: "run.finished", data: { id: 50, personaId: "dosen", status: "succeeded" } } as const;
  expect(describeEvent(next, finished)?.text).toContain(title);
  expect(describeEvent({ ...next, activeRuns: [] }, finished, { titleForRun: () => title })?.text).toContain(title);
});

describe("applyEvent", () => {
  it("null tetap null", () => {
    expect(applyEvent(null, { type: "worker.resumed", data: {} })).toBeNull();
  });

  it("run.started menambah run aktif dengan median durasi dari job", () => {
    const g = galaxyFixture();
    const next = applyEvent(
      g,
      { type: "run.started", data: { id: 42, personaId: "dosen", jobId: "input-nilai", stationIds: ["siakad"] } },
      { now: NOW },
    )!;
    expect(next.activeRuns.map((r) => r.id)).toEqual([41, 42]);
    expect(next.activeRuns[1]).toEqual({
      id: 42,
      personaId: "dosen",
      jobId: "input-nilai",
      agent: null,
      stationIds: ["siakad"],
      startedAt: NOW,
      phase: "normal",
      medianDurationMs: 90_000,
    });
    expect(g.activeRuns).toHaveLength(1); // tidak memutasi masukan
  });

  it("run.started dengan source event mencatat lastEventAt pada job terkait", () => {
    const g = galaxyFixture();
    g.personas[0]!.jobs.push({
      id: "isu-github",
      title: "Rangkum isu GitHub",
      enabled: true,
      trigger: "event",
      label: "Pemicu: webhook",
    });
    const next = applyEvent(
      g,
      { type: "run.started", data: { id: 43, personaId: "dosen", jobId: "isu-github", stationIds: [], source: "event" } },
      { now: NOW },
    )!;
    expect(next.personas[0]!.jobs.find((j) => j.id === "isu-github")!.lastEventAt).toBe(NOW);
    expect(next.personas[1]).toBe(g.personas[1]);
    // run.started non-event tidak mengubah lastEventAt
    const manual = applyEvent(
      g,
      { type: "run.started", data: { id: 44, personaId: "dosen", jobId: "isu-github", stationIds: [], source: "manual" } },
      { now: NOW },
    )!;
    expect(manual.personas[0]!.jobs.find((j) => j.id === "isu-github")!.lastEventAt).toBeUndefined();
  });

  it("run.started untuk id yang sama tidak menggandakan", () => {
    const ev: GalaxyEvent = { type: "run.started", data: { id: 41, personaId: "dosen", jobId: "rekap", stationIds: [] } };
    expect(applyEvent(galaxyFixture(), ev, { now: NOW })!.activeRuns).toHaveLength(1);
  });

  it("run.finished menghapus run aktif dan memperbarui lastStatus job", () => {
    const g = galaxyFixture();
    const next = applyEvent(g, { type: "run.finished", data: { id: 41, status: "failed", personaId: "dosen" } })!;
    expect(next.activeRuns).toEqual([]);
    expect(next.personas[0]!.jobs.find((j) => j.id === "rekap")!.lastStatus).toBe("failed");
    expect(next.personas[1]).toBe(g.personas[1]); // persona lain tidak disalin ulang
    expect(g.personas[0]!.jobs[0]!.lastStatus).toBe("succeeded");
  });

  it("run.finished untuk run yang sudah keluar memakai jobIdForRun", () => {
    const g = galaxyFixture();
    const next = applyEvent(
      g,
      { type: "run.finished", data: { id: 99, status: "succeeded", personaId: "bisnis" } },
      { jobIdForRun: (id) => (id === 99 ? "laporan" : undefined) },
    )!;
    expect(next.personas[1]!.jobs[0]!.lastStatus).toBe("succeeded");
    expect(next.activeRuns).toHaveLength(1);
  });

  it("run.finished tak dikenal tidak mengubah snapshot", () => {
    const g = galaxyFixture();
    expect(applyEvent(g, { type: "run.finished", data: { id: 5, status: "failed", personaId: "dosen" } })).toBe(g);
  });

  it("approval.created menambah keputusan dengan createdAt", () => {
    const next = applyEvent(
      galaxyFixture(),
      { type: "approval.created", data: { id: 8, personaId: "bisnis", action: "Kirim faktur", expiresAt: "z" } },
      { now: NOW },
    )!;
    expect(next.pendingApprovals.at(-1)).toEqual({
      id: 8,
      personaId: "bisnis",
      action: "Kirim faktur",
      expiresAt: "z",
      createdAt: NOW,
    });
    expect(next.pendingApprovals).toHaveLength(2);
  });

  it("approval.decided menghapus keputusan; id tak dikenal = snapshot sama", () => {
    const g = galaxyFixture();
    expect(applyEvent(g, { type: "approval.decided", data: { id: 7, status: "approved" } })!.pendingApprovals).toEqual([]);
    expect(applyEvent(g, { type: "approval.decided", data: { id: 70, status: "approved" } })).toBe(g);
  });

  it("profile.session memperbarui stasiun di setiap persona", () => {
    const next = applyEvent(galaxyFixture(), { type: "profile.session", data: { id: "siakad", status: "expired" } })!;
    expect(next.personas.map((p) => p.stations[0]!.session)).toEqual(["expired", "expired"]);
    const odd = applyEvent(galaxyFixture(), { type: "profile.session", data: { id: "siakad", status: "aneh" } })!;
    expect(odd.personas[0]!.stations[0]!.session).toBe("unknown");
    const g = galaxyFixture();
    expect(applyEvent(g, { type: "profile.session", data: { id: "siakad", status: "active" } })).toBe(g);
  });

  it("worker.paused / worker.resumed mengatur paused", () => {
    const paused = applyEvent(galaxyFixture(), { type: "worker.paused", data: { reason: "Energi habis." } })!;
    expect(paused.paused).toBe("Energi habis.");
    expect(applyEvent(galaxyFixture(), { type: "worker.paused", data: {} })!.paused).toBe(DEFAULT_PAUSE_REASON);
    expect(applyEvent(paused, { type: "worker.resumed", data: {} })!.paused).toBeNull();
  });

  it("run.step dan heartbeat tidak mengubah snapshot", () => {
    const g = galaxyFixture();
    expect(applyEvent(g, { type: "run.step", data: { id: 41, kind: "teks", text: "hai" } })).toBe(g);
    expect(applyEvent(g, { type: "heartbeat", data: { now: NOW } })).toBe(g);
  });

  it("mencakup semua tipe event", () => {
    expect([...GALAXY_EVENT_TYPES].sort()).toEqual(
      [
        "approval.created",
        "approval.decided",
        "heartbeat",
        "profile.session",
        "run.finished",
        "run.started",
        "run.step",
        "worker.paused",
        "worker.resumed",
      ].sort(),
    );
  });
});

describe("describeEvent", () => {
  it("kalimat Indonesia sesuai glosarium", () => {
    const g = galaxyFixture();
    expect(describeEvent(g, { type: "run.finished", data: { id: 41, status: "succeeded", personaId: "dosen" } })).toEqual({
      text: "Misi selesai — Dosen: Rekap tugas mingguan",
      kind: "ok",
    });
    expect(describeEvent(g, { type: "run.finished", data: { id: 5, status: "failed", personaId: "bisnis" } })).toEqual({
      text: "Misi gagal — Bisnis",
      kind: "bad",
    });
    expect(
      describeEvent(g, { type: "approval.created", data: { id: 8, personaId: "dosen", action: "Input nilai kelas A", expiresAt: "" } }),
    ).toEqual({ text: "Keputusan baru: Input nilai kelas A", kind: "decision" });
    expect(describeEvent(g, { type: "profile.session", data: { id: "siakad", status: "expired" } })?.text).toBe(
      "Stasiun SIAKAD terkunci — perlu masuk ulang",
    );
    expect(describeEvent(g, { type: "worker.resumed", data: {} })?.text).toBe("Misi berjalan lagi");
    expect(
      describeEvent(g, {
        type: "run.started",
        data: { id: 55, personaId: "dosen", jobId: "rekap", source: "event" },
      }),
    ).toEqual({ text: "Kejadian masuk: Rekap tugas mingguan", kind: "info" });
    expect(
      describeEvent(g, {
        type: "run.started",
        data: { id: 56, personaId: "dosen", jobId: "rekap", source: "manual" },
      }),
    ).toBeNull();
  });

  it("tanpa transmisi untuk langkah, heartbeat, menunggu keputusan, dan sesi aktif", () => {
    const g = galaxyFixture();
    expect(describeEvent(g, { type: "run.step", data: { id: 41, kind: "teks", text: "x" } })).toBeNull();
    expect(describeEvent(g, { type: "heartbeat", data: {} })).toBeNull();
    expect(describeEvent(g, { type: "run.finished", data: { id: 41, status: "waiting_approval", personaId: "dosen" } })).toBeNull();
    expect(describeEvent(g, { type: "profile.session", data: { id: "siakad", status: "active" } })).toBeNull();
  });
});
