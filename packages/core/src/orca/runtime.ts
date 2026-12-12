import { spawn, type ChildProcess } from "node:child_process";
import type { Config } from "../config.js";
import { orcaEnv, type OrcaCall } from "./cli.js";

export interface OrcaRuntimeState { running: boolean; owned: boolean; message: string; version?: string }
/** Hanya mengelola child sendiri. Tidak menutup desktop, mengambil lock, atau membuat pairing. */
export class OrcaRuntime {
  private child?: ChildProcess;
  private checking = false;
  private attempted = false;
  private stopped = false;
  private timer?: NodeJS.Timeout;
  state: OrcaRuntimeState = { running: false, owned: false, message: "Tim bantuan belum aktif." };
  constructor(private config: () => Config, private call: OrcaCall, private bin = "orca") {}
  start() {
    if (this.timer) return;
    this.stopped = false;
    this.timer = setInterval(() => void this.sync(), 15000); this.timer.unref();
    void this.sync();
  }
  stop() {
    this.stopped = true;
    clearInterval(this.timer); this.timer = undefined;
    if (this.child?.pid) {
      try { process.kill(-this.child.pid, "SIGTERM"); } catch { this.child.kill("SIGTERM"); }
    }
    this.child = undefined;
  }
  async sync() {
    if (this.checking || this.stopped) return;
    if (!this.config().orca.enabled) { this.stopChild(); this.attempted = false; return; }
    this.checking = true;
    try {
      const status = await this.call(["status"]) as { app?: { running?: boolean; restarting?: boolean }; runtime?: { state?: string; reachable?: boolean; appVersion?: string } };
      if (this.stopped || !this.config().orca.enabled) return;
      if (status.runtime?.reachable === true && status.runtime.state === "ready") {
        this.state = { running: true, owned: !!this.child, message: "Tim bantuan siap.", version: status.runtime.appVersion }; return;
      }
      if (status.app?.running) {
        this.state = { running: false, owned: !!this.child, message: "Mesin bantuan aktif; runtime belum menyatakan siap." }; return;
      }
      // Kegagalan transport atau bentuk status tak dikenal bukan bukti runtime mati.
      if (status.app?.running !== false || status.app.restarting) {
        this.state = { running: false, owned: !!this.child, message: "Status mesin bantuan belum dapat dipastikan." }; return;
      }
      if (this.child || this.attempted || !this.config().orca.manageRuntime) return;
      this.attempted = true;
      const child = spawn(this.bin, ["serve", "--supervise", "--bind", "127.0.0.1", "--refuse-public", "--no-pairing"], {
        env: { ...orcaEnv(), ORCA_SERVE_RUNTIME: "orcad" }, detached: true, stdio: "ignore",
      });
      this.child = child;
      this.state = { running: false, owned: true, message: "Menyiapkan tim bantuan…" };
      child.once("error", () => { if (this.child === child) { this.child = undefined; this.state = { running: false, owned: false, message: "Mesin bantuan belum dapat dinyalakan. Lihat diagnosis Ruang mesin." }; } });
      child.once("exit", () => { if (this.child === child) { this.child = undefined; this.state = { running: false, owned: false, message: "Mesin bantuan berhenti; periksa diagnosis sebelum mencoba lagi." }; } });
    } catch {
      this.state = { running: false, owned: !!this.child, message: "Mesin bantuan belum terhubung. Status runtime belum pasti; peluncuran ganda dicegah." };
    } finally { this.checking = false; }
  }
  private stopChild() {
    if (this.child?.pid) { try { process.kill(-this.child.pid, "SIGTERM"); } catch { this.child.kill("SIGTERM"); } }
    this.child = undefined;
    this.state = { running: false, owned: false, message: "Tim bantuan dinonaktifkan." };
  }
}
