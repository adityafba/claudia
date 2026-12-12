import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { commandPersonaWarning, needsPrivacyGate, validateBackupPassphrase } from "./helpers";
import { PrivacyNotice } from "./PrivacyNotice";
import type { PrivacyStatusDto } from "./types";

const status = (acknowledgedAt: string | null): PrivacyStatusDto => ({
  acknowledgedAt,
  commandPersonas: [],
  notice: {
    title: "Yang tetap di Mac ini, dan yang dikirim ke AI",
    intro: "Sebagian isi pekerjaanmu dikirim ke Anthropic untuk diproses.",
    stays: { title: "Tetap di Mac ini", items: ["Password situs."] },
    sent: { title: "Dikirim ke Claude (Anthropic) untuk diproses", items: ["Perintah dan pesanmu."] },
    others: { title: "Pihak lain yang ikut terlibat", items: ["Telegram dan WhatsApp."] },
    control: { title: "Yang bisa kamu atur", items: ["Tandai dokumen."] },
    limits: { title: "Batasnya", items: ["Pagar ini mengurangi risiko, bukan jaminan."] },
  },
});

describe("gerbang privasi", () => {
  it("tampil hanya selama pemilik belum menekan Saya mengerti", () => {
    expect(needsPrivacyGate(null)).toBe(false);
    expect(needsPrivacyGate(status(null))).toBe(true);
    expect(needsPrivacyGate(status("2026-12-12T10:00:00.000Z"))).toBe(false);
  });

  it("penjelasan menampilkan kedua sisi berdampingan dan batasnya", () => {
    const html = renderToStaticMarkup(createElement(PrivacyNotice, { notice: status(null).notice, commandPersonas: ["Pengembang"] }));
    for (const text of ["Tetap di Mac ini", "Dikirim ke Claude (Anthropic) untuk diproses", "Pihak lain yang ikut terlibat", "Yang bisa kamu atur", "Batasnya", "bukan jaminan"]) {
      expect(html).toContain(text);
    }
    expect(html.indexOf("Tetap di Mac ini")).toBeLessThan(html.indexOf("Dikirim ke Claude"));
    expect(html).toContain("Pengembang boleh menjalankan perintah di Mac ini");
  });

  it("peringatan persona yang boleh menjalankan perintah", () => {
    expect(commandPersonaWarning([])).toBeNull();
    expect(commandPersonaWarning(["Dev"])).toMatch(/^Dev boleh menjalankan perintah/);
    expect(commandPersonaWarning(["A", "B", "C"])).toMatch(/^A, B dan C boleh/);
  });
});

describe("sandi cadangan", () => {
  it("minimal 8 karakter dan kedua isian sama", () => {
    expect(validateBackupPassphrase("pendek", "pendek")).toBe("Sandi cadangan minimal 8 karakter.");
    expect(validateBackupPassphrase("kopi-susu-42", "kopi-susu-43")).toBe("Kedua isian sandi tidak sama.");
    expect(validateBackupPassphrase("kopi-susu-42", "kopi-susu-42")).toBeNull();
  });
});
