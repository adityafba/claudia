import { describe, expect, it } from "vitest";
import {
  ENERGY_RECOVERY_MS,
  IDLE_STATUS,
  defaultPersonaId,
  energyView,
  jobSchedule,
  missionLogLines,
  parseCommand,
  planetSummary,
  sceneGalaxy,
  selectVisiblePersonas,
  titleMenu,
  titleStatus,
} from "./derive";
import { galaxyFixture } from "./fixtures.test-util";
import type { Galaxy, GalaxyPersona } from "./types";

it("HUD memakai judul lanjutan untuk run approved maupun sumber approval", () => {
  const base = { id: 100, persona_id: "dosen", job_id: "input-nilai", prompt: "Keputusan pemilik internal", status: "succeeded", title: "Lanjutan setelah izin: Kirim nilai" };
  for (const flags of [{ phase: "approved" }, { source: "approval" }]) {
    expect(missionLogLines({}, [{ ...base, ...flags }], galaxyFixture())[0]!.text).toBe(`${base.title} — Selesai`);
  }
});

function persona(id: string, name = id): GalaxyPersona {
  return { id, name, rolePack: "umum", ok: true, agents: [], jobs: [], stations: [], knowledgeCount: 0 };
}

function galaxyWith(n: number, pendingFor: string[] = []): Galaxy {
  const g = galaxyFixture();
  g.personas = Array.from({ length: n }, (_, i) => persona(`p${i + 1}`));
  g.activeRuns = g.personas.map((p, i) => ({
    id: 100 + i,
    personaId: p.id,
    stationIds: [],
    startedAt: g.now,
    phase: "normal" as const,
  }));
  g.pendingApprovals = pendingFor.map((pid, i) => ({ id: 10 + i, personaId: pid, action: "x", expiresAt: g.now }));
  return g;
}

describe("titleStatus", () => {
  it("kalimat jaga bila belum termuat atau tidak ada kegiatan", () => {
    expect(titleStatus(null)).toBe(IDLE_STATUS);
    const g = galaxyFixture();
    g.activeRuns = [];
    g.pendingApprovals = [];
    expect(titleStatus(g)).toBe(IDLE_STATUS);
  });

  it("status nyata: misi berjalan dan keputusan", () => {
    const g = galaxyFixture();
    g.activeRuns.push({ ...g.activeRuns[0]!, id: 42 });
    expect(titleStatus(g)).toBe("2 misi berjalan · 1 menunggu keputusanmu");
  });

  it("jeda menggantikan hitungan misi", () => {
    const g = galaxyFixture();
    g.paused = "Dijeda oleh pemilik.";
    expect(titleStatus(g)).toBe("semua misi dijeda · 1 menunggu keputusanmu");
  });
});

describe("titleMenu", () => {
  it("tanpa persona: hanya Mulai", () => {
    const g = galaxyFixture();
    g.personas = [];
    expect(titleMenu(g)).toEqual([{ key: "mulai", label: "Mulai", href: "/persona-baru" }]);
  });

  it("keputusan tertunda menjadi item pertama emas, menuju id terkecil", () => {
    const g = galaxyFixture();
    g.pendingApprovals.push({ id: 3, personaId: "bisnis", action: "Kirim", expiresAt: "z" });
    const menu = titleMenu(g);
    expect(menu[0]).toEqual({ key: "keputusan", label: "Keputusan menunggu (2)", href: "/keputusan/3", gold: true });
    expect(menu.slice(1).map((m) => m.label)).toEqual(["Lanjutkan", "Persona baru", "Kru", "Arsip", "Pengaturan"]);
    expect(menu.filter((m) => m.gold)).toHaveLength(1);
  });

  it("tanpa keputusan: menu biasa, Pengaturan ke Pengaturan mudah", () => {
    const g = galaxyFixture();
    g.pendingApprovals = [];
    const menu = titleMenu(g);
    expect(menu[0]!.href).toBe("/peta");
    expect(menu.at(-1)!.href).toBe("/pengaturan");
    expect(titleMenu(null)).toHaveLength(5);
  });
});

