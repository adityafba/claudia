import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { paths, assertId } from "./paths.js";
import { type DB, nowIso, audit } from "./db.js";
import { prereqEnvironment } from "./prereqs.js";
import { events } from "./events.js";
import { transition } from "./runs/repo.js";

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

/** Bagian profil yang menentukan pagar jaringan (dari persona.yaml yang tepercaya). */
export interface ProfileNet {
  id: string;
  login_url: string;
  check_url?: string | null;
  allowed_domains?: string[];
  sensitive: boolean;
}

/**
 * CDN aset statis yang boleh diminta browser profil yang dibatasi, supaya halaman stasiun tetap tampil utuh.
 * Syarat masuk daftar (dua-duanya): (1) isinya katalog tetap milik satu pengelola, orang luar tidak bisa menaruh
 * berkas di sana; (2) orang luar tidak bisa membaca permintaan yang masuk, jadi alamat berisi data tidak sampai ke
 * siapa pun. `cdn.jsdelivr.net` dan `unpkg.com` SENGAJA tidak ada: keduanya menyajikan paket npm/GitHub milik siapa
 * saja (unpkg bahkan sebagai halaman HTML), jadi bisa dipakai menaruh isi titipan. Stasiun yang butuh host lain:
 * tambahkan lewat `allowed_domains` profilnya. Daftar ini dikunci tes unit.
 */
export const STATIC_ASSET_HOSTS = [
  // Google Hosted Libraries: hanya pustaka pilihan Google (jQuery, dll.), tanpa unggahan pihak luar.
  "ajax.googleapis.com",
  // Google Fonts: berkas gaya huruf (CSS) dan berkas hurufnya; katalog tetap milik Google.
  "fonts.googleapis.com",
  "fonts.gstatic.com",
  // Rilis resmi jQuery saja, dikelola proyek jQuery.
  "code.jquery.com",
  // cdnjs: pustaka masuk lewat tinjauan pengelola cdnjs; banyak dipakai portal kampus dan pemerintah.
  "cdnjs.cloudflare.com",
  // Rilis resmi DataTables saja (tabel di SIAKAD dan portal sejenis).
  "cdn.datatables.net",
] as const;

function hostOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).host.toLowerCase() || null;
  } catch {
    return null;
  }
}

/**
 * Host yang boleh diminta browser profil ini: host login_url dan check_url, `allowed_domains` beserta subdomainnya,
 * dan CDN aset statis. Dipakai untuk `--allowed-origins` Playwright MCP (I2).
 */
export function allowedHosts(p: ProfileNet): string[] {
  const out = new Set<string>();
  for (const h of [hostOf(p.login_url), hostOf(p.check_url)]) if (h) out.add(h);
  for (const d of p.allowed_domains ?? []) {
    out.add(d.toLowerCase());
    out.add(`*.${d.toLowerCase()}`);
  }
  for (const h of STATIC_ASSET_HOSTS) out.add(h);
  return [...out];
}

/**
 * Definisi server Playwright MCP untuk satu profil (konfigurasi MCP per-run dan `.mcp.json` persona).
 * `restrict` (bawaan: profil sensitif) membatasi permintaan browser ke host stasiun lewat `--allowed-origins`.
 * Menurut Playwright MCP sendiri flag itu bukan batas keamanan penuh (redirect server tidak ikut diperiksa), jadi
 * ini pengurang risiko, bukan jaminan; lihat ADR-15. `--no-webmcp`: halaman tidak boleh mendaftarkan tool baru.
 */
export function playwrightServer(profile: ProfileNet, opts: { headless?: boolean; restrict?: boolean } = {}) {
  const dir = profileDir(profile.id);
  fs.mkdirSync(dir, { recursive: true });
  const args = ["-y", `@playwright/mcp@${PLAYWRIGHT_MCP_VERSION}`, "--browser", "chrome", "--user-data-dir", dir, "--no-webmcp"];
  if (opts.restrict ?? profile.sensitive) args.push("--allowed-origins", allowedHosts(profile).join(";"));
  if (opts.headless) args.push("--headless");
  return { command: "npx", args, env: { npm_config_cache: prereqEnvironment().npm_config_cache!, PATH: prereqEnvironment().PATH! } };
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
  if (status === "active") resumeBlockedRuns(db, id);
  return status;
}

/**
 * Misi yang tertahan karena stasiun ini belum login/kedaluwarsa diantre lagi begitu pemeriksaan menyatakan sesi aktif.
 * Pemeriksaan ulang di awal run tetap berlaku (stasiun lain yang belum siap menahannya lagi).
 */
export function resumeBlockedRuns(db: DB, profileId: string): number[] {
  const rows = db
    .prepare(
      `SELECT r.id FROM runs r JOIN jobs j ON j.persona_id = r.persona_id AND j.id = r.job_id
       WHERE r.status = 'blocked' AND j.requires_profiles LIKE ?`,
    )
    .all(`%${JSON.stringify(profileId)}%`) as { id: number }[];
  for (const r of rows) transition(db, r.id, "queued", { not_before: nowIso(), error: null });
  if (rows.length) audit(db, "system", "run.unblocked", profileId, { runs: rows.map((r) => r.id) });
  return rows.map((r) => r.id);
}
