import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { blockedStations, browseOption, computerUseYaml, fileSize, guardBase64, guardFile, markdownLite, MAX_FILE_BYTES, moveTab, relativeTime, TABS } from "./helpers";
import { RulesText } from "./RulesText";

describe("aturan aplikasi desktop", () => {
  it("menyimpan seluruh persona dan policy lewat YAML kompatibel JSON", () => {
    const spec = { id: "dosen", name: "Dosen", jobs: [{ id: "arsip", prompt: "Simpan" }], policy: { deny: ["Bash(rm *)"], private_data: ["nilai"] } };
    const result = JSON.parse(computerUseYaml(spec, true, " Pages \n\nNumbers\r\n"));
    expect(result.jobs).toEqual(spec.jobs);
    expect(result.policy).toEqual({ ...spec.policy, computer_use: { enabled: true, apps: ["Pages", "Numbers"] } });
    expect(spec.policy).not.toHaveProperty("computer_use");
  });
  it("menolak aktif tanpa aplikasi, nama berulang, dan karakter kontrol", () => {
    expect(() => computerUseYaml({}, true, "  ")).toThrow(/Isi aplikasi/);
    expect(() => computerUseYaml({}, true, "Pages\npages")).toThrow(/berulang/);
    expect(() => computerUseYaml({}, true, "Pages\x00")).toThrow();
    expect(JSON.parse(computerUseYaml({}, false, "")).policy.computer_use).toEqual({ enabled: false, apps: [] });
  });
});

describe("waktu relatif Indonesia", () => {
  const now = Date.parse("2026-12-12T00:00:00Z");
  it.each([[0, "Sekarang"], [120_000, "2 menit lagi"], [7_200_000, "2 jam lagi"], [172_800_000, "2 hari lagi"], [-120_000, "2 menit lalu"]])("memformat selisih %s", (offset, expected) => {
    expect(relativeTime(new Date(now + Number(offset)).toISOString(), now)).toBe(expected);
  });
  it("menangani jadwal kosong atau rusak", () => {
    expect(relativeTime(null, now)).toBe("Belum dijadwalkan");
    expect(relativeTime("rusak", now)).toBe("Belum dijadwalkan");
  });
});
describe("markdown sederhana", () => {
  it("memisahkan judul, paragraf, dan daftar", () => {
    expect(markdownLite("# Aturan\n\nParagraf satu\nbaris dua\n\n- Minta izin\n- Jaga rahasia")).toEqual([
      { kind: "heading", lines: ["Aturan"] }, { kind: "paragraph", lines: ["Paragraf satu", "baris dua"] }, { kind: "list", lines: ["Minta izin", "Jaga rahasia"] },
    ]);
  });
  it("menyimpan serangan sebagai teks yang di-escape React", () => {
    const attack = '<script>alert(1)</script>\n<img src=x onerror="alert(1)">\n[klik](javascript:alert(1))';
    const html = renderToStaticMarkup(createElement(RulesText, { source: attack }));
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("href=");
  });
});
describe("pelindung unggahan", () => {
  it("menerima batas 50 MB dan menolak ukuran berlebih sebelum membaca file", () => {
    expect(() => guardFile({ name: "rubrik.pdf", size: MAX_FILE_BYTES })).not.toThrow();
    expect(() => guardFile({ name: "rubrik.pdf", size: MAX_FILE_BYTES + 1 })).toThrow(/50 MB/);
    expect(() => guardFile({ name: "../rahasia", size: 1 })).toThrow();
    expect(() => guardFile({ name: "a", size: -1 })).toThrow();
  });
  it("memeriksa alfabet, panjang dan padding base64", () => {
    expect(guardBase64("YQ==", 1)).toBe("YQ==");
    expect(guardBase64("YWJj", 3)).toBe("YWJj");
    expect(guardBase64("", 0)).toBe("");
    expect(() => guardBase64("!!!!", 3)).toThrow();
    expect(() => guardBase64("YWJj", 1)).toThrow();
    expect(() => guardBase64("YQ==", 2)).toThrow();
    expect(() => guardBase64("data:text/plain;base64,YQ==", 1)).toThrow();
  });
});
describe("navigasi tab", () => {
  it("mengikuti urutan dan berputar di ujung", () => {
    expect(TABS).toEqual(["Misi", "Hasil", "Kru", "Ingatan", "Arsip", "Stasiun", "Aturan"]);
    expect(moveTab("Misi", "ArrowLeft")).toBe("Aturan");
    expect(moveTab("Aturan", "ArrowRight")).toBe("Misi");
    expect(moveTab("Kru", "ArrowRight")).toBe("Ingatan");
    expect(moveTab("Ingatan", "ArrowRight")).toBe("Arsip");
    expect(moveTab("Arsip", "Home")).toBe("Misi");
    expect(moveTab("Arsip", "End")).toBe("Aturan");
    expect(moveTab("Arsip", "Escape")).toBe("Arsip");
  });
});

describe("opsi klik menu per misi (ADR-16)", () => {
  const profiles = [
    { id: "siakad", label: "SIAKAD", sensitive: true },
    { id: "elearning", label: "E-learning", sensitive: true },
    { id: "portal", label: "Portal", sensitive: false },
  ];
  it("tidak ditampilkan tanpa stasiun sensitif atau untuk misi yang berjalan tanpa izin", () => {
    expect(browseOption(undefined, profiles)).toBeNull();
    expect(browseOption({ requires_profiles: ["portal"] }, [profiles[2]!])).toBeNull();
    expect(browseOption({ requires_profiles: [] }, undefined)).toBeNull();
    expect(browseOption({ approval: "none", requires_profiles: ["siakad"], browse_clicks: true }, profiles)).toBeNull();
  });
  it("misi yang sudah memakai stasiun sensitif: klik diminta di stasiun itu saja", () => {
    expect(browseOption({ requires_profiles: ["siakad", "portal"] }, profiles)).toEqual({ enabled: false, stations: [{ id: "siakad", label: "SIAKAD" }], choices: [] });
    expect(browseOption({ requires_profiles: ["siakad"], browse_clicks: true }, profiles)?.enabled).toBe(true);
  });
  it("misi tanpa stasiun: pemilik memilih stasiun sensitif saat menyalakan", () => {
    const option = browseOption({ requires_profiles: [], browse_clicks: true }, profiles)!;
    expect(option.enabled).toBe(false);
    expect(option.choices.map((c) => c.id)).toEqual(["siakad", "elearning"]);
  });
});

describe("misi tertahan stasiun dan berkas hasil", () => {
  it("hanya stasiun yang dibutuhkan dan belum aktif yang perlu login", () => {
    const stations = [{ id: "siakad", label: "SIAKAD", session: "unknown" }, { id: "elearn", label: "E-learning", session: "active" }];
    expect(blockedStations(["siakad", "elearn"], stations)).toEqual([{ id: "siakad", label: "SIAKAD" }]);
    expect(blockedStations(["hilang"], stations)).toEqual([{ id: "hilang", label: "hilang" }]);
    expect(blockedStations(undefined, stations)).toEqual([]);
  });
  it("ukuran berkas mudah dibaca", () => {
    expect(fileSize(2048)).toBe("2 KB");
    expect(fileSize(3 * 1024 * 1024)).toBe("3 MB");
  });
});
