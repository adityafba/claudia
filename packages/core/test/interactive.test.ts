import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  initHome, updateConfig, PersonaSpecSchema, writePersona, personaDir,
  COMPUTER_USE_TOOLS, openInteractiveSession, interactiveEnv,
  prepareAccountDir, registerAccount, setAccountPaused, remoteStatus, supportsComputerUse,
  type Config, type DB, type SessionLauncher,
} from "../src/index.js";

let db: DB;
let cfg: Config;
const scripts: string[] = [];
beforeAll(() => {
  ({ db } = initHome());
  cfg = updateConfig((config) => { config.claudeBin = process.env.FAKE_CLAUDE!; });
  writePersona(db, PersonaSpecSchema.parse({ id: "interaktif", name: "Interaktif" }));
});

describe("peluncur sesi terisolasi", () => {
  const base = { PATH: process.env.PATH, HOME: "/Users/owner", TERM: "xterm-256color", ANTHROPIC_API_KEY: "secret-key", ANTHROPIC_AUTH_TOKEN: "secret-token", CLAUDE_CODE_OAUTH_TOKEN: "secret-oauth", CLAUDE_CONFIG_DIR: "/wrong", OTHER_SECRET: "secret-other", ANTHROPIC_CUSTOM_HEADERS: "Authorization: Bearer secret-header" };
  const calls: { bin: string; args: string[]; env: NodeJS.ProcessEnv; cwd: string }[] = [];
  const fake: SessionLauncher = async (bin, args, options) => {
    calls.push({ bin, args, ...options });
    if (bin === "/usr/bin/open") {
      const file = args.at(-1)!;
      expect(fs.statSync(file).mode & 0o777).toBe(0o700);
      expect(fs.statSync(path.dirname(file)).mode & 0o777).toBe(0o700);
      scripts.push(fs.readFileSync(file, "utf8"));
      fs.rmSync(path.dirname(file), { recursive: true });
    }
    return { ok: true, stdout: JSON.stringify({ ok: true, result: { activeAccountId: null, activeAccountIdsByRuntime: { host: null } } }) };
  };
  it("env memakai daftar aman dan tidak mewarisi config akun sistem", async () => {
    expect(interactiveEnv(null, base)).not.toHaveProperty("CLAUDE_CONFIG_DIR");
    calls.length = 0;
    const settingsFile = path.join(personaDir("interaktif"), ".claude/settings.json");
    fs.writeFileSync(settingsFile, JSON.stringify({ enabledPlugins: {} })); // persona dari versi sebelum Fase I
    const result = await openInteractiveSession(db, "interaktif", { via: "terminal", config: cfg, platform: "darwin", baseEnv: base, launch: fake });
    expect(result).toMatchObject({ via: "terminal", message: expect.stringContaining("Terminal Mac mini") });
    expect(calls[0]).toMatchObject({ bin: "/usr/bin/open", args: ["-a", "Terminal", expect.stringMatching(/\.command$/)], cwd: personaDir("interaktif") });
    expect(scripts.at(-1)).toContain("exec /usr/bin/env -i");
    expect(scripts.at(-1)).not.toMatch(/secret-|ANTHROPIC_|OAUTH_TOKEN|OTHER_SECRET|apiToken|--print|--dangerously/);
    expect(JSON.stringify(calls)).not.toContain("secret-");
    expect(JSON.parse(fs.readFileSync(settingsFile, "utf8")).permissions.deny).toEqual(expect.arrayContaining([...COMPUTER_USE_TOOLS]));
    expect(db.prepare("SELECT * FROM audit_log WHERE action = 'session.opened'").all()).toHaveLength(1);
  });
  it("Orca mendaftarkan folder sekali dan membuka CLI dengan argumen help", async () => {
    calls.length = 0;
    for (let i = 0; i < 2; i++) expect((await openInteractiveSession(db, "interaktif", { via: "orca", config: cfg, platform: "darwin", baseEnv: base, launch: fake })).via).toBe("orca");
    expect(calls.filter((call) => call.args[0] === "repo")).toHaveLength(1);
    expect(calls.find((call) => call.args[0] === "repo")!.args).toEqual(["repo", "add", "--path", personaDir("interaktif"), "--kind", "folder", "--json"]);
    const launches = calls.filter((call) => call.args[0] === "agent");
    expect(launches).toHaveLength(2);
    expect(launches[0]!.args).toEqual(["agent", "launch", "--agent", "claude", "--worktree", `path:${personaDir("interaktif")}`, "--surface", "terminal", "--json"]);
    expect(JSON.stringify(calls)).not.toContain("secret-");
  });
  it("fallback bila Orca tidak ada atau host memakai akun lain", async () => {
    for (const stdout of ["", JSON.stringify({ ok: true, result: { activeAccountId: "other" } })]) {
      const fallback: SessionLauncher = (bin, args, options) => bin === "/usr/bin/open" ? fake(bin, args, options) : Promise.resolve({ ok: !!stdout, stdout });
      const result = await openInteractiveSession(db, "interaktif", { via: "orca", config: cfg, platform: "darwin", launch: fallback });
      expect(result.via).toBe("terminal");
    }
  });
  it("tidak membuka duplikat bila balasan agent launch gagal", async () => {
    const uncertain: SessionLauncher = (bin, args, options) => args[0] === "agent" ? Promise.resolve({ ok: false, stdout: "" }) : fake(bin, args, options);
    calls.length = 0;
    await expect(openInteractiveSession(db, "interaktif", { via: "orca", config: cfg, platform: "darwin", launch: uncertain })).rejects.toThrow(/Periksa tab Orca/);
    expect(calls.some((call) => call.bin === "/usr/bin/open")).toBe(false);
  });
  it("script menghapus dirinya dan benar-benar membersihkan env terminal dengan fake executable", async () => {
    const dir = fs.mkdtempSync(path.join(process.env.CLAUDIA_HOME!, "fake-session-"));
    const output = path.join(dir, "env.json");
    const bin = path.join(dir, "claude ' $(no-command).mjs");
    fs.writeFileSync(bin, `#!/usr/bin/env node\nimport fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(output)}, JSON.stringify(process.env));\n`, { mode: 0o700 });
    const executeFake: SessionLauncher = async (_bin, args) => {
      const file = args.at(-1)!;
      const result = spawnSync("/bin/sh", [file], { encoding: "utf8", env: { ...process.env, ...base, CLAUDE_CODE_OAUTH_TOKEN: "secret-from-terminal" } });
      expect(result.status).toBe(0);
      expect(fs.existsSync(file)).toBe(false);
      expect(fs.existsSync(path.dirname(file))).toBe(false);
      return { ok: true, stdout: "" };
    };
    await openInteractiveSession(db, "interaktif", { via: "terminal", config: { ...cfg, claudeBin: bin }, platform: "darwin", baseEnv: base, launch: executeFake });
    expect(fs.readFileSync(output, "utf8")).not.toMatch(/secret-|ANTHROPIC_|OAUTH_TOKEN|OTHER_SECRET/);
    fs.rmSync(dir, { recursive: true });
  });
  it("akun terkelola selalu mendapat CONFIG_DIR benar dan fallback dari Orca", async () => {
    const a = registerAccount(db, { id: "session-account", label: "Utama", home: prepareAccountDir("session-account"), identity: { email: "private@example.com", orgUuid: null } });
    calls.length = 0;
    const result = await openInteractiveSession(db, "interaktif", { via: "orca", config: cfg, platform: "darwin", baseEnv: base, launch: fake });
    expect(result.message).toContain("agar memakai akun Utama");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.env.CLAUDE_CONFIG_DIR).toBe(a.home);
    expect(scripts.at(-1)).toContain(`CLAUDE_CONFIG_DIR=${a.home}`);
    expect(scripts.at(-1)).not.toMatch(/secret-|private@example/);
    setAccountPaused(db, a.id, true);
    await expect(openInteractiveSession(db, "interaktif", { via: "terminal", config: cfg, platform: "darwin", launch: fake })).rejects.toThrow(/akun Claude yang siap/);
    setAccountPaused(db, a.id, false);
  });
  it("gagal open membersihkan file; persona tidak dikenal tidak meluncurkan apa pun", async () => {
    let file = "";
    await expect(openInteractiveSession(db, "interaktif", { via: "terminal", config: cfg, platform: "darwin", launch: async (_bin, args) => { file = args.at(-1)!; return { ok: false, stdout: "" }; } })).rejects.toThrow(/Terminal/);
    expect(fs.existsSync(file)).toBe(false);
    const unused = vi.fn(fake);
    await expect(openInteractiveSession(db, "tidak-ada", { via: "terminal", config: cfg, launch: unused })).rejects.toThrow(/tidak ditemukan/);
    expect(unused).not.toHaveBeenCalled();
  });
});

