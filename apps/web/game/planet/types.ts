export interface PersonaDetail {
  id: string;
  error?: string;
  spec: null | {
    [key: string]: unknown;
    name: string;
    summary: string;
    agents: { id: string; name: string; description: string; profiles: string[] }[];
    jobs: { id: string; trigger: string; approval?: string; requires_profiles?: string[]; browse_clicks?: boolean }[];
    browser_profiles?: StationProfile[];
    policy?: { [key: string]: unknown; computer_use?: { enabled: boolean; apps: string[] } };
  };
  files: Record<string, string | null>;
}
/** Stasiun seperti tertulis di persona: tanda sensitif dan "Halaman yang sering dibuka". */
export interface StationProfile { id: string; label: string; sensitive: boolean; pages?: { name: string; url: string }[] }
export interface ResultFile { name: string; size: number; modified: string }
export interface ArchiveDoc { name: string; size: number; modified: string; private?: boolean }
export interface SearchResult { title: string; path: string; snippet: string }
