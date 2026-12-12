/** Uji install.sh mode coba (CLAUDIA_COBA=1) dan kelompok copot yang ditolak (stub, HOME palsu). Sandbox: `helpers/install-sandbox.ts`. */
import fs from "node:fs";
import { describe, it, expect } from "vitest";
import { readManifest, cleanUninstall } from "../src/index.js";
import { sandbox, install, calls } from "./helpers/install-sandbox.js";

describe("install.sh + uninstall --bersih (stub, HOME palsu)", () => {
  it("CLAUDIA_COBA=1 tidak memanggil pmset, plugin, tailscale serve, atau cask", async () => {
    const sb = sandbox({ claude: true });
    const out = await install(sb, { CLAUDIA_COBA: "1" });
    const log = calls(sb);
    expect(log.filter((l) => /^(sudo )?pmset/.test(l))).toEqual([]);
    expect(log.filter((l) => l.startsWith("claude plugin") || l === "claudia plugins")).toEqual([]);
    expect(log.filter((l) => /serve/.test(l))).toEqual([]);
    expect(log.filter((l) => l.startsWith("brew install --cask"))).toEqual([]);
    const k = readManifest(sb.manifest)!.map((e) => e.kind);
    for (const x of ["pmset", "tailscale_serve", "brew_cask", "claude_plugin", "claude_marketplace"]) expect(k).not.toContain(x);
    expect(out).toMatch(/mode coba/i);
  }, 120_000);

  it("kelompok yang ditolak dibiarkan dan tetap tercatat di manifest", async () => {
    const sb = sandbox();
    await install(sb, { CLAUDIA_COBA: "1" });
    fs.writeFileSync(sb.log, "");
    const asked: string[] = [];
    const report = await cleanUninstall({
      home: sb.home, claudiaHome: sb.claudiaHome, env: sb.env, appsDir: sb.apps, macos: true, uid: 501,
      confirm: async (title) => {
        asked.push(title);
        return !title.startsWith("Paket Homebrew");
      },
      confirmDeleteData: async () => false,
      log: () => {},
    });
    expect(calls(sb).some((l) => l.startsWith("brew uninstall"))).toBe(false);
    expect(asked).toContain("Paket Homebrew yang dipasang Claudia");
    const left = readManifest(sb.manifest)!;
    expect(new Set(left.map((e) => e.kind))).toEqual(new Set(["brew_formula"]));
    expect(report.left.some((l) => l.item === sb.claudiaHome)).toBe(true);
    expect(report.left.some((l) => l.reason === "dilewati pemilik" && l.item.startsWith("formula poppler"))).toBe(true);
  }, 120_000);
});
