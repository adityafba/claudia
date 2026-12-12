export const TABS = ["Misi", "Hasil", "Kru", "Ingatan", "Arsip", "Stasiun", "Aturan"] as const;
export type PlanetTab = (typeof TABS)[number];

/** JSON juga YAML 1.2 yang sah; pertahankan seluruh spec/field policy dari sumber asli. */
export function computerUseYaml(spec: Record<string, unknown>, enabled: boolean, text: string): string {
  const apps = text.split(/\r?\n/).map((value) => value.trim()).filter(Boolean);
  if (apps.length > 50 || apps.some((app) => app.length > 120 || /[\x00-\x1f\x7f]/.test(app)))
    throw new Error("Isi paling banyak 50 aplikasi, masing-masing satu nama singkat.");
  if (new Set(apps.map((app) => app.toLowerCase())).size !== apps.length) throw new Error("Nama aplikasi tidak boleh berulang.");
  if (enabled && !apps.length) throw new Error("Isi aplikasi yang boleh dipakai sebelum menyalakan kendali desktop.");
  const policy = spec.policy && typeof spec.policy === "object" && !Array.isArray(spec.policy) ? spec.policy : {};
  return JSON.stringify({ ...spec, policy: { ...policy, computer_use: { enabled, apps } } }, null, 2);
}

export interface BrowseOption {
  /** opsi sedang menyala untuk misi ini */
  enabled: boolean;
  /** stasiun sensitif yang sudah dipakai misi: di sinilah klik akan diminta */
  stations: { id: string; label: string }[];
  /** misi belum menunjuk stasiun sensitif: pemilik memilih satu dari sini saat menyalakan */
  choices: { id: string; label: string }[];
}

/**
 * Opsi "Izinkan klik untuk membuka menu (tanpa mengisi form)" untuk satu misi. null = tidak ditampilkan: planet tanpa
 * stasiun sensitif (klik memang boleh), atau misi yang sudah berjalan tanpa izin.
 */
export function browseOption(
  job: { approval?: string; requires_profiles?: string[]; browse_clicks?: boolean } | undefined,
  profiles: { id: string; label: string; sensitive: boolean }[] | undefined,
): BrowseOption | null {
  if (!job || job.approval === "none") return null;
  const sensitive = (profiles ?? []).filter((p) => p.sensitive).map(({ id, label }) => ({ id, label }));
  if (!sensitive.length) return null;
  const stations = sensitive.filter((p) => job.requires_profiles?.includes(p.id));
  return { enabled: !!job.browse_clicks && stations.length > 0, stations, choices: stations.length ? [] : sensitive };
}

export function moveTab(current: PlanetTab, key: string): PlanetTab {
  const index = TABS.indexOf(current);
  if (key === "Home") return TABS[0];
  if (key === "End") return TABS[TABS.length - 1]!;
  if (key === "ArrowRight") return TABS[(index + 1) % TABS.length]!;
  if (key === "ArrowLeft") return TABS[(index + TABS.length - 1) % TABS.length]!;
  return current;
}

export function relativeTime(at: string | null | undefined, now: number): string {
  if (!at || !Number.isFinite(Date.parse(at))) return "Belum dijadwalkan";
  const seconds = (Date.parse(at) - now) / 1000;
  if (Math.abs(seconds) < 60) return "Sekarang";
  const minutes = Math.abs(seconds) / 60;
  const [value, unit] = minutes < 60 ? [Math.round(minutes), "menit"]
    : minutes < 1440 ? [Math.round(minutes / 60), "jam"] : [Math.round(minutes / 1440), "hari"];
  return seconds > 0 ? `${value} ${unit} lagi` : `${value} ${unit} lalu`;
}

