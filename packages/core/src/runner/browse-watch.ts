import { BROWSER_BROWSE_TOOLS, browserServerName } from "../policy.js";

/** Satu klik (atau pilihan dari daftar) selama jelajah, untuk jejak audit. */
export interface BrowseClick {
  station: string;
  tool: string;
  /** argumen tool apa adanya (dipotong): unsur yang diklik atau pilihan */
  input: string;
  /** alamat halaman sebelum klik, sejauh yang dilaporkan Playwright; null bila belum diketahui */
  from: string | null;
  /** alamat halaman sesudah klik menurut hasil tool; null bila hasilnya tidak menyebut alamat */
  to: string | null;
  error: boolean;
}

/**
 * Jejak jelajah sekali izin (ADR-16). Membaca stream-json run dan melaporkan setiap klik/pilihan di stasiun yang
 * disetujui, beserta alamat halaman sebelum dan sesudahnya. Ini catatan saja: yang boleh dan tidak boleh dipakai
 * ditentukan daftar tool di policy.ts, bukan di sini.
 */
export function createBrowseWatch(
  stations: string[],
  onClick: (c: BrowseClick) => void,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): (ev: any) => void {
  const byServer = new Map(stations.map((id) => [browserServerName(id), id]));
  const clickTools = new Set<string>(BROWSER_BROWSE_TOOLS);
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
        if (clickTools.has(call.tool)) onClick({ ...call, to, error: !!c.is_error });
      }
    }
  };
}
