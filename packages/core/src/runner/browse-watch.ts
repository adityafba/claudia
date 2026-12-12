import { BROWSER_BROWSE_TOOLS, BROWSE_NAV_KEYS, browserServerName } from "../policy.js";

/** Satu klik (atau pilih/tekan tombol) selama jelajah, untuk jejak audit. */
export interface BrowseClick {
  station: string;
  tool: string;
  /** argumen tool apa adanya (dipotong): unsur yang diklik, pilihan, atau tombol */
  input: string;
  /** alamat halaman sebelum klik, sejauh yang dilaporkan Playwright; null bila belum diketahui */
  from: string | null;
  /** alamat halaman sesudah klik menurut hasil tool; null bila hasilnya tidak menyebut alamat */
  to: string | null;
  error: boolean;
}

/**
 * Pengawas jelajah sekali izin (ADR-16), lapis di sisi Claudia. Membaca stream-json run dan:
 * 1. mencatat setiap klik/pilih/tekan tombol di stasiun yang disetujui, beserta alamat halaman sebelum dan sesudahnya;
 * 2. melaporkan pelanggaran bila `browser_press_key` dipakai untuk tombol di luar BROWSE_NAV_KEYS. Daftar tool tidak
 *    bisa menyaring argumen, jadi mengetik huruf satu per satu hanya bisa dihentikan dari sini.
 * Ini pemeriksaan SESUDAH kejadian: tombol pertama sudah terkirim saat pelanggaran terlihat. Yang dijamin hanya run
 * berhenti dan kejadiannya tercatat.
 */
export function createBrowseWatch(
  stations: string[],
  on: { click(c: BrowseClick): void; violation(reason: string): void },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): (ev: any) => void {
  const byServer = new Map(stations.map((id) => [browserServerName(id), id]));
  const clickTools = new Set<string>(BROWSER_BROWSE_TOOLS);
  const navKeys = new Set<string>(BROWSE_NAV_KEYS);
  const lastUrl = new Map<string, string>();
  const calls = new Map<string, { station: string; tool: string; input: string; from: string | null }>();

  return (ev) => {
    if (!ev || typeof ev !== "object") return;
    const content = Array.isArray(ev.message?.content) ? ev.message.content : [];
    if (ev.type === "assistant") {
      for (const c of content) {
        if (c?.type !== "tool_use" || typeof c.name !== "string") continue;
        const m = /^mcp__(playwright-[a-z0-9-]+)__(browser_[a-z_]+)$/.exec(c.name);
        const station = m && byServer.get(m[1]!);
        if (!m || !station) continue;
        const tool = m[2]!;
        const input = (c.input ?? {}) as Record<string, unknown>;
        if (tool === "browser_press_key" && !navKeys.has(String(input.key ?? ""))) {
          on.violation(`menekan tombol "${String(input.key ?? "").slice(0, 40)}"`);
        }
        if (typeof c.id === "string") {
          calls.set(c.id, { station, tool, input: JSON.stringify(input).slice(0, 300), from: lastUrl.get(station) ?? null });
        }
        if (tool === "browser_navigate" && typeof input.url === "string") lastUrl.set(station, input.url);
      }
    } else if (ev.type === "user") {
      for (const c of content) {
        if (c?.type !== "tool_result" || typeof c.tool_use_id !== "string") continue;
        const call = calls.get(c.tool_use_id);
        if (!call) continue;
        calls.delete(c.tool_use_id);
        const text = typeof c.content === "string" ? c.content : JSON.stringify(c.content ?? "");
        // Playwright MCP menulis "Page URL: <alamat>" di hasil tool yang mengubah halaman.
        const to = /Page URL:\s*([^\s"\\]+)/.exec(text)?.[1] ?? null;
        if (to) lastUrl.set(call.station, to);
        if (clickTools.has(call.tool)) on.click({ ...call, to, error: !!c.is_error });
      }
    }
  };
}
