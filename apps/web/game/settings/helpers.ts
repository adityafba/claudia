/**
 * Fungsi murni untuk layar Pengaturan mudah (`/pengaturan`): preset energi, penyamaran email,
 * validasi formulir, urutan akun, dan pemformatan teks Bahasa Indonesia.
 */
import type { ClaudeAccountDto, DaemonJobDto } from "./types";

/** Nama tetap terbaca bila YAML dihapus; id hanya cadangan, bukan label utama. */
export function eventJobLabel(job: Pick<DaemonJobDto, "persona_id" | "persona_name" | "id" | "title">): string {
  return `${job.persona_name?.trim() || job.persona_id} · ${job.title?.trim() || job.id}`;
}

/** Jangan menyimpan ulang URL tersamar yang belum diedit; validasi transport tetap di daemon. */
export function updateSourceChange(raw: string, current: string | null): { url: string; canSave: boolean } {
  const url = raw.trim();
  return { url, canSave: url.length > 0 && url !== (current ?? "").trim() };
}

// ---------------------------------------------------------------------------
// Zona waktu

export interface TimezoneOption {
  value: string;
  label: string;
}

export const TIMEZONE_OPTIONS: readonly TimezoneOption[] = [
  { value: "Asia/Jakarta", label: "WIB — Jakarta, Jawa, Sumatra (UTC+7)" },
  { value: "Asia/Makassar", label: "WITA — Makassar, Bali, Kalimantan (UTC+8)" },
  { value: "Asia/Jayapura", label: "WIT — Jayapura, Maluku, Papua (UTC+9)" },
  { value: "Asia/Singapore", label: "Singapura / Kuala Lumpur (UTC+8)" },
  { value: "Asia/Tokyo", label: "Tokyo (UTC+9)" },
  { value: "Australia/Sydney", label: "Sydney (UTC+10/+11)" },
  { value: "Europe/London", label: "London (UTC+0/+1)" },
  { value: "America/New_York", label: "New York (UTC-5/-4)" },
  { value: "America/Los_Angeles", label: "Los Angeles (UTC-8/-7)" },
  { value: "UTC", label: "UTC (Waktu Universal)" },
];

/** Daftar pilihan zona waktu; menyertakan zona saat ini bila belum ada di daftar bawaan. */
export function timezoneOptionsWith(current?: string | null): TimezoneOption[] {
  const list = [...TIMEZONE_OPTIONS];
  const trimmed = current?.trim();
  if (trimmed && !list.some((o) => o.value === trimmed)) {
    list.unshift({ value: trimmed, label: `${trimmed} (saat ini)` });
  }
  return list;
}

// ---------------------------------------------------------------------------
// Energi (perkiraan anggaran 24 jam)

export type EnergyPresetKey = "hemat" | "sedang" | "banyak";
export type EnergySelection = EnergyPresetKey | "custom";

export interface EnergyPreset {
  key: EnergyPresetKey;
  label: string;
  tokens: number;
  description: string;
}

export const ENERGY_PRESETS: readonly EnergyPreset[] = [
  {
    key: "hemat",
    label: "Hemat",
    tokens: 1_500_000,
    description: "Untuk pemakaian ringan dan jadwal rutin kecil.",
  },
  {
    key: "sedang",
    label: "Sedang",
    tokens: 3_000_000,
    description: "Seimbang untuk pemakaian harian (bawaan).",
  },
  {
    key: "banyak",
    label: "Banyak",
    tokens: 6_000_000,
    description: "Untuk banyak persona aktif atau misi panjang.",
  },
];

export const ENERGY_MIN = 500_000;
export const ENERGY_MAX = 10_000_000;
export const ENERGY_STEP = 250_000;

export function energyPresetFor(tokens: number): EnergySelection {
  const found = ENERGY_PRESETS.find((p) => p.tokens === tokens);
  return found ? found.key : "custom";
}

export function tokensForEnergyPreset(key: EnergyPresetKey): number {
  return ENERGY_PRESETS.find((p) => p.key === key)!.tokens;
}

