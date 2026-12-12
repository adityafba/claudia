import type { PrivacyStatusDto } from "./types";

/** Penjelasan privasi ditampilkan sekali: selama pemilik belum menekan "Saya mengerti". */
export function needsPrivacyGate(status: PrivacyStatusDto | null): boolean {
  return !!status && !status.acknowledgedAt;
}

/** Kalimat peringatan untuk persona yang boleh menjalankan perintah di Mac; null bila tidak ada. */
export function commandPersonaWarning(names: string[]): string | null {
  if (!names.length) return null;
  const list = names.length === 1 ? names[0]! : `${names.slice(0, -1).join(", ")} dan ${names.at(-1)}`;
  return `${list} boleh menjalankan perintah di Mac ini, jadi bisa membaca berkas apa pun, termasuk dokumen yang ditandai "Jangan kirim ke AI".`;
}

/** Sandi cadangan: minimal 8 karakter dan kedua isian sama. Mengembalikan pesan galat, atau null bila sah. */
export function validateBackupPassphrase(pass: string, repeat: string): string | null {
  if (pass.length < 8) return "Sandi cadangan minimal 8 karakter.";
  if (pass !== repeat) return "Kedua isian sandi tidak sama.";
  return null;
}
