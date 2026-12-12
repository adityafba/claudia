import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

let done = false;

/**
 * Taruh biner git asli paling depan di PATH proses tes.
 *
 * Di macOS `/usr/bin/git` adalah shim xcrun; di dalam worker vitest yang dijalankan lewat npx/pnpm
 * setiap panggilan shim itu ±150 ms (biner aslinya ±5 ms). Tes pembaruan memanggil git puluhan kali
 * per tes, jadi shim itu mendominasi waktunya. Biner yang dipakai tetap sama (`git --exec-path`/git),
 * hanya lompatan lewat xcrun yang dilewati. Di Linux ini tidak mengubah apa pun selain urutan PATH.
 */
export function useDirectGit(): void {
  if (done) return;
  done = true;
  let real: string;
  try {
    const execPath = execFileSync("git", ["--exec-path"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    real = fs.realpathSync(path.join(execPath, "git"));
  } catch {
    return; // git tanpa exec-path yang bisa dipakai: biarkan PATH apa adanya
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "claudia-git-"));
  fs.symlinkSync(real, path.join(dir, "git"));
  process.env.PATH = `${dir}${path.delimiter}${process.env.PATH ?? ""}`;
  process.once("exit", () => fs.rmSync(dir, { recursive: true, force: true }));
}
