import { describe, expect, it } from "vitest";
import {
  buildCrewPortraitSpec,
  classColorVar,
  extractCrewFromPersonas,
  hashId,
} from "./helpers";
import type { PersonaDetailDto } from "./types";

describe("game/crew/helpers", () => {
  describe("determinisme potret SVG abstrak", () => {
    it("menghasilkan spesifikasi identik untuk id yang sama", () => {
      const a = buildCrewPortraitSpec("dosen:asisten-nilai");
      const b = buildCrewPortraitSpec("dosen:asisten-nilai");
      expect(a).toEqual(b);
      expect(hashId("dosen:asisten-nilai")).toBe(hashId("dosen:asisten-nilai"));
    });

    it("menghasilkan spesifikasi berbeda untuk id kru berbeda", () => {
      const a = buildCrewPortraitSpec("dosen:asisten-nilai");
      const b = buildCrewPortraitSpec("bisnis:admin-pesanan");
      const c = buildCrewPortraitSpec("developer:penjaga-rilis");
      expect(a.seed).not.toBe(b.seed);
      expect(b.seed).not.toBe(c.seed);
      expect(a.corePoints).not.toBe(b.corePoints);
    });

    it("menghasilkan geometri valid tanpa NaN untuk input kosong maupun simbol", () => {
      for (const id of ["", "   ", "a", "kru-panjang-dengan-angka-1234567890"]) {
        const spec = buildCrewPortraitSpec(id);
        expect(Number.isFinite(spec.rotationDeg)).toBe(true);
        expect(spec.ringRadii.length).toBeGreaterThanOrEqual(2);
        expect(spec.satellites.length).toBeGreaterThanOrEqual(2);
        expect(spec.corePoints).not.toContain("NaN");
        for (const sat of spec.satellites) {
          expect(Number.isFinite(sat.cx)).toBe(true);
          expect(Number.isFinite(sat.cy)).toBe(true);
          expect(sat.r).toBeGreaterThan(0);
        }
      }
    });
  });

  describe("extractCrewFromPersonas", () => {
    it("memetakan kru, stasiun terizin, warna kelas, dan misi pemakainya", () => {
      const details: PersonaDetailDto[] = [
        {
          id: "dosen",
          error: null,
          spec: {
            id: "dosen",
            name: "Dosen",
            role_pack: "dosen",
            browser_profiles: [
              { id: "siakad", label: "Portal SIAKAD" },
              { id: "lms", label: "LMS Kampus" },
            ],
            agents: [
              {
                id: "asisten-nilai",
                name: "Asisten Nilai",
                description: "Merekap nilai kuis dan tugas mahasiswa.",
                profiles: ["siakad", "unknown-prof"],
              },
              {
                id: "penjaga-silabus",
                name: "Penjaga Silabus",
                description: "Memeriksa kesesuaian materi kuliah.",
                profiles: [],
              },
            ],
            jobs: [
              { id: "rekap-tugas", title: "Rekap tugas mingguan", agent: "asisten-nilai", enabled: true, schedule: "Senin 07:00" },
              { id: "input-nilai", title: "Input nilai UTS", agent: "asisten-nilai", enabled: false },
              { id: "tanpa-kru", title: "Laporan umum", enabled: true },
            ],
          },
        },
        {
          id: "rusak",
          error: "YAML rusak",
          spec: null,
        },
      ];

      const cards = extractCrewFromPersonas(details);
      expect(cards).toHaveLength(2);

      expect(cards[0]).toMatchObject({
        key: "dosen:asisten-nilai",
        id: "asisten-nilai",
        name: "Asisten Nilai",
        personaId: "dosen",
        personaName: "Dosen",
        colorKey: "dosen",
        stations: [
          { id: "siakad", label: "Portal SIAKAD" },
          { id: "unknown-prof", label: "unknown-prof" },
        ],
        missions: [
          { id: "rekap-tugas", title: "Rekap tugas mingguan", enabled: true, schedule: "Senin 07:00" },
          { id: "input-nilai", title: "Input nilai UTS", enabled: false, schedule: null },
        ],
      });

      expect(cards[1]?.stations).toEqual([]);
      expect(cards[1]?.missions).toEqual([]);
      expect(classColorVar("dosen")).toBe("var(--color-class-dosen)");
      expect(classColorVar("tidak-dikenal")).toBe("var(--color-class-umum)");
    });
  });
});