/** Format anggaran token ramah dibaca: "3.000.000 token / 24 jam". */
export function formatTokenBudget(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return "—";
  const rounded = Math.round(tokens);
  const formatted = rounded.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${formatted} token / 24 jam`;
}

export function validateEnergyBudget(
  raw: string | number,
): { ok: true; value: number } | { ok: false; error: string } {
  const num = typeof raw === "number" ? raw : Number(String(raw).replace(/[.\s_,]/g, ""));
  if (!Number.isFinite(num) || !Number.isInteger(num)) {
    return { ok: false, error: "Anggaran energi harus berupa bilangan bulat." };
  }
  if (num < 100_000) {
    return { ok: false, error: "Anggaran energi minimal 100.000 token per 24 jam." };
  }
  if (num > 100_000_000) {
    return { ok: false, error: "Anggaran energi maksimal 100.000.000 token per 24 jam." };
  }
  return { ok: true, value: num };
}

// ---------------------------------------------------------------------------
// Akun Claude

/**
 * Tampilkan email akun Claude secara tersamar. Daemon sudah menyamarkannya,
 * tetapi helper ini juga menjaga bila ada email mentah agar tidak pernah tampil penuh.
 */
export function maskEmailDisplay(email: string | null | undefined): string {
  if (!email) return "Email belum terbaca";
  const trimmed = email.trim();
  if (!trimmed) return "Email belum terbaca";
  const at = trimmed.indexOf("@");
  if (at <= 0 || at === trimmed.length - 1) return trimmed;
  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1);
  if (local.includes("*")) return `${local}@${domain}`;
  return `${local[0]}***@${domain}`;
}

export type StatusTone = "ok" | "teal" | "warn" | "bad" | "muted";

export interface AccountStatusView {
  tone: StatusTone;
  label: string;
}

export function accountStatusView(
  account: Pick<ClaudeAccountDto, "active" | "running" | "paused" | "cooldown_until" | "signed_out_at">,
  nowMs: number,
): AccountStatusView {
  if (account.signed_out_at) return { tone: "bad", label: "Perlu login" };
  if (account.paused) return { tone: "warn", label: "Jeda" };
  if (account.cooldown_until) {
    const until = Date.parse(account.cooldown_until);
    if (Number.isFinite(until) && until > nowMs) {
      const mins = Math.max(1, Math.ceil((until - nowMs) / 60_000));
      const wait = mins < 60 ? `${mins} menit` : `${Math.ceil(mins / 60)} jam`;
      return { tone: "warn", label: `Cooldown (${wait})` };
    }
  }
  if (account.running) return { tone: "teal", label: "Aktif · bekerja" };
  if (account.active) return { tone: "ok", label: "Aktif" };
  return { tone: "muted", label: "Cadangan" };
}

/** Tukar urutan satu akun ke atas (-1) atau ke bawah (+1). Mengembalikan null bila sudah di tepi. */
export function reorderAccountIds(ids: readonly string[], index: number, delta: -1 | 1): string[] | null {
  const target = index + delta;
  if (index < 0 || index >= ids.length || target < 0 || target >= ids.length) return null;
  const next = [...ids];
  const [moved] = next.splice(index, 1);
  next.splice(target, 0, moved!);
  return next;
}

/** Bangun perintah Terminal aman untuk menambah akun Claude (`claudia akun tambah --label "<nama>"`). */
export function buildAddAccountCommand(label: string): string {
  const clean = label.replace(/[\r\n"`$\\]/g, "").trim() || "Utama";
  return `claudia akun tambah --label "${clean}"`;
}

// ---------------------------------------------------------------------------
// Kanal chat (Telegram & WhatsApp)

