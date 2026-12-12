import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { copyStandaloneAssets } from "./postbuild.mjs";

test("aset standalone disalin, aset lama dibuang, public opsional", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "claudia-standalone-"));
  try {
    const server = path.join(root, ".next/standalone/apps/web");
    fs.mkdirSync(server, { recursive: true });
    fs.writeFileSync(path.join(server, "server.js"), "// server");
    fs.mkdirSync(path.join(root, ".next/static"));
    fs.writeFileSync(path.join(root, ".next/static/test.css"), "body{}");
    fs.mkdirSync(path.join(root, "public"));
    fs.writeFileSync(path.join(root, "public/icon.svg"), "<svg/>");
    copyStandaloneAssets(root);
    assert.equal(fs.readFileSync(path.join(server, ".next/static/test.css"), "utf8"), "body{}");
    assert.equal(fs.readFileSync(path.join(server, "public/icon.svg"), "utf8"), "<svg/>");
    fs.rmSync(path.join(root, "public"), { recursive: true });
    fs.rmSync(path.join(root, ".next/static/test.css"));
    copyStandaloneAssets(root);
    assert.equal(fs.existsSync(path.join(server, "public")), false);
    assert.equal(fs.existsSync(path.join(server, ".next/static/test.css")), false);
    assert.equal(fs.existsSync(path.join(server, "server.js")), true);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
