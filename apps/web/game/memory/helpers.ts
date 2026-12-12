import type { EditableMemoryKind, MemoryDto, MemoryKind, MemoryScope, MemoryStatus } from "./types";

export const MEMORY_TEXT_MIN = 3;
export const MEMORY_TEXT_MAX = 1000;
export const FORGET_PHRASE_MIN = 2;
export const FORGET_PHRASE_MAX = 300;

export const KIND_ORDER: readonly MemoryKind[] = ["fakta", "preferensi", "keputusan", "jejak"] as const;
export const EDITABLE_KINDS: readonly EditableMemoryKind[] = ["fakta", "preferensi", "keputusan"] as const;

export interface KindMeta {
  kind: MemoryKind;
  label: string;
  description: string;
}

/** Label ramah Bahasa Indonesia untuk layar utama (Planet & Pengaturan). */
export const KIND_META: Readonly<Record<MemoryKind, KindMeta>> = {
  fakta: {
    kind: "fakta",
    label: "Fakta",
    description: "Informasi, kontak, atau konteks kerja yang perlu diketahui Claudia.",
  },
  preferensi: {
    kind: "preferensi",
    label: "Kebiasaanmu",
    description: "Gaya bahasa, format hasil, dan cara kerja yang kamu sukai.",
  },
  keputusan: {
    kind: "keputusan",
    label: "Keputusan",
    description: "Ketentuan dan kesepakatan yang sudah kamu tetapkan.",
  },
  jejak: {
    kind: "jejak",
    label: "Jejak misi",
    description: "Catatan ringkas otomatis dari misi dan obrolan sebelumnya.",
  },
};

export function kindLabel(kind: MemoryKind): string {
  return KIND_META[kind]?.label ?? kind;
}

/** Label sumber ramah Bahasa Indonesia untuk tampilan kartu ingatan. */
export function sourceLabel(
  memory: Pick<MemoryDto, "source" | "job_id" | "run_id">,
): string {
  if (memory.source === "interview") return "Wawancara";
  if (memory.source === "chat") return memory.run_id ? `Obrolan · #${memory.run_id}` : "Obrolan";
  if (memory.source === "run") {
    if (memory.run_id && memory.job_id) return `Misi ${memory.job_id} #${memory.run_id}`;
    if (memory.run_id) return `Misi #${memory.run_id}`;
    if (memory.job_id) return `Misi ${memory.job_id}`;
    return "Misi";
  }
  if (memory.source === "agent") {
    return memory.run_id ? `Usulan Claudia · Misi #${memory.run_id}` : "Usulan Claudia";
  }
  return "Ditulis pemilik";
}

