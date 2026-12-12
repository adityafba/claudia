import { describe, expect, it } from "vitest";
import {
  escapeHtml,
  fileExtensionLabel,
  formatFileSizeId,
  formatSnippetSafeHtml,
  MAX_UPLOAD_BYTES,
  parseSnippetSegments,
  validateUploadFile,
} from "./helpers";

describe("game/archive/helpers", () => {
  describe("escaping & sorotan snippet pencarian (anti injeksi HTML)", () => {
    it("memecah penanda «» menjadi segmen sorotan dan teks biasa", () => {
      const segments = parseSnippetSegments("Daftar «rubrik» penilaian tugas «esai» semester ini.");
      expect(segments).toEqual([
        { text: "Daftar ", highlight: false },
        { text: "rubrik", highlight: true },
        { text: " penilaian tugas ", highlight: false },
        { text: "esai", highlight: true },
        { text: " semester ini.", highlight: false },
      ]);
    });

    it("tidak pernah mengeksekusi atau menyisipkan tag HTML berbahaya dari snippet", () => {
      const payload = `<script>alert("xss")</script> lalu «<img src=x onerror='alert(1)'>» & selesai`;
      const segments = parseSnippetSegments(payload);
      expect(segments).toEqual([
        { text: `<script>alert("xss")</script> lalu `, highlight: false },
        { text: `<img src=x onerror='alert(1)'>`, highlight: true },
        { text: " & selesai", highlight: false },
      ]);

      const safeHtml = formatSnippetSafeHtml(payload);
      expect(safeHtml).not.toContain("<script>");
      expect(safeHtml).not.toContain("<img");
      expect(safeHtml).toContain("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;");
      expect(safeHtml).toContain("<mark>&lt;img src=x onerror=&#39;alert(1)&#39;&gt;</mark>");
      expect(safeHtml).toContain("&amp; selesai");
    });

    it("menangani tanda « tanpa penutup dengan aman sebagai teks biasa", () => {
      const segments = parseSnippetSegments("Awal «tanpa penutup <b>bold</b>");
      expect(segments).toEqual([{ text: "Awal «tanpa penutup <b>bold</b>", highlight: false }]);
      expect(formatSnippetSafeHtml("Awal «tanpa penutup <b>bold</b>")).toBe(
        "Awal «tanpa penutup &lt;b&gt;bold&lt;/b&gt;",
      );
    });

    it("meng-escape semua karakter spesial HTML di escapeHtml", () => {
      expect(escapeHtml(`<a href="x" data-y='z'>&</a>`)).toBe(
        "&lt;a href=&quot;x&quot; data-y=&#39;z&#39;&gt;&amp;&lt;/a&gt;",
      );
    });
  });

  describe("validasi unggahan dan format ukuran file", () => {
    it("menerima file hingga 50 MB dan menolak yang lebih besar", () => {
      expect(validateUploadFile({ name: "silabus.pdf", size: MAX_UPLOAD_BYTES })).toBeNull();
      expect(validateUploadFile({ name: "video.mp4", size: MAX_UPLOAD_BYTES + 1 })).toContain("melebihi batas 50 MB");
      expect(validateUploadFile({ name: "   ", size: 100 })).toContain("tidak valid");
    });

    it("memformat ukuran file dalam Bahasa Indonesia", () => {
      expect(formatFileSizeId(512)).toBe("512 B");
      expect(formatFileSizeId(1536)).toBe("1,5 KB");
      expect(formatFileSizeId(150 * 1024)).toBe("150 KB");
      expect(formatFileSizeId(2.5 * 1024 * 1024)).toBe("2,5 MB");
    });

    it("mengambil label ekstensi dokumen dengan aman", () => {
      expect(fileExtensionLabel("rubrik-uas.pdf")).toBe("PDF");
      expect(fileExtensionLabel("catatan.md")).toBe("MD");
      expect(fileExtensionLabel("tanpa-ekstensi")).toBe("DOK");
    });
  });
});
