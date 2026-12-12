import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { COMPUTER_USE_TOOLS } from "../computer-use.js";

export interface ClaudeInvocation {
  bin: string;
  cwd: string;
  prompt: string;
  allowedTools: string[];
  disallowedTools: string[];
  appendSystemPrompt?: string;
  mcpConfigPath?: string;
  /** folder tambahan yang boleh dibaca file tool selain cwd (`--add-dir`) */
  addDirs?: string[];
  /** pengaturan tambahan untuk sesi ini (`--settings`, JSON sebaris); agent tidak bisa mengubahnya */
  settings?: Record<string, unknown>;
  /** sumber pengaturan yang dimuat (`--setting-sources`); kosong = bawaan Claude Code */
  settingSources?: ("user" | "project" | "local")[];
  resumeSessionId?: string | null;
  model?: string;
  timeoutSec: number;
  logPath: string;
  env?: Record<string, string>;
  /**
   * Folder konfigurasi akun Claude terkelola (menjadi `CLAUDE_CONFIG_DIR`). null/undefined = akun sistem (`~/.claude`):
   * CLAUDE_CONFIG_DIR tidak di-set sama sekali, karena men-set-nya ke ~/.claude pun mengubah identitas Keychain.
   */
  configDir?: string | null;
  /** pertahankan env auth warisan (config `claude.allowEnvAuth`); bawaan false */
  allowEnvAuth?: boolean;
  /** dipanggil sekali begitu proses dibuat (untuk menyimpan pid) */
  onSpawn?: (pid: number) => void;
  /** dipanggil untuk setiap pesan stream-json (opsional, untuk progres) */
  onEvent?: (ev: StreamEvent) => void;
  /** minta potongan teks token demi token (`--include-partial-messages`, event `stream_event`) */
  includePartialMessages?: boolean;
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
  /** untuk outcome rate_limited: kapan kuota pulih (epoch ms), bila Claude melaporkannya */
  resetsAt?: number;
}

/**
 * Env yang menentukan cara Claude Code login. Dibuang sebelum setiap spawn supaya run memakai login langganan
 * di folder akun (Keychain), bukan token/API key yang kebetulan ada di env daemon. Claudia sendiri tidak pernah
 * membaca, menyimpan, me-refresh, atau menyuntikkan token Claude.
 */
export const CLAUDE_AUTH_ENV = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "AWS_BEARER_TOKEN_BEDROCK",
  "ANTHROPIC_BASE_URL",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CONFIG_DIR",
] as const;

const AUTH_HEADER_RE = /authorization|x-api-key|bearer/i;

export interface ClaudeEnvOptions {
  /** folder akun terkelola; null/undefined = akun sistem */
  configDir?: string | null;
  /** config `claude.allowEnvAuth` */
  allowEnvAuth?: boolean;
  /** env tambahan dari Claudia (mis. CLAUDIA_RUN_ID); ditimpa oleh aturan akun */
  extra?: Record<string, string>;
  base?: NodeJS.ProcessEnv;
}

/** Bangun env proses `claude`: env daemon tanpa variabel auth, ditambah path akun bila ada. Melempar bila path tidak sah. */
export function claudeEnv(opts: ClaudeEnvOptions = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...(opts.base ?? process.env), ...opts.extra };
  if (!opts.allowEnvAuth) {
    for (const k of CLAUDE_AUTH_ENV) delete env[k];
    if (env.ANTHROPIC_CUSTOM_HEADERS && AUTH_HEADER_RE.test(env.ANTHROPIC_CUSTOM_HEADERS)) delete env.ANTHROPIC_CUSTOM_HEADERS;
  }
  if (opts.configDir) {
    const d = opts.configDir;
    if (!path.isAbsolute(d) || /[\0\r\n]/.test(d) || d.split(path.sep).includes("..")) {
      throw new Error("Folder akun Claude tidak sah.");
    }
    env.CLAUDE_CONFIG_DIR = d;
  } else if (!opts.allowEnvAuth) {
    delete env.CLAUDE_CONFIG_DIR;
  }
  return env;
}

export function buildArgs(inv: ClaudeInvocation): string[] {
  const args = ["-p", inv.prompt, "--output-format", "stream-json", "--verbose"];
  if (inv.includePartialMessages) args.push("--include-partial-messages");
  if (inv.resumeSessionId) args.push("--resume", inv.resumeSessionId);
  if (inv.allowedTools.length) args.push("--allowedTools", inv.allowedTools.join(","));
  // Pertahanan terakhir juga mencakup interview/ekstraksi yang tidak memakai computeToolPolicy.
  args.push("--disallowedTools", [...new Set([...inv.disallowedTools, ...COMPUTER_USE_TOOLS])].join(","));
  if (inv.appendSystemPrompt) args.push("--append-system-prompt", inv.appendSystemPrompt);
  // --strict-mcp-config: abaikan .mcp.json proyek; pakai konfigurasi per-run buatan Claudia saja.
  if (inv.mcpConfigPath) args.push("--mcp-config", inv.mcpConfigPath, "--strict-mcp-config");
  if (inv.addDirs?.length) args.push("--add-dir", ...inv.addDirs);
  if (inv.settings) args.push("--settings", JSON.stringify(inv.settings));
  if (inv.settingSources?.length) args.push("--setting-sources", inv.settingSources.join(","));
  if (inv.model) args.push("--model", inv.model);
  return args;
}

