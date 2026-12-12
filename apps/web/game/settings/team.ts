export interface TeamSettings { enabled: boolean; manageRuntime: boolean; dailyCap: number; personaCaps: Record<string, number> }
export interface TeamStatus {
  installed: boolean; settings: TeamSettings;
  runtime: { running: boolean; owned: boolean; message: string; version?: string };
  bots: { id: string; name: string; purpose: string }[]; links: Record<string, string>; botError: string | null;
  connectorPersonaIds?: string[];
}
export function teamCapError(value: string): string | null {
  return /^\d+$/.test(value) && Number(value) <= 100 ? null : "Isi angka bulat 0–100. Angka 0 menghentikan permintaan bantuan baru.";
}
export function teamStatusText(data: TeamStatus): string {
  if (!data.installed) return "Mesin bantuan belum tersedia. Misi Claudia tetap berjalan seperti biasa.";
  if (!data.settings.enabled) return "Tim bantuan belum diaktifkan.";
  return data.runtime.message;
}
