import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { paths } from "./paths.js";
import { addManifestEntry, readManifest, manifestPath, type ManifestKind } from "./install-manifest.js";
import { PLUGINS, pluginInstallCommands } from "./plugins.js";
import { downloadSpeechModel, speechModelStatus } from "./speech.js";
import { PLAYWRIGHT_MCP_VERSION } from "./browser.js";

export type PrereqCommand = [string, ...string[]];
export interface PrereqProbe { ok: boolean; out: string }
export interface PrereqContext {
  home: string; dataHome: string; claudeBin: string; managedLogin: boolean;
  env: NodeJS.ProcessEnv; exists: (file: string) => boolean;
  probe: (cmd: PrereqCommand) => PrereqProbe;
}
export interface Prereq {
  id: string; name: string; purpose: string; required: boolean;
  depends: string[]; commands: PrereqCommand[]; ownerAction?: string;
  manifestKind?: ManifestKind; manifestValue?: string; global?: boolean;
  check: (ctx: PrereqContext) => boolean;
}
export interface PrereqStatus extends Omit<Prereq, "check"> { ready: boolean }
export interface PrereqProgress { id: string; name: string; state: "ready" | "installing" | "action" | "skipped" | "error" | "planned"; detail: string }

// Both the prefetch and the browser use a private, removable npm cache.
export function prereqEnvironment(env = process.env): NodeJS.ProcessEnv {
  return { ...env, PATH: [env.PATH, path.dirname(process.execPath), path.join(os.homedir(), ".local/bin"), path.join(os.homedir(), ".claude/local"), "/opt/homebrew/bin", "/usr/local/bin"].filter(Boolean).join(":"),
    npm_config_cache: path.join(paths().home, "cache", "npm"), HOMEBREW_NO_INSTALL_UPGRADE: "1", HOMEBREW_NO_INSTALL_CLEANUP: "1", HOMEBREW_NO_AUTOREMOVE: "1" };
}
export function prereqContext(overrides: Partial<PrereqContext> = {}): PrereqContext {
  const env = overrides.env ?? prereqEnvironment();
  const cache = new Map<string, PrereqProbe>();
  return { home: os.homedir(), dataHome: paths().home, claudeBin: "claude", managedLogin: false, env,
    exists: fs.existsSync, probe: (cmd) => {
      const key = JSON.stringify(cmd);
      if (!cache.has(key)) {
        const r = spawnSync(cmd[0], cmd.slice(1), { env, encoding: "utf8", timeout: 15_000, maxBuffer: 1024 * 1024 });
        cache.set(key, { ok: r.status === 0, out: `${r.stdout ?? ""}${r.stderr ?? ""}` });
      }
      return cache.get(key)!;
    }, ...overrides };
}

