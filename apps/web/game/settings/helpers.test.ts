import { describe, expect, it } from "vitest";
import {
  DELIVERY_STATUS_LABEL,
  ENERGY_PRESETS,
  accountStatusView,
  buildAddAccountCommand,
  deliveryStatusTone,
  energyPresetFor,
  formatTokenBudget,
  formatUpdateVersion,
  maskEmailDisplay,
  reorderAccountIds,
  stationReadingLine,
  timezoneOptionsWith,
  tokensForEnergyPreset,
  validateEnergyBudget,
  validateOwnerName,
  validatePinChange,
  validateTelegramAllowlist,
  validateTelegramToken,
  validateWhatsappAllowlist,
  updateSourceChange,
  eventJobLabel,
} from "./helpers";

it("pilihan dan daftar pemicu memakai nama persona serta judul misi, dengan id sebagai cadangan", () => {
  expect(eventJobLabel({ persona_id: "dosen-qa", persona_name: "Dosen Informatika", id: "issue", title: "Tugas baru masuk" })).toBe("Dosen Informatika · Tugas baru masuk");
  expect(eventJobLabel({ persona_id: "hilang", persona_name: " ", id: "job", title: "" })).toBe("hilang · job");
});

it("sumber pembaruan: rapikan tepi, jaga spasi path, jangan simpan kosong/URL tersamar yang belum diedit", () => {
  expect(updateSourceChange("  /tmp/repo lokal  ", null)).toEqual({ url: "/tmp/repo lokal", canSave: true });
  expect(updateSourceChange("  ", null).canSave).toBe(false);
  expect(updateSourceChange("https://***@github.com/a/b.git", "https://***@github.com/a/b.git").canSave).toBe(false);
  expect(updateSourceChange(" https://github.com/a/b.git ", null).canSave).toBe(true);
});

describe("preset energi & validasi", () => {
  it("memetakan preset Hemat / Sedang / Banyak dan custom dengan tepat", () => {
    expect(ENERGY_PRESETS.map((p) => p.key)).toEqual(["hemat", "sedang", "banyak"]);
    expect(energyPresetFor(tokensForEnergyPreset("hemat"))).toBe("hemat");
    expect(energyPresetFor(tokensForEnergyPreset("sedang"))).toBe("sedang");
    expect(energyPresetFor(tokensForEnergyPreset("banyak"))).toBe("banyak");
    expect(energyPresetFor(2_250_000)).toBe("custom");
    expect(formatTokenBudget(3_000_000)).toBe("3.000.000 token / 24 jam");
  });

  it("memvalidasi anggaran energi kustom", () => {
    expect(validateEnergyBudget(2_500_000)).toEqual({ ok: true, value: 2_500_000 });
    expect(validateEnergyBudget("4.000.000")).toEqual({ ok: true, value: 4_000_000 });
    expect(validateEnergyBudget(50_000).ok).toBe(false);
    expect(validateEnergyBudget(1.5).ok).toBe(false);
    expect(validateEnergyBudget("abc").ok).toBe(false);
  });
});

describe("akun Claude: email tersamar, status, urutan, dan perintah", () => {
  it("menyamarkan email mentah, mempertahankan email tersamar, dan menangani kosong", () => {
    expect(maskEmailDisplay("a***@gmail.com")).toBe("a***@gmail.com");
    expect(maskEmailDisplay("aditya@example.ac.id")).toBe("a***@example.ac.id");
    expect(maskEmailDisplay(null)).toBe("Email belum terbaca");
    expect(maskEmailDisplay("   ")).toBe("Email belum terbaca");
  });

  it("menentukan status akun (perlu login, jeda, cooldown, bekerja, aktif, cadangan)", () => {
    const now = Date.parse("2026-12-11T06:00:00.000Z");
    const base = { active: false, running: false, paused: false, cooldown_until: null, signed_out_at: null };
    expect(accountStatusView({ ...base, signed_out_at: "2026-12-11T05:00:00Z" }, now)).toEqual({
      tone: "bad",
      label: "Perlu login",
    });
    expect(accountStatusView({ ...base, paused: true }, now)).toEqual({ tone: "warn", label: "Jeda" });
    expect(accountStatusView({ ...base, cooldown_until: "2026-12-11T06:45:00.000Z" }, now)).toEqual({
      tone: "warn",
      label: "Cooldown (45 menit)",
    });
    expect(accountStatusView({ ...base, cooldown_until: "2026-12-11T05:00:00.000Z", active: true }, now)).toEqual({
      tone: "ok",
      label: "Aktif",
    });
    expect(accountStatusView({ ...base, running: true, active: true }, now)).toEqual({
      tone: "teal",
      label: "Aktif · bekerja",
    });
    expect(accountStatusView(base, now)).toEqual({ tone: "muted", label: "Cadangan" });
  });

  it("mengubah urutan akun dan menjaga batas atas/bawah", () => {
    expect(reorderAccountIds(["a", "b", "c"], 1, -1)).toEqual(["b", "a", "c"]);
    expect(reorderAccountIds(["a", "b", "c"], 1, 1)).toEqual(["a", "c", "b"]);
    expect(reorderAccountIds(["a", "b"], 0, -1)).toBeNull();
    expect(reorderAccountIds(["a", "b"], 1, 1)).toBeNull();
  });

  it("membangun perintah Terminal claudia akun tambah dengan aman", () => {
    expect(buildAddAccountCommand("Kantor")).toBe('claudia akun tambah --label "Kantor"');
    expect(buildAddAccountCommand("")).toBe('claudia akun tambah --label "Utama"');
    expect(buildAddAccountCommand('A"B$`\nC')).toBe('claudia akun tambah --label "ABC"');
  });
});

