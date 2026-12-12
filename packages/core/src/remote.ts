import { spawnSync } from "node:child_process";
import { listPersonaIds, loadPersona } from "./persona/store.js";
import { COMPUTER_USE_TOOLS, COMPUTER_USE_MIN_VERSION, supportsComputerUse } from "./computer-use.js";
import type { Check } from "./doctor.js";

export const ACCESSIBILITY_SETTINGS = "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility";
export const SCREEN_RECORDING_SETTINGS = "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture";
export const SCREEN_SHARING_SETTINGS = "x-apple.systempreferences:com.apple.Sharing-Settings.extension";
export type RemoteProbe = (command: string, args: string[]) => { ok: boolean; out: string };
export interface RemoteStatus { orcaAvailable: boolean; computerUseEnabled: boolean; checks: Check[] }

const probe: RemoteProbe = (command, args) => {
  const result = spawnSync(command, args, { encoding: "utf8", timeout: 2500, maxBuffer: 1024 * 1024 });
  return { ok: result.status === 0, out: result.stdout ?? "" };
};

export function anyComputerUseEnabled(): boolean {
  return listPersonaIds().some((id) => {
    try { return loadPersona(id).policy.computer_use.enabled; } catch { return false; }
  });
}

/** Read-only, bounded probes. Tidak membaca TCC/Keychain atau meminta izin macOS. */
export function remoteStatus(options: { probe?: RemoteProbe; platform?: NodeJS.Platform; computerUseEnabled?: boolean; claudeBin?: string } = {}): RemoteStatus {
  const run: RemoteProbe = (command, args) => {
    try { return (options.probe ?? probe)(command, args); } catch { return { ok: false, out: "" }; }
  };
  const mac = (options.platform ?? process.platform) === "darwin";
  const enabled = options.computerUseEnabled ?? anyComputerUseEnabled();
  const checks: Check[] = [];
  const launchctl = mac ? run("launchctl", ["print-disabled", "system"]) : { ok: false, out: "" };
  const sharingOn = launchctl.ok && /["']?com\.apple\.screensharing["']?\s*=>\s*(?:false|enabled)\b/i.test(launchctl.out);
  const listening = mac && !sharingOn ? run("lsof", ["-nP", "-iTCP:5900", "-sTCP:LISTEN"]) : null;
  const sharing = sharingOn || !!(listening?.ok && /:5900\b/.test(listening.out));
  checks.push({ id: "remote-screen-sharing", title: "Screen Sharing", status: !mac ? "skip" : sharing ? "ok" : "warn",
    detail: sharing ? "Layanan terdeteksi; uji koneksi dari perangkat jauh." : "Belum terdeteksi; periksa di System Settings.", fix: SCREEN_SHARING_SETTINGS });

  const tailscale = run("tailscale", ["status", "--json"]);
  let connected = false;
  try { connected = tailscale.ok && JSON.parse(tailscale.out).BackendState === "Running"; } catch { /* status belum terbaca */ }
  checks.push({ id: "remote-tailscale", title: "Tailscale", status: connected ? "ok" : "warn",
    detail: connected ? "Tersambung." : "Belum tersambung atau status tidak terbaca.", fix: "Buka Tailscale di Mac mini dan periksa sambungan." });
  const serve = connected ? run("tailscale", ["serve", "status"]) : { ok: false, out: "" };
  const served = serve.ok && /(?:https?:\/\/)?(?:127\.0\.0\.1|localhost):3737\b/.test(serve.out);
  checks.push({ id: "remote-serve", title: "Web melalui Tailscale", status: served ? "ok" : "warn",
    detail: served ? "Penerusan web ke 127.0.0.1:3737 terdeteksi." : "Penerusan web ke port 3737 belum terdeteksi.", fix: "Periksa tailscale serve status di Mac mini; teruskan web lokal 127.0.0.1:3737." });

  const version = run(options.claudeBin ?? "claude", ["--version"]);
  const compatible = version.ok && supportsComputerUse(version.out);
  checks.push({ id: "computer-use-version", title: "Claude untuk aplikasi desktop", status: compatible ? "ok" : "warn",
    detail: compatible ? `Versi memenuhi batas Claudia ≥${COMPUTER_USE_MIN_VERSION.join(".")}; kelayakan akun tetap diperiksa di sesi.` : `Versi belum dapat dipastikan mendukung computer use (batas Claudia ≥${COMPUTER_USE_MIN_VERSION.join(".")}).`, fix: "Periksa claude --version; perbarui Claude Code bila perlu." });
  checks.push({ id: "computer-use-tools", title: "Tool aplikasi desktop", status: enabled ? "warn" : "skip",
    detail: `Pola blokir: ${COMPUTER_USE_TOOLS.join(", ")}. Inventaris tool sesi belum diperiksa.`,
    fix: "Buka sesi interaktif dengan login claude.ai Pro/Max, lalu /mcp → computer-use. Pastikan nama server cocok; laporkan perubahan nama sebelum memakai otomasi." });
  if (enabled) {
    checks.push({ id: "computer-use-accessibility", title: "Izin Accessibility", status: mac ? "warn" : "skip",
      detail: "Periksa di System Settings untuk Terminal/Orca yang menjalankan Claude dan Claudia.app; daemon tidak dapat memastikan izin aplikasi lain.", fix: ACCESSIBILITY_SETTINGS });
    checks.push({ id: "computer-use-screen-recording", title: "Izin perekaman layar", status: mac ? "warn" : "skip",
      detail: "Periksa di System Settings untuk Terminal/Orca yang menjalankan Claude dan Claudia.app. Mulai ulang sesi setelah memberi izin.", fix: SCREEN_RECORDING_SETTINGS });
  }
  return { orcaAvailable: run("orca", ["--version"]).ok, computerUseEnabled: enabled, checks };
}