describe("energyView", () => {
  const now = Date.parse("2026-12-11T06:00:00.000Z");
  const base = { runs24h: 1, tokens24h: 1, limitedAt: null };

  it("label persen dibulatkan", () => {
    expect(energyView({ ...base, level: 0.724 }, now)).toEqual({
      label: "Energi ±72%",
      level: 0.724,
      critical: false,
      limited: false,
    });
  });

  it("≤ 0.1 kritis (emas)", () => {
    expect(energyView({ ...base, level: 0.1 }, now).critical).toBe(true);
    expect(energyView({ ...base, level: 0.11 }, now).critical).toBe(false);
  });

  it("limitedAt dalam 5 jam: habis, pulih ±jam, level ≤ 0.1", () => {
    const limitedAt = new Date(now - 2 * 3600_000).toISOString();
    const v = energyView({ ...base, level: 0.9, limitedAt }, now);
    expect(v).toEqual({ label: "energi habis, pulih ±3 jam", level: 0.1, critical: true, limited: true });
  });

  it("sisa < 1 jam ditulis dalam menit", () => {
    const limitedAt = new Date(now - ENERGY_RECOVERY_MS + 20 * 60_000).toISOString();
    expect(energyView({ ...base, level: 0.05, limitedAt }, now).label).toBe("energi habis, pulih ±20 menit");
  });

  it("limitedAt lebih dari 5 jam lalu diabaikan; nilai aneh dijepit", () => {
    const limitedAt = new Date(now - 6 * 3600_000).toISOString();
    expect(energyView({ ...base, level: 0.5, limitedAt }, now).label).toBe("Energi ±50%");
    expect(energyView({ ...base, level: 1.7 }, now).level).toBe(1);
    expect(energyView({ ...base, level: Number.NaN }, now).label).toBe("Energi ±0%");
  });
});

describe("parseCommand", () => {
  const personas = [persona("dosen", "Dosen"), persona("toko-kue", "Toko Kue")];

  it("tanpa awalan memakai persona bawaan", () => {
    expect(parseCommand("  rekap tugas  ", personas, "toko-kue")).toEqual({
      ok: true,
      persona: "toko-kue",
      prompt: "rekap tugas",
    });
    expect(parseCommand("halo", personas, "hilang")).toEqual({ ok: true, persona: "dosen", prompt: "halo" });
  });

  it("awalan @id atau @nama mengarahkan ke persona", () => {
    expect(parseCommand("@dosen rekap\nminggu ini", personas, null)).toEqual({
      ok: true,
      persona: "dosen",
      prompt: "rekap\nminggu ini",
    });
    expect(parseCommand("@DOSEN cek", personas, null)).toMatchObject({ persona: "dosen" });
    expect(parseCommand("@tokokue stok?", personas, null)).toMatchObject({ persona: "toko-kue", prompt: "stok?" });
  });

  it("galat berbahasa Indonesia", () => {
    expect(parseCommand("   ", personas, null)).toEqual({ ok: false, error: "Tulis perintah atau pertanyaan dulu." });
    expect(parseCommand("@dosen", personas, null)).toEqual({ ok: false, error: "Tulis perintahnya setelah @dosen." });
    expect(parseCommand("@guru halo", personas, null)).toEqual({
      ok: false,
      error: "Persona @guru tidak ada. Pilih salah satu: @dosen, @toko-kue.",
    });
    expect(parseCommand("halo", [], null)).toEqual({
      ok: false,
      error: "Belum ada persona. Buat dulu lewat menu Persona baru.",
    });
  });

  it("defaultPersonaId", () => {
    expect(defaultPersonaId(personas, "toko-kue")).toBe("toko-kue");
    expect(defaultPersonaId(personas, null)).toBe("dosen");
    expect(defaultPersonaId([], "x")).toBeNull();
  });
});

describe("selectVisiblePersonas", () => {
  it("≤ 6 persona: semua tampil, sabuk kosong", () => {
    const { visible, belt } = selectVisiblePersonas(galaxyWith(6));
    expect(visible).toHaveLength(6);
    expect(belt).toEqual([]);
  });

  it("7 persona: 6 pertama tampil, sisanya di sabuk", () => {
    const { visible, belt } = selectVisiblePersonas(galaxyWith(7));
    expect(visible.map((p) => p.id)).toEqual(["p1", "p2", "p3", "p4", "p5", "p6"]);
    expect(belt.map((p) => p.id)).toEqual(["p7"]);
  });

  it("persona dengan keputusan tertunda didahulukan; urutan asli dipertahankan", () => {
    const { visible, belt } = selectVisiblePersonas(galaxyWith(9, ["p9", "p8"]));
    expect(visible.map((p) => p.id)).toEqual(["p1", "p2", "p3", "p4", "p8", "p9"]);
    expect(belt.map((p) => p.id)).toEqual(["p5", "p6", "p7"]);
    expect(visible.length).toBeLessThanOrEqual(6);
  });

  it("sceneGalaxy membuang komet persona di sabuk, keputusan tetap", () => {
    const g = galaxyWith(7, ["p7"]);
    const { visible } = selectVisiblePersonas(g, 3);
    const s = sceneGalaxy(g, visible);
    expect(s.personas.map((p) => p.id)).toEqual(["p1", "p2", "p7"]);
    expect(s.activeRuns.map((r) => r.personaId)).toEqual(["p1", "p2", "p7"]);
    expect(s.pendingApprovals).toHaveLength(1);
    expect(sceneGalaxy(g, g.personas)).toBe(g);
    const orphan = { ...g, activeRuns: [...g.activeRuns, { ...g.activeRuns[0]!, id: 999, personaId: "hilang" }] };
    expect(sceneGalaxy(orphan, orphan.personas).activeRuns.map((r) => r.id)).not.toContain(999);
  });
});

