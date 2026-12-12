import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

/**
 * Git untuk folder persona. Folder itu bisa ditulisi agent, jadi `.git/config` di dalamnya tidak dipercaya:
 * setiap perintah mematikan pengaturan yang membuat git menjalankan program (fsmonitor, hooks, pager, editor)
 * dan mengabaikan konfigurasi global/sistem. Lihat ADR-15.
 */
const HARDEN = [
  "-c", "core.fsmonitor=false",
  "-c", "core.hooksPath=/dev/null",
  "-c", "core.pager=cat",
  "-c", "core.editor=true",
  "-c", "core.sshCommand=false",
  "-c", "core.attributesFile=/dev/null",
  "-c", "protocol.allow=never",
  "-c", "commit.gpgSign=false",
];

const IDENTITY = {
  GIT_AUTHOR_NAME: "Claudia",
  GIT_AUTHOR_EMAIL: "claudia@localhost",
  GIT_COMMITTER_NAME: "Claudia",
  GIT_COMMITTER_EMAIL: "claudia@localhost",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_TERMINAL_PROMPT: "0",
  GIT_OPTIONAL_LOCKS: "0",
};

export interface GitResult {
  ok: boolean;
  stdout: string;
  stderr: string;
}

let available: boolean | undefined;
export function gitAvailable(): boolean {
  available ??= spawnSync("git", ["--version"], { stdio: "ignore" }).status === 0;
  return available;
}

export function isRepo(dir: string): boolean {
  return fs.existsSync(path.join(dir, ".git"));
}

/** Jalankan git di folder persona dengan pengaman di atas. Tidak pernah melempar. */
export function pgit(dir: string, args: string[]): GitResult {
  const r = spawnSync("git", [...HARDEN, "-C", dir, ...args], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, ...IDENTITY },
  });
  return { ok: r.status === 0, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

const HASH = /^[0-9a-f]{40,64}$/;

/** Baca HEAD langsung dari berkas .git (tanpa menjalankan git). null bila bentuk repo tidak biasa. */
function readHeadFast(dir: string): string | null {
  try {
    const gitDir = path.join(dir, ".git");
    const head = fs.readFileSync(path.join(gitDir, "HEAD"), "utf8").trim();
    if (HASH.test(head)) return head;
    const ref = head.match(/^ref: (refs\/heads\/[A-Za-z0-9._/-]+)$/)?.[1];
    if (!ref || ref.includes("..")) return null;
    const loose = path.join(gitDir, ref);
    if (fs.existsSync(loose)) {
      const h = fs.readFileSync(loose, "utf8").trim();
      return HASH.test(h) ? h : null;
    }
    const packed = fs.readFileSync(path.join(gitDir, "packed-refs"), "utf8").split("\n").find((l) => l.endsWith(` ${ref}`));
    const h = packed?.split(" ")[0] ?? "";
    return HASH.test(h) ? h : null;
  } catch {
    return null;
  }
}

/**
 * Hash commit HEAD, atau null bila folder bukan repo / belum punya commit / git tidak ada.
 * Dipanggil setiap loadPersona(), jadi jalur cepatnya hanya membaca berkas; git dijalankan bila itu gagal.
 */
export function headCommit(dir: string): string | null {
  if (!gitAvailable() || !isRepo(dir)) return null;
  const fast = readHeadFast(dir);
  if (fast) return fast;
  const r = pgit(dir, ["rev-parse", "--verify", "-q", "HEAD^{commit}"]);
  const h = r.stdout.trim();
  return r.ok && HASH.test(h) ? h : null;
}

/** Isi berkas per commit tidak pernah berubah, jadi aman disimpan selama proses hidup. */
const shown = new Map<string, string>();

/** Isi satu berkas pada commit tertentu, atau null bila tidak ada. */
export function showFile(dir: string, commit: string, rel: string): string | null {
  if (!HASH.test(commit)) return null;
  const key = `${path.resolve(dir)}\0${commit}\0${rel}`;
  const hit = shown.get(key);
  if (hit !== undefined) return hit;
  const r = pgit(dir, ["show", `${commit}:${rel}`]);
  if (!r.ok) return null;
  if (shown.size > 200) shown.clear();
  shown.set(key, r.stdout);
  return r.stdout;
}
