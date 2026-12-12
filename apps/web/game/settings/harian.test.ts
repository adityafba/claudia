import { describe, expect, it } from "vitest";
import { checkDaily, DAILY_DEFAULT, PHOTO_CHOICES, REMINDER_CHOICES } from "./harian";

describe("putaran harian di HP", () => {
  it("bawaan sesuai daemon: pengingat 3 jam, ringkasan pagi mati, foto ditanya", () => {
    expect(DAILY_DEFAULT).toEqual({ reminderHours: 3, morningBrief: { enabled: false, time: "07:00" }, photos: "tanya", webUrl: "" });
    expect(REMINDER_CHOICES.some((c) => c.value === 3)).toBe(true);
    expect(PHOTO_CHOICES.map((c) => c.value)).toEqual(["tanya", "arsip", "mati"]);
  });
  it("menolak jam dan alamat yang salah, merapikan garis miring di akhir alamat", () => {
    expect(checkDaily({ ...DAILY_DEFAULT, morningBrief: { enabled: true, time: "7 pagi" } })).toMatchObject({ ok: false });
    expect(checkDaily({ ...DAILY_DEFAULT, webUrl: "mac-mini" })).toMatchObject({ ok: false });
    expect(checkDaily({ ...DAILY_DEFAULT, webUrl: "https://mac.contoh.ts.net/" })).toEqual({ ok: true, value: { ...DAILY_DEFAULT, webUrl: "https://mac.contoh.ts.net" } });
  });
  it("teks pilihan tanpa istilah teknis", () => {
    for (const c of [...REMINDER_CHOICES, ...PHOTO_CHOICES]) expect(c.label).not.toMatch(/\b(run|job|approval|persona)\b/i);
  });
});
