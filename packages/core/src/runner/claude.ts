import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

export interface ClaudeInvocation {
  bin: string;
  cwd: string;
  prompt: string;
  allowedTools: string[];
  disallowedTools: string[];
  appendSystemPrompt?: string;
  mcpConfigPath?: string;
  resumeSessionId?: string | null;
  model?: string;
  timeoutSec: number;
  logPath: string;
  env?: Record<string, string>;
  /** dipanggil sekali begitu proses dibuat (untuk menyimpan pid) */
  onSpawn?: (pid: number) => void;
  /** dipanggil untuk setiap pesan stream-json (opsional, untuk progres) */
  onEvent?: (ev: StreamEvent) => void;
  signal?: AbortSignal;
}

export interface StreamEvent {
  type: string;
  subtype?: string;
  session_id?: string;
  [k: string]: unknown;
}

export type Outcome =
  | "success"
  | "error"
  | "timeout"
  | "rate_limited"
  | "auth_required"
  | "spawn_failed"
  | "aborted";

export interface ClaudeResult {
  outcome: Outcome;
  sessionId: string | null;
  resultText: string;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  exitCode: number | null;
  error?: string;
  durationMs: number;
}

export function buildArgs(inv: ClaudeInvocation): string[] {
  const args = ["-p", inv.prompt, "--output-format", "stream-json", "--verbose"];
  if (inv.resumeSessionId) args.push("--resume", inv.resumeSessionId);
  if (inv.allowedTools.length) args.push("--allowedTools", inv.allowedTools.join(","));
  if (inv.disallowedTools.length) args.push("--disallowedTools", inv.disallowedTools.join(","));
  if (inv.appendSystemPrompt) args.push("--append-system-prompt", inv.appendSystemPrompt);
  // --strict-mcp-config: abaikan .mcp.json proyek; pakai konfigurasi per-run buatan Claudia saja.
  if (inv.mcpConfigPath) args.push("--mcp-config", inv.mcpConfigPath, "--strict-mcp-config");
  if (inv.model) args.push("--model", inv.model);
  return args;
}

const RATE_LIMIT_RE = /(rate.?limit|usage limit|limit reached|too many requests|quota|overloaded|\b429\b|\b529\b)/i;
const AUTH_RE = /(invalid api key|not logged in|please run \/login|authentication|unauthori[sz]ed|\b401\b|oauth token)/i;

export function classifyFailure(text: string): Outcome {
  if (AUTH_RE.test(text)) return "auth_required";
  if (RATE_LIMIT_RE.test(text)) return "rate_limited";
  return "error";
}

/**
 * Jalankan Claude Code dalam mode headless dan kumpulkan hasilnya.
 * Tidak pernah melempar exception untuk kegagalan proses; semua dikembalikan sebagai Outcome.
 */