/**
 * Fallback teks untuk batas kuota langganan (dipakai hanya bila tidak ada event bertipe).
 * Sengaja TIDAK mencakup `overloaded`/529/"rate limit" umum: itu gangguan sementara di server, cukup retry biasa.
 */
const LIMIT_TEXT_RE =
  /(you've hit your [^\n]{0,40}limit|usage limit reached|claude ai usage limit reached|all available accounts have exhausted)/i;
const LIMIT_EPOCH_RE = /usage limit reached\|(\d{10})/i;
const AUTH_RE = /(invalid api key|not logged in|please run \/login|authentication|unauthori[sz]ed|\b401\b|oauth token)/i;

export function classifyFailure(text: string): Outcome {
  if (AUTH_RE.test(text)) return "auth_required";
  if (LIMIT_TEXT_RE.test(text)) return "rate_limited";
  return "error";
}

/** Waktu reset dari format lama `Claude AI usage limit reached|<epoch detik>` (epoch ms), bila ada. */
export function limitResetFromText(text: string): number | undefined {
  const m = text.match(LIMIT_EPOCH_RE);
  return m ? Number(m[1]) * 1000 : undefined;
}

export type LimitSignal = { kind: "rate_limited"; resetsAt?: number } | { kind: "auth_required" };

/**
 * Sinyal batas kuota / login dari satu pesan stream-json (pola Orca `claude-usage-limits.ts`, lihat docs/10 §4).
 * `overloaded`/529 bukan kuota → null.
 */
export function limitSignal(ev: StreamEvent): LimitSignal | null {
  const resetMs = (info: unknown): number | undefined => {
    const r = (info as { resetsAt?: unknown } | undefined)?.resetsAt;
    return typeof r === "number" && Number.isFinite(r) && r > 0 ? r * 1000 : undefined;
  };
  if (ev.type === "rate_limit_event") {
    const info = ev.rate_limit_info as { status?: string; isUsingOverage?: boolean } | undefined;
    if (info?.status === "rejected" && !info.isUsingOverage) return { kind: "rate_limited", resetsAt: resetMs(info) };
    return null;
  }
  if (ev.type === "assistant") {
    if (ev.error === "authentication_failed") return { kind: "auth_required" };
    if (ev.error === "rate_limit" || ev.api_error === "usage_limit_reached") {
      const params = ev.api_error_params as { rate_limit_info?: unknown } | undefined;
      return { kind: "rate_limited", resetsAt: resetMs(params?.rate_limit_info) };
    }
    return null;
  }
  if (ev.type === "result" && ev.is_error && ev.api_error_status === 429) return { kind: "rate_limited" };
  return null;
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
    let limit: { resetsAt?: number } | null = null;
    let authFailed = false;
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
        env: claudeEnv({ configDir: inv.configDir, allowEnvAuth: inv.allowEnvAuth, extra: inv.env }),
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (e) {
      finish(failed("spawn_failed", `Gagal menjalankan "${inv.bin}": ${(e as Error).message}`));
      return;
    }

    // SIGINT dulu (Claude berhenti rapi; refresh token yang sedang berjalan sempat disimpan), lalu SIGTERM, baru SIGKILL.
    const alive = () => child.exitCode === null && child.signalCode === null;
    let killing = false;
    const kill = () => {
      if (!alive() || killing) return;
      killing = true;
      child.kill("SIGINT");
      setTimeout(() => {
        if (!alive()) return;
        child.kill("SIGTERM");
        setTimeout(() => {
          if (alive()) child.kill("SIGKILL");
        }, 10_000).unref();
      }, 5_000).unref();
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
      const sig = limitSignal(ev);
      if (sig?.kind === "auth_required") authFailed = true;
      else if (sig) limit = { resetsAt: sig.resetsAt ?? limit?.resetsAt };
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
      // Event bertipe lebih dulu; teks hanya fallback.
      const outcome: Outcome = authFailed ? "auth_required" : limit ? "rate_limited" : classifyFailure(blob);
      const resetsAt = outcome === "rate_limited" ? (limit?.resetsAt ?? limitResetFromText(blob)) : undefined;
      const reason =
        outcome === "rate_limited"
          ? "Kuota langganan Claude habis."
          : resultIsError === null
            ? `Claude berhenti tanpa hasil (kode ${code ?? signal}). ${tail(stderr)}`
            : `Claude melaporkan error. ${tail(text || stderr)}`;
      finish({ ...base, outcome, error: reason.trim(), ...(resetsAt ? { resetsAt } : {}) });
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