export type MarkdownBlock = { kind: "heading" | "paragraph" | "list"; lines: string[] };
/** Data teks saja. Renderer React meng-escape semua teks, termasuk HTML dan URL. */
export function markdownLite(source: string): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  for (const line of source.replace(/<!--[^]*?-->/g, "").replace(/\r\n?/g, "\n").split("\n")) {
    if (!line.trim()) { blocks.push({ kind: "paragraph", lines: [] }); continue; }
    const heading = /^#{1,6}\s+(.+)$/.exec(line);
    const item = /^\s*(?:[-*+] |\d+\. )(.+)$/.exec(line);
    const kind = heading ? "heading" : item ? "list" : "paragraph";
    const text = (heading?.[1] ?? item?.[1] ?? line).replace(/\*\*([^*]+)\*\*/g, "$1");
    const last = blocks.at(-1);
    if (kind !== "heading" && last?.kind === kind && last.lines.length) last.lines.push(text);
    else blocks.push({ kind, lines: [text] });
  }
  return blocks.filter((block) => block.lines.length);
}

export const MAX_FILE_BYTES = 50 * 1024 * 1024;
export function guardFile(file: { name: string; size: number }): void {
  if (!file.name.trim() || file.name === "." || file.name === ".." || /[/\\\x00]/.test(file.name)) throw new Error("Nama dokumen tidak valid.");
  if (!Number.isSafeInteger(file.size) || file.size < 0 || file.size > MAX_FILE_BYTES)
    throw new Error("Dokumen terlalu besar. Maksimal 50 MB per dokumen.");
}
export function guardBase64(base64: string, size: number): string {
  guardFile({ name: "dokumen", size });
  if (base64.length !== 4 * Math.ceil(size / 3) || /[^A-Za-z0-9+/=]/.test(base64) || /=/.test(base64.slice(0, -2)) || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64.slice(-2)))
    throw new Error("Dokumen gagal dibaca. Pilih ulang dokumen.");
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  if (base64.length / 4 * 3 - padding !== size) throw new Error("Ukuran dokumen tidak cocok. Pilih ulang dokumen.");
  return base64;
}

export const STATUS: Record<string, { label: string; tone: string }> = {
  succeeded: { label: "Selesai", tone: "ok" }, running: { label: "Berjalan", tone: "info" },
  queued: { label: "Mengantre", tone: "info" }, failed: { label: "Gagal", tone: "bad" },
  blocked: { label: "Stasiun terkunci", tone: "warn" }, uncertain: { label: "Perlu diperiksa", tone: "warn" },
  awaiting_approval: { label: "Menunggu keputusan", tone: "warn" }, waiting_approval: { label: "Menunggu keputusan", tone: "warn" },
  deferred: { label: "Ditunda", tone: "info" }, cancelled: { label: "Dibatalkan", tone: "neutral" },
  rejected: { label: "Ditolak", tone: "neutral" }, expired: { label: "Kedaluwarsa", tone: "warn" },
  timeout: { label: "Waktu habis", tone: "bad" }, interrupted: { label: "Terputus", tone: "bad" },
  canceled: { label: "Dibatalkan", tone: "neutral" },
};

/**
 * Stasiun yang menahan misi berstatus "Stasiun terkunci": yang dibutuhkan misi dan belum aktif.
 * Dipakai untuk tombol "Login ke stasiun" di tab Misi.
 */
export function blockedStations(
  requires: string[] | undefined,
  stations: { id: string; label: string; session: string }[],
): { id: string; label: string }[] {
  return (requires ?? [])
    .map((id) => stations.find((s) => s.id === id) ?? { id, label: id, session: "unknown" })
    .filter((s) => s.session !== "active")
    .map(({ id, label }) => ({ id, label }));
}

/** Ukuran berkas yang mudah dibaca. */
export function fileSize(bytes: number): string {
  return bytes < 1024 * 1024
    ? `${new Intl.NumberFormat("id-ID", { maximumFractionDigits: 1 }).format(bytes / 1024)} KB`
    : `${new Intl.NumberFormat("id-ID", { maximumFractionDigits: 1 }).format(bytes / 1024 / 1024)} MB`;
}
