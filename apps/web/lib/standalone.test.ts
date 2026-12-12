import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { it, expect } from "vitest";
import { webLaunchArgs } from "../../cli/src/web-launch";

it("layanan memilih server standalone bila ada dan next start sebagai cadangan", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "claudia-launch-"));
  try {
    expect(webLaunchArgs(root, "node").slice(-5)).toEqual(["start", "-p", "3737", "-H", "127.0.0.1"]);
    const server = path.join(root, "apps/web/.next/standalone/apps/web/server.js");
    fs.mkdirSync(path.dirname(server), { recursive: true });
    fs.writeFileSync(server, "// server");
    expect(webLaunchArgs(root, "node")).toEqual(["node", server]);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
