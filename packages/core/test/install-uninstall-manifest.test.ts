/** Uji format manifest instalasi dan helper copot bersih. Sandbox: `helpers/install-sandbox.ts`. */
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { describe, it, expect } from "vitest";
import { readManifest, writeManifest, addManifestEntry, removeZprofileLines, serveConfigEmpty, serveConfigOnlyClaudia, pmsetRestoreCommands } from "../src/index.js";
import { INSTALL, sandbox } from "./helpers/install-sandbox.js";

describe("manifest instalasi: format dibagi bash dan TypeScript", () => {
  it("entri bash dengan karakter khusus terbaca utuh, lalu TS menambah tanpa merusak format", () => {
    const sb = sandbox();
    fs.mkdirSync(sb.claudiaHome, { recursive: true });
    const tricky = '{"TCP":{"443":{}},\n\t"a":"b\\\\c"}';
    const script = `
      set -Eeuo pipefail
      MANIFEST="${sb.manifest}"
      eval "$(sed -n '/^json_str()/,/^}/p;/^manifest_has()/p;/^manifest_add()/,/^}/p' "${INSTALL}")"
      manifest_add brew_formula git
      manifest_add tailscale_serve https:443 prev "$TRICKY" bin "/x y/Tailscale"
      manifest_add brew_formula git
      manifest_add zprofile_line 'eval "$(fnm env --use-on-cd --shell zsh)" # claudia'`;
    const r = spawnSync("bash", ["-c", script], { env: { ...sb.env, TRICKY: `${tricky}\u0001` }, encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    let m = readManifest(sb.manifest)!;
    expect(m.map((e) => e.kind)).toEqual(["brew_formula", "tailscale_serve", "zprofile_line"]);
    expect(m[1]!.prev).toBe(tricky);
    expect(m[1]!.bin).toBe("/x y/Tailscale");
    expect(m[2]!.value).toBe('eval "$(fnm env --use-on-cd --shell zsh)" # claudia');
    expect((fs.statSync(sb.manifest).mode & 0o777).toString(8)).toBe("600");
    expect(addManifestEntry({ kind: "claude_plugin", value: "caveman@caveman" }, sb.manifest)).toBe(true);
    expect(addManifestEntry({ kind: "claude_plugin", value: "caveman@caveman" }, sb.manifest)).toBe(false);
    // bash menambah lagi setelah TS menulis
    const r2 = spawnSync("bash", ["-c", `MANIFEST="${sb.manifest}"; eval "$(sed -n '/^json_str()/,/^}/p;/^manifest_has()/p;/^manifest_add()/,/^}/p' "${INSTALL}")"; manifest_add pmset sleep prev "c:1"`], { env: sb.env, encoding: "utf8" });
    expect(r2.status, r2.stderr).toBe(0);
    m = readManifest(sb.manifest)!;
    expect(m.map((e) => e.kind)).toEqual(["brew_formula", "tailscale_serve", "zprofile_line", "claude_plugin", "pmset"]);
    writeManifest([], sb.manifest);
    expect(readManifest(sb.manifest)).toEqual([]);
  });
});

describe("helper copot bersih", () => {
  it("removeZprofileLines hanya membuang baris bertanda, byte lain tetap", () => {
    const a = 'export A=1\neval "$(fnm env --use-on-cd --shell zsh)" # claudia\n# akhir\n';
    expect(removeZprofileLines(a, [{ kind: "zprofile_line", value: 'eval "$(fnm env --use-on-cd --shell zsh)" # claudia' }])).toBe("export A=1\n# akhir\n");
    const b = "export A=1\nL # claudia\n";
    expect(removeZprofileLines(b, [{ kind: "zprofile_line", value: "L # claudia", nl: "1" }])).toBe("export A=1");
    expect(removeZprofileLines("x\n", [{ kind: "zprofile_line", value: "L # claudia" }])).toBe("x\n");
  });

  it("tailscale serve: reset hanya bila sebelumnya kosong dan sekarang hanya milik Claudia", () => {
    expect(serveConfigEmpty("{}")).toBe(true);
    expect(serveConfigEmpty("")).toBe(false);
    expect(serveConfigEmpty(undefined)).toBe(false);
    expect(serveConfigEmpty('{"TCP":{"8443":{"HTTPS":true}}}')).toBe(false);
    const ours = '{"TCP":{"443":{"HTTPS":true}},"Web":{"m.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:3737"}}}}}';
    expect(serveConfigOnlyClaudia(ours)).toBe(true);
    expect(serveConfigOnlyClaudia(ours.replace('"/":', '"/x":{"Proxy":"http://127.0.0.1:3000"},"/":'))).toBe(false);
    expect(serveConfigOnlyClaudia(ours.replace('"Web"', '"AllowFunnel":{"m.ts.net:443":true},"Web"'))).toBe(false);
  });

  it("pmset dipulihkan per sumber daya", () => {
    const r = pmsetRestoreCommands([
      { kind: "pmset", value: "sleep", prev: "c:1 b:10" },
      { kind: "pmset", value: "womp", prev: "c:1" },
      { kind: "pmset", value: "autorestart", prev: "" },
    ]);
    expect(r.commands).toEqual([["pmset", "-c", "sleep", "1", "womp", "1"], ["pmset", "-b", "sleep", "10"]]);
    expect(r.unknown).toEqual(["autorestart"]);
  });
});
