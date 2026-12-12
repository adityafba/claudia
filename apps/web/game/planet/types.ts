export interface PersonaDetail {
  id: string;
  error?: string;
  spec: null | {
    name: string;
    summary: string;
    agents: { id: string; name: string; description: string; profiles: string[] }[];
    jobs: { id: string; trigger: string }[];
  };
  files: Record<string, string | null>;
}
export interface ArchiveDoc { name: string; size: number; modified: string }
export interface SearchResult { title: string; path: string; snippet: string }
