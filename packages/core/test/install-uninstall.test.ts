/**
 * Uji installer + copot bersih TANPA menyentuh Mac sungguhan: HOME palsu di folder sementara dan
 * PATH berisi stub (brew, pmset, security, launchctl, sudo, tailscale, claude, fnm, curl, npx, …)
 * yang hanya mencatat argumennya ke log dan menyimpan keadaan palsu.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import {
  readManifest, writeManifest, addManifestEntry, installClaudePlugins, cleanUninstall,
  removeZprofileLines, serveConfigEmpty, serveConfigOnlyClaudia, pmsetRestoreCommands, type ManifestEntry,
} from "../src/index.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..", "..", "..");
const INSTALL = path.join(repo, "install.sh");
const CLI = path.join(repo, "apps", "cli", "dist", "main.js");
const STUBBED = ["uname", "sw_vers", "df", "xcode-select", "fdesetup", "open", "launchctl", "sudo", "curl", "npx", "brew", "fnm", "security", "pmset", "pdftotext", "whisper-cli", "ffmpeg"];
const isMac = process.platform === "darwin";

interface Sandbox {
  root: string;
  home: string;
  claudiaHome: string;
  apps: string;
  state: string;
  log: string;
  env: NodeJS.ProcessEnv;
  manifest: string;
}

interface Setup {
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

const PMSET_AC = "c sleep 1\nc disksleep 10\nc displaysleep 10\nc autorestart 0\nc womp 1\n";

function sandbox(s: Setup = {}): Sandbox {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "claudia-copot-"));
  const home = path.join(root, "home");
  const bin = path.join(root, "bin");
  const nodeBin = path.join(root, "nodebin");
  const apps = path.join(root, "Applications");
  const state = path.join(root, "state");
  const src = path.join(root, "src");
  for (const d of [home, bin, nodeBin, apps, state, path.join(src, "apps", "cli", "dist")]) fs.mkdirSync(d, { recursive: true });
  const stub = path.join(root, "install-stub.sh");
  fs.copyFileSync(path.join(here, "fixtures", "install-stub.sh"), stub);
  fs.chmodSync(stub, 0o755);
  for (const c of [...STUBBED, ...(s.claude ? ["claude"] : [])]) fs.symlinkSync(stub, path.join(bin, c));
  fs.symlinkSync(process.execPath, path.join(nodeBin, "node"));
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
    const { preparePrereqs, prereqContext } = await import(${JSON.stringify(new URL("../dist/prereqs.js", import.meta.url).href)});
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

async function install(sb: Sandbox, extra: NodeJS.ProcessEnv = {}) {
  const r = await exec("bash", [INSTALL], { ...sb.env, ...extra });
  if (r.status !== 0) throw new Error(`install.sh gagal (${r.status}):\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
}

function cli(sb: Sandbox, args: string[]) {
  if (!fs.existsSync(CLI)) throw new Error(`CLI belum dibangun: ${CLI}. Jalankan dulu: pnpm build:core`);
  return exec(process.execPath, [CLI, ...args], sb.env);
}

const calls = (sb: Sandbox) => fs.readFileSync(sb.log, "utf8").split("\n").filter(Boolean);
const stateOf = (sb: Sandbox, f: string) => fs.readFileSync(path.join(sb.state, f), "utf8");
const kinds = (m: ManifestEntry[]) => m.map((e) => `${e.kind} ${e.value.replace(/^.*\/home\//, "~/")}`);

/** Semua path di bawah HOME (untuk membandingkan sebelum/sesudah). */
function tree(dir: string, base = dir): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).sort().flatMap((n) => {
    const p = path.join(dir, n);
    const rel = path.relative(base, p);
    return fs.lstatSync(p).isDirectory() ? [`${rel}/`, ...tree(p, base)] : [rel];
  });
}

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

