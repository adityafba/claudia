/**
 * Tipe data untuk alur pembuatan karakter (L5: `/persona-baru`).
 * Selaras dengan kontrak API daemon di `docs/02-api.md` (bagian Interview).
 */

export interface RoleStage {
  n: number;
  title: string;
  goal: string;
  questions?: string[];
}

export type SlotStatus = "terisi" | "kurang" | "lewati";

export interface StageSlot {
  id: string;
  question_hint: string;
  required: boolean;
  status: SlotStatus;
}

/** Babak efektif dari daemon: slot (pack + peran terpilih) dan kelengkapan 0–100. */
export interface StageView extends RoleStage {
  slots: StageSlot[];
  coverage: number;
}

export interface RoleChoice {
  id: string;
  title: string;
  summary: string;
  missions: string[];
  approvals: string[];
  pack?: string | null;
  limits?: string[];
}

export interface InterviewStateView {
  deep: boolean;
  update: boolean;
  stages: StageView[];
  roles: { status: "belum" | "menunggu" | "dipilih"; proposed: RoleChoice[]; chosen: RoleChoice[] };
  asking: string | null;
  canEditLast: boolean;
  attachments: { name: string; bytes: number; at: string }[];
}

export interface RolePackInfo {
  id: string;
  name: string;
  description: string;
  stages: RoleStage[];
  /** Gagasan otomasi dari `GET /api/rolepacks` untuk ditampilkan sebagai "Keahlian awal". */
  automationIdeas?: string[];
  /** Templat peran Claudia dari pack (J2). */
  roles?: { id: string; title: string; summary: string; missions: string[] }[];
}

export interface PersonaSummaryDto {
  id: string;
  name: string;
  rolePack?: string;
  ok: boolean;
}

export interface InterviewRowDto {
  id: string;
  persona_id: string;
  role_pack: string;
  stage: number;
  session_id: string | null;
  status: "active" | "paused" | "generating" | "done" | "failed";
  summaries_json?: string;
  created_at: string;
  updated_at: string;
}

export interface InterviewMessageDto {
  role: "user" | "assistant" | string;
  content: string;
  stage: number;
  created_at?: string;
}

export interface InterviewDetailDto {
  interview: InterviewRowDto;
  summaries: Record<string, string>;
  messages: InterviewMessageDto[];
  stages: RoleStage[] | StageView[];
  /** Ada untuk daemon J2; wawancara lama tetap tampil tanpa slot. */
  state?: InterviewStateView;
}

export interface InterviewTurnResult {
  reply: string;
  stage: number;
  finished: boolean;
  state?: InterviewStateView;
}

export interface ProposedMission {
  id: string;
  title: string;
  enabled: boolean;
  schedule: string | null;
}

export interface GenerateResult {
  personaId: string;
  jobs: ProposedMission[];
  dryRunIds: number[];
  quality?: { weak: { id: string; issues: string[] }[]; fixed: string[]; remaining: { id: string; issues: string[] }[]; dropped: string[] };
}

export interface PersonaDetailDto {
  id: string;
  spec: {
    id: string;
    name: string;
    role_pack: string;
    jobs: {
      id: string;
      title: string;
      enabled: boolean;
      schedule?: string | null;
    }[];
  } | null;
  error: string | null;
}

export type CreateStep = "class" | "name" | "dialogue" | "birth";

/** Pesan di layar chat; `pending` = jawaban Claudia yang sedang mengalir. */
export interface ChatMessage {
  key: string;
  role: "user" | "assistant";
  content: string;
  stage: number;
  pending?: boolean;
}

/* ---------- Langkah terakhir: hasil pertama dari berkas (Fase Q) ---------- */

export type StationStatus = "unknown" | "active" | "expired" | "error";

export interface FirstMissionInfoDto {
  mission: { id: string; title: string; output: string | null } | null;
  samples: { id: string; label: string; description: string }[];
  stations: { id: string; label: string; status: StationStatus }[];
}

export interface FirstMissionStartDto {
  runId: number;
  file: string;
  mission: { id: string; title: string } | null;
  summary: string;
  outputs: string[];
  profile: { rows: number; sheet: string; columns: number; issues: number };
}

export interface TrialRunDto {
  run: { id: number; status: string; result_text: string | null; error: string | null };
  outputs: string[];
}
