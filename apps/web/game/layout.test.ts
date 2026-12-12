import { describe, expect, it } from "vitest";
import {
  APPROVAL_PULSE_MS,
  CLASS_COLORS,
  COMET_PROGRESS_CAP,
  DEFAULT_MEDIAN_DURATION_MS,
  EVENT_SATELLITE_ANGLE,
  MANUAL_SATELLITE_ANGLE,
  PLANET_ORBIT_RADIUS_DESKTOP,
  PLANET_ORBIT_RADIUS_MOBILE,
  STATION_ORBIT_RADIUS,
  circularMeanAngle,
  cometProgress,
  computeLayout,
  hashOffset,
  planetAngle,
  planetPosition,
  planetRadius,
  satelliteAngle,
  satelliteOrbitRadius,
  stationPosition,
} from "./layout";
import type { Galaxy, GalaxyJob, GalaxyPersona } from "./types";

const DEG = Math.PI / 180;

function assertAllFinite(value: unknown, path = "root"): void {
  if (typeof value === "number") {
    expect(Number.isFinite(value), `Angka tidak hingga di ${path}: ${value}`).toBe(true);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, idx) => assertAllFinite(item, `${path}[${idx}]`));
    return;
  }
  if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      assertAllFinite(v, `${path}.${k}`);
    }
  }
}

function makeJob(overrides: Partial<GalaxyJob> = {}): GalaxyJob {
  return {
    id: "rekap-mingguan",
    title: "Rekap mingguan",
    enabled: true,
    cron: "0 7 * * 1",
    label: "Senin pukul 07:00",
    prevAt: "2026-12-07T00:00:00.000Z",
    nextAt: "2026-12-14T00:00:00.000Z",
    lastStatus: "succeeded",
    ...overrides,
  };
}

function makePersona(overrides: Partial<GalaxyPersona> = {}): GalaxyPersona {
  return {
    id: "dosen",
    name: "Dosen",
    rolePack: "dosen",
    ok: true,
    agents: [{ id: "asisten", name: "Asisten" }],
    jobs: [makeJob()],
    stations: [{ id: "siakad", label: "SIAKAD", session: "active" }],
    knowledgeCount: 5,
    ...overrides,
  };
}

function makeGalaxy(overrides: Partial<Galaxy> = {}): Galaxy {
  return {
    now: "2026-12-11T06:00:00.000Z",
    owner: { name: "Aditya" },
    energy: { runs24h: 12, tokens24h: 350_000, limitedAt: null, level: 0.88 },
    paused: null,
    personas: [],
    activeRuns: [],
    pendingApprovals: [],
    ...overrides,
  };
}

