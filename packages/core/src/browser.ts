import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { paths, assertId } from "./paths.js";
import { type DB, nowIso, audit } from "./db.js";
import { events } from "./events.js";

/** Versi Playwright MCP yang sudah diuji. Dinaikkan hanya setelah lolos uji. */
export const PLAYWRIGHT_MCP_VERSION = "0.0.87";

export interface BrowserProfileRow {
  id: string;
  persona_id: string | null;
  label: string;
  login_url: string;
  check_url: string | null;
  logged_out_pattern: string | null;
  sensitive: number;
  session_status: "unknown" | "active" | "expired" | "error";
  checked_at: string | null;
}

export function profileDir(id: string): string {
  return path.join(paths().browserProfiles, assertId(id, "profil browser"));
}

export function listProfiles(db: DB): BrowserProfileRow[] {
  return db.prepare("SELECT * FROM browser_profiles ORDER BY id").all() as unknown as BrowserProfileRow[];
}

export function getProfile(db: DB, id: string): BrowserProfileRow | undefined {
  return db.prepare("SELECT * FROM browser_profiles WHERE id = ?").get(id) as BrowserProfileRow | undefined;
}

/** Definisi server Playwright MCP untuk satu profil (dipakai di konfigurasi MCP per-run). */
export function playwrightServer(profileId: string, headless = false) {
  const dir = profileDir(profileId);
  fs.mkdirSync(dir, { recursive: true });
  const args = ["-y", `@playwright/mcp@${PLAYWRIGHT_MCP_VERSION}`, "--browser", "chrome", "--user-data-dir", dir];
  if (headless) args.push("--headless");
  return { command: "npx", args, env: {} as Record<string, string> };
}

/** Lokasi Google Chrome di macOS (atau override lewat CLAUDIA_CHROME). */
export function chromePath(): string | undefined {
  if (process.env.CLAUDIA_CHROME) return process.env.CLAUDIA_CHROME;
  const mac = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  if (fs.existsSync(mac)) return mac;
  for (const p of ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"]) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

/**
 * Buka Chrome yang terlihat dengan profil ini agar pemilik login MANUAL
 * (lewat layar Mac mini atau Screen Sharing). Claudia tidak pernah mengetik password.
 */
export function openLoginWindow(db: DB, id: string): { pid: number | undefined; message: string } {
  const p = getProfile(db, id);
  if (!p) throw new Error(`Profil "${id}" belum terdaftar. Tambahkan lewat persona atau interview.`);
  const chrome = chromePath();
  if (!chrome) throw new Error("Google Chrome tidak ditemukan. Jalankan installer atau pasang Chrome.");
  const dir = profileDir(id);
  fs.mkdirSync(dir, { recursive: true });
  const child = spawn(chrome, [`--user-data-dir=${dir}`, "--no-first-run", "--no-default-browser-check", p.login_url], {
    detached: true,
    stdio: "ignore",
  });
  child.unref();
  audit(db, "owner", "browser.login_window", id);
  return {
    pid: child.pid,
    message: `Chrome dibuka di Mac mini untuk ${p.label}. Login secara manual, lalu TUTUP jendela Chrome tersebut agar agent bisa memakai sesinya.`,
  };
}

/**
 * Cek apakah sesi login masih hidup: buka check_url secara headless memakai profil,
 * lalu lihat apakah diarahkan ke halaman login.
 * Memakai playwright-core (dimuat dinamis) dengan Chrome yang terpasang.
 */
export async function checkSession(db: DB, id: string): Promise<BrowserProfileRow["session_status"]> {
  const p = getProfile(db, id);
  if (!p) throw new Error(`Profil "${id}" tidak ditemukan.`);
  const target = p.check_url ?? p.login_url;
  let status: BrowserProfileRow["session_status"] = "error";
  try {
    const pw = (await import("playwright-core")) as typeof import("playwright-core");
    const ctx = await pw.chromium.launchPersistentContext(profileDir(id), {
      headless: true,
      channel: "chrome",
      executablePath: chromePath(),
      timeout: 45_000,
    });
    try {
      const page = ctx.pages()[0] ?? (await ctx.newPage());
      await page.goto(target, { waitUntil: "domcontentloaded", timeout: 45_000 });
      const url = page.url();
      const body = (await page.content()).slice(0, 200_000);
      const pattern = p.logged_out_pattern;
      const onLogin = pattern
        ? url.includes(pattern) || body.includes(pattern)
        : url.split("?")[0] === p.login_url.split("?")[0] || /type=["']password["']/i.test(body);
      status = onLogin ? "expired" : "active";
    } finally {
      await ctx.close();
    }
  } catch (e) {
    const msg = (e as Error).message;
    // Profil sedang dipakai (jendela login masih terbuka) bukan berarti sesi rusak.
    status = /ProcessSingleton|SingletonLock|already in use/i.test(msg) ? p.session_status : "error";
  }
  db.prepare("UPDATE browser_profiles SET session_status = ?, checked_at = ? WHERE id = ?").run(status, nowIso(), id);
  events.emit({ type: "profile.session", data: { id, status } });
  return status;
}