describe("ringkasan", () => {
  it("planetSummary", () => {
    const g = galaxyFixture();
    expect(planetSummary(g.personas[0]!, g)).toBe("2 misi aktif · 1 berjalan · 1 menunggu keputusan");
    expect(planetSummary(persona("x"), g)).toBe("belum ada misi aktif");
    expect(planetSummary({ ...persona("y"), ok: false }, g)).toBe("Persona bermasalah — buka Ruang mesin");
  });

  it("jobSchedule", () => {
    expect(jobSchedule({ label: "Manual", enabled: true })).toBe("Manual");
    expect(jobSchedule({ label: "Senin", enabled: false, nextAt: "2026-12-14T01:00:00Z" })).toBe("Senin · nonaktif");
    expect(jobSchedule({ label: "Senin", enabled: true, nextAt: "2026-12-14T01:00:00Z" })).toMatch(
      /^Senin · berikutnya \w{3} \d{1,2} \w{3} \d{2}\.\d{2}$/,
    );
    expect(jobSchedule({ trigger: "event", label: "Pemicu: webhook", enabled: true })).toBe("Pemicu: webhook");
    expect(
      jobSchedule({
        trigger: "event",
        label: "Pemicu: webhook",
        enabled: true,
        lastEventAt: "2026-12-14T01:00:00Z",
      }),
    ).toMatch(/^Pemicu: webhook · terakhir \w{3} \d{1,2} \w{3} \d{2}\.\d{2}$/);
    expect(jobSchedule({ trigger: "event", label: "Pemicu: webhook", enabled: false })).toBe("Pemicu: webhook · nonaktif");
  });
});

describe("missionLogLines", () => {
  const g = galaxyFixture();
  const runs = [
    { id: 41, persona_id: "dosen", job_id: "rekap", prompt: "rekap", status: "running" },
    { id: 40, persona_id: "bisnis", job_id: null, prompt: "Cek  stok\n gudang", status: "succeeded" },
    { id: 39, persona_id: "bisnis", job_id: "laporan", prompt: "x", status: "deferred" },
    { id: 38, persona_id: "bisnis", job_id: null, prompt: "lama", status: "failed" },
  ];

  it("tanpa langkah langsung: 3 run terbaru, terlama di atas", () => {
    const lines = missionLogLines({}, runs, g);
    expect(lines.map((l) => `${l.who}: ${l.text}`)).toEqual([
      "Bisnis: Laporan harian — Ditunda, energi menipis",
      "Bisnis: Cek stok gudang — Selesai",
      "Dosen: Rekap tugas mingguan — Berjalan",
    ]);
  });

  it("langkah langsung terbaru didahulukan, run yang sama tidak diulang", () => {
    const steps = {
      41: [
        { kind: "teks", text: "Membuka SIAKAD", at: 1 },
        { kind: "tool", text: "Membaca tabel nilai", at: 3 },
      ],
    };
    const lines = missionLogLines(steps, runs, g);
    expect(lines.map((l) => l.text)).toEqual([
      "Cek stok gudang — Selesai",
      "Membuka SIAKAD",
      "Membaca tabel nilai",
    ]);
    expect(lines[2]).toMatchObject({ who: "Dosen", source: "step", runId: 41 });
  });

  it("maks 3 baris dan aman tanpa galaksi", () => {
    const steps = { 9: [1, 2, 3, 4, 5].map((n) => ({ kind: "teks", text: `langkah ${n}`, at: n })) };
    const lines = missionLogLines(steps, [], null);
    expect(lines.map((l) => l.text)).toEqual(["langkah 3", "langkah 4", "langkah 5"]);
    expect(lines[0]!.who).toBe("Claudia");
  });
});
