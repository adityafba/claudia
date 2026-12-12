import type { Galaxy } from "./types";

/** Snapshot galaksi kecil untuk tes: dua persona, satu run aktif, satu keputusan tertunda. */
export function galaxyFixture(): Galaxy {
  return {
    now: "2026-12-11T06:00:00.000Z",
    owner: { name: "Aditya" },
    energy: { runs24h: 3, tokens24h: 1000, limitedAt: null, level: 0.8 },
    paused: null,
    personas: [
      {
        id: "dosen",
        name: "Dosen",
        rolePack: "dosen",
        ok: true,
        agents: [{ id: "asisten-nilai", name: "Asisten nilai" }],
        jobs: [
          { id: "rekap", title: "Rekap tugas mingguan", enabled: true, label: "Senin", lastStatus: "succeeded" },
          { id: "input-nilai", title: "Input nilai", enabled: true, label: "Manual", medianDurationMs: 90_000 },
        ],
        stations: [{ id: "siakad", label: "SIAKAD", session: "active" }],
        knowledgeCount: 2,
      },
      {
        id: "bisnis",
        name: "Bisnis",
        rolePack: "bisnis",
        ok: true,
        agents: [],
        jobs: [{ id: "laporan", title: "Laporan harian", enabled: true, label: "Setiap hari" }],
        stations: [{ id: "siakad", label: "SIAKAD", session: "active" }],
        knowledgeCount: 0,
      },
    ],
    activeRuns: [
      { id: 41, personaId: "dosen", jobId: "rekap", agent: "asisten-nilai", stationIds: [], startedAt: "x", phase: "normal" },
    ],
    pendingApprovals: [{ id: 7, personaId: "dosen", action: "Input nilai kelas A", expiresAt: "y" }],
  };
}
