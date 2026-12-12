import type { ClassColorKey } from "../types";

export interface ArchiveShelf {
  id: string;
  name: string;
  isShared: boolean;
  colorKey: ClassColorKey | null;
}

export interface ArchiveDocDto {
  name: string;
  size: number;
  modified: string;
}

export interface ArchiveSearchHitDto {
  title: string;
  path: string;
  snippet: string;
}

export interface ArchiveSearchResponseDto {
  results: ArchiveSearchHitDto[];
}

export interface SnippetSegment {
  text: string;
  highlight: boolean;
}
