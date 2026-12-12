import fs from "node:fs";
import crypto from "node:crypto";
import { z } from "zod";
import { paths, writeFileAtomic } from "./paths.js";

export const ConfigSchema = z.object({
  version: z.literal(1).default(1),
  timezone: z.string().default("Asia/Jakarta"),
  apiHost: z.string().default("127.0.0.1"),
  apiPort: z.number().int().default(3738),
  webPort: z.number().int().default(3737),
  /** Token rahasia untuk API lokal daemon. Dibuat otomatis saat init. */
  apiToken: z.string().min(32),
  concurrency: z.number().int().min(1).max(4).default(2),
  /** Anggaran token per 24 jam untuk perkiraan "energi" di Rasi (lihat docs/05-galaksi-teknis.md). */
  energyBudget24h: z.number().int().positive().default(3_000_000),
  claudeBin: z.string().default("claude"),
  speech: z.object({
    engine: z.enum(["whisper-local", "off"]).default("off"),
    model: z.enum(["base", "small", "large-v3-turbo"]).default("small"),
  }).default({}),
  /** Mesin bantuan opsional; tanpa token atau kredensial provider. */
  orca: z.object({
    enabled: z.boolean().default(false),
    manageRuntime: z.boolean().default(true),
    dailyCap: z.number().int().min(0).max(100).default(5),
    personaCaps: z.record(z.number().int().min(0).max(100)).default({}),
  }).default({}),
  claude: z
    .object({
      /**
       * Pertahankan env auth warisan (ANTHROPIC_API_KEY, ANTHROPIC_BASE_URL, CLAUDE_CODE_OAUTH_TOKEN, dst.) saat
       * menjalankan Claude. Bawaan false: env itu dibuang agar run selalu memakai login langganan di folder akun.
       * Nyalakan hanya bila pemilik sengaja memakai API key atau gateway (Bedrock/Vertex/proxy) alih-alih langganan.
       */
      allowEnvAuth: z.boolean().default(false),
    })
    .default({}),
  accounts: z
    .object({
      /**
       * Pindah akun Claude otomatis saat kuota akun aktif habis atau login-nya keluar. Bawaan mati (ADR-10):
       * bila mati, hanya akun aktif yang dipakai; akun lain menjadi cadangan yang dipilih manual.
       */
      autoSwitch: z.boolean().default(false),
    })
    .default({}),
  owner: z
    .object({
      name: z.string().default(""),
      /** Persona default untuk pesan chat yang belum dipetakan. */
      defaultPersona: z.string().optional(),
    })
    .default({}),
  channels: z
    .object({
      telegram: z
        .object({
          enabled: z.boolean().default(false),
          /** chat id Telegram yang diizinkan (angka sebagai string) */
          allowlist: z.array(z.string()).default([]),
        })
        .default({}),
      whatsapp: z
        .object({
          enabled: z.boolean().default(false),
          /** nomor WA yang diizinkan dalam format 62812xxxx */
          allowlist: z.array(z.string()).default([]),
        })
        .default({}),
    })
    .default({}),
  /**
   * Putaran harian di HP (Fase U). Terpisah dari `channels` supaya mengubahnya tidak menyambung ulang Telegram/WhatsApp.
   */
  daily: z
    .object({
      /** Pengingat sekali, sekian jam sebelum keputusan hangus. 0 = tanpa pengingat. */
      reminderHours: z.number().int().min(0).max(48).default(3),
      /** Ringkasan pagi lewat chat. Bawaan mati. */
      morningBrief: z
        .object({
          enabled: z.boolean().default(false),
          /** jam kirim HH:MM menurut `timezone` */
          time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).default("07:00"),
        })
        .default({}),
      /** Foto dari pemilik: tanya dulu (simpan atau kerjakan), langsung ke Arsip, atau tidak diterima. */
      photos: z.enum(["tanya", "arsip", "mati"]).default("tanya"),
      /** Alamat Claudia dari HP lewat Tailscale (https://…); dipakai untuk tautan "Lihat lengkap". Kosong = tidak ada. */
      webUrl: z.string().max(300).default(""),
    })
    .default({}),
  web: z
    .object({
      /** scrypt hash PIN web UI: salt:hash (hex). Kosong = belum disetel. */
      pinHash: z.string().default(""),
      sessionSecret: z.string().default(""),
    })
    .default({}),
  runs: z
    .object({
      defaultTimeoutSec: z.number().int().min(30).default(900),
      maxRetries: z.number().int().min(0).max(5).default(2),
      retryDelaysSec: z.array(z.number().int()).default([60, 300]),
      rateLimitDelaySec: z.number().int().default(1800),
      approvalTtlHours: z.number().int().min(1).default(24),
      /** Jelajah sekali izin (ADR-16): batas waktu menjawab izin klik, dan umur izin itu sejak disetujui. Sengaja pendek. */
      browseApprovalTtlHours: z.number().int().min(1).max(24).default(2),
      catchUpHours: z.number().int().min(0).default(24),
      logRetentionDays: z.number().int().min(1).default(90),
    })
    .default({}),
  backup: z
    .object({
      keepDays: z.number().int().min(1).default(7),
      /** folder kedua untuk salinan `claudia backup --sandi` (disk luar atau folder cloud); kosong = tidak ada */
      secondDir: z.string().default(""),
    })
    .default({}),
  /** Penjelasan privasi (ADR-15): ditampilkan sekali saat setup sampai pemilik menekan "Saya mengerti". */
  privacy: z.object({ acknowledgedAt: z.string().nullable().default(null) }).default({}),
  /** Ingatan (docs/14-konteks-ingatan.md, ADR-13). */
  memory: z
    .object({
      /** ringkasan ingatan yang ditambahkan ke prompt sistem run headless (karakter, ≈ token × 4) */
      digestChars: z.number().int().min(0).max(20_000).default(2000),
      /** batas isi ingatan.md (ingatan disematkan) yang dimuat lewat CLAUDE.md */
      fileChars: z.number().int().min(500).max(40_000).default(4000),
      /** obrolan chat melanjutkan sesi Claude yang sama selama jeda di bawah batas ini; lewat dari itu mulai sesi baru */
      chatResumeHours: z.number().min(0).max(168).default(6),
      /** jejak misi yang disimpan per job (yang lebih lama dihapus; yang disematkan tetap) */
      jejakKeep: z.number().int().min(1).max(500).default(20),
    })
    .default({}),
  /** Pembaruan Claudia (docs/02-api.md "Pembaruan"). Tanpa rahasia; sumbernya remote `origin` repo aplikasi. */
  update: z
    .object({
      /** stable = tag `v*` terbaru di remote; main = HEAD cabang `main` remote. */
      channel: z.enum(["stable", "main"]).default("stable"),
      /** Cek pembaruan sekali sehari di jam sepi. */
      autoCheck: z.boolean().default(true),
      /** Pasang otomatis di jam sepi bila tidak ada run berjalan atau menunggu izin. Bawaan mati. */
      autoInstall: z.boolean().default(false),
      lastCheckedAt: z.string().optional(),
      /** Versi terbaru yang tersedia (mis. "0.2.1"); kosong bila sudah terbaru. */
      available: z.string().optional(),
    })
    .default({}),
});

