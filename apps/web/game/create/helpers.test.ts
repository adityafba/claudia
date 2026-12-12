import { describe, expect, it } from "vitest";
import {
  buildEnabledJobIds,
  chunkProgressiveText,
  countCompletedChapters,
  diffMissionToggles,
  fallbackNameFromId,
  findNewlyCompletedStage,
  getAutomationIdeas,
  isInterviewFinished,
  isRevealComplete,
  mapChapters,
  resolveClassColorVar,
  resolveClassHex,
  sliceProgressiveChunks,
  slugFromName,
  validatePersonaInput,
  restoreInterviewProgress,
} from "./helpers";
import type { InterviewDetailDto, ProposedMission, RoleStage } from "./types";

const STAGES: RoleStage[] = [
  { n: 1, title: "Identitas", goal: "Kenali peran" },
  { n: 2, title: "Rutinitas", goal: "Pekerjaan berulang" },
  { n: 3, title: "Sistem dan akses", goal: "Petakan sistem" },
  { n: 4, title: "Knowledge", goal: "Dokumen rujukan" },
  { n: 5, title: "Batas dan izin", goal: "Aturan izin" },
];

describe("pulihkan bab terakhir sebelum melahirkan planet", () => {
  const detail: InterviewDetailDto = {
    interview: { id: "iv-uji", persona_id: "uji", role_pack: "dosen", stage: 6, session_id: null, status: "active", created_at: "", updated_at: "" },
    stages: STAGES, messages: [], summaries: { "1": "Identitas", "2": "Rutinitas", "3": "Sistem", "4": "Arsip", "5": "Minta izin sebelum mengirim" },
  };
  it("stage melewati Bab 5 tetapi belum digenerasi: tampilkan Benar begini dahulu", () => {
    expect(restoreInterviewProgress(detail)).toEqual({ step: "dialogue", pendingReviewStage: 5, confirmedStages: new Set([1, 2, 3, 4]) });
  });
  it("persona sudah dibuat: pulihkan langkah lahir tanpa generasi ulang", () => {
    expect(restoreInterviewProgress({ ...detail, interview: { ...detail.interview, status: "done" } })).toEqual({ step: "birth", pendingReviewStage: null, confirmedStages: new Set([1, 2, 3, 4, 5]) });
  });
  it("bab belum selesai, ringkasan kosong, atau pack kosong tidak membuat kartu palsu", () => {
    expect(restoreInterviewProgress({ ...detail, interview: { ...detail.interview, stage: 5 } }).pendingReviewStage).toBeNull();
    expect(restoreInterviewProgress({ ...detail, summaries: { "5": " " } }).pendingReviewStage).toBeNull();
    expect(restoreInterviewProgress({ ...detail, stages: [] }).pendingReviewStage).toBeNull();
  });
});

describe("slugFromName", () => {
  it("mengubah nama peran menjadi slug huruf kecil, angka, dan tanda hubung", () => {
    expect(slugFromName("Dosen Informatika")).toBe("dosen-informatika");
    expect(slugFromName("  Bisnis Kopi & Teh #2!  ")).toBe("bisnis-kopi-teh-2");
    expect(slugFromName("Kafé Élégant")).toBe("kafe-elegant");
  });

  it("mengembalikan string kosong bila tidak ada huruf atau angka Latin", () => {
    expect(slugFromName("   ---   ")).toBe("");
    expect(slugFromName("!!!")).toBe("");
  });

  it("memotong hingga maks 63 karakter tanpa tanda hubung di ujung", () => {
    const long = "a".repeat(62) + "-extra-words";
    const slug = slugFromName(long);
    expect(slug.length).toBeLessThanOrEqual(63);
    expect(slug.endsWith("-")).toBe(false);
    expect(slug).toBe("a".repeat(62));
  });
});

describe("validatePersonaInput", () => {
  it("menerima nama valid dan menurunkan id otomatis", () => {
    expect(validatePersonaInput("Dosen Teknik", null, ["bisnis"])).toEqual({
      name: "Dosen Teknik",
      id: "dosen-teknik",
      valid: true,
      error: null,
    });
  });

  it("menolak nama kosong dengan pesan Bahasa Indonesia", () => {
    const r = validatePersonaInput("   ");
    expect(r.valid).toBe(false);
    expect(r.error).toMatch(/belum diisi/i);
  });

  it("menolak id tidak valid dari simbol atau custom id buruk", () => {
    expect(validatePersonaInput("!!!").valid).toBe(false);
    const badCustom = validatePersonaInput("Dosen", "-tidak-valid");
    expect(badCustom.valid).toBe(false);
    expect(badCustom.error).toMatch(/huruf kecil/i);
  });

  it("menolak id yang sudah dipakai persona lain", () => {
    const r = validatePersonaInput("Dosen", null, ["dosen", "bisnis"]);
    expect(r.valid).toBe(false);
    expect(r.error).toContain("dosen");
    expect(r.error).toMatch(/sudah dipakai/i);
  });
});

