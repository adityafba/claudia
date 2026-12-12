#!/usr/bin/env node
/**
 * Add-on "Pendapat kedua": minta model AI lain menilai sebuah keputusan.
 * Dua cara koneksi:
 *  - subscription (default): memakai CLI resmi provider yang sudah login dengan akun Pro pemilik
 *    (OpenAI → `codex exec`, Google → `gemini -p`).
 *  - api_key: memanggil API provider langsung.
 */
import { spawn } from "node:child_process";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const PROVIDER = process.env.SO_PROVIDER ?? "openai";
const AUTH = process.env.SO_AUTH ?? "subscription";
const MODEL = process.env.SO_MODEL && process.env.SO_MODEL !== "auto" ? process.env.SO_MODEL : "";
const KEY = process.env.SO_API_KEY ?? "";

function runCli(cmd: string, args: string[], input: string, timeoutMs = 240_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    const t = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new Error("Model kedua tidak menjawab dalam batas waktu."));
    }, timeoutMs);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => {
      clearTimeout(t);
      reject(new Error(`CLI ${cmd} tidak ditemukan atau gagal dijalankan (${e.message}). Pasang dan login dulu dari menu Add-on.`));
    });
    child.on("close", (code) => {
      clearTimeout(t);
      if (code === 0) resolve(out.trim());
      else reject(new Error(`CLI ${cmd} keluar dengan kode ${code}: ${err.trim().slice(-500)}`));
    });
    child.stdin.end(input);
  });
}

async function viaApi(prompt: string): Promise<string> {
  if (!KEY) throw new Error("API key belum diisi.");
  if (PROVIDER === "openai") {
    const r = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { authorization: `Bearer ${KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ model: MODEL || "gpt-4o-mini", messages: [{ role: "user", content: prompt }] }),
      signal: AbortSignal.timeout(120_000),
    });
    const d = (await r.json()) as { choices?: { message: { content: string } }[]; error?: { message: string } };
    if (!r.ok) throw new Error(d.error?.message ?? `HTTP ${r.status}`);
    return d.choices?.[0]?.message.content ?? "";
  }
  if (PROVIDER === "gemini") {
    const model = MODEL || "gemini-2.0-flash";
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(KEY)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
      signal: AbortSignal.timeout(120_000),
    });
    const d = (await r.json()) as { candidates?: { content: { parts: { text: string }[] } }[]; error?: { message: string } };
    if (!r.ok) throw new Error(d.error?.message ?? `HTTP ${r.status}`);
    return d.candidates?.[0]?.content.parts.map((p) => p.text).join("") ?? "";
  }
  throw new Error(`Provider "${PROVIDER}" belum didukung lewat API key.`);
}

export async function ask(prompt: string): Promise<string> {
  if (AUTH === "api_key") return viaApi(prompt);
  // Prompt dikirim sebagai argumen (bukan stdin) agar perilakunya sama di semua versi CLI.
  if (PROVIDER === "openai") return runCli("codex", ["exec", "--skip-git-repo-check", ...(MODEL ? ["-m", MODEL] : []), prompt], "");
  if (PROVIDER === "gemini") return runCli("gemini", [...(MODEL ? ["-m", MODEL] : []), "-p", prompt], "");
  throw new Error(`Provider "${PROVIDER}" belum didukung lewat akun langganan. Gunakan API key.`);
}

if (process.argv.includes("--test")) {
  ask("Balas hanya dengan kata: SIAP")
    .then((r) => {
      console.log(`Jawaban model kedua: ${r.slice(0, 200)}`);
      process.exit(0);
    })
    .catch((e) => {
      console.error(e.message);
      process.exit(1);
    });
} else {
  const server = new McpServer({ name: "second-opinion", version: "0.1.0" });
  server.registerTool(
    "ask_second_opinion",
    {
      title: "Pendapat kedua",
      description:
        "Minta model AI lain menilai keputusan atau rencana penting secara independen. Berikan konteks lengkap. " +
        "Hasilnya: setuju/ragu/tidak setuju + alasan + risiko yang mungkin terlewat.",
      inputSchema: {
        decision: z.string().min(5).max(4000).describe("Keputusan atau rencana yang dinilai"),
        context: z.string().max(40_000).optional().describe("Data dan pertimbangan pendukung"),
      },
    },
    async ({ decision, context }) => {
      const prompt = `Kamu adalah penilai independen. Nilai keputusan berikut secara kritis dalam Bahasa Indonesia.
Format jawaban:
VERDICT: SETUJU | RAGU | TIDAK SETUJU
ALASAN: (maks 5 poin)
RISIKO YANG MUNGKIN TERLEWAT: (maks 3 poin)

KEPUTUSAN:
${decision}

KONTEKS:
${context ?? "-"}`;
      try {
        const answer = await ask(prompt);
        return { content: [{ type: "text" as const, text: `Pendapat kedua (${PROVIDER}):\n${answer}` }] };
      } catch (e) {
        return { content: [{ type: "text" as const, text: `Gagal meminta pendapat kedua: ${(e as Error).message}` }], isError: true };
      }
    },
  );
  await server.connect(new StdioServerTransport());
}
