/**
 * Sandbox bersama untuk uji installer + copot bersih (`install-uninstall-*.test.ts`) TANPA menyentuh Mac
 * sungguhan: HOME palsu di folder sementara dan PATH berisi stub (brew, pmset, security, launchctl, sudo,
 * tailscale, claude, fnm, curl, npx, …) yang hanya mencatat argumennya ke log dan menyimpan keadaan palsu.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { ManifestEntry } from "../../src/index.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..", "..", "..", "..");
export const INSTALL = path.join(repo, "install.sh");
export const CLI = path.join(repo, "apps", "cli", "dist", "main.js");
const STUBBED = ["uname", "sw_vers", "df", "xcode-select", "fdesetup", "open", "launchctl", "sudo", "curl", "npx", "brew", "fnm", "security", "pmset", "pdftotext", "whisper-cli", "ffmpeg"];
export const isMac = process.platform === "darwin";

export interface Sandbox {
  root: string;
  home: string;
  claudiaHome: string;
  apps: string;
  state: string;
  log: string;
  env: NodeJS.ProcessEnv;
  manifest: string;
}

export interface Setup {
  claude?: boolean;
  formulae?: string[];
  casks?: string[];
  fnmVersions?: string[];
  fnmDefault?: string;
  plugins?: string[];
  markets?: string[];
  keychain?: string[];
  tsServe?: string;
  zprofile?: string;
  files?: Record<string, string>;
}

export const PMSET_AC = "c sleep 1\nc disksleep 10\nc displaysleep 10\nc autorestart 0\nc womp 1\n";

export function sandbox(s: Setup = {}): Sandbox {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "claudia-copot-"));
  const home = path.join(root, "home");
  const bin = path.join(root, "bin");
  const nodeBin = path.join(root, "nodebin");
  const apps = path.join(root, "Applications");
  const state = path.join(root, "state");
  const src = path.join(root, "src");
  for (const d of [home, bin, nodeBin, apps, state, path.join(src, "apps", "cli", "dist")]) fs.mkdirSync(d, { recursive: true });
  const stub = path.join(root, "install-stub.sh");
  fs.copyFileSync(path.join(here, "..", "fixtures", "install-stub.sh"), stub);
  fs.chmodSync(stub, 0o755);
  for (const c of [...STUBBED, ...(s.claude ? ["claude"] : [])]) fs.symlinkSync(stub, path.join(bin, c));
  fs.symlinkSync(process.execPath, path.join(nodeBin, "node"));
  // `sleep 3` di install.sh hanya menunggu daemon sungguhan (curl stub selalu gagal); di sandbox tak perlu menunggu.
  fs.writeFileSync(path.join(bin, "sleep"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  // keadaan palsu
  const w = (f: string, lines: string[] = []) => fs.writeFileSync(path.join(state, f), lines.map((l) => `${l}\n`).join(""));
  w("brew_formulae", s.formulae);
  w("brew_casks", s.casks);
  w("fnm_versions", s.fnmVersions);
  fs.writeFileSync(path.join(state, "fnm_default"), s.fnmDefault ?? "");
  w("claude_plugins", s.plugins);
  w("claude_markets", s.markets);
  w("keychain", s.keychain);
  fs.writeFileSync(path.join(state, "pmset"), PMSET_AC);
  fs.writeFileSync(path.join(state, "ts_serve"), `${s.tsServe ?? "{}"}\n`);
  for (const c of s.casks ?? []) {
    if (c === "tailscale") {
      fs.mkdirSync(path.join(apps, "Tailscale.app", "Contents", "MacOS"), { recursive: true });
      fs.symlinkSync(stub, path.join(apps, "Tailscale.app", "Contents", "MacOS", "Tailscale"));
    }
    if (c === "google-chrome") fs.mkdirSync(path.join(apps, "Google Chrome.app"));
  }
  if (s.zprofile !== undefined) fs.writeFileSync(path.join(home, ".zprofile"), s.zprofile);
  for (const [f, content] of Object.entries(s.files ?? {})) {
    fs.mkdirSync(path.dirname(path.join(home, f)), { recursive: true });
    fs.writeFileSync(path.join(home, f), content);
  }
  // sumber Claudia palsu: CLI hanya mencatat; `service install` menulis plist seperti aslinya
  fs.writeFileSync(path.join(src, "package.json"), JSON.stringify({ name: "claudia", version: "0.1.0", packageManager: "pnpm@10.28.0" }));
  fs.writeFileSync(
    path.join(src, "apps", "cli", "dist", "main.js"),
    `const fs = require("fs"), path = require("path");
const a = process.argv.slice(2);
fs.appendFileSync(process.env.STUB_LOG, "claudia " + a.join(" ") + "\\n");
if (a[0] === "init") fs.mkdirSync(process.env.CLAUDIA_HOME, { recursive: true });
if (a[0] === "siapkan") {
  (async () => {
    const { spawnSync } = require("child_process");
    const { preparePrereqs, prereqContext } = await import(${JSON.stringify(new URL("../../dist/prereqs.js", import.meta.url).href)});
    await preparePrereqs({ context: () => prereqContext({ home: process.env.HOME, dataHome: process.env.CLAUDIA_HOME, env: { ...process.env, npm_config_cache: path.join(process.env.CLAUDIA_HOME, "cache/npm") } }),
      spawnImpl: async ([bin, ...args], env) => spawnSync(bin, args, { env, stdio: "pipe" }).status === 0 });
  })().catch(() => { process.exitCode = 1; });
}

if (a[0] === "service" && a[1] === "install") {
  const d = path.join(process.env.HOME, "Library", "LaunchAgents");
  fs.mkdirSync(d, { recursive: true });
  for (const l of ["dev.claudia.daemon", "dev.claudia.web"]) fs.writeFileSync(path.join(d, l + ".plist"), "<plist/>");
}
`,
  );
  const log = path.join(root, "calls.log");
  fs.writeFileSync(log, "");
  const claudiaHome = path.join(home, "claudia");
  const env: NodeJS.ProcessEnv = {
    PATH: `${bin}:${path.join(home, ".local", "bin")}:/usr/bin:/bin:/usr/sbin:/sbin`,
    HOME: home,
    CLAUDIA_HOME: claudiaHome,
    CLAUDIA_NONINTERACTIVE: "1",
    CLAUDIA_LOCAL_SRC: src,
    CLAUDIA_SKIP_BUILD: "1",
    CLAUDIA_APPS_DIR: apps,
    CLAUDIA_SECRETS: "file",
    STUB_STATE: state,
    STUB_LOG: log,
    STUB_SELF: stub,
    STUB_APPS: apps,
    STUB_NODE: path.join(nodeBin, "node"),
    LANG: "C",
    TERM: "dumb",
  };
  return { root, home, claudiaHome, apps, state, log, env, manifest: path.join(claudiaHome, ".install-manifest.json") };
}

/** Proses anak tanpa memblokir worker vitest (spawnSync yang lama memutus RPC vitest). */
function exec(cmd: string, args: string[], env: NodeJS.ProcessEnv): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    const timer = setTimeout(() => child.kill("SIGKILL"), 120_000);
    child.on("error", reject);
    child.on("close", (status) => {
      clearTimeout(timer);
      resolve({ status, stdout, stderr });
    });
  });
}

