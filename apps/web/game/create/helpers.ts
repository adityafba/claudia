/**
 * Fungsi murni untuk alur pembuatan karakter (L5: `/persona-baru`).
 * Tanpa React, tanpa DOM, tanpa efek samping — mudah diuji lewat Vitest.
 */
import { CLASS_COLORS, resolveColorKey } from "../layout";
import type { CreateStep, InterviewDetailDto, ProposedMission, RolePackInfo, RoleStage } from "./types";

/** Muat ulang sebelum generasi tetap meminta pemilik memeriksa ringkasan bab terakhir. */
export function restoreInterviewProgress(detail: InterviewDetailDto): { step: CreateStep; pendingReviewStage: number | null; confirmedStages: Set<number> } {
  const { interview, stages, summaries } = detail;
  const lastStage = stages.length ? Math.max(...stages.map((s) => s.n)) : null;
  const pendingReviewStage = interview.status !== "done" && lastStage !== null && interview.stage > lastStage && summaries[String(lastStage)]?.trim() ? lastStage : null;
  const confirmedStages = new Set(stages.filter((s) => s.n < interview.stage && s.n !== pendingReviewStage && summaries[String(s.n)]?.trim()).map((s) => s.n));
  return { step: interview.status === "done" ? "birth" : "dialogue", pendingReviewStage, confirmedStages };
}

/** Format id persona yang diterima daemon (`apps/daemon/src/server.ts`). */
export const PERSONA_ID_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
export const MAX_PERSONA_ID_LENGTH = 63;

/**
 * Turunkan slug id persona dari nama peran:
 * huruf kecil, normalisasi diakritik, hanya `a-z`, `0-9`, `-`, tanpa tanda hubung di ujung.
 */
export function slugFromName(name: string): string {
  const cleaned = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (cleaned.length <= MAX_PERSONA_ID_LENGTH) return cleaned;
  return cleaned.slice(0, MAX_PERSONA_ID_LENGTH).replace(/-+$/g, "");
}

export interface PersonaValidation {
  name: string;
  id: string;
  valid: boolean;
  error: string | null;
}

/**
 * Validasi nama peran dan id persona sebelum memanggil `POST /interviews`.
 * Mengembalikan pesan galat dalam Bahasa Indonesia bila kosong, tidak valid, atau sudah terpakai.
 */
export function validatePersonaInput(
  rawName: string,
  customId?: string | null,
  existingIds: readonly string[] = [],
): PersonaValidation {
  const name = rawName.trim();
  const hasCustom = typeof customId === "string" && customId.trim().length > 0;
  const id = hasCustom ? customId.trim() : slugFromName(name);

  if (!name) {
    return { name, id, valid: false, error: "Nama peran belum diisi." };
  }
  if (!id || !PERSONA_ID_RE.test(id)) {
    return {
      name,
      id,
      valid: false,
      error: "ID planet hanya boleh huruf kecil, angka, dan tanda hubung (-), serta diawali huruf atau angka.",
    };
  }
  if (existingIds.includes(id)) {
    return {
      name,
      id,
      valid: false,
      error: `ID "${id}" sudah dipakai planet lain. Pilih nama atau ID lain.`,
    };
  }
  return { name, id, valid: true, error: null };
}

/** Nama variabel CSS warna kelas (`--color-class-<id>`) dari `styles/tokens.css`. */
export function resolveClassColorVar(rolePackId: string): string {
  const key = resolveColorKey(rolePackId);
  return `var(--color-class-${key})`;
}

/** Nilai hex warna kelas dari token desain. */
export function resolveClassHex(rolePackId: string): string {
  return CLASS_COLORS[resolveColorKey(rolePackId)];
}

/** Ambil maksimal `limit` (default 3) "Keahlian awal" dari `automationIdeas` API. */
export function getAutomationIdeas(pack: Pick<RolePackInfo, "automationIdeas">, limit = 3): string[] {
  if (!Array.isArray(pack.automationIdeas) || limit <= 0) return [];
  return pack.automationIdeas
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .slice(0, limit);
}

export type ChapterStatus = "done" | "current" | "upcoming";

export interface ChapterState {
  n: number;
  label: string;
  title: string;
  goal: string;
  status: ChapterStatus;
  summary: string | null;
}

/**
 * Petakan daftar `stages` dari role pack ke status tampilan "Bab 1–5".
 * Bab dianggap selesai bila `stage.n < currentStage` atau sudah punya ringkasan non-kosong dan bukan bab aktif.
 */
