import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { addManifestEntry } from "./install-manifest.js";

/**
 * Plugin Claude Code yang dipasang Claudia. Satu tempat untuk nama marketplace dan id,
 * dipakai oleh installer, doctor, dan generator persona (settings.json).
 */
export interface PluginDef {
  key: "claude-mem" | "superpowers" | "caveman";
  /** argumen `claude plugin marketplace add` (kosong = marketplace resmi sudah ada) */
  marketplace?: string;
  /** id lengkap untuk `claude plugin install` dan enabledPlugins */
  installId: string;
  description: string;
}

export const PLUGINS: PluginDef[] = [
  {
    key: "claude-mem",
    marketplace: "thedotmack/claude-mem",
    installId: "claude-mem@thedotmack",
    description: "Ingatan lintas sesi (hooks + SQLite lokal)",
  },
  {
    key: "superpowers",
    installId: "superpowers@claude-plugins-official",
    description: "Alur kerja disiplin: brainstorm → rencana → eksekusi",
  },
  {
    key: "caveman",
    marketplace: "JuliusBrussee/caveman",
    installId: "caveman@caveman",
    description: "Hemat token output (gaya bicara ringkas)",
  },
];

/** Shared array plan; callers choose their process runner, never an interpolated shell. */
export function pluginInstallCommands(plugin: PluginDef, claudeBin: string): [string, ...string[]][] {
  return [...(plugin.marketplace ? [[claudeBin, "plugin", "marketplace", "add", plugin.marketplace] as [string, ...string[]]] : []),
    [claudeBin, "plugin", "install", plugin.installId]];
}

/** enabledPlugins untuk .claude/settings.json persona. */
export function enabledPluginsFor(p: { "claude-mem": string; superpowers: string; caveman: string }): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const def of PLUGINS) out[def.installId] = p[def.key] !== "off";
  return out;
}

export interface PluginInstallResult {
  key: PluginDef["key"];
  ok: boolean;
  /** dicatat di manifest instalasi sebagai tambahan Claudia (sebelumnya belum ada) */
  recorded: string[];
}

/**
 * Pasang plugin + marketplace yang dipakai Claudia, dan catat di manifest instalasi HANYA yang
 * benar-benar baru. Sesuatu dianggap sudah ada bila namanya muncul di `claude plugin list` /
 * `claude plugin marketplace list` atau di file plugin Claude Code. Bila daftar tidak terbaca,
 * tidak dicatat (lebih baik tertinggal daripada mencopot milik pemilik).
 */
export function installClaudePlugins(opts: {
  claudeBin: string;
  home: string;
  manifestFile: string;
  env?: NodeJS.ProcessEnv;
  stdio?: "inherit" | "pipe";
}): PluginInstallResult[] {
  const env = opts.env ?? process.env;
  const run = (args: string[], stdio: "inherit" | "pipe" = "pipe") => {
    const r = spawnSync(opts.claudeBin, args, { cwd: opts.home, env, encoding: "utf8", stdio: stdio === "inherit" ? "inherit" : "pipe", timeout: 300_000 });
    return { ok: r.status === 0, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
  };
  const configDir = env.CLAUDE_CONFIG_DIR || path.join(opts.home, ".claude");
  const readText = (f: string) => {
    try {
      return fs.readFileSync(path.join(configDir, "plugins", f), "utf8");
    } catch {
      return "";
    }
  };
  const known = (listArgs: string[], file: string) => {
    const l = run(listArgs);
    return { ok: l.ok, text: `${l.ok ? l.out : ""}\n${readText(file)}` };
  };
  const plugins = known(["plugin", "list"], "installed_plugins.json");
  const markets = known(["plugin", "marketplace", "list"], "known_marketplaces.json");
  const record = (entry: Parameters<typeof addManifestEntry>[0]) => {
    try {
      return addManifestEntry(entry, opts.manifestFile);
    } catch {
      return false; // manifest rusak: pemasangan tetap jalan, doctor melaporkan manifestnya
    }
  };
  const out: PluginInstallResult[] = [];
  for (const p of PLUGINS) {
    const recorded: string[] = [];
    const commands = pluginInstallCommands(p, opts.claudeBin).map((command) => command.slice(1));
    if (p.marketplace) {
      const name = p.installId.split("@")[1]!;
      const had = !markets.ok || markets.text.includes(name) || markets.text.includes(p.marketplace);
      const added = run(commands[0]!, opts.stdio ?? "inherit").ok;
      if (added && !had && record({ kind: "claude_marketplace", value: name, source: p.marketplace })) recorded.push(`marketplace ${name}`);
    }
    const name = p.installId.split("@")[0]!;
    const had = !plugins.ok || plugins.text.includes(name);
    const ok = run(commands.at(-1)!, opts.stdio ?? "inherit").ok;
    if (ok && !had && record({ kind: "claude_plugin", value: p.installId })) recorded.push(`plugin ${p.installId}`);
    out.push({ key: p.key, ok, recorded });
  }
  return out;
}

/** Folder konfigurasi Claude Code akun sistem (tempat plugin dipasang installer). Bisa diganti untuk pengujian. */
export function systemClaudeDir(): string {
  const env = process.env.CLAUDIA_SYSTEM_CLAUDE_DIR;
  return env && env.trim() ? path.resolve(env) : path.join(os.homedir(), ".claude");
}

export type AccountPluginState = "linked" | "own" | "none";

/** Status folder plugin di akun Claude terkelola: symlink ke ~/.claude/plugins, folder sendiri, atau belum ada. */
export function accountPluginState(accountHome: string): AccountPluginState {
  try {
    return fs.lstatSync(path.join(accountHome, "plugins")).isSymbolicLink() ? "linked" : "own";
  } catch {
    return "none";
  }
}

/**
 * Akun terkelola (CLAUDE_CONFIG_DIR sendiri) tidak melihat plugin yang dipasang di ~/.claude. Tautkan folder `plugins`
 * akun sistem ke akun itu (pola provisioning Orca, docs/10 §6.3) supaya claude-mem dkk. ikut jalan. Tidak menyalin
 * file rahasia apa pun dan tidak menimpa folder plugin yang sudah ada.
 */
export function linkSystemPlugins(accountHome: string, systemDir = systemClaudeDir()): "linked" | "exists" | "missing" {
  const src = path.join(systemDir, "plugins");
  if (!fs.existsSync(src)) return "missing";
  if (accountPluginState(accountHome) !== "none") return "exists";
  fs.symlinkSync(src, path.join(accountHome, "plugins"), "dir");
  return "linked";
}