describe("pemeriksaan remote hanya baca", () => {
  it("mengenali layanan dan hanya menyarankan izin aplikasi", () => {
    const calls: string[] = [];
    const status = remoteStatus({ platform: "darwin", computerUseEnabled: true, probe: (bin, args) => {
      calls.push([bin, ...args].join(" "));
      const out = bin === "launchctl" ? '"com.apple.screensharing" => false' : bin === "tailscale" ? args[0] === "status" ? '{"BackendState":"Running"}' : '|-- / proxy http://127.0.0.1:3737' : "2.1.346";
      return { ok: true, out };
    } });
    expect(status.checks.filter((check) => check.id.startsWith("remote-")).every((check) => check.status === "ok")).toBe(true);
    expect(status.checks.find((check) => check.id === "computer-use-accessibility")?.fix).toContain("Privacy_Accessibility");
    expect(status.checks.find((check) => check.id === "computer-use-screen-recording")?.status).toBe("warn");
    expect(status.checks.find((check) => check.id === "computer-use-tools")?.detail).toContain(COMPUTER_USE_TOOLS[1]);
    expect(calls).not.toEqual(expect.arrayContaining([expect.stringMatching(/sudo|enable|bootout|pmset|tccutil/)]));
  });
  it("port 5900 sebagai fallback; status Tailscale stopped bukan tersambung", () => {
    const status = remoteStatus({ platform: "darwin", computerUseEnabled: false, probe: (bin) => ({ ok: true, out: bin === "lsof" ? "screensharingd TCP *:5900 (LISTEN)" : bin === "tailscale" ? '{"BackendState":"Stopped"}' : "" }) });
    expect(status.checks.find((check) => check.id === "remote-screen-sharing")?.status).toBe("ok");
    expect(status.checks.find((check) => check.id === "remote-tailscale")?.status).toBe("warn");
    expect(status.checks.some((check) => check.id === "computer-use-accessibility")).toBe(false);
  });
  it("menoleransi command gagal; versi baru tidak mengklaim login/izin siap", () => {
    expect(() => remoteStatus({ probe: () => { throw new Error("unavailable"); } })).not.toThrow();
    expect(supportsComputerUse("2.1.338")).toBe(false);
    expect(supportsComputerUse("2.1.339 (Claude Code)")).toBe(true);
    expect(supportsComputerUse("rusak")).toBe(false);
  });
});
