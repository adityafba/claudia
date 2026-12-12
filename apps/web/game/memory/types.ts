export type MemoryKind = "fakta" | "preferensi" | "keputusan" | "jejak";
export type EditableMemoryKind = Exclude<MemoryKind, "jejak">;
export type MemoryScope = "owner" | "persona";
export type MemoryStatus = "aktif" | "usulan";
export type MemorySource = "pemilik" | "agent" | "run" | "chat" | "interview";

export interface MemoryDto {
  id: number;
  scope: MemoryScope;
  persona_id: string | null;
  kind: MemoryKind;
  text: string;
  source: MemorySource;
  status: MemoryStatus;
  pinned: boolean;
  job_id: string | null;
  run_id: number | null;
  created_at: string;
  updated_at: string;
  forgotten_at: string | null;
}

export interface MemoryStatsDto {
  total: number;
  owner: number;
  persona: number;
  pinned: number;
  usulan: number;
  jejak: number;
  forgotten: number;
  chars: number;
}

export interface ForgetPreviewDto {
  count: number;
  preview: MemoryDto[];
}
