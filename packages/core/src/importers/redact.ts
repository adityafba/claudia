/**
 * Penyunting rahasia untuk teks yang diimpor dari aplikasi lain.
 * Dipakai pada SETIAP teks sebelum keluar dari pembaca impor: lebih baik terlalu banyak disunting
 * daripada satu kunci API ikut masuk ke folder persona, log, atau audit.
 */
export const REDACTED = "[rahasia dihapus]";

// Nama variabel lingkungan (huruf besar) dan kunci konfigurasi (huruf kecil) yang menandakan rahasia.
const ENV_NAME = "[A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PASSPHRASE|PWD|CREDENTIALS?|AUTH|COOKIE)[A-Z0-9_]*";
const CFG_NAME =
  "[A-Za-z0-9_.-]*(?:api[_-]?key|apikey|access[_-]?key|private[_-]?key|client[_-]?secret|secret|token|password|passwd|passphrase|credentials?|cookie)[A-Za-z0-9_.-]*";

const PATTERNS: [RegExp, string | ((...m: string[]) => string)][] = [
  // Blok kunci privat PEM/OpenSSH (termasuk yang terpotong tanpa penutup).
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g, REDACTED],
  // Baris NAMA=nilai / nama: nilai untuk variabel bernama rahasia (.env, YAML, shell export).
  [new RegExp(`^(\\s*(?:export\\s+)?["']?${ENV_NAME}["']?\\s*[=:]\\s*)(?=\\S)(.+)$`, "gm"), (_m, head) => `${head}${REDACTED}`],
  [new RegExp(`^(\\s*-?\\s*["']?${CFG_NAME}["']?\\s*[=:]\\s*)(?=\\S)(.+)$`, "gim"), (_m, head) => `${head}${REDACTED}`],
  // Header/teks Bearer dan Basic.
  [/\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{12,}/g, (_m, kind) => `${kind} ${REDACTED}`],
  // Kredensial di URL: scheme://user:pass@host
  [/([a-z][a-z0-9+.-]*:\/\/)[^\s/:@]+:[^\s/@]+@/gi, (_m, scheme) => `${scheme}${REDACTED}@`],
  // Prefiks kunci penyedia yang dikenal.
  [/\bsk-ant-[A-Za-z0-9_-]{8,}/g, REDACTED],
  [/\bsk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{16,}/g, REDACTED],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/g, REDACTED],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, REDACTED],
  [/\bglpat-[A-Za-z0-9_-]{16,}/g, REDACTED],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/g, REDACTED],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, REDACTED],
  [/\bAIza[0-9A-Za-z_-]{30,}/g, REDACTED],
  [/\bhf_[A-Za-z0-9]{20,}/g, REDACTED],
  [/\bnpm_[A-Za-z0-9]{30,}/g, REDACTED],
  [/\b(?:rk|sk|pk)_(?:live|test)_[A-Za-z0-9]{16,}/g, REDACTED],
  [/\b\d{8,10}:[A-Za-z0-9_-]{35}\b/g, REDACTED], // token bot Telegram
  // JWT (tiga bagian base64url, diawali eyJ).
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, REDACTED],
  // Untai acak panjang campuran huruf besar, kecil, dan angka (kemungkinan besar token).
  [/\b(?=[A-Za-z0-9_-]*[A-Z])(?=[A-Za-z0-9_-]*[a-z])(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{32,}\b/g, REDACTED],
];

/** Hapus pola rahasia dari teks. Email sengaja dipertahankan (bukan rahasia, sering berguna di profil). */
export function redactSecrets(text: string): string {
  let out = text;
  for (const [re, rep] of PATTERNS) out = out.replace(re, rep as never);
  return out;
}

/** true bila teks memuat pola rahasia (dipakai untuk peringatan "ada yang disunting"). */
export function hasSecrets(text: string): boolean {
  return redactSecrets(text) !== text;
}
