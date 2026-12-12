import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
export function fakeOrca(initial: Record<string, unknown> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "claudia-fake-orca-"));
  const bin = path.join(dir, "orca");
  fs.copyFileSync(fileURLToPath(new URL("./fake-orca.mjs", import.meta.url)), bin); fs.chmodSync(bin, 0o755);
  const state = (value: Record<string, unknown>) => fs.writeFileSync(path.join(dir, "state.json"), JSON.stringify(value));
  state(initial);
  return { dir, bin, state, calls: () => fs.existsSync(path.join(dir, "calls.jsonl"))
    ? fs.readFileSync(path.join(dir, "calls.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line) as { args: string[]; input: string; envKeys: string[]; cwd: string; files: string[] }) : [] };
}
