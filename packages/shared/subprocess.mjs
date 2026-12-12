import { spawn } from "node:child_process";

/** Pemanggil CLI bersama untuk Pendapat kedua dan delegasi; tanpa shell, keluaran/waktu dibatasi. */
export function runCli(command, args, input, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: options.cwd, env: options.env, detached: true, stdio: ["pipe", "pipe", "pipe"] });
    let output = "";
    let settled = false;
    const stop = () => { try { if (child.pid) process.kill(-child.pid, "SIGTERM"); } catch { child.kill("SIGTERM"); } };
    const finish = (error) => {
      if (settled) return; settled = true; clearTimeout(timer); options.signal?.removeEventListener("abort", abort);
      if (error) { stop(); reject(new Error(error)); } else resolve(output.trim());
    };
    const timer = setTimeout(() => finish("Model bantuan melewati batas waktu. Jangan ulangi otomatis."), options.timeoutMs ?? 240000);
    const abort = () => finish("Bantuan dibatalkan. Tidak diulang otomatis.");
    child.stdout.on("data", (chunk) => {
      if (output.length + chunk.length > (options.maxOutput ?? 256000)) finish("Keluaran model bantuan terlalu besar.");
      else output += chunk.toString();
    });
    child.stderr.resume();
    child.stdin.on("error", () => undefined);
    child.once("error", () => finish("CLI model bantuan tidak ditemukan atau gagal dijalankan."));
    child.once("close", (code) => finish(code === 0 ? undefined : "CLI model bantuan gagal. Periksa login dan diagnosis tanpa mengulang aksi otomatis."));
    if (options.signal?.aborted) { abort(); return; }
    options.signal?.addEventListener("abort", abort, { once: true });
    child.stdin.end(input);
  });
}
