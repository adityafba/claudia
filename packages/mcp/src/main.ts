#!/usr/bin/env node
/**
 * Server MCP milik Claudia. Dijalankan oleh Claude Code untuk setiap run (stdio),
 * dan meneruskan permintaan ke API lokal daemon dengan token rahasia.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { registerOrcaDelegate } from "./orca.js";

const API = process.env.CLAUDIA_API ?? "http://127.0.0.1:3738";
const TOKEN = process.env.CLAUDIA_TOKEN ?? "";
const RUN_ID = Number(process.env.CLAUDIA_RUN_ID ?? "0");
const PERSONA = process.env.CLAUDIA_PERSONA ?? "";

async function call(method: string, path: string, body?: unknown, timeoutMs = 30_000): Promise<unknown> {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    data = { error: text };
  }
  if (!res.ok) {
    const msg = (data as { error?: string })?.error ?? `HTTP ${res.status}`;
    throw new Error(msg);
  }
  return data;
}

const ok = (text: string) => ({ content: [{ type: "text" as const, text }] });
const fail = (e: unknown) => ({ content: [{ type: "text" as const, text: `Gagal: ${(e as Error).message}` }], isError: true });

const server = new McpServer({ name: "claudia", version: "0.1.0" });
registerOrcaDelegate(server, call, RUN_ID);

server.registerTool(
  "request_approval",
  {
    title: "Minta izin pemilik",
    description:
      "Minta persetujuan pemilik sebelum aksi yang mengubah sesuatu di luar komputer ini (submit, kirim, publikasi, hapus, transaksi). " +
      "Setelah berhasil, BERHENTI dan tulis ringkasan singkat; sesi dilanjutkan otomatis setelah pemilik memutuskan.",
    inputSchema: {
      action: z.string().min(3).max(200).describe("Aksi singkat, mis. 'Input nilai kelas A ke SIAKAD'"),
      summary: z.string().min(3).max(4000).describe("Penjelasan untuk pemilik: apa, ke mana, berapa banyak, risikonya"),
      preview: z.string().max(50000).optional().describe("Pratinjau data (tabel markdown/CSV/isi pesan)"),
    },
  },
  async ({ action, summary, preview }) => {
    try {
      const r = (await call("POST", "/internal/approvals", { runId: RUN_ID, action, summary, preview })) as { id: number; expiresAt: string };
      return ok(
        `Approval #${r.id} dikirim ke pemilik (berlaku sampai ${r.expiresAt}). Jangan eksekusi aksi ini sekarang. ` +
          `Selesaikan run dengan ringkasan singkat; sesi akan dilanjutkan dengan keputusan pemilik.`,
      );
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  "approval_status",
  {
    title: "Status approval",
    description: "Cek status sebuah approval (pending, approved, rejected, expired, executed, uncertain).",
    inputSchema: { id: z.number().int().positive() },
  },
  async ({ id }) => {
    try {
      const r = (await call("GET", `/internal/approvals/${id}`)) as { status: string; note?: string | null };
      return ok(`Approval #${id}: ${r.status}${r.note ? ` — catatan: ${r.note}` : ""}`);
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  "mark_executing",
  {
    title: "Tandai mulai eksekusi",
    description: "Panggil TEPAT SEBELUM mengeksekusi aksi yang sudah disetujui. Menolak bila approval belum disetujui.",
    inputSchema: { id: z.number().int().positive() },
  },
  async ({ id }) => {
    try {
      await call("POST", `/internal/approvals/${id}/executing`, { runId: RUN_ID });
      return ok(`Approval #${id} ditandai sedang dieksekusi. Lanjutkan aksi, lalu panggil mark_executed.`);
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  "mark_executed",
  {
    title: "Tandai selesai dieksekusi",
    description: "Panggil setelah aksi yang disetujui selesai dikerjakan.",
    inputSchema: { id: z.number().int().positive(), result: z.string().max(2000).optional() },
  },
  async ({ id, result }) => {
    try {
      await call("POST", `/internal/approvals/${id}/executed`, { runId: RUN_ID, result });
      return ok(`Approval #${id} selesai dieksekusi.`);
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  "notify_owner",
  {
    title: "Kirim pesan ke pemilik",
    description: "Kirim pesan singkat ke pemilik lewat kanal chat (untuk laporan, peringatan, atau butuh bantuan login).",
    inputSchema: { text: z.string().min(1).max(3500) },
  },
  async ({ text }) => {
    try {
      await call("POST", "/internal/notify", { runId: RUN_ID, text });
      return ok("Pesan terkirim ke pemilik.");
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  "search_knowledge",
  {
    title: "Cari knowledge",
    description: "Cari dokumen rujukan persona ini dan dokumen bersama milik pemilik.",
    inputSchema: { query: z.string().min(2).max(300), limit: z.number().int().min(1).max(20).optional() },
  },
  async ({ query, limit }) => {
    try {
      const r = (await call("POST", "/internal/knowledge/search", { persona: PERSONA, query, limit })) as {
        results: { title: string; path: string; snippet: string }[];
      };
      if (!r.results.length) return ok("Tidak ada dokumen yang cocok.");
      return ok(r.results.map((x, i) => `${i + 1}. ${x.title}\n   ${x.path}\n   ${x.snippet}`).join("\n\n"));
    } catch (e) {
      return fail(e);
    }
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
