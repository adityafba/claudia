// npm and npx must belong to the same distribution as the bundled Node.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function copyNodeTools(nodeBinary, target) {
  const node = fs.realpathSync(nodeBinary);
  const prefix = path.dirname(path.dirname(node));
  const npm = path.join(prefix, "lib/node_modules/npm");
  for (const file of ["package.json", "bin/npm-cli.js", "bin/npx-cli.js"]) {
    if (!fs.existsSync(path.join(npm, file))) throw new Error(`npm/npx dari distribusi Node yang sama belum ada: ${npm}`);
  }
  fs.mkdirSync(target, { recursive: true });
  fs.copyFileSync(node, path.join(target, "node"));
  fs.cpSync(npm, path.join(target, "lib/node_modules/npm"), { recursive: true, dereference: true });
  for (const name of ["npm", "npx"]) {
    // Resolve relative to this wrapper, including when Claudia.app moves or has spaces in its path.
    const wrapper = `#!/bin/sh\nRUNTIME_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"\nexec "$RUNTIME_DIR/node" "$RUNTIME_DIR/lib/node_modules/npm/bin/${name}-cli.js" "$@"\n`;
    fs.writeFileSync(path.join(target, name), wrapper, { mode: 0o755 });
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [node, target] = process.argv.slice(2);
  if (!node || !target) throw new Error("Pemakaian: copy-node-tools.mjs <node> <tujuan runtime>");
  copyNodeTools(node, target);
}
