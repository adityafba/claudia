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
  "station_pages",
  {
    title: "Halaman yang sering dibuka",
    description:
      "Daftar alamat langsung tiap stasiun (situs berlogin) persona ini, dicatat pemilik. Di stasiun sensitif klik terkunci: " +
      "buka data dengan browser_navigate ke alamat dari daftar ini, jangan menebak alamat lain.",
    inputSchema: {},
  },
  async () => {
    try {
      const r = (await call("POST", "/internal/stations/pages", { runId: RUN_ID })) as {
        stations: { label: string; server: string; sensitive: boolean; clicks: boolean; pages: { name: string; url: string }[] }[];
      };
      if (!r.stations.length) return ok("Persona ini belum punya stasiun.");
      return ok(
        r.stations
          .map((s) => {
            const state = !s.sensitive ? "klik boleh" : s.clicks ? "klik menu diizinkan untuk run ini; mengisi form tetap terkunci" : "klik terkunci, pakai alamat langsung";
            const pages = s.pages.length ? s.pages.map((p) => `  - ${p.name}: ${p.url}`).join("\n") : "  (belum ada halaman yang dicatat pemilik)";
            return `${s.label} — tool mcp__${s.server}__browser_navigate (${state})\n${pages}`;
          })
          .join("\n\n"),
      );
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

server.registerTool(
  "memory_search",
  {
    title: "Cari ingatan",
    description:
      "Cari ingatan Claudia: preferensi dan keputusan pemilik, koreksi, fakta pekerjaan, dan jejak misi sebelumnya " +
      "(persona ini + ingatan pemilik). Pakai sebelum menebak hal yang mungkin pernah dibahas.",
    inputSchema: { query: z.string().min(2).max(300), limit: z.number().int().min(1).max(30).optional() },
  },
  async ({ query, limit }) => {
    try {
      const r = (await call("POST", "/internal/memory/search", { runId: RUN_ID, query, limit })) as {
        results: { id: number; scope: string; kind: string; text: string; pinned: boolean; at: string }[];
      };
      if (!r.results.length) return ok("Tidak ada ingatan yang cocok.");
      return ok(
        r.results
          .map((m) => `#${m.id} [${m.scope === "owner" ? "pemilik" : "persona"} · ${m.kind}${m.pinned ? " · disematkan" : ""}] ${m.text}`)
          .join("\n"),
      );
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  "memory_add",
  {
    title: "Simpan ingatan",
    description:
      "Simpan SATU hal singkat yang akan berguna lagi: preferensi/koreksi pemilik, keputusan, atau fakta pekerjaan. " +
      "Cakupan 'persona' (bawaan) langsung aktif untuk persona ini. Cakupan 'pemilik' berlaku untuk semua persona dan " +
      "menjadi usulan sampai pemilik menyetujuinya. DILARANG menyimpan password, PIN, OTP, token, atau data pribadi pihak ketiga.",
    inputSchema: {
      text: z.string().min(3).max(1000),
      kind: z.enum(["fakta", "preferensi", "keputusan"]).optional(),
      scope: z.enum(["persona", "pemilik"]).optional(),
    },
  },
  async ({ text, kind, scope }) => {
    try {
      const r = (await call("POST", "/internal/memory/add", { runId: RUN_ID, text, kind, scope })) as { id: number; status: string };
      return ok(r.status === "usulan" ? `Ingatan #${r.id} dicatat sebagai usulan; pemilik akan memutuskan.` : `Ingatan #${r.id} tersimpan.`);
    } catch (e) {
      return fail(e);
    }
  },
);

/* ---------------- tabel (C5): baca dan hitung pasti, tanpa jaringan ---------------- */

type Cell = string | number | boolean | null;
const cellText = (c: Cell) => (c === null ? "" : String(c).replace(/\s+/g, " ").slice(0, 200));
const tableText = (header: string[], rows: Cell[][]) =>
  [header.join(" | "), header.map(() => "---").join(" | "), ...rows.map((r) => r.map(cellText).join(" | "))].join("\n");
const fileArg = z
  .string()
  .min(1)
  .max(300)
  .describe('Berkas .xlsx/.csv di Arsip persona ("knowledge/rekap.xlsx"), folder hasil ("hasil/x.csv"), atau Arsip Bersama ("bersama/x.xlsx")');
const sheetArg = z.union([z.string().max(100), z.number().int().min(1)]).optional().describe("Nama lembar atau nomor mulai 1; bawaan lembar pertama yang berisi");

server.registerTool(
  "table_read",
  {
    title: "Baca tabel",
    description: "Baca tabel Excel/CSV dari Arsip atau folder hasil persona ini, per halaman. Menampilkan lembar, kolom, dan baris.",
    inputSchema: { file: fileArg, sheet: sheetArg, offset: z.number().int().min(0).optional(), limit: z.number().int().min(1).max(200).optional() },
  },
  async (a) => {
    try {
      const r = (await call("POST", "/internal/table/read", { runId: RUN_ID, ...a })) as {
        sheet: string; sheets: string[]; header: string[]; total: number; offset: number; rows: Cell[][];
      };
      const end = r.offset + r.rows.length;
      return ok(
        `Lembar "${r.sheet}" (semua lembar: ${r.sheets.join(", ")}). ${r.total} baris data; menampilkan ${r.rows.length ? `${r.offset + 1}–${end}` : "0"}.\n\n${tableText(r.header, r.rows)}` +
          (end < r.total ? `\n\nMasih ada ${r.total - end} baris: panggil lagi dengan offset ${end}.` : ""),
      );
    } catch (e) {
      return fail(e);
    }
  },
);

const filterSchema = z.object({
  column: z.string(),
  op: z.enum(["=", "!=", ">", ">=", "<", "<=", "contains", "empty", "not_empty"]),
  value: z.union([z.string(), z.number()]).optional(),
});

server.registerTool(
  "table_query",
  {
    title: "Hitung tabel",
    description:
      "Hitung secara pasti atas tabel Excel/CSV: saring, kolom berbobot (mis. nilai akhir 0.3*Tugas+0.3*UTS+0.4*UAS), huruf mutu dari ambang, " +
      "kelompok + jumlah/total/rata-rata/terkecil/terbesar, urutkan. Angka format Indonesia (1.250.000; 85,5; Rp) dikenali. " +
      "Pakai ini, jangan menghitung di kepala.",
    inputSchema: {
      file: fileArg,
      sheet: sheetArg,
      filter: z.array(filterSchema).optional(),
      derive: z.array(z.object({ as: z.string(), weights: z.record(z.number()), round: z.number().int().min(0).max(6).optional() })).optional()
        .describe('Kolom baru = jumlah berbobot, mis. [{"as":"Nilai Akhir","weights":{"Tugas":0.3,"UTS":0.3,"UAS":0.4},"round":2}]'),
      bands: z.array(z.object({ column: z.string(), as: z.string(), scale: z.array(z.object({ min: z.number(), label: z.string() })) })).optional()
        .describe('Label dari ambang, mis. huruf mutu: [{"column":"Nilai Akhir","as":"Huruf","scale":[{"min":85,"label":"A"},{"min":70,"label":"B"},{"min":0,"label":"C"}]}]'),
      groupBy: z.array(z.string()).optional(),
      aggregate: z.array(z.object({ fn: z.enum(["count", "sum", "avg", "min", "max"]), column: z.string().optional(), as: z.string().optional() })).optional(),
      sort: z.array(z.object({ column: z.string(), dir: z.enum(["asc", "desc"]).optional() })).optional(),
      columns: z.array(z.string()).optional().describe("Kolom yang ditampilkan (urut)"),
      limit: z.number().int().min(1).max(1000).optional(),
      offset: z.number().int().min(0).optional(),
    },
  },
  async ({ file, sheet, ...query }) => {
    try {
      const r = (await call("POST", "/internal/table/query", { runId: RUN_ID, file, sheet, query })) as {
        sheet: string; header: string[]; rows: Cell[][]; total: number; notes: string[];
      };
      return ok(
        `Hasil dari lembar "${r.sheet}": ${r.total} baris${r.rows.length < r.total ? ` (ditampilkan ${r.rows.length})` : ""}.` +
          `${r.notes.length ? `\nCatatan: ${r.notes.join(" ")}` : ""}\n\n${tableText(r.header, r.rows)}`,
      );
    } catch (e) {
      return fail(e);
    }
  },
);

const cellSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);

server.registerTool(
  "table_write",
  {
    title: "Simpan tabel hasil",
    description:
      "Simpan tabel hasil sebagai berkas .xlsx (disarankan, bisa beberapa lembar) atau .csv (lembar pertama saja) di folder hasil/ persona ini. " +
      "Berkas muncul di layar Hasil dan dikirim ke pemilik saat misi selesai. Hanya bisa menulis di folder hasil/.",
    inputSchema: {
      name: z.string().min(1).max(120).describe('Nama berkas tanpa folder, mis. "nilai-akhir-kelas-a.xlsx"'),
      sheets: z
        .array(z.object({ name: z.string().min(1).max(60), header: z.array(z.string()).min(1), rows: z.array(z.array(cellSchema)) }))
        .min(1)
        .max(10),
    },
  },
  async ({ name, sheets }) => {
    try {
      const r = (await call("POST", "/internal/table/write", { runId: RUN_ID, name, sheets }, 60_000)) as { path: string; bytes: number };
      return ok(`Tersimpan: ${r.path} (${Math.ceil(r.bytes / 1024)} KB).`);
    } catch (e) {
      return fail(e);
    }
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