describe("install.sh + uninstall --bersih (stub, HOME palsu)", () => {
  it("Mac kosong: manifest mencatat semua tambahan, ulang tidak menggandakan, copot bersih memulihkan semuanya", async () => {
    const sb = sandbox({ keychain: ["other.app|x"] });
    const before = tree(sb.home);
    await install(sb);
    const first = readManifest(sb.manifest)!;
    expect(calls(sb)).toContain("claudia siapkan --ya");
    expect(kinds(first)).toEqual(expect.arrayContaining([
      "brew_formula git", "brew_formula fnm", "brew_formula poppler", "brew_formula cairo", "brew_formula glib",
      "brew_cask google-chrome", "claude_code native", "claude_plugin caveman@caveman", "claude_marketplace thedotmack",
      "new_cache ~/claudia/cache/npm", "pmset sleep", "tailscale_serve https:443", "launch_agent dev.claudia.daemon",
    ]));
    expect(new Set(first.map((e) => `${e.kind}:${e.value}`)).size).toBe(first.length);
    expect(fs.readFileSync(path.join(sb.home, ".zprofile"), "utf8")).toBe(
      'eval "$(/opt/homebrew/bin/brew shellenv)" # claudia\neval "$(fnm env --use-on-cd --shell zsh)" # claudia\nexport PATH="$HOME/.local/bin:$PATH" # claudia\n',
    );
    expect(first.find((e) => e.kind === "pmset" && e.value === "autorestart")!.prev).toBe("c:0");
    expect(first.find((e) => e.kind === "tailscale_serve")!.prev).toBe("{}");
    expect(first.find((e) => e.kind === "fnm_default")!.prev).toBe("");
    expect(first.find((e) => e.value === "cairo")!.dep_of).toBe("poppler");

    // plugin dipasang oleh `claudia plugins` (di sini memanggil fungsi aslinya dengan claude stub)
    const res = installClaudePlugins({ claudeBin: "claude", home: sb.home, manifestFile: sb.manifest, env: sb.env, stdio: "pipe" });
    expect(res.every((r) => r.ok)).toBe(true);
    // setelah pemasangan: token Telegram tersimpan oleh Claudia
    fs.appendFileSync(path.join(sb.state, "keychain"), "dev.claudia|channel.telegram.token\n");

    // ulang: tidak ada entri ganda, nilai prev asli tetap
    await install(sb);
    const second = readManifest(sb.manifest)!;
    expect(second.length).toBe(first.length);
    expect(second.slice(0, first.length)).toEqual(first);
    expect(second).toEqual(first);

    fs.writeFileSync(sb.log, "");
    const r = await cli(sb, ["uninstall", "--bersih", "--ya"]);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    const log = calls(sb);
    expect(log).toContain("claude plugin uninstall caveman@caveman");
    expect(log).toContain("claude plugin marketplace remove thedotmack");
    expect(log.some((l) => l.endsWith("serve reset"))).toBe(true);
    expect(log).toContain("sudo pmset -c sleep 1 disksleep 10 displaysleep 10 autorestart 0 womp 1");
    expect(log).toContain("fnm uninstall 22");
    expect(log.some((l) => l.startsWith("brew uninstall --formula") && ["poppler", "cairo", "glib", "fnm", "git"].every((f) => l.split(" ").includes(f)))).toBe(true);
    if (isMac) expect(log.filter((l) => l.startsWith("security delete-generic-password")).every((l) => l === "security delete-generic-password -s dev.claudia")).toBe(true);
    // keadaan kembali seperti semula
    expect(stateOf(sb, "brew_formulae")).toBe("");
    expect(stateOf(sb, "brew_casks")).toBe("");
    expect(stateOf(sb, "fnm_versions")).toBe("");
    expect(stateOf(sb, "claude_plugins")).toBe("");
    expect(stateOf(sb, "claude_markets")).toBe("");
    expect(stateOf(sb, "pmset").split("\n").filter(Boolean).sort()).toEqual(PMSET_AC.split("\n").filter(Boolean).sort());
    expect(stateOf(sb, "ts_serve").trim()).toBe("{}");
    if (isMac) expect(stateOf(sb, "keychain")).toBe("other.app|x\n");
    expect(tree(sb.home).sort()).toEqual(before.sort());
    expect(r.stdout).toContain("Ringkasan pencopotan");
    expect(r.stdout).toContain('Keychain "Claude Code-credentials"');
  }, 180_000);

  it("Mac yang sudah terpakai: hanya tambahan Claudia yang dicatat dan dicopot; milik pemilik utuh", async () => {
    const zprofile = 'eval "$(/opt/homebrew/bin/brew shellenv)"\nexport PATH="$HOME/.local/bin:$PATH"\nalias ll="ls -l"';
    const userServe = '{"TCP":{"8443":{"HTTPS":true}},"Web":{"mini.tail1234.ts.net:8443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:3000"}}}}}';
    const sb = sandbox({
      claude: true,
      formulae: ["git", "fnm", "poppler", "glib", "owner-tool", "whisper-cpp", "ffmpeg"],
      casks: ["google-chrome", "tailscale"],
      fnmVersions: ["v20.10.0", "v22.11.0"],
      fnmDefault: "v20.10.0",
      plugins: ["claude-mem@thedotmack", "superpowers@claude-plugins-official"],
      markets: ["thedotmack", "claude-plugins-official"],
      keychain: ["Claude Code-credentials|me", "dev.claudiax|keep", "other|dev.claudia", "dev.claudia|channel.telegram.token", "dev.claudia|hook.dosen.cek-email"],
      tsServe: userServe,
      zprofile,
      files: { ".local/bin/tool": "#!/bin/sh\n", ".local/share/fnm/aliases/default": "v20.10.0\n", ".npm/_npx/aaaa/package.json": "{}", ".claude/settings.json": "{}" },
    });
    const before = tree(sb.home);
    await install(sb);
    const m = readManifest(sb.manifest)!;
    expect(kinds(m)).toEqual(expect.arrayContaining([
      "fnm_default default", "shim ~/.local/bin/claudia", "new_cache ~/claudia/cache/npm",
      "claude_marketplace caveman", "claude_plugin caveman@caveman", "pmset sleep", "launch_agent dev.claudia.daemon",
    ]));
    expect(m.some((e) => e.kind === "brew_formula" || e.kind === "brew_cask" || e.kind === "claude_code")).toBe(false);
    expect(m[0]!.nl).toBe("1");
    expect(m[1]!.prev).toBe("v20.10.0");
    expect(m.find((e) => e.kind === "tailscale_serve")!.prev).toBe(userServe);
    expect(calls(sb).some((l) => /^brew install/.test(l))).toBe(false);
    installClaudePlugins({ claudeBin: "claude", home: sb.home, manifestFile: sb.manifest, env: sb.env, stdio: "pipe" });
    expect(readManifest(sb.manifest)).toEqual(m);

    fs.writeFileSync(sb.log, "");
    const r = await cli(sb, ["uninstall", "--bersih", "--ya"]);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    const log = calls(sb);
    expect(log.filter((l) => l.startsWith("brew "))).toEqual([]);
    expect(log).toContain("fnm default v20.10.0");
    expect(log.some((l) => l.startsWith("fnm uninstall"))).toBe(false);
    expect(log.filter((l) => /^claude plugin (uninstall|marketplace remove)/.test(l))).toEqual(["claude plugin uninstall caveman@caveman", "claude plugin marketplace remove caveman"]);
    expect(log.some((l) => l.includes("serve reset") || l.includes("serve --https=443 off"))).toBe(false);
    expect(r.stdout).toContain("serve --https=443 off");
    // milik pemilik utuh
    expect(fs.readFileSync(path.join(sb.home, ".zprofile"), "utf8")).toBe(zprofile);
    expect(fs.readFileSync(path.join(sb.home, ".zprofile.claudia-backup"), "utf8")).toBe(`${zprofile}\n${m[0]!.value}\n`);
    expect(stateOf(sb, "brew_formulae")).toBe("git\nfnm\npoppler\nglib\nowner-tool\nwhisper-cpp\nffmpeg\n");
    expect(stateOf(sb, "fnm_versions")).toBe("v20.10.0\nv22.11.0\n");
    expect(stateOf(sb, "fnm_default").trim()).toBe("v20.10.0");
    expect(stateOf(sb, "claude_plugins")).toBe("claude-mem@thedotmack\nsuperpowers@claude-plugins-official\n");
    expect(stateOf(sb, "claude_markets")).toBe("thedotmack\nclaude-plugins-official\n");
    expect(stateOf(sb, "ts_serve")).not.toBe(userServe);
    if (isMac) expect(stateOf(sb, "keychain")).toBe("Claude Code-credentials|me\ndev.claudiax|keep\nother|dev.claudia\n");
    if (isMac) expect(r.stdout).toContain("2 item (channel.telegram.token, hook.dosen.cek-email)");
    expect(stateOf(sb, "pmset").split("\n").filter(Boolean).sort()).toEqual(PMSET_AC.split("\n").filter(Boolean).sort());
    expect(tree(sb.home).sort()).toEqual([...before, ".zprofile.claudia-backup"].sort());
  }, 180_000);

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

  it("CLI siapkan --dry-run menampilkan rencana JSON tanpa pemasangan", async () => {
    const sb = sandbox({ claude: true });
    const r = await cli(sb, ["siapkan", "--dry-run", "--json", "--opsional"]);
    expect(r.status, r.stderr).toBe(0);
    const events = r.stdout.trim().split("\n").map((line) => JSON.parse(line));
    expect(events.some((e) => e.id === "speech-model" && e.state === "planned")).toBe(true);
    expect(events.some((e) => e.id === "chrome" && e.state === "planned")).toBe(true);
    expect(calls(sb).some((line) => /brew install|plugin install|claude.ai\/install.sh/.test(line))).toBe(false);
    expect(fs.existsSync(sb.manifest)).toBe(false);
  });

  it("uninstall --bersih tanpa --ya di luar terminal menolak tanpa mengubah apa pun", async () => {
    const sb = sandbox();
    fs.mkdirSync(sb.claudiaHome, { recursive: true });
    const r = await cli(sb, ["uninstall", "--bersih"]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("--ya");
    expect(calls(sb)).toEqual([]);
    expect(fs.existsSync(sb.claudiaHome)).toBe(true);
  });

  it("instalasi lama tanpa manifest: cara lama + shim + Keychain Claudia, sisanya didaftar", async () => {
    const sb = sandbox({ keychain: [
      "dev.claudia|channel.telegram.token", "Claude Code-credentials|me",
      ...["verifyToken", "appSecret", "token", "salt", `customer.${"a".repeat(64)}`].map((field) => `dev.claudia|inbox.synthetic.${field}`),
    ], zprofile: 'eval "$(fnm env --use-on-cd --shell zsh)"\n' });
    fs.mkdirSync(path.join(sb.claudiaHome, "personas"), { recursive: true });
    fs.mkdirSync(path.join(sb.home, ".local", "bin"), { recursive: true });
    fs.writeFileSync(path.join(sb.home, ".local", "bin", "claudia"), `#!/bin/sh\nexec node ${sb.claudiaHome}/app/apps/cli/dist/main.js "$@"\n`);
    fs.mkdirSync(path.join(sb.home, "Library", "LaunchAgents"), { recursive: true });
    fs.writeFileSync(path.join(sb.home, "Library", "LaunchAgents", "dev.claudia.web.plist"), "<plist/>");
    const r = await cli(sb, ["uninstall", "--bersih", "--ya"]);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(fs.existsSync(path.join(sb.home, ".local", "bin", "claudia"))).toBe(false);
    expect(fs.existsSync(path.join(sb.home, "Library", "LaunchAgents", "dev.claudia.web.plist"))).toBe(false);
    expect(fs.existsSync(sb.claudiaHome)).toBe(false);
    expect(fs.readFileSync(path.join(sb.home, ".zprofile"), "utf8")).toBe('eval "$(fnm env --use-on-cd --shell zsh)"\n');
    expect(r.stdout).toContain("tanpa manifest");
    expect(r.stdout).toContain("Mungkin tersisa");
    expect(r.stdout).toContain("brew uninstall --formula fnm poppler");
    expect(r.stdout).toContain("~/.zprofile: eval");
    const log = calls(sb);
    expect(log.some((l) => /^brew (uninstall|install)/.test(l) || /^claude plugin/.test(l) || /pmset -[acb]/.test(l))).toBe(false);
    if (isMac) expect(stateOf(sb, "keychain")).toBe("Claude Code-credentials|me\n");
  });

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
