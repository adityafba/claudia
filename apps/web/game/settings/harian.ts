/** Fungsi murni kartu "Putaran harian di HP" (Pengaturan → Kanal chat, Fase U). */
import type { DailyDto } from "./types";

export const REMINDER_CHOICES = [
  { value: 0, label: "Jangan ingatkan" },
  { value: 1, label: "1 jam sebelumnya" },
  { value: 3, label: "3 jam sebelumnya (disarankan)" },
  { value: 6, label: "6 jam sebelumnya" },
  { value: 12, label: "12 jam sebelumnya" },
] as const;

export const PHOTO_CHOICES = [
  { value: "tanya", label: "Tanya dulu: simpan ke Arsip atau kerjakan" },
  { value: "arsip", label: "Langsung simpan ke Arsip" },
  { value: "mati", label: "Jangan terima foto" },
] as const;

export const DAILY_DEFAULT: DailyDto = { reminderHours: 3, morningBrief: { enabled: false, time: "07:00" }, photos: "tanya", webUrl: "" };

export type DailyCheck = { ok: true; value: DailyDto } | { ok: false; error: string };

/** Periksa isian sebelum dikirim; pesan salah dalam bahasa sehari-hari. */
export function checkDaily(d: DailyDto): DailyCheck {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(d.morningBrief.time)) return { ok: false, error: "Tulis jam kirim seperti 07:00." };
  const url = d.webUrl.trim().replace(/\/+$/, "");
  if (url && !/^https?:\/\/[^\s/]+(\/[^\s]*)?$/.test(url)) {
    return { ok: false, error: "Tulis alamat lengkap yang diawali https://, mis. https://mac-mini.nama-kamu.ts.net" };
  }
  if (!Number.isInteger(d.reminderHours) || d.reminderHours < 0 || d.reminderHours > 48) return { ok: false, error: "Pilih waktu pengingat." };
  return { ok: true, value: { ...d, webUrl: url } };
}
