export interface PersonaDetail {
  id: string;
  error?: string;
  spec: null | {
    [key: string]: unknown;
    name: string;
    summary: string;
    agents: { id: string; name: string; description: string; profiles: string[] }[];
    jobs: { id: string; trigger: string }[];
    policy?: { [key: string]: unknown; computer_use?: { enabled: boolean; apps: string[] } };
  };
  files: Record<string, string | null>;
}
export interface ArchiveDoc { name: string; size: number; modified: string; private?: boolean }
export interface SearchResult { title: string; path: string; snippet: string }