describe("hashOffset, planetAngle, dan planetPosition", () => {
  it("hashOffset selalu deterministik dan berada di rentang [0, 2π/n)", () => {
    const ids = ["dosen", "bisnis", "dev-ops", "umum", "persona-panjang-123", ""];
    for (const n of [1, 2, 3, 7, 12]) {
      const bound = (Math.PI * 2) / n;
      for (const id of ids) {
        const a = hashOffset(id, n);
        const b = hashOffset(id, n);
        expect(a).toBe(b);
        expect(a).toBeGreaterThanOrEqual(0);
        expect(a).toBeLessThan(bound);
      }
    }
    expect(hashOffset("dosen", 0)).toBe(0);
    expect(hashOffset("dosen", -3)).toBe(0);
    expect(hashOffset("dosen", Number.NaN)).toBe(0);
  });

  it("id yang sama menghasilkan posisi yang sama lintas pemanggilan dan saat urutan persona LAIN berubah", () => {
    const now = new Date("2026-12-11T06:00:00.000Z");

    // Lintas pemanggilan langsung
    const pos1 = planetPosition(0, 4, "dosen", false);
    const pos2 = planetPosition(0, 4, "dosen", false);
    expect(pos1).toEqual(pos2);

    // Dalam computeLayout: persona di indeks 0 tetap sama ketika persona indeks 1..3 ditukar urutannya
    // (sesuai rumus θᵢ = 2π·i/n + offset(id) di docs/05-galaksi-teknis.md)
    const pDosen = makePersona({ id: "dosen", rolePack: "dosen" });
    const pBisnis = makePersona({ id: "bisnis", rolePack: "bisnis" });
    const pDev = makePersona({ id: "dev", rolePack: "developer" });
    const pUmum = makePersona({ id: "umum", rolePack: "umum" });

    const layoutA = computeLayout(
      makeGalaxy({ personas: [pDosen, pBisnis, pDev, pUmum] }),
      { now, mobile: false },
    );
    const layoutB = computeLayout(
      makeGalaxy({ personas: [pDosen, pUmum, pBisnis, pDev] }),
      { now, mobile: false },
    );

    expect(layoutA.planets[0].id).toBe("dosen");
    expect(layoutB.planets[0].id).toBe("dosen");
    expect(layoutA.planets[0].position).toEqual(layoutB.planets[0].position);
    expect(layoutA.planets[0].angle).toBe(layoutB.planets[0].angle);

    // Posisi sesuai persis dengan rumus planetPosition(i, n, id, mobile)
    expect(layoutA.planets[0].position).toEqual(planetPosition(0, 4, "dosen", false));
    expect(layoutA.planets[2].position).toEqual(planetPosition(2, 4, "dev", false));
  });

  it("planet berada di bidang XZ (y = 0) dengan R = 14 desktop dan R = 9 HP", () => {
    const desktop = planetPosition(1, 3, "bisnis", false);
    const mobile = planetPosition(1, 3, "bisnis", true);

    expect(desktop[1]).toBe(0);
    expect(mobile[1]).toBe(0);
    expect(Math.hypot(desktop[0], desktop[2])).toBeCloseTo(PLANET_ORBIT_RADIUS_DESKTOP, 10);
    expect(Math.hypot(mobile[0], mobile[2])).toBeCloseTo(PLANET_ORBIT_RADIUS_MOBILE, 10);
    expect(PLANET_ORBIT_RADIUS_DESKTOP).toBe(14);
    expect(PLANET_ORBIT_RADIUS_MOBILE).toBe(9);
  });

  it("planetAngle mengikuti θᵢ = 2π·i/n + hashOffset(id, n)", () => {
    expect(planetAngle(2, 5, "alpha")).toBeCloseTo(
      (2 * Math.PI * 2) / 5 + hashOffset("alpha", 5),
      12,
    );
    expect(planetAngle(0, 0, "alpha")).toBe(0);
  });
});

describe("planetRadius dan satelliteOrbitRadius", () => {
  it("planetRadius = 0.9 + 0.12 · min(jobs, 8)", () => {
    expect(planetRadius(0)).toBeCloseTo(0.9, 10);
    expect(planetRadius(1)).toBeCloseTo(1.02, 10);
    expect(planetRadius(5)).toBeCloseTo(1.5, 10);
    expect(planetRadius(8)).toBeCloseTo(1.86, 10);
    expect(planetRadius(20)).toBeCloseTo(1.86, 10);
    expect(planetRadius(-4)).toBeCloseTo(0.9, 10);
    expect(planetRadius(Number.NaN)).toBeCloseTo(0.9, 10);
  });

  it("satelliteOrbitRadius = planetR + 1.2 + 0.35 · k", () => {
    expect(satelliteOrbitRadius(1.5, 0)).toBeCloseTo(2.7, 10);
    expect(satelliteOrbitRadius(1.5, 3)).toBeCloseTo(3.75, 10);
  });
});