export async function install(sb: Sandbox, extra: NodeJS.ProcessEnv = {}) {
  const r = await exec("bash", [INSTALL], { ...sb.env, ...extra });
  if (r.status !== 0) throw new Error(`install.sh gagal (${r.status}):\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
}

export function cli(sb: Sandbox, args: string[]) {
  if (!fs.existsSync(CLI)) throw new Error(`CLI belum dibangun: ${CLI}. Jalankan dulu: pnpm build:core`);
  return exec(process.execPath, [CLI, ...args], sb.env);
}

export const calls = (sb: Sandbox) => fs.readFileSync(sb.log, "utf8").split("\n").filter(Boolean);
export const stateOf = (sb: Sandbox, f: string) => fs.readFileSync(path.join(sb.state, f), "utf8");
export const kinds = (m: ManifestEntry[]) => m.map((e) => `${e.kind} ${e.value.replace(/^.*\/home\//, "~/")}`);

/** Semua path di bawah HOME (untuk membandingkan sebelum/sesudah). */
export function tree(dir: string, base = dir): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).sort().flatMap((n) => {
    const p = path.join(dir, n);
    const rel = path.relative(base, p);
    return fs.lstatSync(p).isDirectory() ? [`${rel}/`, ...tree(p, base)] : [rel];
  });
}
