import { describe, it, expect } from "vitest";
import {
  toCron, lastDueInWindow, isWithinWorkingHours, nextWorkingStart, describeCron,
  computeToolPolicy, canTransition, PersonaSpecSchema, BROWSER_WRITE_TOOLS, buildArgs, classifyFailure,
  hashPin, verifyPin, tokenEquals, claudeEnv, limitSignal, limitResetFromText, CLAUDE_AUTH_ENV,
} from "../src/index.js";

describe("jadwal", () => {
  it("mengubah jadwal Indonesia menjadi cron", () => {
    expect(toCron("Senin 07:00")).toBe("0 7 * * 1");
    expect(toCron("senin, kamis 16:30")).toBe("30 16 * * 1,4");
    expect(toCron("Senin-Jumat 07:30")).toBe("30 7 * * 1-5");
    expect(toCron("setiap hari 21:00")).toBe("0 21 * * *");
    expect(toCron("hari kerja 06:00")).toBe("0 6 * * 1-5");
    expect(toCron("Minggu pukul 19.00")).toBe("0 19 * * 0");
    expect(toCron("tanggal 1 08:00")).toBe("0 8 1 * *");
    expect(toCron("setiap 30 menit")).toBe("*/30 * * * *");
    expect(toCron("setiap 2 jam")).toBe("0 */2 * * *");
    expect(toCron("0 7 * * 1")).toBe("0 7 * * 1");
  });
  it("menolak jadwal yang tidak jelas", () => {
    expect(() => toCron("kapan-kapan")).toThrow();
    expect(() => toCron("Senin")).toThrow();
    expect(() => toCron("Senen 07:00")).toThrow();
    expect(() => toCron("Senin 25:00")).toThrow();
  });
  it("menemukan jadwal terlewat dalam jendela (catch-up)", () => {
    const from = new Date("2026-12-07T00:00:00+07:00"); // Senin dini hari WIB
    const to = new Date("2026-12-07T09:00:00+07:00");
    const due = lastDueInWindow("0 7 * * 1", "Asia/Jakarta", from, to);
    expect(due?.toISOString()).toBe("2026-12-07T00:00:00.000Z");
    expect(lastDueInWindow("0 7 * * 2", "Asia/Jakarta", from, to)).toBeNull();
  });
  it("menghormati jam kerja", () => {
    const wh = { days: ["mon", "tue", "wed", "thu", "fri"] as ("mon" | "tue" | "wed" | "thu" | "fri")[], start: "07:00", end: "17:00" };
    expect(isWithinWorkingHours(new Date("2026-12-07T08:00:00+07:00"), wh, "Asia/Jakarta")).toBe(true);
    expect(isWithinWorkingHours(new Date("2026-12-06T08:00:00+07:00"), wh, "Asia/Jakarta")).toBe(false); // Minggu
    const next = nextWorkingStart(new Date("2026-12-05T20:00:00+07:00"), wh, "Asia/Jakarta"); // Sabtu malam
    expect(next.toISOString()).toBe("2026-12-07T00:00:00.000Z"); // Senin 07:00 WIB
  });
  it("mendeskripsikan cron", () => {
    expect(describeCron("0 7 * * 1")).toBe("Senin pukul 07:00");
    expect(describeCron("0 21 * * *")).toBe("Setiap hari pukul 21:00");
  });
});

describe("kebijakan tool", () => {
  const persona = PersonaSpecSchema.parse({
    id: "dosen",
    name: "Dosen",
    browser_profiles: [
      { id: "siakad", label: "SIAKAD", login_url: "https://siakad.example.ac.id/login", sensitive: true },
      { id: "berita", label: "Portal", login_url: "https://portal.example.id/login", sensitive: false },
    ],
    policy: { approval: ["Bash(git push:*)"], deny: ["Bash(rm -rf:*)"], auto: ["Bash(ls:*)"] },
  });
  const siakadClick = "mcp__playwright-siakad__browser_click";

  it("fase normal: tool tulis browser sensitif diblokir", () => {
    const p = computeToolPolicy({ persona, phase: "normal" });
    expect(p.disallowed).toContain(siakadClick);
    expect(p.disallowed).toContain("Bash(git push:*)");
    expect(p.disallowed).not.toContain("mcp__playwright-berita__browser_click");
    // Izin browser per tool (daftar putih), tidak pernah per server.
    expect(p.allowed).toContain("mcp__playwright-siakad__browser_snapshot");
    expect(p.allowed).not.toContain("mcp__playwright-siakad");
    expect(p.disallowed).toContain("mcp__playwright-siakad__browser_run_code_unsafe");
    expect(p.disallowed).toContain("Edit(/persona.yaml)");
    expect(p.disallowed).toContain("Edit(/.claude/**)");
    expect(p.allowed).toContain("Bash(ls:*)");
  });
  it("fase approved: tool tulis dibuka, deny tetap", () => {
    const p = computeToolPolicy({ persona, phase: "approved" });
    expect(p.disallowed).not.toContain(siakadClick);
    expect(p.allowed).toContain("Bash(git push:*)");
    expect(p.disallowed).toContain("Bash(rm -rf:*)");
  });
  it("dry-run: tidak ada tulis sama sekali", () => {
    const p = computeToolPolicy({ persona, phase: "dry" });
    for (const t of ["Bash", "Write", "Edit", siakadClick]) expect(p.disallowed).toContain(t);
    expect(p.allowed).not.toContain("Write");
  });
  it("job approval 'none' melonggarkan gerbang hanya untuk job itu", () => {
    const p = computeToolPolicy({ persona, phase: "normal", approvalMode: "none" });
    expect(p.disallowed).not.toContain(siakadClick);
    expect(BROWSER_WRITE_TOOLS.length).toBeGreaterThan(5);
  });
});

