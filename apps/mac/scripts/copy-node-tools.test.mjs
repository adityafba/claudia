import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { copyNodeTools } from "./copy-node-tools.mjs";

test("bundles matching npm/npx and relocatable wrappers, without installing", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "claudia-node-"));
  try {
    const prefix = path.join(root, "distribution");
    const npm = path.join(prefix, "lib/node_modules/npm");
    fs.mkdirSync(path.join(prefix, "bin"), { recursive: true });
    fs.mkdirSync(path.join(npm, "bin"), { recursive: true });
    fs.writeFileSync(path.join(prefix, "bin/node"), "fake node");
    for (const file of ["package.json", "bin/npm-cli.js", "bin/npx-cli.js"]) fs.writeFileSync(path.join(npm, file), "fixture");
    const dest = path.join(root, "Claudia relocated.app/runtime");
    copyNodeTools(path.join(prefix, "bin/node"), dest);
    for (const name of ["npm", "npx"]) {
      assert.equal(fs.statSync(path.join(dest, name)).mode & 0o777, 0o755);
      assert.match(fs.readFileSync(path.join(dest, name), "utf8"), /exec "\$RUNTIME_DIR\/node"/);
      assert.equal(fs.readFileSync(path.join(dest, `lib/node_modules/npm/bin/${name}-cli.js`), "utf8"), "fixture");
    }
    fs.rmSync(path.join(npm, "bin/npx-cli.js"));
    assert.throws(() => copyNodeTools(path.join(prefix, "bin/node"), dest), /distribusi Node/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