export function parseAllowlistInput(raw: string): string[] {
  return raw
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function validateTelegramAllowlist(
  raw: string,
): { ok: true; list: string[] } | { ok: false; error: string } {
  const list = parseAllowlistInput(raw);
  const bad = list.find((item) => !/^-?\d+$/.test(item));
  if (bad) {
    return { ok: false, error: `Chat ID "${bad}" tidak valid — masukkan angka saja (mis. 123456789).` };
  }
  return { ok: true, list };
}

export function validateTelegramToken(
  raw: string,
): { ok: true; token: string } | { ok: false; error: string } {
  const token = raw.trim();
  if (!token) return { ok: false, error: "Masukkan token bot Telegram terlebih dahulu." };
  if (!/^\d+:[A-Za-z0-9_-]{30,}$/.test(token)) {
    return { ok: false, error: "Format token bot tidak valid. Salin lengkap dari @BotFather." };
  }
  return { ok: true, token };
}

export function validateWhatsappAllowlist(
  raw: string,
): { ok: true; list: string[] } | { ok: false; error: string } {
  const list = parseAllowlistInput(raw).map((n) =>
    n
      .replace(/[\s-]/g, "")
      .replace(/^\+/, "")
      .replace(/^0/, "62"),
  );
  const bad = list.find((item) => !/^\d{8,15}$/.test(item));
  if (bad) {
    return {
      ok: false,
      error: `Nomor "${bad}" tidak valid — gunakan format kode negara (mis. 6281234567890).`,
    };
  }
  return { ok: true, list };
}

// ---------------------------------------------------------------------------
// PIN & Profil

export function validateOwnerName(raw: string): { ok: true; value: string } | { ok: false; error: string } {
  const value = raw.trim();
  if (value.length > 200) return { ok: false, error: "Nama pemilik maksimal 200 karakter." };
  return { ok: true, value };
}

export function validatePinChange(
  oldPin: string,
  newPin: string,
  confirmPin?: string,
): { ok: true } | { ok: false; error: string } {
  if (!oldPin.trim()) return { ok: false, error: "Masukkan PIN lama." };
  if (!/^\d{4,12}$/.test(newPin)) return { ok: false, error: "PIN baru harus 4–12 digit angka." };
  if (confirmPin !== undefined && newPin !== confirmPin) {
    return { ok: false, error: "Konfirmasi PIN baru tidak cocok." };
  }
  if (oldPin === newPin) return { ok: false, error: "PIN baru harus berbeda dari PIN lama." };
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Pemicu & Pembaruan

export const DELIVERY_STATUS_LABEL: Readonly<Record<string, string>> = {
  accepted: "Diterima",
  duplicate: "Ganda, dilewati",
  rejected: "Verifikasi ditolak",
  limited: "Melebihi batas",
  filtered: "Disaring",
};

export function deliveryStatusTone(status: string): StatusTone {
  if (status === "accepted") return "ok";
  if (status === "rejected") return "bad";
  if (status === "limited") return "warn";
  return "muted";
}

export function formatUpdateVersion(latest: { version: string; commit: string; ref: string }): string {
  return latest.ref === "main" ? `main (${latest.commit.slice(0, 7)})` : `v${latest.version}`;
}

/** Pemanggilan `/api/d/*` yang mengembalikan status HTTP agar 404 bisa ditangani ramah. */
export async function fetchDaemon<T>(
  method: string,
  path: string,
  body?: unknown,
): Promise<{ ok: true; status: number; data: T } | { ok: false; status: number; error: string }> {
  const res = await fetch(`/api/d${path}`, {
    method,
    headers: body !== undefined ? { "content-type": "application/json" } : undefined,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401) {
    if (typeof window !== "undefined") window.location.href = "/login";
    return { ok: false, status: 401, error: "Sesi habis." };
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) return { ok: false, status: res.status, error: data.error ?? `HTTP ${res.status}` };
  return { ok: true, status: res.status, data };
}

export function remoteCheckLabel(status: string): string {
  return status === "ok" ? "Siap" : status === "skip" ? "Belum diperiksa" : "Perlu diperiksa";
}

/** Hanya deep link panel izin yang dikenal, jangan meneruskan URL bebas dari API. */
export function remoteSettingsLink(fix?: string): string | null {
  return fix && [
    "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
    "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
    "x-apple.systempreferences:com.apple.Sharing-Settings.extension",
  ].includes(fix) ? fix : null;
}

export interface StationReadingRowDto {
  personaId: string;
  personaName: string;
  stationId: string;
  label: string;
  pages: number;
  missions: number;
  browseMissions: string[];
}
export interface StationReadingDto {
  help: { title: string; intro: string; options: { id: string; title: string; text: string }[]; limit: string };
  stations: StationReadingRowDto[];
}

/** Satu kalimat keadaan stasiun sensitif: jalan baca apa yang sudah ada, atau apa yang perlu dilakukan. */
export function stationReadingLine(s: Pick<StationReadingRowDto, "pages" | "missions" | "browseMissions">): string {
  const parts: string[] = [];
  if (s.pages) parts.push(`${s.pages} halaman langsung`);
  if (s.browseMissions.length) parts.push(`${s.browseMissions.length} misi boleh klik menu (tetap bertanya dulu)`);
  if (parts.length) return parts.join(" · ");
  return s.missions
    ? "Belum ada halaman langsung maupun misi yang boleh klik. Misi baca di sini bisa gagal bila datanya ada di balik menu."
    : "Belum dipakai misi mana pun.";
}