/** Presence/version checks only: never npx --help here (it can download packages). */
export function prerequisiteList(ctx: PrereqContext): Prereq[] {
  const binary = (bin: string, args = ["--version"]) => (c: PrereqContext) => c.probe([bin, ...args]).ok;
  // Optional AI CLIs can initialize accounts or take a long time even for --version.
  // Presence is sufficient here; the owner explicitly tests login in Tim bantuan AI.
  const present = (bin: string) => (c: PrereqContext) => (c.env.PATH ?? "").split(path.delimiter).filter(Boolean).some((dir) => c.exists(path.join(dir, bin)));
  const brew = (id: string, name: string, purpose: string, formula: string, bin: string, required = true, args = ["--version"]): Prereq => ({
    id, name, purpose, required, depends: ["homebrew"], commands: [["brew", "install", formula]], manifestKind: "brew_formula", manifestValue: formula, check: (c) => binary(bin, args)(c),
  });
  return [
    { id: "homebrew", name: "Pemasang perlengkapan", purpose: "menyiapkan alat tambahan di Mac", required: true, depends: [],
      commands: [["/bin/bash", "-c", '/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"']],
      ownerAction: "Buka Terminal untuk memasang Homebrew. Masukkan kata sandi Mac sendiri ketika diminta, lalu kembali dan periksa lagi.", manifestKind: "homebrew", manifestValue: "/opt/homebrew", check: binary("brew") },
    brew("git", "Penyimpan perubahan", "menyimpan riwayat perubahan persona", "git", "git"),
    { id: "claude", name: "Claude Code", purpose: "menjalankan pekerjaan yang kamu serahkan", required: true, depends: [],
      commands: [["/bin/bash", "-c", "curl -fsSL https://claude.ai/install.sh | bash"]], manifestKind: "claude_code", manifestValue: "native",
      check: (c) => { const r = c.probe([c.claudeBin, "--version"]); const v = r.out.match(/(\d+)\.(\d+)\.(\d+)/); return r.ok && !!v && (Number(v[1]) > 2 || (Number(v[1]) === 2 && (Number(v[2]) > 1 || Number(v[2]) === 1 && Number(v[3]) >= 85))); } },
    { id: "claude-login", name: "Login Claude", purpose: "memakai langganan Claude milikmu", required: true, depends: ["claude"], commands: [[ctx.claudeBin]],
      ownerAction: "Buka Terminal, jalankan claude, lalu login sendiri melalui browser. Setelah selesai ketik /exit dan periksa lagi.",
      check: (c) => c.managedLogin || c.exists(path.join(c.env.CLAUDIA_SYSTEM_CLAUDE_DIR || path.join(c.home, ".claude"), ".credentials.json")) || c.probe(["security", "find-generic-password", "-s", "Claude Code-credentials"]).ok },
    ...PLUGINS.map((p): Prereq => ({ id: `plugin-${p.key}`, name: `Plugin ${p.key}`, purpose: ({ "claude-mem": "mengingat pekerjaan dari percakapan sebelumnya", superpowers: "merencanakan dan memeriksa pekerjaan", caveman: "menulis jawaban ringkas" })[p.key], required: true, depends: ["claude"], global: true,
      commands: pluginInstallCommands(p, ctx.claudeBin),
      manifestKind: "claude_plugin", manifestValue: p.installId,
      check: (c) => { const r = c.probe([c.claudeBin, "plugin", "list"]); return r.ok && r.out.includes(p.key); } })),
    { id: "chrome", name: "Google Chrome", purpose: "membuka situs dan mengerjakan tugas di browser", required: true, depends: ["homebrew"], global: true,
      commands: [["brew", "install", "--cask", "google-chrome"]], manifestKind: "brew_cask", manifestValue: "google-chrome",
      check: (c) => c.exists(c.env.CLAUDIA_CHROME || path.join(c.env.CLAUDIA_APPS_DIR || "/Applications", "Google Chrome.app")) || c.exists(path.join(c.home, "Applications/Google Chrome.app")) },
    brew("poppler", "Pembaca PDF", "membaca PDF di Arsip", "poppler", "pdftotext", true, ["-v"]),
    brew("whisper", "Pembaca suara", "mengubah ucapan menjadi tulisan di Mac ini", "whisper-cpp", "whisper-cli", true, ["--help"]),
    brew("ffmpeg", "Pengolah rekaman", "menyiapkan rekaman untuk dibaca", "ffmpeg", "ffmpeg", true, ["-version"]),
    { id: "speech-model", name: "Model suara small (470 MB)", purpose: "mengenali ucapan bahasa Indonesia tanpa mengirim rekaman", required: false, depends: ["whisper", "ffmpeg"], commands: [],
      manifestKind: "new_file", manifestValue: path.join(ctx.dataHome, "models/ggml-small.bin"), check: (c) => c.dataHome === paths().home ? speechModelStatus("small").present : c.exists(path.join(c.dataHome, "models/ggml-small.bin")) },
    { id: "npx", name: "Peluncur browser", purpose: "menjalankan alat browser Claudia", required: true, depends: [], commands: [],
      ownerAction: "Gunakan Claudia.app dengan runtime lengkap, atau jalankan ulang install.sh untuk menyiapkan Node dan npx.", check: binary("npx") },
    { id: "playwright", name: "Alat browser", purpose: "mengerjakan langkah di situs dengan Chrome", required: true, depends: ["npx"],
      commands: [["npx", "-y", `@playwright/mcp@${PLAYWRIGHT_MCP_VERSION}`, "--help"]], manifestKind: "new_cache", manifestValue: path.join(ctx.dataHome, "cache/npm"),
      check: (c) => { const root = path.join(c.dataHome, "cache/npm/_npx"); try { return fs.readdirSync(root).some((d) => { try { return JSON.parse(fs.readFileSync(path.join(root, d, "node_modules/@playwright/mcp/package.json"), "utf8")).version === PLAYWRIGHT_MCP_VERSION; } catch { return false; } }); } catch { return false; } } },
    { ...brew("codex", "Codex", "meminta pendapat kedua dari Tim bantuan AI", "codex", "codex", false), commands: [["brew", "install", "--cask", "codex"]], manifestKind: "brew_cask", global: true, check: present("codex") },
    { ...brew("gemini", "Gemini", "meminta pendapat kedua dari Tim bantuan AI", "gemini-cli", "gemini", false), check: present("gemini") },
  ];
}
export function checkPrereqs(ctx = prereqContext()): PrereqStatus[] {
  return prerequisiteList(ctx).map(({ check, ...item }) => ({ ...item, ready: check(ctx) }));
}

