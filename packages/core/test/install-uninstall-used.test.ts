/** Uji install.sh + uninstall --bersih di Mac yang sudah terpakai (stub, HOME palsu). Sandbox: `helpers/install-sandbox.ts`. */
import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import { readManifest, installClaudePlugins } from "../src/index.js";
import { isMac, PMSET_AC, sandbox, install, cli, calls, stateOf, kinds, tree } from "./helpers/install-sandbox.js";

describe("install.sh + uninstall --bersih (stub, HOME palsu)", () => {
  it("Mac yang sudah terpakai: hanya tambahan Claudia yang dicatat dan dicopot; milik pemilik utuh", async () => {
    const zprofile = 'eval "$(/opt/homebrew/bin/brew shellenv)"\nexport PATH="$HOME/.local/bin:$PATH"\nalias ll="ls -l"';
    const userServe = '{"TCP":{"8443":{"HTTPS":true}},"Web":{"mini.tail1234.ts.net:8443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:3000"}}}}}';
    const sb = sandbox({
      claude: true,
      formulae: ["git", "fnm", "poppler", "glib", "owner-tool", "whisper-cpp", "ffmpeg"],
      casks: ["google-chrome", "tailscale"],
      fnmVersions: ["v20.10.0", "v22.11.0"],
      fnmDefault: "v20.10.0",
      plugins: ["claude-mem@thedotmack", "superpowers@claude-plugins-official"],
      markets: ["thedotmack", "claude-plugins-official"],
      keychain: ["Claude Code-credentials|me", "dev.claudiax|keep", "other|dev.claudia", "dev.claudia|channel.telegram.token", "dev.claudia|hook.dosen.cek-email"],
      tsServe: userServe,
      zprofile,
      files: { ".local/bin/tool": "#!/bin/sh\n", ".local/share/fnm/aliases/default": "v20.10.0\n", ".npm/_npx/aaaa/package.json": "{}", ".claude/settings.json": "{}" },
    });
    const before = tree(sb.home);
    await install(sb);
    const m = readManifest(sb.manifest)!;
    expect(kinds(m)).toEqual(expect.arrayContaining([
      "fnm_default default", "shim ~/.local/bin/claudia", "new_cache ~/claudia/cache/npm",
      "claude_marketplace caveman", "claude_plugin caveman@caveman", "pmset sleep", "launch_agent dev.claudia.daemon",
    ]));
    expect(m.some((e) => e.kind === "brew_formula" || e.kind === "brew_cask" || e.kind === "claude_code")).toBe(false);
    expect(m[0]!.nl).toBe("1");
    expect(m[1]!.prev).toBe("v20.10.0");
    expect(m.find((e) => e.kind === "tailscale_serve")!.prev).toBe(userServe);
    expect(calls(sb).some((l) => /^brew install/.test(l))).toBe(false);
    installClaudePlugins({ claudeBin: "claude", home: sb.home, manifestFile: sb.manifest, env: sb.env, stdio: "pipe" });
    expect(readManifest(sb.manifest)).toEqual(m);

    fs.writeFileSync(sb.log, "");
    const r = await cli(sb, ["uninstall", "--bersih", "--ya"]);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    const log = calls(sb);
    expect(log.filter((l) => l.startsWith("brew "))).toEqual([]);
    expect(log).toContain("fnm default v20.10.0");
    expect(log.some((l) => l.startsWith("fnm uninstall"))).toBe(false);
    expect(log.filter((l) => /^claude plugin (uninstall|marketplace remove)/.test(l))).toEqual(["claude plugin uninstall caveman@caveman", "claude plugin marketplace remove caveman"]);
    expect(log.some((l) => l.includes("serve reset") || l.includes("serve --https=443 off"))).toBe(false);
    expect(r.stdout).toContain("serve --https=443 off");
    // milik pemilik utuh
    expect(fs.readFileSync(path.join(sb.home, ".zprofile"), "utf8")).toBe(zprofile);
    expect(fs.readFileSync(path.join(sb.home, ".zprofile.claudia-backup"), "utf8")).toBe(`${zprofile}\n${m[0]!.value}\n`);
    expect(stateOf(sb, "brew_formulae")).toBe("git\nfnm\npoppler\nglib\nowner-tool\nwhisper-cpp\nffmpeg\n");
    expect(stateOf(sb, "fnm_versions")).toBe("v20.10.0\nv22.11.0\n");
    expect(stateOf(sb, "fnm_default").trim()).toBe("v20.10.0");
    expect(stateOf(sb, "claude_plugins")).toBe("claude-mem@thedotmack\nsuperpowers@claude-plugins-official\n");
    expect(stateOf(sb, "claude_markets")).toBe("thedotmack\nclaude-plugins-official\n");
    expect(stateOf(sb, "ts_serve")).not.toBe(userServe);
    if (isMac) expect(stateOf(sb, "keychain")).toBe("Claude Code-credentials|me\ndev.claudiax|keep\nother|dev.claudia\n");
    if (isMac) expect(r.stdout).toContain("2 item (channel.telegram.token, hook.dosen.cek-email)");
    expect(stateOf(sb, "pmset").split("\n").filter(Boolean).sort()).toEqual(PMSET_AC.split("\n").filter(Boolean).sort());
    expect(tree(sb.home).sort()).toEqual([...before, ".zprofile.claudia-backup"].sort());
  }, 180_000);
});