export function mapChapters(
  stages: readonly RoleStage[],
  currentStage: number,
  summaries: Readonly<Record<string, string>>,
): ChapterState[] {
  const sorted = [...stages].sort((a, b) => a.n - b.n);
  return sorted.map((stage) => {
    const rawSummary = summaries[String(stage.n)];
    const summary = typeof rawSummary === "string" && rawSummary.trim().length > 0 ? rawSummary.trim() : null;
    let status: ChapterStatus;
    if (stage.n < currentStage) {
      status = "done";
    } else if (stage.n === currentStage) {
      status = "current";
    } else {
      status = "upcoming";
    }
    return {
      n: stage.n,
      label: `Bab ${stage.n}`,
      title: stage.title,
      goal: stage.goal,
      status,
      summary,
    };
  });
}

/** Jumlah bab yang sudah selesai — dipakai untuk menggambar satu cincin planet per bab selesai. */
export function countCompletedChapters(
  stages: readonly RoleStage[],
  currentStage: number,
  summaries: Readonly<Record<string, string>>,
): number {
  const chapters = mapChapters(stages, currentStage, summaries);
  return chapters.filter((c) => c.status === "done" || c.summary !== null).length;
}

/** Apakah semua bab dalam role pack sudah terlewati (`currentStage > lastStage`). */
export function isInterviewFinished(stages: readonly RoleStage[], currentStage: number): boolean {
  if (stages.length === 0) return false;
  const maxStage = Math.max(...stages.map((s) => s.n));
  return currentStage > maxStage;
}

/**
 * Temukan nomor bab yang baru saja selesai setelah giliran pesan, agar kartu ringkasan
 * "Benar begini?" ditampilkan sebelum melanjutkan.
 */
export function findNewlyCompletedStage(
  prevStage: number,
  nextStage: number,
  summaries: Readonly<Record<string, string>>,
  confirmedStages: ReadonlySet<number>,
): number | null {
  if (nextStage <= prevStage) return null;
  for (let n = prevStage; n < nextStage; n++) {
    const text = summaries[String(n)];
    if (typeof text === "string" && text.trim().length > 0 && !confirmedStages.has(n)) {
      return n;
    }
  }
  return null;
}

/**
 * Pecah teks menjadi potongan bertahap (unit kode Unicode agar emoji/karakter gabungan aman).
 * Dipakai oleh kotak dialog gaya visual novel.
 */
export function chunkProgressiveText(text: string, stepChars = 3): string[] {
  if (!text) return [];
  const chars = Array.from(text);
  const step = Number.isFinite(stepChars) && stepChars >= 1 ? Math.floor(stepChars) : chars.length;
  if (step >= chars.length) return [text];

  const chunks: string[] = [];
  for (let i = 0; i < chars.length; i += step) {
    chunks.push(chars.slice(i, i + step).join(""));
  }
  return chunks;
}

/** Gabungkan `visibleChunks` potongan pertama menjadi teks yang ditampilkan saat ini. */
export function sliceProgressiveChunks(chunks: readonly string[], visibleChunks: number): string {
  if (chunks.length === 0 || visibleChunks <= 0) return "";
  if (visibleChunks >= chunks.length) return chunks.join("");
  return chunks.slice(0, visibleChunks).join("");
}

/** Apakah seluruh potongan teks sudah tampil penuh. */
export function isRevealComplete(chunks: readonly string[], visibleChunks: number): boolean {
  return chunks.length === 0 || visibleChunks >= chunks.length;
}

/** Daftar id misi yang aktif sesuai peta sakelar pengguna. */
export function buildEnabledJobIds(
  jobs: readonly ProposedMission[],
  toggles: Readonly<Record<string, boolean>>,
): string[] {
  return jobs
    .filter((job) => (job.id in toggles ? Boolean(toggles[job.id]) : job.enabled))
    .map((job) => job.id);
}

/** Daftar perubahan sakelar misi dibandingkan keadaan awal dari generator. */
export function diffMissionToggles(
  jobs: readonly ProposedMission[],
  toggles: Readonly<Record<string, boolean>>,
): { id: string; enabled: boolean }[] {
  const changes: { id: string; enabled: boolean }[] = [];
  for (const job of jobs) {
    const desired = job.id in toggles ? Boolean(toggles[job.id]) : job.enabled;
    if (desired !== job.enabled) {
      changes.push({ id: job.id, enabled: desired });
    }
  }
  return changes;
}

/** Format nama tampilan dari id persona saat nama asli belum tersimpan di sesi lokal. */
export function fallbackNameFromId(personaId: string): string {
  return personaId
    .split("-")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}
