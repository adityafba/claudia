/** Uji install.sh + uninstall --bersih di Mac kosong (stub, HOME palsu). Sandbox: `helpers/install-sandbox.ts`. */
import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import { readManifest, installClaudePlugins } from "../src/index.js";
import { isMac, PMSET_AC, sandbox, install, cli, calls, stateOf, kinds, tree } from "./helpers/install-sandbox.js";

describe("install.sh + uninstall --bersih (stub, HOME palsu)", () => {
  it("Mac kosong: manifest mencatat semua tambahan, ulang tidak menggandakan, copot bersih memulihkan semuanya", async () => {
    const sb = sandbox({ keychain: ["other.app|x"] });
    const before = tree(sb.home);
    await install(sb);
    const first = readManifest(sb.manifest)!;
    expect(calls(sb)).toContain("claudia siapkan --ya");
    expect(kinds(first)).toEqual(expect.arrayContaining([
      "brew_formula git", "brew_formula fnm", "brew_formula poppler", "brew_formula cairo", "brew_formula glib",
      "brew_cask google-chrome", "claude_code native", "claude_plugin caveman@caveman", "claude_marketplace thedotmack",
      "new_cache ~/claudia/cache/npm", "pmset sleep", "tailscale_serve https:443", "launch_agent dev.claudia.daemon",
    ]));
    expect(new Set(first.map((e) => `${e.kind}:${e.value}`)).size).toBe(first.length);
    expect(fs.readFileSync(path.join(sb.home, ".zprofile"), "utf8")).toBe(
      'eval "$(/opt/homebrew/bin/brew shellenv)" # claudia\neval "$(fnm env --use-on-cd --shell zsh)" # claudia\nexport PATH="$HOME/.local/bin:$PATH" # claudia\n',
    );
    expect(first.find((e) => e.kind === "pmset" && e.value === "autorestart")!.prev).toBe("c:0");
    expect(first.find((e) => e.kind === "tailscale_serve")!.prev).toBe("{}");
    expect(first.find((e) => e.kind === "fnm_default")!.prev).toBe("");
    expect(first.find((e) => e.value === "cairo")!.dep_of).toBe("poppler");

    // plugin dipasang oleh `claudia plugins` (di sini memanggil fungsi aslinya dengan claude stub)
    const res = installClaudePlugins({ claudeBin: "claude", home: sb.home, manifestFile: sb.manifest, env: sb.env, stdio: "pipe" });
    expect(res.every((r) => r.ok)).toBe(true);
    // setelah pemasangan: token Telegram tersimpan oleh Claudia
    fs.appendFileSync(path.join(sb.state, "keychain"), "dev.claudia|channel.telegram.token\n");

    // ulang: tidak ada entri ganda, nilai prev asli tetap
    await install(sb);
    const second = readManifest(sb.manifest)!;
    expect(second.length).toBe(first.length);
    expect(second.slice(0, first.length)).toEqual(first);
    expect(second).toEqual(first);

    fs.writeFileSync(sb.log, "");
    const r = await cli(sb, ["uninstall", "--bersih", "--ya"]);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    const log = calls(sb);
    expect(log).toContain("claude plugin uninstall caveman@caveman");
    expect(log).toContain("claude plugin marketplace remove thedotmack");
    expect(log.some((l) => l.endsWith("serve reset"))).toBe(true);
    expect(log).toContain("sudo pmset -c sleep 1 disksleep 10 displaysleep 10 autorestart 0 womp 1");
    expect(log).toContain("fnm uninstall 22");
    expect(log.some((l) => l.startsWith("brew uninstall --formula") && ["poppler", "cairo", "glib", "fnm", "git"].every((f) => l.split(" ").includes(f)))).toBe(true);
    if (isMac) expect(log.filter((l) => l.startsWith("security delete-generic-password")).every((l) => l === "security delete-generic-password -s dev.claudia")).toBe(true);
    // keadaan kembali seperti semula
    expect(stateOf(sb, "brew_formulae")).toBe("");
    expect(stateOf(sb, "brew_casks")).toBe("");
    expect(stateOf(sb, "fnm_versions")).toBe("");
    expect(stateOf(sb, "claude_plugins")).toBe("");
    expect(stateOf(sb, "claude_markets")).toBe("");
    expect(stateOf(sb, "pmset").split("\n").filter(Boolean).sort()).toEqual(PMSET_AC.split("\n").filter(Boolean).sort());
    expect(stateOf(sb, "ts_serve").trim()).toBe("{}");
    if (isMac) expect(stateOf(sb, "keychain")).toBe("other.app|x\n");
    expect(tree(sb.home).sort()).toEqual(before.sort());
    expect(r.stdout).toContain("Ringkasan pencopotan");
    expect(r.stdout).toContain('Keychain "Claude Code-credentials"');
  }, 180_000);
});
