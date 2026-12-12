import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import {
  initHome, PersonaSpecSchema, writePersona, personaDir, validateReferences, mergeWithPack,
  computeToolPolicy, COMPUTER_USE_TOOLS, buildArgs, type DB,
} from "../src/index.js";

let db: DB;
beforeAll(() => { ({ db } = initHome()); });

describe("policy desktop", () => {
  it("default mati, nama aplikasi tervalidasi; aktif wajib daftar", () => {
    expect(PersonaSpecSchema.parse({ id: "a", name: "A" }).policy.computer_use).toEqual({ enabled: false, apps: [] });
    for (const computer_use of [
      { enabled: true, apps: [] }, { enabled: true, apps: [" "] }, { apps: ["Pages\nNumbers"] },
      { enabled: "ya" }, { apps: ["Pages", "pages"] },
    ]) expect(PersonaSpecSchema.safeParse({ id: "a", name: "A", policy: { computer_use } }).success).toBe(false);
    const spec = PersonaSpecSchema.parse({ id: "a", name: "A" });
    spec.policy.computer_use.enabled = true;
    expect(() => validateReferences(spec)).toThrow(/aplikasi/);
  });
  it.each(["normal", "dry", "approved"] as const)("menolak computer use di %s walau persona/approval mengizinkan", (phase) => {
    const persona = PersonaSpecSchema.parse({ id: "a", name: "A", policy: {
      computer_use: { enabled: true, apps: ["Pages"] }, auto: [...COMPUTER_USE_TOOLS], approval: [...COMPUTER_USE_TOOLS],
    } });
    for (const approvalMode of ["policy", "none", "required"] as const) {
      const policy = computeToolPolicy({ persona, phase, approvalMode });
      for (const tool of COMPUTER_USE_TOOLS) { expect(policy.disallowed).toContain(tool); expect(policy.allowed).not.toContain(tool); }
      const args = buildArgs({ bin: "claude", cwd: "/tmp", prompt: "x", allowedTools: policy.allowed, disallowedTools: policy.disallowed, timeoutSec: 60, logPath: "/tmp/log" });
      expect(args[args.indexOf("--disallowedTools") + 1]).toContain(COMPUTER_USE_TOOLS[1]);
    }
  });
  it("runner juga memblokir untuk interview tanpa policy", () => {
    const args = buildArgs({ bin: "claude", cwd: "/tmp", prompt: "x", allowedTools: [], disallowedTools: [], timeoutSec: 60, logPath: "/tmp/log" });
    expect(args[args.indexOf("--disallowedTools") + 1]?.split(",")).toEqual([...COMPUTER_USE_TOOLS]);
  });
  it("generator mempertahankan policy dan tidak membuat MCP built-in palsu", () => {
    const spec = mergeWithPack(PersonaSpecSchema.parse({ id: "desktop", name: "Desktop", policy: { computer_use: { enabled: true, apps: ["Pages", "Numbers"] } } }));
    writePersona(db, spec);
    const dir = personaDir(spec.id);
    const read = (file: string) => fs.readFileSync(path.join(dir, file), "utf8");
    let settings = JSON.parse(read(".claude/settings.json"));
    expect(settings.permissions.ask).toEqual([...COMPUTER_USE_TOOLS]);
    expect(settings.permissions.deny).not.toContain(COMPUTER_USE_TOOLS[0]);
    expect(settings.$claudia.computerUse.apps).toEqual(["Pages", "Numbers"]);
    expect(read("CLAUDE.md")).toContain("Computer use hanya untuk aplikasi: Pages, Numbers; jangan membuka aplikasi lain");
    expect(JSON.parse(read(".mcp.json")).mcpServers["computer-use"]).toBeUndefined();
    spec.policy.computer_use.enabled = false;
    writePersona(db, spec);
    settings = JSON.parse(read(".claude/settings.json"));
    expect(settings.permissions.deny).toEqual(expect.arrayContaining([...COMPUTER_USE_TOOLS]));
    expect(settings.permissions.ask).toEqual([]);
  });
});