export type Config = z.infer<typeof ConfigSchema>;

export function newToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("hex");
}

export function defaultConfig(): Config {
  return ConfigSchema.parse({ apiToken: newToken(), web: { sessionSecret: newToken() } });
}

export function loadConfig(file = paths().config): Config {
  if (!fs.existsSync(file)) {
    throw new Error(`Konfigurasi belum ada (${file}). Jalankan "claudia init" dulu.`);
  }
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  return ConfigSchema.parse(raw);
}

/** Muat konfigurasi, atau buat baru bila belum ada. Idempoten. */
export function loadOrCreateConfig(file = paths().config): Config {
  if (fs.existsSync(file)) return loadConfig(file);
  const cfg = defaultConfig();
  saveConfig(cfg, file);
  return cfg;
}

export function saveConfig(cfg: Config, file = paths().config): void {
  const valid = ConfigSchema.parse(cfg);
  writeFileAtomic(file, JSON.stringify(valid, null, 2) + "\n", 0o600);
}

export function updateConfig(mutator: (c: Config) => void, file = paths().config): Config {
  const cfg = loadConfig(file);
  mutator(cfg);
  saveConfig(cfg, file);
  return cfg;
}

/* ---------- PIN web UI ---------- */

export function hashPin(pin: string): string {
  if (!/^\d{4,12}$/.test(pin)) throw new Error("PIN harus 4–12 digit angka.");
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pin, salt, 32);
  return `${salt.toString("hex")}:${hash.toString("hex")}`;
}

export function verifyPin(pin: string, stored: string): boolean {
  const [saltHex, hashHex] = stored.split(":");
  if (!saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = crypto.scryptSync(pin, Buffer.from(saltHex, "hex"), expected.length);
  return crypto.timingSafeEqual(expected, actual);
}

/** Perbandingan token waktu-konstan untuk autentikasi API. */
export function tokenEquals(a: string | undefined, b: string): boolean {
  if (!a) return false;
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}
