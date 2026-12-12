import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { audit, kvGet, kvSet, type DB } from "./db.js";
import { loadConfig, type Config } from "./config.js";
import { hasAccounts, pickAccount } from "./accounts.js";
import { loadPersona, personaDir } from "./persona/store.js";
import { claudeEnv } from "./runner/claude.js";
import { writePersona } from "./gen/generate.js";

export type SessionVia = "terminal" | "orca";
export interface SessionResult { via: SessionVia; message: string }
export interface LaunchResult { ok: boolean; stdout: string }
/** Injection boundary: tests never open Terminal or launch a real Orca agent. */
export type SessionLauncher = (bin: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv }) => Promise<LaunchResult>;
export interface InteractiveOptions {
  via: SessionVia;
  config?: Config;
  launch?: SessionLauncher;
  platform?: NodeJS.Platform;
  baseEnv?: NodeJS.ProcessEnv;
  tempRoot?: string;
}

const launch: SessionLauncher = (bin, args, options) => new Promise((resolve) => {
  execFile(bin, args, { ...options, timeout: 15_000, maxBuffer: 1024 * 1024 }, (error, stdout) => {
    // Jangan meneruskan stderr/command yang mungkin berisi data host Orca ke API atau log.
    resolve({ ok: !error, stdout });
  });
});

export function shellQuote(value: string): string {
  if (/[\0\r\n]/.test(value)) throw new Error("Path sesi tidak sah.");
  return `'${value.replaceAll("'", "'\\''")}'`;
}

/** Hanya path/nama nonrahasia; env daemon utuh tidak pernah disalin ke berkas .command. */
export function interactiveEnv(configDir: string | null, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const clean = claudeEnv({ configDir, base });
  const env: NodeJS.ProcessEnv = {};
  for (const name of ["HOME", "PATH", "USER", "LOGNAME", "TMPDIR", "LANG", "LC_ALL", "TERM", "CLAUDIA_HOME", "CLAUDIA_APP_ROOT", "CLAUDE_CONFIG_DIR"]) {
    if (clean[name] !== undefined) env[name] = clean[name];
  }
  env.PATH ??= "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin";
  return env;
}

function orcaUsesSystem(stdout: string): boolean {
  try {
    const response = JSON.parse(stdout);
    const result = response.ok === true ? response.result : null;
    if (!result || !("activeAccountId" in result)) return false;
    const active = result.activeAccountIdsByRuntime;
    return (result.activeAccountId === null || result.activeAccountId === "system") &&
      (!active || active.host === null || active.host === "system");
  } catch { return false; }
}

export async function openInteractiveSession(db: DB, personaId: string, options: InteractiveOptions): Promise<SessionResult> {
  const spec = loadPersona(personaId);
  if ((options.platform ?? process.platform) !== "darwin") throw new Error("Sesi interaktif hanya dapat dibuka di Mac mini.");
  const config = options.config ?? loadConfig();
  const account = pickAccount(db, new Date(), { rotate: config.accounts.autoSwitch, ignoreBusy: true });
  if (hasAccounts(db) && !account) throw new Error("Belum ada akun Claude yang siap. Periksa Akun Claude di Pengaturan.");
  // Upgrade persona lama: default policy mati harus berlaku juga bila settings dibuat sebelum Fase I.
  // Tetap melalui jalur YAML -> validasi -> generator -> git (invarian 4).
  writePersona(db, spec, { message: "Perbarui aturan sesi interaktif" });
  const cwd = personaDir(spec.id);
  const env = interactiveEnv(account?.home ?? null, options.baseEnv);
  const run = options.launch ?? launch;
  const execute = (bin: string, args: string[]) => run(bin, args, { cwd, env });
  let fallback = "";

  if (options.via === "orca") {
    if (account) fallback = `Sesi dibuka di Terminal agar memakai akun ${account.label}. `;
    else {
      const available = await execute("orca", ["--version"]);
      if (!available.ok) fallback = "Orca belum tersedia; sesi dibuka di Terminal. ";
      else if (!orcaUsesSystem((await execute("orca", ["account", "list", "--agent", "claude", "--json"])).stdout)) {
        fallback = "Akun sistem Orca belum dapat dipastikan; sesi dibuka di Terminal agar memakai akun Claudia. ";
      } else {
        const key = `session.orca.folder:${cwd}`;
        if (!kvGet(db, key)) {
          const registered = await execute("orca", ["repo", "add", "--path", cwd, "--kind", "folder", "--json"]);
          if (registered.ok) kvSet(db, key, "1");
          else fallback = "Folder belum dapat dibuka di Orca; sesi dibuka di Terminal. ";
        }
        if (!fallback) {
          const opened = await execute("orca", ["agent", "launch", "--agent", "claude", "--worktree", `path:${cwd}`, "--surface", "terminal", "--json"]);
          // Balasan hilang dapat berarti agent sudah terbuka: jangan meluncurkan duplikat.
          if (!opened.ok) throw new Error("Peluncuran Orca belum dapat dipastikan. Periksa tab Orca sebelum mencoba lagi.");
          audit(db, "owner", "session.opened", spec.id, { persona: spec.id, via: "orca", accountId: null });
          return { via: "orca", message: "Sesi Claude dibuka di Orca pada Mac mini. Jika dari jauh, buka lewat Screen Sharing. Aktifkan computer-use lewat /mcp bila diizinkan; login situs selalu manual." };
        }
      }
    }
  }

  const dir = fs.mkdtempSync(path.join(options.tempRoot ?? os.tmpdir(), "claudia-sesi-"));
  fs.chmodSync(dir, 0o700);
  const file = path.join(dir, "sesi.command");
  const assignments = Object.entries(env).map(([key, value]) => shellQuote(`${key}=${value!}`));
  // Terminal membaca file secara asinkron setelah open kembali. Hapus dari script sebelum exec,
  // bukan segera setelah open (race). Tidak membawa nilai auth atau env daemon lain.
  const script = `#!/bin/sh\n/bin/rm -f -- "$0"\n/bin/rmdir ${shellQuote(dir)}\ncd ${shellQuote(cwd)} || exit 1\nexec /usr/bin/env -i ${assignments.join(" ")} ${shellQuote(config.claudeBin)}\n`;
  try {
    fs.writeFileSync(file, script, { mode: 0o700, flag: "wx" });
    const opened = await execute("/usr/bin/open", ["-a", "Terminal", file]);
    if (!opened.ok) throw new Error("Terminal belum dapat dibuka di Mac mini.");
  } catch (error) {
    fs.rmSync(dir, { force: true, recursive: true });
    throw error;
  }
  // Bila Terminal tidak pernah membaca file, jangan meninggalkan script tanpa batas waktu.
  setTimeout(() => fs.rmSync(dir, { force: true, recursive: true }), 10 * 60_000).unref();
  audit(db, "owner", "session.opened", spec.id, { persona: spec.id, via: "terminal", accountId: account?.id ?? null });
  return { via: "terminal", message: `${fallback}Sesi Claude dibuka di Terminal Mac mini. Jika dari jauh, buka lewat Screen Sharing. Aktifkan computer-use lewat /mcp bila diizinkan; login situs selalu manual.` };
}
