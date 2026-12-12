import { describe, expect, it } from "vitest";
import {
  buildMemoryListPath,
  forgetPhraseConfirmState,
  forgetSingleConfirm,
  formatMemoryDate,
  kindLabel,
  matchesMemoryQuery,
  MEMORY_TEXT_MAX,
  scopeLabel,
  sourceLabel,
  splitAndGroupMemories,
  validateForgetPhrase,
  validateMemoryDraft,
} from "./helpers";
import type { MemoryDto } from "./types";

function makeMemory(overrides: Partial<MemoryDto> = {}): MemoryDto {
  return {
    id: 1,
    scope: "persona",
    persona_id: "dosen",
    kind: "fakta",
    text: "Kelas B pindah ke ruang 301 setiap Kamis.",
    source: "pemilik",
    status: "aktif",
    pinned: false,
    job_id: null,
    run_id: null,
    created_at: "2026-12-10T08:00:00.000Z",
    updated_at: "2026-12-10T08:00:00.000Z",
    forgotten_at: null,
    ...overrides,
  };
}

describe("label ramah ingatan", () => {
  it("memetakan keempat jenis ingatan ke istilah bahasa Indonesia yang ramah", () => {
    expect(kindLabel("fakta")).toBe("Fakta");
    expect(kindLabel("preferensi")).toBe("Kebiasaanmu");
    expect(kindLabel("keputusan")).toBe("Keputusan");
    expect(kindLabel("jejak")).toBe("Jejak misi");
  });

  it("memformat label sumber dari wawancara, obrolan, misi, agent, dan pemilik", () => {
    expect(sourceLabel({ source: "interview", job_id: null, run_id: null })).toBe("Wawancara");
    expect(sourceLabel({ source: "chat", job_id: null, run_id: null })).toBe("Obrolan");
    expect(sourceLabel({ source: "chat", job_id: null, run_id: 18 })).toBe("Obrolan · #18");
    expect(sourceLabel({ source: "run", job_id: "rekap-tugas", run_id: 42 })).toBe("Misi rekap-tugas #42");
    expect(sourceLabel({ source: "run", job_id: null, run_id: 9 })).toBe("Misi #9");
    expect(sourceLabel({ source: "agent", job_id: null, run_id: 7 })).toBe("Usulan Claudia · Misi #7");
    expect(sourceLabel({ source: "agent", job_id: null, run_id: null })).toBe("Usulan Claudia");
    expect(sourceLabel({ source: "pemilik", job_id: null, run_id: null })).toBe("Ditulis pemilik");
  });

  it("memformat label cakupan dan tanggal Indonesia", () => {
    expect(scopeLabel("owner")).toBe("Pemilik");
    expect(scopeLabel("persona")).toBe("Persona");
    expect(formatMemoryDate("2026-12-12T05:00:00.000Z")).toMatch(/2026/);
    expect(formatMemoryDate(null)).toBe("—");
    expect(formatMemoryDate("bukan-tanggal")).toBe("—");
  });
});

