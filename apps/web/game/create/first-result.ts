/** Logika murni langkah "Coba dengan berkasmu" (diuji tanpa browser). */
import type { StationStatus } from "./types";

export const TABLE_ACCEPT = ".xlsx,.csv,.tsv";
export const FIRST_FILE_MAX_BYTES = 15 * 1024 * 1024;

/** Pesan galat untuk berkas yang tidak bisa dipakai, atau null bila boleh diunggah. */
export function checkTableFile(file: { name: string; size: number }): string | null {
  const ext = file.name.toLowerCase().match(/\.[a-z0-9]+$/)?.[0] ?? "";
  if (ext === ".xls") return "Berkas .xls (Excel lama) belum bisa dibaca. Buka di Excel lalu simpan sebagai .xlsx.";
  if (![".xlsx", ".csv", ".tsv"].includes(ext)) return "Pilih berkas Excel (.xlsx) atau CSV.";
  if (file.size === 0) return "Berkasnya kosong.";
  if (file.size > FIRST_FILE_MAX_BYTES) return "Berkas terlalu besar untuk uji pertama (maks 15 MB).";
  return null;
}

export type TrialStage = "bekerja" | "selesai" | "gagal" | "tertahan";

/** Tahap tampilan dari status misi di daemon. */
export function trialStage(status: string): TrialStage {
  if (status === "succeeded") return "selesai";
  if (status === "failed" || status === "canceled") return "gagal";
  if (status === "blocked" || status === "waiting_approval") return "tertahan";
  return "bekerja";
}

export const TRIAL_LABEL: Record<TrialStage, string> = {
  bekerja: "Claudia sedang membaca dan menghitung…",
  selesai: "Selesai",
  gagal: "Belum berhasil",
  tertahan: "Menunggu keputusanmu",
};

/** Tautan unduh lewat proxy web (token tidak pernah sampai ke browser). */
export function resultHref(personaId: string, name: string): string {
  return `/api/d/personas/${encodeURIComponent(personaId)}/results/${encodeURIComponent(name)}`;
}

/** Kalimat tentang ke mana hasil dikirim, dari daftar kanal chat yang aktif. */
export function channelNote(channels: string[]): string {
  const names = channels.map((c) => (c === "telegram" ? "Telegram" : c === "whatsapp" ? "WhatsApp" : null)).filter(Boolean);
  return names.length
    ? `Ringkasan dan berkas hasil juga dikirim ke ${names.join(" dan ")} milikmu.`
    : "Sambungkan Telegram atau WhatsApp di Pengaturan supaya hasil berikutnya langsung sampai di HP.";
}

export const STATION_LABEL: Record<StationStatus, string> = {
  active: "Sudah login",
  expired: "Login habis",
  unknown: "Belum login",
  error: "Belum bisa diperiksa",
};