export type PrereqSpawn = (cmd: PrereqCommand, env: NodeJS.ProcessEnv, interactive: boolean) => Promise<boolean>;
export const spawnPrereq: PrereqSpawn = (cmd, env, interactive) => new Promise((resolve) => {
  const child = spawn(cmd[0], cmd.slice(1), { env, shell: false, stdio: interactive ? "inherit" : "ignore", timeout: 30 * 60_000 });
  child.once("error", () => resolve(false)); child.once("close", (code) => resolve(code === 0));
});
export interface PrepareOptions {
  optional?: boolean; coba?: boolean; dryRun?: boolean; id?: string; interactive?: boolean;
  context?: () => PrereqContext; spawnImpl?: PrereqSpawn; downloadImpl?: typeof downloadSpeechModel;
  manifestFile?: string; onProgress?: (event: PrereqProgress) => void;
}

function acquireInstallLock(home: string): () => void {
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  const file = path.join(home, ".prereqs-install.lock");
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(file, "wx", 0o600);
      fs.writeFileSync(fd, String(process.pid)); fs.closeSync(fd);
      return () => { fs.rmSync(file, { force: true }); };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const pid = Number(fs.readFileSync(file, "utf8"));
      try { if (Number.isInteger(pid) && pid > 0) process.kill(pid, 0); }
      catch (probeError) {
        if ((probeError as NodeJS.ErrnoException).code === "ESRCH") { fs.rmSync(file, { force: true }); continue; }
      }
      throw new Error("Perlengkapan sedang disiapkan di jendela lain. Tunggu hingga selesai.");
    }
  }
  throw new Error("Kunci pemasangan belum dapat dibuka. Coba lagi.");
}
/** Install serially; checks are repeated before each action and after each installer. */
export async function preparePrereqs(opts: PrepareOptions = {}): Promise<PrereqProgress[]> {
  const context = opts.context ?? (() => prereqContext());
  const initial = context();
  const list = prerequisiteList(initial);
  if (opts.id && !list.some((p) => p.id === opts.id)) throw new Error("Perlengkapan tidak dikenal.");
  const selected = new Set<string>();
  function include(id: string) { if (selected.has(id)) return; const item = list.find((p) => p.id === id)!; for (const dep of item.depends) include(dep); selected.add(id); }
  for (const p of list) if (opts.id ? p.id === opts.id : p.required || opts.optional) include(p.id);
  const result: PrereqProgress[] = [];
  const emit = (p: Prereq, state: PrereqProgress["state"], detail: string) => { const event = { id: p.id, name: p.name, state, detail }; result.push(event); opts.onProgress?.(event); };
  const failed = new Set<string>();
  const record = (kind: ManifestKind, value: string, extra = {}) => addManifestEntry({ kind, value, ...extra }, opts.manifestFile ?? manifestPath(initial.dataHome));
  if (!opts.dryRun) readManifest(opts.manifestFile ?? manifestPath(initial.dataHome));
  const unlock = opts.dryRun ? () => {} : acquireInstallLock(initial.dataHome);
  try {
    for (const p of list.filter((p) => selected.has(p.id))) {
      const ctx = context();
      if ((opts.coba || ctx.env.CLAUDIA_COBA === "1") && p.global || ctx.env.CLAUDIA_SKIP_PLUGINS === "1" && p.id.startsWith("plugin-")) {
        failed.add(p.id); emit(p, "skipped", "Dilewati dalam mode coba atau pengaturan pemilik"); continue;
      }
      if (p.check(ctx)) { emit(p, "ready", "Sudah siap"); continue; }
      if (p.depends.some((d) => failed.has(d))) { failed.add(p.id); emit(p, "action", "Siapkan perlengkapan sebelumnya dahulu, lalu periksa lagi."); continue; }
      if (opts.dryRun) { emit(p, "planned", p.ownerAction ?? (p.commands.length ? p.commands.map((c) => JSON.stringify(c)).join("\n") : "Unduh model small dan periksa sidik jarinya")); continue; }
      if (p.ownerAction && (!opts.interactive || !p.commands.length)) { failed.add(p.id); emit(p, "action", p.ownerAction); continue; }
      emit(p, "installing", "Sedang dipasang…");
      const tracked: { kind: ManifestKind; value: string }[] = p.id === "claude" ? [
        { kind: "new_file", value: path.join(ctx.home, ".local/bin/claude") },
        { kind: "new_cache", value: path.join(ctx.home, ".local/share/claude") },
        { kind: "new_cache", value: path.join(ctx.home, ".claude") },
        { kind: "new_file", value: path.join(ctx.home, ".claude.json") },
      ] : p.manifestValue && p.manifestKind?.startsWith("new_") ? [{ kind: p.manifestKind, value: p.manifestValue }] : [];
      // A dangling symlink still belongs to the owner, even when existsSync follows it to a missing target.
      const absent = tracked.filter((f) => !ctx.exists(f.value) && !fs.lstatSync(f.value, { throwIfNoEntry: false }));
      const parents = new Set<string>();
      for (const entry of absent) {
        for (let dir = path.dirname(entry.value); dir.startsWith(ctx.home + path.sep) && !ctx.exists(dir); dir = path.dirname(dir)) parents.add(dir);
      }
      // Inventory first; an unreadable inventory must never claim ownership of existing packages.
      const brewGroup = p.manifestKind === "brew_formula" ? "--formula" : p.manifestKind === "brew_cask" ? "--cask" : undefined;
      const before = brewGroup ? ctx.probe(["brew", "list", brewGroup, "-1"]) : undefined;
      const market = p.id.startsWith("plugin-") ? ctx.probe([ctx.claudeBin, "plugin", "marketplace", "list"]) : undefined;
      const pluginList = p.id.startsWith("plugin-") ? ctx.probe([ctx.claudeBin, "plugin", "list"]) : undefined;
      const alreadyOwned = p.id === "claude" && ctx.probe([ctx.claudeBin, "--version"]).ok;
      let ok = true;
      try {
        if (p.id === "speech-model") await (opts.downloadImpl ?? downloadSpeechModel)("small", () => {});
        for (const cmd of p.commands) {
          if (cmd[2] === "marketplace" && market?.ok && market.out.includes(p.manifestValue!.split("@")[1]!)) continue;
          if (!await (opts.spawnImpl ?? spawnPrereq)(cmd, ctx.env, !!p.ownerAction)) { ok = false; break; }
          if (cmd[2] === "marketplace" && market?.ok) record("claude_marketplace", p.manifestValue!.split("@")[1]!, { source: cmd[4]! });
        }
        const after = context();
        if (before?.ok && brewGroup) {
          const installed = after.probe(["brew", "list", brewGroup, "-1"]);
          if (installed.ok) for (const name of installed.out.trim().split(/\s+/).filter(Boolean)) if (!before.out.trim().split(/\s+/).includes(name)) record(p.manifestKind!, name, name === p.manifestValue ? {} : { dep_of: p.manifestValue });
        }
        for (const dir of [...parents].sort((a, b) => a.length - b.length)) if (after.exists(dir)) record("new_dir", dir);
        for (const entry of absent) if (after.exists(entry.value)) record(entry.kind, entry.value);
        if (ok && p.check(after)) {
          if (p.manifestKind && !p.manifestKind.startsWith("new_") && !brewGroup && !alreadyOwned && (p.manifestKind !== "claude_plugin" || pluginList?.ok)) record(p.manifestKind, p.manifestValue!);
          emit(p, "ready", p.id === "codex" || p.id === "gemini" ? `Sudah terpasang. Jalankan ${p.id} di Terminal untuk login sendiri, lalu uji di Tim bantuan AI.` : "Sudah siap");
        } else { failed.add(p.id); emit(p, "error", "Belum berhasil disiapkan. Periksa lagi atau ulangi pemasangan."); }
      } catch { failed.add(p.id); emit(p, "error", "Pemasangan belum selesai. Periksa koneksi lalu coba lagi."); }
    }
    return result;
  } finally { unlock(); }
}