export function runClaude(inv: ClaudeInvocation): Promise<ClaudeResult> {
  const started = Date.now();
  fs.mkdirSync(path.dirname(inv.logPath), { recursive: true });
  const log = fs.createWriteStream(inv.logPath, { flags: "a" });
  const writeLog = (obj: unknown) => log.write(JSON.stringify(obj) + "\n");
  writeLog({ claudia: "start", at: new Date().toISOString(), cwd: inv.cwd, args: redactArgs(buildArgs(inv)) });

  return new Promise<ClaudeResult>((resolve) => {
    let child: ChildProcess;
    let sessionId: string | null = inv.resumeSessionId ?? null;
    let resultText = "";
    let lastAssistantText = "";
    let tokensIn = 0;
    let tokensOut = 0;
    let costUsd = 0;
    let resultIsError: boolean | null = null;
    let stderr = "";
    let timedOut = false;
    let aborted = false;
    let settled = false;
    let timer: NodeJS.Timeout | undefined;

    const finish = (r: Omit<ClaudeResult, "durationMs">) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      const out = { ...r, durationMs: Date.now() - started };
      writeLog({ claudia: "end", at: new Date().toISOString(), outcome: out.outcome, exitCode: out.exitCode, error: out.error });
      log.end(() => resolve(out));
    };

    try {
      child = spawn(inv.bin, buildArgs(inv), {
        cwd: inv.cwd,
        env: { ...process.env, ...inv.env },
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (e) {
      finish(failed("spawn_failed", `Gagal menjalankan "${inv.bin}": ${(e as Error).message}`));
      return;
    }

    const kill = () => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      child.kill("SIGTERM");
      setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      }, 10_000).unref();
    };

    timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, inv.timeoutSec * 1000);

    inv.signal?.addEventListener("abort", () => {
      aborted = true;
      kill();
    });

    child.once("spawn", () => {
      if (child.pid) inv.onSpawn?.(child.pid);
    });

    child.once("error", (e) => {
      finish(failed("spawn_failed", `Gagal menjalankan "${inv.bin}": ${e.message}. Pastikan Claude Code terpasang.`));
    });

    const rl = readline.createInterface({ input: child.stdout! });
    rl.on("line", (line) => {
      if (!line.trim()) return;
      let ev: StreamEvent;
      try {
        ev = JSON.parse(line);
      } catch {
        writeLog({ claudia: "non_json_stdout", line: line.slice(0, 2000) });
        return;
      }
      log.write(line + "\n");
      if (typeof ev.session_id === "string") sessionId = ev.session_id;
      if (ev.type === "assistant") {
        const text = extractText(ev);
        if (text) lastAssistantText = text;
      }
      if (ev.type === "result") {
        resultIsError = Boolean(ev.is_error) || (typeof ev.subtype === "string" && ev.subtype !== "success");
        if (typeof ev.result === "string") resultText = ev.result;
        const usage = (ev.usage ?? {}) as Record<string, number>;
        tokensIn =
          (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);
        tokensOut = usage.output_tokens ?? 0;
        costUsd = Number(ev.total_cost_usd ?? 0) || 0;
      }
      try {
        inv.onEvent?.(ev);
      } catch {
        /* callback progres tidak boleh menggagalkan run */
      }
    });

    child.stderr!.on("data", (d: Buffer) => {
      stderr += d.toString();
      if (stderr.length > 20_000) stderr = stderr.slice(-20_000);
    });

    child.once("close", (code, signal) => {
      const text = resultText || lastAssistantText;
      const base = { sessionId, resultText: text, tokensIn, tokensOut, costUsd, exitCode: code };
      if (aborted) return finish({ ...base, outcome: "aborted", error: "Run dihentikan." });
      if (timedOut) return finish({ ...base, outcome: "timeout", error: `Melebihi batas waktu ${inv.timeoutSec} detik.` });
      if (code === 0 && resultIsError === false) return finish({ ...base, outcome: "success" });
      const blob = `${text}\n${stderr}`;
      const outcome = classifyFailure(blob);
      const reason =
        resultIsError === null
          ? `Claude berhenti tanpa hasil (kode ${code ?? signal}). ${tail(stderr)}`
          : `Claude melaporkan error. ${tail(text || stderr)}`;
      finish({ ...base, outcome, error: reason.trim() });
    });

    function failed(outcome: Outcome, error: string): Omit<ClaudeResult, "durationMs"> {
      return { outcome, error, sessionId, resultText: "", tokensIn: 0, tokensOut: 0, costUsd: 0, exitCode: null };
    }
  });
}

function extractText(ev: StreamEvent): string {
  const msg = ev.message as { content?: Array<{ type: string; text?: string }> } | undefined;
  if (!msg?.content) return "";
  return msg.content
    .filter((c) => c.type === "text" && c.text)
    .map((c) => c.text)
    .join("\n")
    .trim();
}

function tail(s: string, n = 600): string {
  const t = s.trim();
  return t.length > n ? "…" + t.slice(-n) : t;
}

function redactArgs(args: string[]): string[] {
  // Prompt bisa panjang dan berisi data pribadi; simpan potongan saja di baris pembuka log.
  return args.map((a, i) => (args[i - 1] === "-p" || args[i - 1] === "--append-system-prompt" ? a.slice(0, 300) : a));
}
