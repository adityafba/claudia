import { describe, it, expect, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PrereqsSection } from "./PrereqsSection";

vi.mock("@/lib/client", () => ({ api: vi.fn(), useApi: () => ({
  data: { active: false, progress: {}, items: [
    { id: "poppler", name: "Pembaca PDF", purpose: "membaca PDF di Arsip", required: true, ready: false, commands: [["brew", "install", "poppler"]] },
    { id: "homebrew", name: "Pemasang perlengkapan", purpose: "menyiapkan alat", required: true, ready: false, ownerAction: "Masukkan kata sandi Mac sendiri di Terminal.", commands: [["/bin/bash", "-c", "fixed"]] },
    { id: "codex", name: "Codex", purpose: "meminta pendapat kedua", required: false, ready: true, commands: [] },
  ] }, error: null, reload: vi.fn(),
}) }));

describe("Perlengkapan di Pengaturan", () => {
  it("menampilkan tujuan, tombol pemasangan, petunjuk manual, dan login pilihan", () => {
    const html = renderToStaticMarkup(createElement(PrereqsSection));
    expect(html).toContain("membaca PDF di Arsip");
    expect(html).toContain("Pasang Pembaca PDF");
    expect(html).toContain("Perlu tindakanmu");
    expect(html).toContain("Masukkan kata sandi Mac sendiri");
    expect(html).not.toContain("Pasang Pemasang perlengkapan");
    expect(html).toContain("✓ Siap");
    expect(html).toContain("login sendiri");
  });
});
