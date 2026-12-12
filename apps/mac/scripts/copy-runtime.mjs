// Copy the *installed* production dependency graph, without changing the lockfile
// or resolving new versions. All links stay inside the resulting app bundle.
import fs from "node:fs";
import path from "node:path";

const [repo, destination] = process.argv.slice(2).map((value) => path.resolve(value));
if (!repo || !destination) throw new Error("Pemakaian: copy-runtime.mjs <repo> <tujuan>");
const copied = new Map();
const workspace = ["apps/daemon", "apps/cli", "packages/core", "packages/mcp"];
for (const relative of workspace) copied.set(fs.realpathSync(path.join(repo, relative)), path.join(destination, relative));
const completed = new Set();
let sequence = 0;

function locate(name, source) {
  for (let current = source; ; current = path.dirname(current)) {
    const candidate = path.join(current, "node_modules", name);
    if (fs.existsSync(candidate)) return fs.realpathSync(candidate);
    if (current === path.dirname(current)) return null;
  }
}

function copy(source) {
  source = fs.realpathSync(source);
  let target = copied.get(source);
  if (!target) {
    target = path.join(destination, "node_modules", ".claudia", String(++sequence));
    copied.set(source, target);
  }
  if (completed.has(source)) return target;
  completed.add(source); // Mark before traversing dependency cycles.
  const manifest = JSON.parse(fs.readFileSync(path.join(source, "package.json"), "utf8"));
  fs.mkdirSync(target, { recursive: true });
  if (workspace.some((relative) => path.join(repo, relative) === source)) {
    fs.cpSync(path.join(source, "dist"), path.join(target, "dist"), { recursive: true, dereference: true });
    fs.copyFileSync(path.join(source, "package.json"), path.join(target, "package.json"));
  } else {
    fs.cpSync(source, target, { recursive: true, dereference: true,
      filter: (file) => file !== path.join(source, "node_modules") && file !== path.join(source, ".git") });
  }
  const optional = manifest.optionalDependencies ?? {};
  const peers = manifest.peerDependencies ?? {};
  const dependencies = { ...peers, ...manifest.dependencies, ...optional };
  for (const name of Object.keys(dependencies)) {
    const dependency = locate(name, source);
    if (!dependency) {
      if (name in optional || manifest.peerDependenciesMeta?.[name]?.optional) continue;
      throw new Error(`Dependensi produksi belum terpasang: ${manifest.name} → ${name}`);
    }
    const dependencyTarget = copy(dependency);
    const link = path.join(target, "node_modules", name);
    fs.mkdirSync(path.dirname(link), { recursive: true });
    fs.rmSync(link, { recursive: true, force: true });
    fs.symlinkSync(path.relative(path.dirname(link), dependencyTarget), link, "dir");
  }
  return target;
}

for (const relative of workspace) copy(path.join(repo, relative));
// Core Orca and MCP second-opinion import this shared ESM helper at runtime.
fs.cpSync(path.join(repo, "packages/shared"), path.join(destination, "packages/shared"), { recursive: true });
console.log(`Runtime: ${completed.size} paket produksi disalin dari instalasi lokal.`);