describe("validasi formulir kanal, PIN, zona waktu, dan pembaruan", () => {
  it("memvalidasi daftar izin & token Telegram", () => {
    expect(validateTelegramAllowlist("12345, -67890")).toEqual({ ok: true, list: ["12345", "-67890"] });
    expect(validateTelegramAllowlist("")).toEqual({ ok: true, list: [] });
    expect(validateTelegramAllowlist("123, bukan")).toMatchObject({ ok: false });

    expect(validateTelegramToken("123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ12345")).toEqual({
      ok: true,
      token: "123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ12345",
    });
    expect(validateTelegramToken("pendek").ok).toBe(false);
    expect(validateTelegramToken("").ok).toBe(false);
  });

  it("menormalisasi dan memvalidasi nomor WhatsApp", () => {
    expect(validateWhatsappAllowlist("08123456789, +628551234567")).toEqual({
      ok: true,
      list: ["628123456789", "628551234567"],
    });
    expect(validateWhatsappAllowlist("123").ok).toBe(false);
  });

  it("memvalidasi perubahan PIN dan nama pemilik", () => {
    expect(validatePinChange("2468", "1357", "1357")).toEqual({ ok: true });
    expect(validatePinChange("", "1357", "1357").ok).toBe(false);
    expect(validatePinChange("2468", "12", "12").ok).toBe(false);
    expect(validatePinChange("2468", "abcd", "abcd").ok).toBe(false);
    expect(validatePinChange("2468", "1357", "9999").ok).toBe(false);
    expect(validatePinChange("2468", "2468", "2468").ok).toBe(false);

    expect(validateOwnerName("  Aditya  ")).toEqual({ ok: true, value: "Aditya" });
    expect(validateOwnerName("a".repeat(201)).ok).toBe(false);
  });

  it("menyertakan zona waktu WIB/WITA/WIT dan mempertahankan zona kustom", () => {
    const standard = timezoneOptionsWith("Asia/Jakarta");
    expect(standard.slice(0, 3).map((z) => z.value)).toEqual(["Asia/Jakarta", "Asia/Makassar", "Asia/Jayapura"]);
    const custom = timezoneOptionsWith("Europe/Berlin");
    expect(custom[0]).toEqual({ value: "Europe/Berlin", label: "Europe/Berlin (saat ini)" });
  });

  it("label pengiriman pemicu dan versi pembaruan", () => {
    expect(DELIVERY_STATUS_LABEL.accepted).toBe("Diterima");
    expect(deliveryStatusTone("accepted")).toBe("ok");
    expect(deliveryStatusTone("rejected")).toBe("bad");
    expect(formatUpdateVersion({ version: "0.2.0", commit: "abcdef1234", ref: "v0.2.0" })).toBe("v0.2.0");
    expect(formatUpdateVersion({ version: "0.2.0", commit: "abcdef1234", ref: "main" })).toBe("main (abcdef1)");
  });
});

describe("keadaan stasiun sensitif di Keamanan", () => {
  it("menyebut jalan baca yang ada, atau apa yang kurang", () => {
    expect(stationReadingLine({ pages: 2, missions: 1, browseMissions: [] })).toBe("2 halaman langsung");
    expect(stationReadingLine({ pages: 1, missions: 2, browseMissions: ["Rekap"] })).toBe("1 halaman langsung · 1 misi boleh klik menu (tetap bertanya dulu)");
    expect(stationReadingLine({ pages: 0, missions: 1, browseMissions: [] })).toMatch(/bisa gagal/);
    expect(stationReadingLine({ pages: 0, missions: 0, browseMissions: [] })).toBe("Belum dipakai misi mana pun.");
  });
});