describe("state machine run", () => {
  it("hanya perpindahan sah yang diizinkan", () => {
    expect(canTransition("queued", "running")).toBe(true);
    expect(canTransition("running", "waiting_approval")).toBe(true);
    expect(canTransition("waiting_approval", "succeeded")).toBe(true);
    expect(canTransition("succeeded", "queued")).toBe(false);
    expect(canTransition("failed", "running")).toBe(false);
    expect(canTransition("timeout", "queued")).toBe(true);
  });
});

describe("runner & keamanan", () => {
  it("menyusun argumen claude dengan konfigurasi MCP ketat", () => {
    const args = buildArgs({
      bin: "claude", cwd: "/", prompt: "halo", allowedTools: ["Read"], disallowedTools: ["Bash"],
      mcpConfigPath: "/tmp/x.json", resumeSessionId: "s1", timeoutSec: 10, logPath: "/tmp/l",
    });
    expect(args).toEqual(expect.arrayContaining(["-p", "halo", "--output-format", "stream-json", "--resume", "s1", "--strict-mcp-config"]));
  });
  it("mengklasifikasi kegagalan", () => {
    expect(classifyFailure("Claude AI usage limit reached")).toBe("rate_limited");
    expect(classifyFailure("Invalid API key · Please run /login")).toBe("auth_required");
    expect(classifyFailure("boom")).toBe("error");
    expect(classifyFailure("You've hit your session limit · resets 3pm (Asia/Jakarta)")).toBe("rate_limited");
    // gangguan server sementara bukan kuota habis
    expect(classifyFailure("API Error: 529 Overloaded")).toBe("error");
    expect(classifyFailure("overloaded_error")).toBe("error");
    expect(classifyFailure("quota")).toBe("error");
    expect(limitResetFromText("Claude AI usage limit reached|1700000000")).toBe(1700000000_000);
  });
  it("membaca sinyal limit dari event stream-json bertipe", () => {
    const rej = { type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: 1800000000, isUsingOverage: false } };
    expect(limitSignal(rej)).toEqual({ kind: "rate_limited", resetsAt: 1800000000_000 });
    expect(limitSignal({ ...rej, rate_limit_info: { status: "rejected", isUsingOverage: true } })).toBeNull();
    expect(limitSignal({ type: "rate_limit_event", rate_limit_info: { status: "allowed" } })).toBeNull();
    expect(limitSignal({ type: "assistant", error: "rate_limit" })).toEqual({ kind: "rate_limited", resetsAt: undefined });
    expect(limitSignal({ type: "assistant", api_error: "usage_limit_reached" })?.kind).toBe("rate_limited");
    expect(limitSignal({ type: "assistant", error: "authentication_failed" })).toEqual({ kind: "auth_required" });
    expect(limitSignal({ type: "result", is_error: true, api_error_status: 429 })?.kind).toBe("rate_limited");
    expect(limitSignal({ type: "result", is_error: true, api_error_status: 529 })).toBeNull();
  });
  it("env claude bersih: variabel auth dibuang, CLAUDE_CONFIG_DIR hanya untuk akun terkelola", () => {
    const base = {
      PATH: "/bin", HOME: "/Users/x", ANTHROPIC_API_KEY: "k", ANTHROPIC_AUTH_TOKEN: "t", CLAUDE_CODE_OAUTH_TOKEN: "o",
      AWS_BEARER_TOKEN_BEDROCK: "b", ANTHROPIC_BASE_URL: "u", CLAUDE_CODE_USE_BEDROCK: "1", CLAUDE_CODE_USE_VERTEX: "1",
      CLAUDE_CONFIG_DIR: "/warisan", ANTHROPIC_CUSTOM_HEADERS: "x-api-key: abc",
    };
    const sys = claudeEnv({ base, extra: { CLAUDIA_RUN_ID: "7" } });
    for (const k of [...CLAUDE_AUTH_ENV, "ANTHROPIC_CUSTOM_HEADERS"]) expect(sys[k]).toBeUndefined();
    expect(sys).toMatchObject({ PATH: "/bin", HOME: "/Users/x", CLAUDIA_RUN_ID: "7" });
    expect(claudeEnv({ base, configDir: "/data/accounts/claude/a/home" }).CLAUDE_CONFIG_DIR).toBe("/data/accounts/claude/a/home");
    expect(claudeEnv({ base: { ANTHROPIC_CUSTOM_HEADERS: "X-Trace: 1" } }).ANTHROPIC_CUSTOM_HEADERS).toBe("X-Trace: 1");
    // opt-in eksplisit: env auth dipertahankan (pemilik memakai API key/gateway)
    const opt = claudeEnv({ base, allowEnvAuth: true });
    expect(opt.ANTHROPIC_API_KEY).toBe("k");
    expect(opt.CLAUDE_CONFIG_DIR).toBe("/warisan");
    expect(() => claudeEnv({ base, configDir: "relatif/home" })).toThrow();
    expect(() => claudeEnv({ base, configDir: "/a/../b" })).toThrow();
    expect(() => claudeEnv({ base, configDir: "/a\nb" })).toThrow();
  });
  it("PIN di-hash dan token dibandingkan aman", () => {
    const h = hashPin("123456");
    expect(verifyPin("123456", h)).toBe(true);
    expect(verifyPin("654321", h)).toBe(false);
    expect(() => hashPin("12")).toThrow();
    expect(tokenEquals("abc", "abc")).toBe(true);
    expect(tokenEquals("abd", "abc")).toBe(false);
    expect(tokenEquals(undefined, "abc")).toBe(false);
  });
});
