import { spawn, spawnSync } from "node:child_process";
import { appRoot } from "../paths.js";

export type OrcaCall = (args: string[], input?: string) => Promise<unknown>;

/** Allowlist: jangan wariskan token Claudia, login provider, atau identitas pane dispatch. */
export function orcaEnv(source = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of ["PATH", "HOME", "USER", "LOGNAME", "TMPDIR", "LANG", "LC_ALL", "SHELL", "SystemRoot"])
    if (source[key]) env[key] = source[key];
  return env;
}

export function detectOrca(bin = "orca"): boolean {
  const r = spawnSync(bin, ["orchestration", "--help"], { env: orcaEnv(), encoding: "utf8", timeout: 5000, maxBuffer: 128 * 1024 });
  return r.status === 0 && r.stdout.includes("worker-start") && r.stdout.includes("run-create");
}

export class OrcaError extends Error {
  constructor(public code: string) {
    super(code === "invalid_argument" || code === "bot_context_required"
      ? "Sambungan ini membutuhkan konteks bot yang belum tersedia di Claudia."
      : "Mesin bantuan belum dapat melayani permintaan. Periksa diagnosis di Ruang mesin; jangan ulangi aksi kirim yang hasilnya belum pasti.");
  }
}

/** Tidak ada shell, argumen bebas, stderr mentah, atau token CLI di hasil/error. */
export function orcaClient(options: { bin?: string; cwd?: string; timeoutMs?: number } = {}): OrcaCall {
  return (args, input) => new Promise((resolve, reject) => {
    const child = spawn(options.bin ?? "orca", [...args, "--environment", "local", "--json"], {
      cwd: options.cwd ?? appRoot(), env: orcaEnv(), stdio: ["pipe", "pipe", "pipe"],
    });
    let output = "";
    let tooLarge = false;
    const timer = setTimeout(() => { child.kill("SIGTERM"); reject(new OrcaError("timeout_unknown")); }, options.timeoutMs ?? 30_000);
    child.stdout.on("data", (chunk: Buffer) => {
      if (output.length + chunk.length > 1024 * 1024) { tooLarge = true; child.kill("SIGTERM"); }
      else output += chunk.toString();
    });
    child.stderr.resume();
    child.stdin.on("error", () => undefined);
    child.on("error", () => { clearTimeout(timer); reject(new OrcaError("unavailable")); });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (tooLarge) return reject(new OrcaError("output_limit"));
      try {
        const body = JSON.parse(output);
        if (code !== 0 || body.ok !== true) return reject(new OrcaError(typeof body.error?.code === "string" ? body.error.code : "failed"));
        resolve(body.result);
      } catch { reject(new OrcaError("invalid_json")); }
    });
    child.stdin.end(input);
  });
}

export interface OrcaBot { id: string; name: string; purpose: string }
export async function listOrcaBots(call: OrcaCall): Promise<OrcaBot[]> {
  const data = await call(["bot", "list"]) as { bots?: unknown[] };
  if (!Array.isArray(data.bots)) throw new OrcaError("invalid_json");
  return data.bots.flatMap((raw) => {
    const bot = raw as Record<string, unknown>;
    if (typeof bot.id !== "string" || typeof bot.name !== "string") return [];
    return [{ id: bot.id, name: bot.name, purpose: typeof bot.purpose === "string" ? bot.purpose : "" }];
  });
}
