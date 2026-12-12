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

export interface RolePackInfo {
  id: string;
  name: string;
  description: string;
  stages: RoleStage[];
  /** Gagasan otomasi dari `GET /api/rolepacks` untuk ditampilkan sebagai "Keahlian awal". */
  automationIdeas?: string[];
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
  stages: RoleStage[];
}

export interface InterviewTurnResult {
  reply: string;
  stage: number;
  finished: boolean;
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