describe("satelliteAngle", () => {
  const prevAt = "2026-12-07T00:00:00.000Z";
  const nextAt = "2026-12-14T00:00:00.000Z";
  const prevMs = Date.parse(prevAt);
  const nextMs = Date.parse(nextAt);
  const scheduledJob = makeJob({ cron: "0 7 * * 1", prevAt, nextAt });

  it("tepat 0 saat now = prevAt, π di tengah, dan tepat 2π saat now = nextAt", () => {
    expect(satelliteAngle(scheduledJob, prevMs)).toBe(0);
    expect(satelliteAngle(scheduledJob, new Date(prevAt))).toBe(0);
    expect(satelliteAngle(scheduledJob, (prevMs + nextMs) / 2)).toBeCloseTo(Math.PI, 12);
    expect(satelliteAngle(scheduledJob, nextMs)).toBe(Math.PI * 2);
    expect(satelliteAngle(scheduledJob, new Date(nextAt))).toBe(Math.PI * 2);
  });

  it("dijepit (clamp) di luar [prevAt, nextAt]", () => {
    expect(satelliteAngle(scheduledJob, prevMs - 86_400_000)).toBe(0);
    expect(satelliteAngle(scheduledJob, nextMs + 86_400_000)).toBe(Math.PI * 2);
  });

  it("job manual (tanpa cron atau tanpa nextAt) tetap di -π/2", () => {
    const noCron = makeJob({ cron: null, prevAt: null, nextAt: null });
    const emptyCron = makeJob({ cron: "   ", prevAt, nextAt });
    const noNext = makeJob({ cron: "0 7 * * 1", prevAt, nextAt: null });

    expect(satelliteAngle(noCron, prevMs)).toBe(MANUAL_SATELLITE_ANGLE);
    expect(satelliteAngle(noCron, nextMs + 10_000)).toBe(-Math.PI / 2);
    expect(satelliteAngle(emptyCron, (prevMs + nextMs) / 2)).toBe(-Math.PI / 2);
    expect(satelliteAngle(noNext, (prevMs + nextMs) / 2)).toBe(-Math.PI / 2);
  });

  it("aman terhadap nextAt <= prevAt dan tanggal tidak valid (tidak pernah NaN)", () => {
    const equalBounds = makeJob({ prevAt, nextAt: prevAt });
    const reversedBounds = makeJob({ prevAt: nextAt, nextAt: prevAt });
    const badDate = makeJob({ prevAt: "bukan-tanggal", nextAt: "invalid" });

    for (const angle of [
      satelliteAngle(equalBounds, prevMs),
      satelliteAngle(reversedBounds, prevMs),
      satelliteAngle(badDate, prevMs),
      satelliteAngle(scheduledJob, Number.NaN),
      satelliteAngle(scheduledJob, new Date("invalid")),
    ]) {
      expect(Number.isFinite(angle)).toBe(true);
    }
  });
});

describe("stationPosition dan circularMeanAngle", () => {
  it("rata-rata melingkar membungkus sudut dengan benar (350° dan 10° → 0°)", () => {
    const mean = circularMeanAngle([350 * DEG, 10 * DEG]);
    expect(mean).toBeCloseTo(0, 10);

    const pos = stationPosition([350 * DEG, 10 * DEG]);
    expect(pos[0]).toBeCloseTo(STATION_ORBIT_RADIUS, 10);
    expect(pos[1]).toBe(0);
    expect(pos[2]).toBeCloseTo(0, 10);
    expect(STATION_ORBIT_RADIUS).toBe(24);
  });

  it("membungkus dengan benar di sekitar 180° (170° dan 190° → 180°)", () => {
    const pos = stationPosition([170 * DEG, 190 * DEG]);
    expect(pos[0]).toBeCloseTo(-STATION_ORBIT_RADIUS, 10);
    expect(pos[1]).toBe(0);
    expect(pos[2]).toBeCloseTo(0, 10);
  });

  it("tetap hingga untuk daftar kosong maupun sudut saling berlawanan (0 dan π)", () => {
    const emptyPos = stationPosition([]);
    const oppositePos = stationPosition([0, Math.PI]);

    assertAllFinite(emptyPos);
    assertAllFinite(oppositePos);
    expect(Math.hypot(emptyPos[0], emptyPos[2])).toBeCloseTo(STATION_ORBIT_RADIUS, 10);
    expect(Math.hypot(oppositePos[0], oppositePos[2])).toBeCloseTo(STATION_ORBIT_RADIUS, 10);
  });
});

describe("cometProgress", () => {
  const start = Date.parse("2026-12-11T06:00:00.000Z");

  it("proporsional terhadap elapsed/median dan dibatasi maksimal 0.95", () => {
    expect(cometProgress(start, start, 10_000)).toBe(0);
    expect(cometProgress(start, start - 5_000, 10_000)).toBe(0);
    expect(cometProgress(start, start + 5_000, 10_000)).toBeCloseTo(0.5, 10);
    expect(cometProgress(start, start + 9_500, 10_000)).toBeCloseTo(0.95, 10);
    expect(cometProgress(start, start + 10_000, 10_000)).toBe(COMET_PROGRESS_CAP);
    expect(cometProgress(start, start + 120_000, 10_000)).toBe(0.95);
  });

  it("memakai median bawaan saat medianDurationMs kosong/tidak valid dan tidak pernah NaN", () => {
    const halfDefault = start + DEFAULT_MEDIAN_DURATION_MS / 2;
    expect(cometProgress(start, halfDefault)).toBeCloseTo(0.5, 10);
    expect(cometProgress(start, halfDefault, null)).toBeCloseTo(0.5, 10);
    expect(cometProgress(start, halfDefault, 0)).toBeCloseTo(0.5, 10);
    expect(cometProgress(start, halfDefault, -500)).toBeCloseTo(0.5, 10);
    expect(cometProgress("bukan-tanggal", start, 10_000)).toBe(0);
    expect(cometProgress(start, Number.NaN, 10_000)).toBe(0);
  });
});