describe("pengelompokan dan pengurutan ingatan", () => {
  it("memisahkan usulan Claudia, menyembunyikan yang dilupakan, dan mengurutkan sematan lebih dulu", () => {
    const rows: MemoryDto[] = [
      makeMemory({ id: 1, kind: "jejak", text: "Rekap selesai", source: "run", run_id: 5 }),
      makeMemory({ id: 2, kind: "fakta", text: "Fakta biasa", updated_at: "2026-12-12T09:00:00.000Z", pinned: false }),
      makeMemory({ id: 3, kind: "fakta", text: "Fakta disematkan", updated_at: "2026-12-11T09:00:00.000Z", pinned: true }),
      makeMemory({ id: 4, kind: "preferensi", text: "Selalu gunakan tabel ringkas", status: "usulan", source: "agent" }),
      makeMemory({ id: 5, kind: "keputusan", text: "Batas pengumpulan Jumat jam 17.00", pinned: true }),
      makeMemory({ id: 6, kind: "fakta", text: "", forgotten_at: "2026-12-12T10:00:00.000Z" }),
    ];

    const grouped = splitAndGroupMemories(rows);
    expect(grouped.proposals.map((m) => m.id)).toEqual([4]);
    expect(grouped.groups.map((g) => g.kind)).toEqual(["fakta", "keputusan", "jejak"]);
    expect(grouped.groups.map((g) => g.label)).toEqual(["Fakta", "Keputusan", "Jejak misi"]);
    expect(grouped.groups[0]!.items.map((m) => m.id)).toEqual([3, 2]);
    expect(grouped.totalMatched).toBe(5);
  });

  it("menyaring pencarian multi-kata di teks, jenis, dan sumber", () => {
    const m = makeMemory({
      id: 10,
      kind: "preferensi",
      text: "Kirim ringkasan nilai dalam tabel",
      source: "interview",
    });
    expect(matchesMemoryQuery(m, "tabel wawancara")).toBe(true);
    expect(matchesMemoryQuery(m, "kebiasaanmu ringkasan")).toBe(true);
    expect(matchesMemoryQuery(m, "tabel ruang")).toBe(false);

    const grouped = splitAndGroupMemories([m], "wawancara");
    expect(grouped.totalMatched).toBe(1);
    expect(grouped.groups[0]!.label).toBe("Kebiasaanmu");
  });
});

describe("validasi draf & konfirmasi lupakan", () => {
  it("memvalidasi panjang teks draf dan merapikan spasi", () => {
    expect(validateMemoryDraft("  a ")).toEqual({
      ok: false,
      error: "Tulis minimal 3 karakter agar jelas diingat.",
    });
    expect(validateMemoryDraft("x".repeat(MEMORY_TEXT_MAX + 1)).ok).toBe(false);
    expect(validateMemoryDraft("  Kelas  B\nruang 301  ")).toEqual({
      ok: true,
      text: "Kelas B ruang 301",
    });
  });

  it("menjelaskan penghapusan permanen untuk ingatan tunggal (disematkan vs biasa)", () => {
    const pinnedConfirm = forgetSingleConfirm({ text: "Panggil saya Aditya", pinned: true });
    expect(pinnedConfirm.title).toBe("Lupakan ingatan ini?");
    expect(pinnedConfirm.body).toMatch(/dihapus permanen/);
    expect(pinnedConfirm.body).toMatch(/berkas ingatan/);

    const longText = "A".repeat(120);
    const regularConfirm = forgetSingleConfirm({ text: longText, pinned: false });
    expect(regularConfirm.body).toContain("…");
    expect(regularConfirm.body).toMatch(/tidak bisa dikembalikan/);
  });

  it("memvalidasi frasa dan membangun status konfirmasi lupakan massal dari pratinjau", () => {
    expect(validateForgetPhrase("a").ok).toBe(false);
    expect(validateForgetPhrase("  Ibu  Rina ")).toEqual({ ok: true, phrase: "Ibu Rina" });

    const empty = forgetPhraseConfirmState("Ibu Rina", 0);
    expect(empty.canConfirm).toBe(false);
    expect(empty.message).toMatch(/Tidak ada ingatan aktif/);

    const ready = forgetPhraseConfirmState("Ibu Rina", 3);
    expect(ready.canConfirm).toBe(true);
    expect(ready.message).toMatch(/Ditemukan 3 ingatan aktif/);
    expect(ready.message).toMatch(/dihapus permanen/);
    expect(ready.confirmLabel).toBe("Lupakan 3 ingatan permanen");
  });

  it("membangun query string API dan mematikan includeForgotten saat q terisi", () => {
    expect(buildMemoryListPath({ persona: "owner", limit: 200 })).toBe("/memories?persona=owner&limit=200");
    expect(buildMemoryListPath({ persona: "dosen", kind: "fakta", status: "usulan", includeForgotten: true })).toBe(
      "/memories?persona=dosen&includeForgotten=1&kind=fakta&status=usulan",
    );
    expect(buildMemoryListPath({ q: "nilai", includeForgotten: true })).toBe("/memories?q=nilai");
  });
});
