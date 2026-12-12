export const TABS = ["Misi", "Kru", "Ingatan", "Arsip", "Stasiun", "Aturan"] as const;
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
