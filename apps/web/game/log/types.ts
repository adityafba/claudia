export type StepKind = "teks" | "tool" | "hasil" | "error" | "sistem" | string;

export interface RunListItemDto {
  id: number;
  title?: string;
  persona_id: string;
  job_id: string | null;
  source: string;
  prompt: string;
  status: string;
  status_label?: string;
  phase: string;
  attempt: number;
  max_retries: number;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  tokens_in: number;
  tokens_out: number;
  result_text?: string | null;
  error: string | null;
  parent_run_id?: number | null;
}

export interface RunStepDto {
  kind: StepKind;
  text: string;
}

export interface RunApprovalDto {
  id: number;
  run_id?: number;
  persona_id?: string;
  action: string;
  summary?: string;
  status: string;
  expires_at?: string;
  decided_at?: string | null;
  decided_by?: string | null;
  note?: string | null;
}

export interface RunDetailResponseDto {
  run: RunListItemDto;
  steps: RunStepDto[];
  approvals: RunApprovalDto[];
}

export type StatusTone = "ok" | "warn" | "bad" | "info" | "attention" | "muted";

export type ScrubberWindowHours = 1 | 6 | 24;

export interface ScrubberWindow {
  startMs: number;
  endMs: number;
  since: string;
  until: string;
}

export interface HourActivityBucket {
  index: number;
  startMs: number;
  endMs: number;
  total: number;
  failed: number;
  attention: number;
}
