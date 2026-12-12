import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

export type DaemonCall = (method: string, path: string, body?: unknown, timeoutMs?: number) => Promise<unknown>;
export function registerOrcaDelegate(server: McpServer, call: DaemonCall, runId: number) {
  server.registerTool("orca_delegate", {
    title: "Minta bantuan kru AI",
    description: "Delegasikan analisis teks, draf, pendapat kedua, atau review mandiri READ-ONLY. Saat ini hanya Codex terisolasi, tanpa alat, berkas, konektor, atau browsing. Agent lain ditolak sampai pagarnya terverifikasi. Jangan sertakan rahasia. Daemon menunggu hasil; pemakaian mengikuti batas harian persona dan akun mesin bantuan.",
    inputSchema: {
      agent: z.enum(["codex", "gemini", "antigravity", "opencode", "opencode2"]),
      model: z.string().max(160).optional(), task: z.string().min(5).max(12000), timeoutMin: z.number().int().min(1).max(30).default(5),
    },
  }, async (input) => {
    try {
      const result = await call("POST", "/internal/orca/delegate", { runId, ...input }, (input.timeoutMin + 1) * 60000);
      return { content: [{ type: "text" as const, text: JSON.stringify(result) }], isError: (result as { status?: string })?.status !== "succeeded" };
    } catch (e) {
      const message = (e as Error).message;
      const known = /^(Batas bantuan|Tim bantuan|Delegasi|Uji coba|Tugas mengandung|Agent ini|Isi agent)/.test(message);
      return { content: [{ type: "text" as const, text: known ? message : "Bantuan belum dapat dipastikan. Jangan meluncurkan ulang otomatis; lihat log misi." }], isError: true };
    }
  });
}
