/** Uji CLI siapkan/uninstall tanpa install.sh: dry-run, tanpa --ya, instalasi lama tanpa manifest (stub, HOME palsu). Sandbox: `helpers/install-sandbox.ts`. */
import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import { isMac, sandbox, cli, calls, stateOf } from "./helpers/install-sandbox.js";

describe("install.sh + uninstall --bersih (stub, HOME palsu)", () => {
  it("CLI siapkan --dry-run menampilkan rencana JSON tanpa pemasangan", async () => {
    const sb = sandbox({ claude: true });
    const r = await cli(sb, ["siapkan", "--dry-run", "--json", "--opsional"]);
    expect(r.status, r.stderr).toBe(0);
    const events = r.stdout.trim().split("\n").map((line) => JSON.parse(line));
    expect(events.some((e) => e.id === "speech-model" && e.state === "planned")).toBe(true);
    expect(events.some((e) => e.id === "chrome" && e.state === "planned")).toBe(true);
    expect(calls(sb).some((line) => /brew install|plugin install|claude.ai\/install.sh/.test(line))).toBe(false);
    expect(fs.existsSync(sb.manifest)).toBe(false);
  });

  it("uninstall --bersih tanpa --ya di luar terminal menolak tanpa mengubah apa pun", async () => {
    const sb = sandbox();
    fs.mkdirSync(sb.claudiaHome, { recursive: true });
    const r = await cli(sb, ["uninstall", "--bersih"]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("--ya");
    expect(calls(sb)).toEqual([]);
    expect(fs.existsSync(sb.claudiaHome)).toBe(true);
  });

  it("instalasi lama tanpa manifest: cara lama + shim + Keychain Claudia, sisanya didaftar", async () => {
    const sb = sandbox({ keychain: [
      "dev.claudia|channel.telegram.token", "Claude Code-credentials|me",
      ...["verifyToken", "appSecret", "token", "salt", `customer.${"a".repeat(64)}`].map((field) => `dev.claudia|inbox.synthetic.${field}`),
    ], zprofile: 'eval "$(fnm env --use-on-cd --shell zsh)"\n' });
    fs.mkdirSync(path.join(sb.claudiaHome, "personas"), { recursive: true });
    fs.mkdirSync(path.join(sb.home, ".local", "bin"), { recursive: true });
    fs.writeFileSync(path.join(sb.home, ".local", "bin", "claudia"), `#!/bin/sh\nexec node ${sb.claudiaHome}/app/apps/cli/dist/main.js "$@"\n`);
    fs.mkdirSync(path.join(sb.home, "Library", "LaunchAgents"), { recursive: true });
    fs.writeFileSync(path.join(sb.home, "Library", "LaunchAgents", "dev.claudia.web.plist"), "<plist/>");
    const r = await cli(sb, ["uninstall", "--bersih", "--ya"]);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(fs.existsSync(path.join(sb.home, ".local", "bin", "claudia"))).toBe(false);
    expect(fs.existsSync(path.join(sb.home, "Library", "LaunchAgents", "dev.claudia.web.plist"))).toBe(false);
    expect(fs.existsSync(sb.claudiaHome)).toBe(false);
    expect(fs.readFileSync(path.join(sb.home, ".zprofile"), "utf8")).toBe('eval "$(fnm env --use-on-cd --shell zsh)"\n');
    expect(r.stdout).toContain("tanpa manifest");
    expect(r.stdout).toContain("Mungkin tersisa");
    expect(r.stdout).toContain("brew uninstall --formula fnm poppler");
    expect(r.stdout).toContain("~/.zprofile: eval");
    const log = calls(sb);
    expect(log.some((l) => /^brew (uninstall|install)/.test(l) || /^claude plugin/.test(l) || /pmset -[acb]/.test(l))).toBe(false);
    if (isMac) expect(stateOf(sb, "keychain")).toBe("Claude Code-credentials|me\n");
  });
});