/** Format tanggal singkat Indonesia (mis. "12 Des 2026"). */
export function formatMemoryDate(iso: string | null | undefined): string {
  if (!iso || !Number.isFinite(Date.parse(iso))) return "—";
  return new Date(iso).toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export interface MemoryGroup {
  kind: MemoryKind;
  label: string;
  description: string;
  items: MemoryDto[];
}

export interface GroupedMemories {
  proposals: MemoryDto[];
  groups: MemoryGroup[];
  totalMatched: number;
}

function compareMemory(a: MemoryDto, b: MemoryDto): number {
  if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
  if (a.updated_at !== b.updated_at) return a.updated_at > b.updated_at ? -1 : 1;
  return b.id - a.id;
}

/** Cocokkan teks pencarian secara bebas huruf besar/kecil (semua kata harus ada di teks/sumber/jenis). */
export function matchesMemoryQuery(memory: MemoryDto, rawQuery: string): boolean {
  const tokens = rawQuery
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (!tokens.length) return true;
  const haystack = `${memory.text} ${kindLabel(memory.kind)} ${sourceLabel(memory)} ${memory.job_id ?? ""}`.toLowerCase();
  return tokens.every((token) => haystack.includes(token));
}

/**
 * Pisahkan usulan Claudia dari ingatan aktif, saring berdasarkan pencarian, urutkan (disematkan dulu,
 * lalu terbaru), dan kelompokkan ingatan aktif menurut jenisnya.
 */
export function splitAndGroupMemories(memories: readonly MemoryDto[], query = ""): GroupedMemories {
  const activeOnly = memories.filter((m) => !m.forgotten_at && matchesMemoryQuery(m, query));
  const proposals: MemoryDto[] = [];
  const buckets: Record<MemoryKind, MemoryDto[]> = {
    fakta: [],
    preferensi: [],
    keputusan: [],
    jejak: [],
  };

  for (const m of activeOnly) {
    if (m.status === "usulan") {
      proposals.push(m);
    } else {
      buckets[m.kind].push(m);
    }
  }

  proposals.sort(compareMemory);
  const groups: MemoryGroup[] = [];
  for (const kind of KIND_ORDER) {
    const items = buckets[kind];
    if (!items.length) continue;
    items.sort(compareMemory);
    groups.push({
      kind,
      label: KIND_META[kind].label,
      description: KIND_META[kind].description,
      items,
    });
  }

  return {
    proposals,
    groups,
    totalMatched: activeOnly.length,
  };
}

/** Validasi masukan draf ingatan sebelum dikirim ke daemon (validasi rahasia tetap ditegakkan di core). */
export function validateMemoryDraft(
  raw: string,
): { ok: true; text: string } | { ok: false; error: string } {
  const text = raw.replace(/\s+/g, " ").trim();
  if (text.length < MEMORY_TEXT_MIN) {
    return { ok: false, error: `Tulis minimal ${MEMORY_TEXT_MIN} karakter agar jelas diingat.` };
  }
  if (text.length > MEMORY_TEXT_MAX) {
    return { ok: false, error: `Isi ingatan terlalu panjang (maksimal ${MEMORY_TEXT_MAX} karakter).` };
  }
  return { ok: true, text };
}

/** Pesan konfirmasi untuk melupakan satu ingatan secara permanen. */
export function forgetSingleConfirm(memory: Pick<MemoryDto, "text" | "pinned">): {
  title: string;
  body: string;
  confirmLabel: string;
} {
  const snippet = memory.text.length > 90 ? `${memory.text.slice(0, 89).trimEnd()}…` : memory.text;
  return {
    title: "Lupakan ingatan ini?",
    body: memory.pinned
      ? `Isi “${snippet}” akan dihapus permanen dari Claudia dan dilepas dari berkas ingatan yang selalu dimuat. Tindakan ini tidak bisa dibatalkan.`
      : `Isi “${snippet}” akan dihapus permanen dari Claudia dan tidak bisa dikembalikan.`,
    confirmLabel: "Ya, lupakan permanen",
  };
}

export type ForgetPhraseValidation =
  | { ok: true; phrase: string }
  | { ok: false; error: string };

export function validateForgetPhrase(raw: string): ForgetPhraseValidation {
  const phrase = raw.replace(/\s+/g, " ").trim();
  if (phrase.length < FORGET_PHRASE_MIN) {
    return { ok: false, error: "Tulis minimal 2 karakter topik atau frasa yang ingin dilupakan." };
  }
  if (phrase.length > FORGET_PHRASE_MAX) {
    return { ok: false, error: `Frasa terlalu panjang (maksimal ${FORGET_PHRASE_MAX} karakter).` };
  }
  return { ok: true, phrase };
}

/** Tentukan status konfirmasi "Lupakan semua tentang…" setelah jumlah pratinjau diketahui. */
export function forgetPhraseConfirmState(
  phrase: string,
  count: number,
): { canConfirm: boolean; message: string; confirmLabel: string } {
  const clean = phrase.trim();
  if (!clean || count <= 0) {
    return {
      canConfirm: false,
      message: clean
        ? `Tidak ada ingatan aktif yang memuat semua kata “${clean}”.`
        : "Tulis topik terlebih dahulu untuk memeriksa jumlah ingatan yang cocok.",
      confirmLabel: "Lupakan",
    };
  }
  return {
    canConfirm: true,
    message: `Ditemukan ${count} ingatan aktif (di seluruh planet dan ingatan pemilik) yang memuat “${clean}”. Isinya akan dihapus permanen dan tidak bisa dikembalikan.`,
    confirmLabel: `Lupakan ${count} ingatan permanen`,
  };
}

export interface MemoryQueryParams {
  persona?: string | "owner";
  includeOwner?: boolean;
  includeForgotten?: boolean;
  kind?: MemoryKind | "";
  status?: MemoryStatus | "";
  q?: string;
  limit?: number;
}

/** Bangun path API `/memories?...` untuk proxy `/api/d/*`. */
export function buildMemoryListPath(params: MemoryQueryParams = {}): string {
  const sp = new URLSearchParams();
  if (params.persona) sp.set("persona", params.persona);
  if (params.includeOwner) sp.set("includeOwner", "1");
  if (params.includeForgotten && !params.q?.trim()) sp.set("includeForgotten", "1");
  if (params.kind) sp.set("kind", params.kind);
  if (params.status) sp.set("status", params.status);
  if (params.q?.trim()) sp.set("q", params.q.trim());
  if (params.limit) sp.set("limit", String(params.limit));
  const qs = sp.toString();
  return qs ? `/memories?${qs}` : "/memories";
}

export function scopeLabel(scope: MemoryScope): string {
  return scope === "owner" ? "Pemilik" : "Persona";
}

/** Unduh semua ingatan aktif sebagai berkas JSON lewat proxy sesi `/api/d/memories/export`. */
export async function downloadMemoryExport(): Promise<string> {
  const res = await fetch("/api/d/memories/export", { method: "GET", cache: "no-store" });
  if (res.status === 401) {
    if (typeof window !== "undefined") window.location.href = "/login";
    throw new Error("Sesi habis.");
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Gagal mengunduh ingatan (HTTP ${res.status}).`);
  }
  const blob = await res.blob();
  const disp = res.headers.get("content-disposition") ?? "";
  const match = /filename="([^"]+)"/.exec(disp);
  const filename = match?.[1] ?? `ingatan-claudia-${new Date().toISOString().slice(0, 10)}.json`;
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
  return filename;
}
