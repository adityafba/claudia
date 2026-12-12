import crypto from "node:crypto";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { orcaEnv } from "./cli.js";

export interface GoogleSignInState { id: string; status: "waiting" | "connected" | "failed" | "expired"; url?: string; expiresAt: number; message: string }
/** Login hanya dari tombol pemilik, tidak pernah tool agent. URL/callback tidak masuk DB atau audit. */
export class OrcaGoogleSignIn {
  private child?: ChildProcessWithoutNullStreams;
  private timer?: NodeJS.Timeout;
  private state?: GoogleSignInState;
  private output = "";
  private submitted = false;
  constructor(private bin = "orca", private ttlMs = 5 * 60000, private onState: (status: string) => void = () => undefined) {}
  current(): GoogleSignInState | undefined { return this.state ? { ...this.state } : undefined; }
  start(): GoogleSignInState {
    if (this.child) throw new Error("Login Gmail masih berjalan. Selesaikan atau tunggu sampai kedaluwarsa.");
    this.output = ""; this.submitted = false;
    const state: GoogleSignInState = { id: crypto.randomUUID(), status: "waiting", expiresAt: Date.now() + this.ttlMs,
      message: "Menyiapkan login Gmail. Jika browser terbuka, selesaikan login; tautan akan muncul bila mesin memerlukannya." };
    this.state = state;
    const child = spawn(this.bin, ["google", "connect", "--services", "gmail", "--environment", "local", "--json"], { env: orcaEnv(), detached: true, stdio: ["pipe", "pipe", "pipe"] });
    this.child = child;
    this.onState("dimulai");
    const inspect = (chunk: Buffer) => {
      if (this.output.length + chunk.length > 64000) { this.finish("failed", "Balasan login tidak dapat dibaca dengan aman."); this.kill(); return; }
      this.output += chunk.toString();
      const candidate = this.output.match(/https:\/\/accounts\.google\.com\/[^\s<>"\\]+/)?.[0];
      if (candidate) {
        try {
          const url = new URL(candidate); const redirect = new URL(url.searchParams.get("redirect_uri") ?? "");
          if (url.protocol === "https:" && url.hostname === "accounts.google.com" && url.pathname.startsWith("/o/oauth2/") && url.searchParams.get("state") &&
            redirect.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(redirect.hostname)) state.url = url.toString();
        } catch { /* URL masih terpotong atau bukan alur login yang dikenali */ }
      }
    };
    child.stdout.on("data", inspect); child.stderr.on("data", inspect);
    child.stdin.on("error", () => undefined);
    child.once("error", () => { this.finish("failed", "Login Gmail belum dapat dimulai. Periksa diagnosis mesin bantuan."); this.child = undefined; });
    child.once("close", (code) => {
      let confirmed = false;
      for (const line of this.output.split("\n")) {
        try { const response = JSON.parse(line); if (response.ok === true && response.result?.connected === true) confirmed = true; } catch { /* URL/prompt bukan bukti login */ }
      }
      if (state.status === "waiting") this.finish(code === 0 && confirmed ? "connected" : "failed", code === 0 && confirmed ? "Gmail tersambung." : "Login Gmail belum terkonfirmasi. Tidak ada sambungan yang diklaim aktif.");
      this.child = undefined;
    });
    this.timer = setTimeout(() => { this.finish("expired", "Login Gmail kedaluwarsa setelah lima menit. Mulai login baru bila masih diperlukan."); this.kill(); }, this.ttlMs);
    this.timer.unref();
    return { ...state };
  }
  submit(id: string, callback: string) {
    if (!this.child || this.state?.id !== id || this.state.status !== "waiting" || Date.now() >= this.state.expiresAt || this.submitted)
      throw new Error("Sesi login tidak aktif atau alamat sudah dikirim.");
    let pasted: URL; let authorization: URL; let redirect: URL;
    try {
      pasted = new URL(callback); authorization = new URL(this.state.url ?? ""); redirect = new URL(authorization.searchParams.get("redirect_uri") ?? "");
    } catch { throw new Error("Tunggu tautan login, lalu tempel alamat callback lengkap dari browser."); }
    if (pasted.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(pasted.hostname) || pasted.origin !== redirect.origin ||
      pasted.pathname !== redirect.pathname || !pasted.searchParams.get("code") || !pasted.searchParams.get("state") ||
      pasted.searchParams.get("state") !== authorization.searchParams.get("state") || pasted.username || pasted.password || /[\r\n]/.test(callback))
      throw new Error("Alamat callback tidak cocok dengan login yang baru dimulai. Salin alamat lengkap dari tab login yang sama.");
    this.submitted = true; this.child.stdin.write(callback + "\n");
    this.state.message = "Menyelesaikan sambungan Gmail…";
    this.onState("callback-diterima");
  }
  stop() { clearTimeout(this.timer); this.kill(); this.output = ""; if (this.state?.status === "waiting") this.finish("failed", "Login dihentikan saat daemon berhenti."); }
  private finish(status: GoogleSignInState["status"], message: string) {
    clearTimeout(this.timer);
    if (this.state) { this.state.status = status; this.state.message = message; delete this.state.url; }
    this.output = ""; this.onState(status);
  }
  private kill() {
    if (this.child?.pid) { try { process.kill(-this.child.pid, "SIGTERM"); } catch { this.child.kill("SIGTERM"); } }
  }
}