describe("computeLayout", () => {
  const now = new Date("2026-12-11T06:00:00.000Z");

  it("tanpa NaN untuk 0 persona", () => {
    const layout = computeLayout(makeGalaxy({ personas: [] }), { now, mobile: false });
    assertAllFinite(layout);
    expect(layout.planets).toEqual([]);
    expect(layout.satellites).toEqual([]);
    expect(layout.stations).toEqual([]);
    expect(layout.comets).toEqual([]);
    expect(layout.beacons).toEqual([]);
  });

  it("tanpa NaN untuk 1 persona dengan job terjadwal, manual, gagal, komet, dan beacon", () => {
    const persona = makePersona({
      id: "dosen",
      rolePack: "dosen",
      jobs: [
        makeJob({ id: "j1", lastStatus: "succeeded", enabled: true }),
        makeJob({ id: "j2", cron: null, prevAt: null, nextAt: null, lastStatus: "failed", enabled: true }),
        makeJob({ id: "j3", enabled: false, lastStatus: null }),
      ],
      stations: [
        { id: "siakad", label: "SIAKAD", session: "expired" },
        { id: "drive", label: "Drive", session: "unknown" },
      ],
    });

    const layout = computeLayout(
      makeGalaxy({
        personas: [persona],
        activeRuns: [
          {
            id: 41,
            personaId: "dosen",
            jobId: "j1",
            agent: "asisten",
            stationIds: ["siakad"],
            startedAt: "2026-12-11T05:59:30.000Z",
            phase: "normal",
          },
          {
            id: 42,
            personaId: "dosen",
            jobId: null,
            agent: null,
            stationIds: [],
            startedAt: "2026-12-11T05:50:00.000Z",
            phase: "dry",
          },
        ],
        pendingApprovals: [
          {
            id: 7,
            personaId: "dosen",
            action: "Input nilai kelas A",
            expiresAt: "2026-12-12T06:00:00.000Z",
            createdAt: new Date(now.getTime() - APPROVAL_PULSE_MS / 2).toISOString(),
          },
        ],
      }),
      { now, mobile: false },
    );

    assertAllFinite(layout);
    expect(layout.planets).toHaveLength(1);
    expect(layout.planets[0].colorKey).toBe("dosen");
    expect(layout.planets[0].color).toBe(CLASS_COLORS.dosen);
    // Hanya 2 job yang enabled
    expect(layout.planets[0].activeJobCount).toBe(2);
    expect(layout.planets[0].radius).toBeCloseTo(planetRadius(2), 10);

    // Satelit: failed flag dan posisi manual
    expect(layout.satellites).toHaveLength(3);
    expect(layout.satellites[0].failed).toBe(false);
    expect(layout.satellites[1].failed).toBe(true);
    expect(layout.satellites[1].manual).toBe(true);
    expect(layout.satellites[1].angle).toBe(-Math.PI / 2);

    // Stasiun: status sesi
    const siakad = layout.stations.find((s) => s.id === "siakad");
    const drive = layout.stations.find((s) => s.id === "drive");
    expect(siakad?.expired).toBe(true);
    expect(siakad?.foggy).toBe(false);
    expect(drive?.expired).toBe(false);
    expect(drive?.foggy).toBe(true);

    // Komet: dengan stasiun vs tanpa stasiun (ke luar R_out = 24)
    expect(layout.comets[0].targetStationId).toBe("siakad");
    expect(layout.comets[0].to).toEqual(siakad?.position);
    expect(layout.comets[0].progress).toBeCloseTo(0.5, 10);

    expect(layout.comets[1].targetStationId).toBeNull();
    expect(Math.hypot(layout.comets[1].to[0], layout.comets[1].to[2])).toBeCloseTo(
      STATION_ORBIT_RADIUS,
      10,
    );
    expect(layout.comets[1].progress).toBe(0.95);

    // Beacon di tengah perjalanan (900ms dari 1800ms)
    expect(layout.beacons).toHaveLength(1);
    expect(layout.beacons[0].progress).toBeCloseTo(0.5, 10);
    expect(layout.beacons[0].pulsing).toBe(false);
  });

  it("tanpa NaN untuk 7 persona × 6 job dan hasil dapat diserialisasi JSON", () => {
    const rolePacks = ["dosen", "bisnis", "developer", "umum", "dosen", "custom-pack", "bisnis"];
    const personas: GalaxyPersona[] = rolePacks.map((rolePack, pIdx) => ({
      id: `persona-${pIdx}`,
      name: `Persona ${pIdx}`,
      rolePack,
      ok: true,
      agents: [{ id: `ag-${pIdx}`, name: `Agen ${pIdx}` }],
      jobs: Array.from({ length: 6 }, (_, jIdx) =>
        makeJob({
          id: `job-${pIdx}-${jIdx}`,
          title: `Job ${jIdx}`,
          enabled: jIdx < 5,
          cron: jIdx === 5 ? null : "0 8 * * *",
          prevAt: jIdx === 5 ? null : "2026-12-11T00:00:00.000Z",
          nextAt: jIdx === 5 ? null : "2026-12-12T00:00:00.000Z",
          lastStatus: jIdx === 2 ? "failed" : "succeeded",
        }),
      ),
      stations: [
        { id: "shared-mail", label: "Email", session: pIdx === 3 ? "expired" : "active" },
        { id: `st-${pIdx}`, label: `Portal ${pIdx}`, session: pIdx % 2 === 0 ? "active" : "unknown" },
      ],
      knowledgeCount: pIdx * 3,
    }));

    const galaxy = makeGalaxy({
      personas,
      activeRuns: [
        {
          id: 101,
          personaId: "persona-0",
          jobId: "job-0-0",
          agent: "ag-0",
          stationIds: ["shared-mail"],
          startedAt: "2026-12-11T05:59:45.000Z",
          phase: "normal",
        },
      ],
      pendingApprovals: [
        {
          id: 201,
          personaId: "persona-4",
          action: "Kirim laporan",
          expiresAt: "2026-12-12T06:00:00.000Z",
        },
      ],
    });

    const layout = computeLayout(galaxy, { now, mobile: true });
    assertAllFinite(layout);

    expect(layout.planets).toHaveLength(7);
    expect(layout.satellites).toHaveLength(42);
    // 1 stasiun bersama + 7 stasiun unik
    expect(layout.stations).toHaveLength(8);
    expect(layout.planetOrbitRadius).toBe(PLANET_ORBIT_RADIUS_MOBILE);

    // rolePack tidak dikenal jatuh ke "umum"
    expect(layout.planets[5].colorKey).toBe("umum");
    expect(layout.planets[5].color).toBe(CLASS_COLORS.umum);

    // Stasiun bersama memakai sudut rata-rata melingkar seluruh 7 planet dan status terparah (expired)
    const sharedMail = layout.stations.find((s) => s.id === "shared-mail");
    expect(sharedMail?.personaIds).toHaveLength(7);
    expect(sharedMail?.session).toBe("expired");
    expect(sharedMail?.expired).toBe(true);

    // Beacon tanpa createdAt langsung berdenyut di dekat pusat
    expect(layout.beacons[0].progress).toBe(1);
    expect(layout.beacons[0].pulsing).toBe(true);

    // Dapat diserialisasi penuh ke JSON tanpa kehilangan data
    const roundTrip = JSON.parse(JSON.stringify(layout));
    expect(roundTrip).toEqual(layout);
  });

  it("job trigger event menandai antenna=true, manual=false, sudut +π/2, dan meneruskan lastEventAt", () => {
    const now = new Date("2026-12-11T06:00:00.000Z");
    const lastEventAt = "2026-12-11T05:59:58.000Z";
    const eventJob: GalaxyJob = {
      id: "bot-isu",
      title: "Rangkum isu masuk",
      enabled: true,
      trigger: "event",
      cron: null,
      label: "Pemicu: webhook",
      nextAt: null,
      prevAt: null,
      lastEventAt,
    };
    expect(satelliteAngle(eventJob, now)).toBe(EVENT_SATELLITE_ANGLE);
    expect(EVENT_SATELLITE_ANGLE).toBeCloseTo(Math.PI / 2, 10);

    const layout = computeLayout(
      makeGalaxy({ personas: [makePersona({ id: "dev", rolePack: "developer", jobs: [eventJob] })] }),
      { now },
    );
    const sat = layout.satellites[0]!;
    expect(sat.antenna).toBe(true);
    expect(sat.manual).toBe(false);
    expect(sat.angle).toBe(EVENT_SATELLITE_ANGLE);
    expect(sat.lastEventAt).toBe(lastEventAt);
  });
});