describe("pemetaan bab dan ringkasan", () => {
  it("memetakan stages ke Bab 1–5 dengan status selesai, aktif, dan berikutnya", () => {
    const chapters = mapChapters(STAGES, 3, {
      "1": "Dosen Informatika di ITB",
      "2": "Mengajar 3 kelas per pekan",
    });
    expect(chapters.map((c) => c.label)).toEqual(["Bab 1", "Bab 2", "Bab 3", "Bab 4", "Bab 5"]);
    expect(chapters.map((c) => c.status)).toEqual(["done", "done", "current", "upcoming", "upcoming"]);
    expect(chapters[0]!.summary).toBe("Dosen Informatika di ITB");
    expect(chapters[2]!.summary).toBeNull();
  });

  it("mengurutkan stages meski masukan tidak terurut", () => {
    const shuffled = [STAGES[2]!, STAGES[0]!, STAGES[1]!];
    expect(mapChapters(shuffled, 2, {}).map((c) => c.n)).toEqual([1, 2, 3]);
  });

  it("menghitung jumlah bab selesai untuk cincin planet", () => {
    expect(countCompletedChapters(STAGES, 1, {})).toBe(0);
    expect(countCompletedChapters(STAGES, 3, { "1": "ok", "2": "ok" })).toBe(2);
    expect(countCompletedChapters(STAGES, 6, { "1": "a", "2": "b", "3": "c", "4": "d", "5": "e" })).toBe(5);
  });

  it("mendeteksi wawancara selesai hanya ketika currentStage melampaui bab terakhir", () => {
    expect(isInterviewFinished(STAGES, 5)).toBe(false);
    expect(isInterviewFinished(STAGES, 6)).toBe(true);
    expect(isInterviewFinished([], 1)).toBe(false);
  });

  it("menemukan bab yang baru selesai dan belum dikonfirmasi", () => {
    const summaries = { "1": "Ringkasan bab 1", "2": "Ringkasan bab 2" };
    expect(findNewlyCompletedStage(1, 2, summaries, new Set())).toBe(1);
    expect(findNewlyCompletedStage(1, 2, summaries, new Set([1]))).toBeNull();
    expect(findNewlyCompletedStage(2, 2, summaries, new Set([1]))).toBeNull();
    expect(findNewlyCompletedStage(2, 3, summaries, new Set([1]))).toBe(2);
  });
});

describe("teks dialog bertahap (progressive chunking)", () => {
  it("memecah teks sesuai ukuran potongan dan menjaga keutuhan saat digabung", () => {
    const text = "Halo! Ceritakan hari Seninmu.";
    const chunks = chunkProgressiveText(text, 4);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.join("")).toBe(text);
    expect(sliceProgressiveChunks(chunks, 0)).toBe("");
    expect(sliceProgressiveChunks(chunks, 2)).toBe("Halo! Ce");
    expect(sliceProgressiveChunks(chunks, 999)).toBe(text);
    expect(isRevealComplete(chunks, 2)).toBe(false);
    expect(isRevealComplete(chunks, chunks.length)).toBe(true);
  });

  it("aman untuk string kosong, emoji Unicode, dan stepChars <= 0", () => {
    expect(chunkProgressiveText("")).toEqual([]);
    expect(isRevealComplete([], 0)).toBe(true);
    const emoji = "Planet ✨ lahir";
    const chunks = chunkProgressiveText(emoji, 2);
    expect(chunks.join("")).toBe(emoji);
    expect(chunkProgressiveText("Halo", 0)).toEqual(["Halo"]);
  });
});

describe("warna kelas, keahlian awal, dan sakelar misi", () => {
  it("mengembalikan variabel CSS dan warna hex sesuai kelas dengan fallback umum", () => {
    expect(resolveClassColorVar("dosen")).toBe("var(--color-class-dosen)");
    expect(resolveClassColorVar("bisnis")).toBe("var(--color-class-bisnis)");
    expect(resolveClassColorVar("tidak-dikenal")).toBe("var(--color-class-umum)");
    expect(resolveClassHex("developer")).toBe("#3ed6c4");
  });

  it("mengembalikan maksimal 3 keahlian awal dari automationIdeas API", () => {
    expect(getAutomationIdeas({})).toEqual([]);
    expect(getAutomationIdeas({ automationIdeas: ["", "   "] })).toEqual([]);
    expect(
      getAutomationIdeas({
        automationIdeas: ["  Rekap tugas ", "", "Draf feedback", "Hitung nilai", "Pengingat bimbingan"],
      }),
    ).toEqual(["Rekap tugas", "Draf feedback", "Hitung nilai"]);
  });

  it("menghitung daftar misi aktif dan selisih perubahan sakelar", () => {
    const jobs: ProposedMission[] = [
      { id: "rekap", title: "Rekap harian", enabled: true, schedule: "setiap hari 21:00" },
      { id: "balas", title: "Balas pelanggan", enabled: false, schedule: null },
    ];
    expect(buildEnabledJobIds(jobs, { rekap: false, balas: true })).toEqual(["balas"]);
    expect(diffMissionToggles(jobs, { rekap: false, balas: true })).toEqual([
      { id: "rekap", enabled: false },
      { id: "balas", enabled: true },
    ]);
    expect(diffMissionToggles(jobs, { rekap: true, balas: false })).toEqual([]);
  });

  it("membuat nama tampilan cadangan dari id persona", () => {
    expect(fallbackNameFromId("dosen-informatika")).toBe("Dosen Informatika");
  });
});
