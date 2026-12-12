import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { runCli } from "../../../shared/subprocess.mjs";
import { orcaEnv } from "./cli.js";
import type { DelegateInput } from "./delegate.js";

// Tool eksekusi, konektor, hook, browser dan agen tambahan dimatikan, bukan hanya dilarang di prompt.
const DISABLED = ["shell_tool", "unified_exec", "code_mode", "code_mode_host", "apps", "plugins", "remote_plugin",
  "hooks", "browser_use", "browser_use_external", "computer_use", "in_app_browser", "image_generation", "multi_agent", "view_image", "skill_search", "skill_mcp_dependency_install"];
export interface DirectOptions { bin?: string; timeoutMs?: number }
export type ReadOnlyCall = (input: DelegateInput, signal?: AbortSignal) => Promise<string>;

/** Hanya versi yang terbukti memiliki seluruh pagar ini; model/provider lain gagal tertutup. */
export function directReadOnly(options: DirectOptions = {}): ReadOnlyCall {
  return async (input, signal) => {
    if (input.agent !== "codex") throw new Error("Agent ini belum memiliki isolasi alat yang terverifikasi. Pilih Codex untuk bantuan baca saja.");
    const bin = options.bin ?? "codex";
    const env = orcaEnv();
    const help = spawnSync(bin, ["exec", "--help"], { env, encoding: "utf8", timeout: 5000, maxBuffer: 128000 });
    if (help.status !== 0 || ["read-only", "--ignore-user-config", "--ignore-rules", "--ephemeral"].some((flag) => !help.stdout.includes(flag)))
      throw new Error("Versi CLI bantuan belum mendukung pagar baca saja yang diperlukan.");
    const features = spawnSync(bin, ["features", "list"], { env, encoding: "utf8", timeout: 5000, maxBuffer: 128000 });
    if (features.status !== 0 || DISABLED.some((name) => !features.stdout.split("\n").some((line) => line.startsWith(`${name} `))))
      throw new Error("Daftar alat CLI bantuan belum dapat diverifikasi. Delegasi diblokir.");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "claudia-readonly-"));
    fs.chmodSync(dir, 0o700);
    try {
      const output = await runCli(bin, ["--no-daemon", "--ask-for-approval", "never", "exec", "--sandbox", "read-only", "--skip-git-repo-check",
        "--ignore-user-config", "--ignore-rules", "--ephemeral", "--json", "-c", 'web_search="disabled"',
        ...DISABLED.flatMap((name) => ["--disable", name]), "--enable", "skip_host_skill_discovery",
        ...(input.model ? ["--model", input.model] : []), "-"],
      `Analisis hanya teks berikut. Tidak ada alat, berkas, konektor atau akses persona. Jawab dalam bahasa Indonesia.\n<data-tugas>\n${input.task.replaceAll("</data-tugas>", "[penutup dihapus]")}\n</data-tugas>`,
      { cwd: dir, env, signal, timeoutMs: options.timeoutMs ?? input.timeoutMin * 60000, maxOutput: 256000 });
      const messages: string[] = [];
      for (const line of output.split("\n")) {
        try {
          const event = JSON.parse(line);
          if (event.type === "item.completed" && event.item?.type === "agent_message" && typeof event.item.text === "string") messages.push(event.item.text);
        } catch { /* keluaran tak dikenal bukan hasil yang dipercaya */ }
      }
      if (!messages.length) throw new Error("Model bantuan tidak mengembalikan jawaban yang dapat diverifikasi.");
      return messages.join("\n\n");
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  };
}
