/**
 * Data galaksi tiruan untuk uji performa (7 persona × 6 misi, stasiun, komet, keputusan). Tanpa `Date.now()`:
 * waktu diberikan pemanggil agar deterministik.
 */
import type { Galaxy, GalaxyPersona } from "../types";

const PACKS = ["dosen", "bisnis", "developer", "umum"] as const;
const NAMES = ["Dosen", "Toko Kue", "Developer", "Rumah", "Peneliti", "Komunitas", "Keuangan", "Sekolah", "Klinik"];

export function mockGalaxy(nowMs: number, personas = 7, jobsPer = 6): Galaxy {
  const iso = (ms: number) => new Date(ms).toISOString();
  const list: GalaxyPersona[] = Array.from({ length: personas }, (_, i) => ({
    id: `p${i + 1}`,
    name: NAMES[i % NAMES.length]!,
    rolePack: PACKS[i % PACKS.length]!,
    ok: true,
    agents: [{ id: "kru", name: "Kru" }],
    jobs: Array.from({ length: jobsPer }, (_, k) => {
      const manual = k === jobsPer - 1;
      const period = (k + 1) * 3_600_000;
      const prev = nowMs - ((k * 0.17 + i * 0.07) % 1) * period;
      return {
        id: `j${k + 1}`,
        title: `Misi ${k + 1}`,
        enabled: k !== 3,
        cron: manual ? null : "0 * * * *",
        label: manual ? "Manual" : `Setiap ${k + 1} jam`,
        prevAt: manual ? null : iso(prev),
        nextAt: manual ? null : iso(prev + period),
        lastStatus: k === 2 && i % 3 === 0 ? "failed" : "succeeded",
      };
    }),
    stations: [
      { id: "surel", label: "Surel", session: "active" as const },
      ...(i % 2 === 0 ? [{ id: `situs${i}`, label: `Situs ${i + 1}`, session: i % 4 === 0 ? ("expired" as const) : ("unknown" as const) }] : []),
    ],
    knowledgeCount: i,
  }));
  return {
    now: iso(nowMs),
    owner: { name: "Aditya" },
    energy: { runs24h: 18, tokens24h: 900_000, limitedAt: null, level: 0.7 },
    paused: null,
    personas: list,
    activeRuns: [0, 1, 2].map((i) => ({
      id: 900 + i,
      personaId: `p${i + 1}`,
      jobId: "j1",
      agent: "kru",
      stationIds: i === 0 ? ["surel"] : [],
      startedAt: iso(nowMs - (i + 1) * 15_000),
      phase: "normal" as const,
      medianDurationMs: 120_000,
    })),
    pendingApprovals: [
      { id: 7, personaId: "p1", action: "Kirim rekap nilai", expiresAt: iso(nowMs + 3_600_000), createdAt: iso(nowMs - 60_000) },
      { id: 8, personaId: "p2", action: "Bayar tagihan", expiresAt: iso(nowMs + 3_600_000), createdAt: iso(nowMs - 60_000) },
    ],
  };
}
