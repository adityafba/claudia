/**
 * Fungsi murni untuk layar chat wawancara (J2): pesan, kelengkapan, slot yang kurang, kartu ringkasan, peran.
 * Tanpa React/DOM supaya mudah diuji.
 */
import type { ChatMessage, InterviewDetailDto, RoleChoice, RolePackInfo, StageSlot, StageView } from "./types";

/** Kartu "Biarkan Claudia mengarahkan": wawancara tanpa role pack, peran dipilih setelah babak pembuka. */
export const GUIDED_PACK_ID = "__arahkan";

/** Pack semu untuk kartu "Biarkan Claudia mengarahkan" (babak dari pack umum). Null bila pack umum tidak ada. */
export function guidedPack(packs: readonly RolePackInfo[]): RolePackInfo | null {
  const base = packs.find((p) => p.id === "umum");
  if (!base) return null;
  const roleTitles = packs.flatMap((p) => p.roles ?? []).map((r) => r.title);
  return {
    id: GUIDED_PACK_ID,
    name: "Belum tahu? Biarkan Claudia mengarahkan",
    description: "Ceritakan pekerjaanmu dulu. Setelah bab pertama, Claudia mengusulkan mau dijadikan apa — kamu yang memilih.",
    stages: base.stages,
    automationIdeas: roleTitles.slice(0, 4).map((t) => `Bisa jadi ${t.toLowerCase()}`),
  };
}

/** Pesan pembuka otomatis yang dikirim UI; tidak ditampilkan sebagai gelembung pemilik. */
export const OPENING_TEXT = "Halo, mari mulai.";

export function toChatMessages(detail: Pick<InterviewDetailDto, "messages">): ChatMessage[] {
  return detail.messages
    .map((m, i) => ({
      key: `m${i}`,
      role: m.role === "user" ? ("user" as const) : ("assistant" as const),
      content: m.content,
      stage: m.stage,
    }))
    .filter((m, i) => !(i === 0 && m.role === "user" && m.content.trim() === OPENING_TEXT));
}

/** Babak dengan slot; wawancara lama (tanpa `state`) mendapat daftar slot kosong. */
export function stageViews(detail: Pick<InterviewDetailDto, "stages" | "state">): StageView[] {
  if (detail.state?.stages?.length) return detail.state.stages;
  return detail.stages.map((s) => ({
    ...s,
    slots: "slots" in s && Array.isArray(s.slots) ? (s.slots as StageSlot[]) : [],
    coverage: "coverage" in s && typeof s.coverage === "number" ? s.coverage : 0,
  }));
}

/** Babak aktif untuk ditampilkan; setelah babak terakhir memakai babak terakhir. */
export function activeStage(stages: readonly StageView[], current: number): StageView | null {
  if (stages.length === 0) return null;
  return stages.find((s) => s.n === current) ?? stages[stages.length - 1]!;
}

/** "Yang masih perlu kuketahui": slot berstatus kurang, yang wajib lebih dulu. */
export function missingSlots(stage: StageView | null, limit = 5): StageSlot[] {
  if (!stage) return [];
  return stage.slots
    .filter((s) => s.status === "kurang")
    .sort((a, b) => Number(b.required) - Number(a.required))
    .slice(0, limit);
}

/** Bagian kecil teks untuk daftar: pertanyaan panduan tanpa tanda tanya di akhir. */
export function slotLabel(slot: Pick<StageSlot, "question_hint">): string {
  return slot.question_hint.replace(/\?+\s*$/, "").trim();
}

/** Geometri cincin kelengkapan (SVG stroke-dasharray). */
export function ringGeometry(percent: number, radius: number): { circumference: number; offset: number; value: number } {
  const value = Math.max(0, Math.min(100, Math.round(Number.isFinite(percent) ? percent : 0)));
  const circumference = 2 * Math.PI * radius;
  return { circumference, offset: circumference * (1 - value / 100), value };
}

/** Rata-rata kelengkapan semua babak (untuk ringkasan kecil di kepala chat). */
export function overallCoverage(stages: readonly StageView[]): number {
  if (stages.length === 0) return 0;
  return Math.round(stages.reduce((sum, s) => sum + s.coverage, 0) / stages.length);
}

/**
 * Di mana kartu ringkasan bab muncul di dalam chat: setelah pesan terakhir bab itu.
 * Mengembalikan peta indeks pesan → nomor bab (hanya bab yang punya ringkasan).
 */
export function summaryAnchors(messages: readonly ChatMessage[], summaries: Readonly<Record<string, string>>): Map<number, number[]> {
  const lastIndex = new Map<number, number>();
  messages.forEach((m, i) => lastIndex.set(m.stage, i));
  const out = new Map<number, number[]>();
  for (const [key, text] of Object.entries(summaries)) {
    const n = Number(key);
    if (!Number.isFinite(n) || !text?.trim()) continue;
    const idx = lastIndex.get(n) ?? messages.length - 1;
    out.set(idx, [...(out.get(idx) ?? []), n].sort((a, b) => a - b));
  }
  return out;
}

/** Pesan pemilik setelah memilih peran (tampil di chat dan memberi tahu pewawancara). */
export function rolesChoiceMessage(roles: readonly Pick<RoleChoice, "title">[]): string {
  const names = roles.map((r) => r.title.trim()).filter(Boolean);
  return names.length ? `Saya pilih peran: ${names.join(" + ")}.` : "";
}

export function toggleId(selected: readonly string[], id: string): string[] {
  return selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id];
}

/** Ubah teks misi (satu per baris) menjadi daftar bersih, maksimal 6. */
export function linesToList(text: string, max = 6): string[] {
  return text
    .split("\n")
    .map((l) => l.replace(/^[-•*\d.)\s]+/, "").trim())
    .filter(Boolean)
    .slice(0, max);
}

/** Peran buatan pemilik dari kartu "Peran lain". Null bila judul kosong. */
export function customRole(title: string, missionsText: string): RoleChoice | null {
  const t = title.trim();
  if (!t) return null;
  const id =
    t
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "peran-lain";
  return { id, title: t, summary: "", missions: linesToList(missionsText), approvals: [], pack: null };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const ATTACH_ACCEPT = ".txt,.md,.csv,.tsv,.json,.pdf,.png,.jpg,.jpeg,.webp,.gif,.xls,.xlsx,.doc,.docx";
export const ATTACH_MAX_BYTES = 10 * 1024 * 1024;
