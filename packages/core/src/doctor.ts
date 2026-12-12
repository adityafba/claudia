import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { paths, appRoot } from "./paths.js";
import { loadConfig, type Config } from "./config.js";
import { openDb, integrityOk, kvGet, type DB } from "./db.js";
import { listPersonaIds, loadPersona, personaDir } from "./persona/store.js";
import { gitAvailable } from "./persona/git.js";
import { guardPersona, inspectPersona } from "./persona/guard.js";
import { fenceRules } from "./policy.js";
import { writePersona } from "./gen/generate.js";
import { listAddonManifests } from "./addons.js";
import { listProfiles } from "./browser.js";
import { PLUGINS, accountPluginState, linkSystemPlugins, systemClaudeDir } from "./plugins.js";
import { memoryStats, renderMemoryFiles } from "./memory.js";
import { readManifest, manifestPath } from "./install-manifest.js";
import { secrets, secretKeys } from "./secrets.js";
import { PAUSE_KEY } from "./runner/execute.js";
import { reindexAll } from "./knowledge.js";
import { listAccounts, readOauthIdentity, type ClaudeAccount } from "./accounts.js";
import { remoteStatus } from "./remote.js";
import { speechModelStatus } from "./speech.js";
import { detectOrca } from "./orca/cli.js";

export type CheckStatus = "ok" | "warn" | "fail" | "skip";

export interface Check {
  id: string;
  title: string;
  status: CheckStatus;
  detail: string;
  fix?: string;
  /** perbaikan otomatis yang aman (dijalankan oleh doctor --fix) */
  autofix?: () => string;
}

const MIN_CLAUDE = [2, 1, 85] as const;
const isMac = process.platform === "darwin";

function sh(cmd: string, args: string[], timeout = 15_000) {
  const r = spawnSync(cmd, args, { encoding: "utf8", timeout });
  return { ok: r.status === 0, out: `${r.stdout ?? ""}${r.stderr ?? ""}`.trim(), missing: (r.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT" };
}

function versionGte(v: string, min: readonly number[]): boolean {
  const m = v.match(/(\d+)\.(\d+)\.(\d+)/);
  if (!m) return false;
  const parts = [Number(m[1]), Number(m[2]), Number(m[3])];
  for (let i = 0; i < 3; i++) {
    if (parts[i]! > min[i]!) return true;
    if (parts[i]! < min[i]!) return false;
  }
  return true;
}

const MIN_CLAUDE_FENCE = [2, 1, 314] as const;

/**
 * Berkas dan folder berisi rahasia atau sesi login yang masih bisa dibuka pengguna lain di Mac ini.
 * Folder data (0700) menutup semua isinya; token, rahasia, dan sesi WhatsApp diperiksa lagi satu per satu.
 */
function looseSecretPaths(): { file: string; want: number }[] {
  const p = paths();
  const out: { file: string; want: number }[] = [];
  const visit = (file: string, deep: boolean) => {
    let st: fs.Stats;
    try {
      st = fs.lstatSync(file);
    } catch {
      return;
    }
    if (st.isSymbolicLink()) return;
    if ((st.mode & 0o077) !== 0) out.push({ file, want: st.isDirectory() ? 0o700 : 0o600 });
    if (deep && st.isDirectory()) for (const n of fs.readdirSync(file)) visit(path.join(file, n), true);
  };
  for (const f of [p.home, p.config, p.secretsFallback]) visit(f, false);
  visit(p.whatsappAuth, true);
  return out;
}

/**
 * Pemeriksaan pagar keamanan (ADR-15): penjaga aturan persona, pagar sesi interaktif, persona yang boleh menjalankan
 * perintah, dan izin berkas rahasia. Tidak menjalankan Claude dan tidak mengubah apa pun kecuali lewat `autofix`.
 */
export function securityChecks(db: DB): Check[] {
  const out: Check[] = [];
  const git = gitAvailable();
  out.push({
    id: "pagar-git", title: "Git (penjaga aturan persona)", status: git ? "ok" : "fail",
    detail: git ? "tersedia" : "tidak ditemukan; persona tidak akan dijalankan karena aturannya tidak bisa dipastikan asli",
    fix: git ? undefined : "xcode-select --install",
  });
  const ids = listPersonaIds();
  const withBash: string[] = [];
  for (const id of ids) {
    const ins = inspectPersona(db, id);
    const base = { id: `pagar-aturan-${id}`, title: `Aturan persona ${id}` };
    if (ins.state === "no-history") {
      out.push({ ...base, status: "fail", detail: "belum punya riwayat tersimpan; persona ini tidak akan dijalankan", fix: `claudia persona terapkan ${id}` });
    } else if (ins.state === "changed") {
      out.push({
        ...base, status: "warn",
        detail: `berubah di luar Claudia: ${ins.files.slice(0, 5).join(", ")}${ins.files.length > 5 ? `, dan ${ins.files.length - 5} lainnya` : ""}. Perubahan ini tidak dipakai dan dikembalikan saat run berikutnya.`,
        fix: `Bila perubahan itu dari Anda: claudia persona terapkan ${id}. Bila bukan: claudia doctor --fix`,
        autofix: () => {
          const g = guardPersona(db, id, { when: "check" });
          if (g.error) throw new Error(g.error);
          return `${g.changed.length} berkas aturan ${id} dikembalikan ke versi tersimpan`;
        },
      });
    } else {
      out.push({ ...base, status: "ok", detail: "sama dengan versi terakhir yang disimpan" });
    }
    if (ins.state === "no-history") continue;
    let spec;
    try {
      spec = loadPersona(id);
    } catch {
      continue; // sudah dilaporkan sebagai persona-<id>
    }
    if (spec.policy.auto.some((t) => /^Bash(\(|$)/.test(t))) withBash.push(id);
    let deny: string[] = [];
    try {
      deny = JSON.parse(fs.readFileSync(path.join(personaDir(id), ".claude", "settings.json"), "utf8")).permissions?.deny ?? [];
    } catch {
      /* berkas hilang atau rusak: dianggap tanpa pagar */
    }
    const missing = fenceRules(id, ids).filter((r) => !deny.includes(r));
    out.push({
      id: `pagar-sesi-${id}`, title: `Pagar sesi interaktif ${id}`, status: missing.length ? "warn" : "ok",
      detail: missing.length ? `${missing.length} aturan tolak belum ada di .claude/settings.json (mis. persona baru belum ditutup untuk persona ini)` : "lengkap",
      fix: missing.length ? "claudia doctor --fix (membangun ulang berkas persona)" : undefined,
      autofix: missing.length ? () => (writePersona(db, spec, { message: "Perbarui pagar sesi" }), `pagar sesi ${id} dibangun ulang`) : undefined,
    });
  }
  out.push({
    id: "pagar-bash", title: "Persona yang boleh menjalankan perintah", status: withBash.length ? "warn" : "ok",
    detail: withBash.length
      ? `${withBash.join(", ")}: boleh menjalankan perintah (Bash) tanpa izin. Pagar berkas tidak berlaku untuk perintah; yang tersisa hanya penjaga aturan persona.`
      : "tidak ada",
    fix: withBash.length ? "Hapus pola Bash dari bagian 'auto' persona itu bila tidak diperlukan (halaman Persona)." : undefined,
  });
  const loose = looseSecretPaths();
  out.push({
    id: "izin-berkas", title: "Izin berkas rahasia", status: loose.length ? "warn" : "ok",
    detail: loose.length ? `bisa dibuka pengguna lain di Mac ini: ${loose.slice(0, 4).map((l) => path.relative(paths().home, l.file) || "folder data").join(", ")}${loose.length > 4 ? `, dan ${loose.length - 4} lainnya` : ""}` : "hanya pemilik yang bisa membuka",
    fix: loose.length ? "claudia doctor --fix" : undefined,
    autofix: loose.length ? () => (loose.forEach((l) => fs.chmodSync(l.file, l.want)), `${loose.length} izin berkas dirapikan`) : undefined,
  });
  return out;
}

export function runDoctor(opts: { config?: Config; db?: DB; quick?: boolean } = {}): Check[] {
  const checks: Check[] = [];
  const add = (c: Check) => checks.push(c);
  const p = paths();

  // 1. Sistem
  add({
    id: "platform",
    title: "macOS Apple Silicon",
    status: isMac && os.arch() === "arm64" ? "ok" : "warn",
    detail: `${process.platform}/${os.arch()}`,
    fix: isMac ? undefined : "Claudia ditujukan untuk Mac mini Apple Silicon. Di sistem lain hanya untuk pengembangan.",
  });
  const nodeOk = versionGte(process.versions.node, [22, 13, 0]);
  add({ id: "node", title: "Node.js ≥ 22.13", status: nodeOk ? "ok" : "fail", detail: process.versions.node, fix: "Jalankan ulang install.sh (memasang Node LTS lewat fnm)." });
  const freeGb = diskFreeGb(p.home);
  add({
    id: "disk",
    title: "Ruang disk ≥ 20 GB",
    status: freeGb === null ? "skip" : freeGb >= 20 ? "ok" : freeGb >= 5 ? "warn" : "fail",
    detail: freeGb === null ? "tidak terbaca" : `${freeGb.toFixed(0)} GB kosong`,
    fix: "Kosongkan ruang disk; log lama bisa dihapus lewat Pengaturan.",
  });

  // 2. Konfigurasi & database
  let cfg = opts.config;
  try {
    cfg ??= loadConfig();
    add({ id: "config", title: "Konfigurasi", status: "ok", detail: p.config });
  } catch (e) {
    add({ id: "config", title: "Konfigurasi", status: "fail", detail: (e as Error).message, fix: "claudia init" });
  }
  try {
    const m = readManifest(manifestPath(p.home));
    add({
      id: "install-manifest",
      title: "Manifest instalasi",
      status: m ? "ok" : "skip",
      detail: m ? `${m.length} perubahan tercatat; claudia uninstall --bersih memakainya` : "tidak ada (pemasangan lama atau mode pengembangan); uninstall --bersih memakai cara lama",
    });
  } catch (e) {
    add({ id: "install-manifest", title: "Manifest instalasi", status: "warn", detail: (e as Error).message, fix: `Periksa ${manifestPath(p.home)}` });
  }
  let db = opts.db;
  try {
    db ??= openDb();
    const ok = integrityOk(db);
    add({ id: "db", title: "Database", status: ok ? "ok" : "fail", detail: ok ? p.db : "pemeriksaan integritas gagal", fix: ok ? undefined : "claudia restore <arsip> (backup harian ada di ~/claudia/backups)" });
  } catch (e) {
    add({ id: "db", title: "Database", status: "fail", detail: (e as Error).message, fix: "claudia restore <arsip>" });
  }
  if (db) {
    const paused = kvGet(db, PAUSE_KEY);
    add({ id: "worker", title: "Otomasi berjalan", status: paused ? "warn" : "ok", detail: paused || "tidak dijeda", fix: paused ? "Perbaiki penyebabnya lalu jalankan: claudia resume" : undefined });
    const hooks = (db.prepare("SELECT COUNT(*) AS n FROM hooks").get() as { n: number }).n;
    if (hooks > 0) {
      const funnel = sh("tailscale", ["funnel", "status"], 5000);
      add({ id: "hooks", title: "Pemicu webhook", status: "warn",
        detail: `${hooks} pemicu. ${funnel.missing ? "Tailscale tidak ditemukan." : funnel.ok ? "Status Funnel terbaca; periksa pemetaan path secara manual." : "Status Funnel belum dapat dibaca."} Pengirim dari internet memerlukan tailscale funnel untuk /hooks/ saja.`,
        fix: "Periksa tailscale funnel status dan tailscale funnel --help; buka hanya /hooks/, jangan /api/ atau seluruh port daemon. Tidak ada pengaturan jaringan yang diubah oleh doctor." });
    }
  }

  // 3. Claude Code
  const orcaAvailable = detectOrca();
  add({ id: "orca", title: "Orca (mesin bantuan opsional)", status: orcaAvailable ? "ok" : cfg?.orca.enabled ? "warn" : "skip",
    detail: orcaAvailable ? `CLI orkestrasi terdeteksi; integrasi ${cfg?.orca.enabled ? "aktif" : "mati"}. Runtime diperiksa di Ruang mesin.` : "CLI tidak terdeteksi. Claudia tetap bekerja tanpa mesin bantuan.",
    fix: "Lihat Ruang mesin → Pengaturan → diagnosis mesin bantuan. Tidak ada bot, akun, atau sambungan yang diubah doctor." });
  const bin = cfg?.claudeBin ?? "claude";
  const cv = sh(bin, ["--version"]);
  if (cv.missing || !cv.ok) {
    add({ id: "claude", title: "Claude Code terpasang", status: "fail", detail: cv.out || "tidak ditemukan", fix: "curl -fsSL https://claude.ai/install.sh | bash" });
  } else {
    const ok = versionGte(cv.out, MIN_CLAUDE);
    add({ id: "claude", title: `Claude Code ≥ ${MIN_CLAUDE.join(".")}`, status: ok ? "ok" : "warn", detail: cv.out.split("\n")[0]!, fix: ok ? undefined : "claude update" });
    const fence = versionGte(cv.out, MIN_CLAUDE_FENCE);
    add({
      id: "pagar-folder", title: `Pagar folder kerja (Claude Code ≥ ${MIN_CLAUDE_FENCE.join(".")})`, status: fence ? "ok" : "warn",
      detail: fence
        ? "Claude Code menolak baca/tulis berkas di luar folder persona dan Arsip bersama"
        : "versi ini belum mengenal blokir baca/tulis di luar folder kerja; yang berlaku hanya aturan tolak per berkas",
      fix: fence ? undefined : "claude update",
    });
    const credFile = path.join(os.homedir(), ".claude", ".credentials.json");
    const loggedIn = fs.existsSync(credFile) || (isMac && sh("security", ["find-generic-password", "-s", "Claude Code-credentials"]).ok);
    const managed = db ? listAccounts(db).length > 0 : false;
    add({
      id: "claude-login",
      title: "Login akun Claude",
      status: loggedIn ? "ok" : managed ? "skip" : "warn",
      detail: loggedIn ? "kredensial ditemukan" : managed ? "memakai akun Claude terkelola" : "kredensial tidak terdeteksi",
      fix: "Jalankan `claude` di Terminal Mac mini lalu ikuti login.",
    });
    if (!opts.quick) {
      const list = sh(bin, ["plugin", "list"], 30_000);
      for (const pl of PLUGINS) {
        const name = pl.installId.split("@")[0]!;
        const has = list.ok && list.out.includes(name);
        add({
          id: `plugin-${pl.key}`,
          title: `Plugin ${pl.key}`,
          status: has ? "ok" : "warn",
          detail: has ? "terpasang" : list.ok ? "belum terpasang" : "daftar plugin tidak terbaca",
          fix: `${pl.marketplace ? `claude plugin marketplace add ${pl.marketplace} && ` : ""}claude plugin install ${pl.installId}`,
        });
      }
    }
  }

  if (db) for (const a of listAccounts(db)) add(accountCheck(a));
  if (db) for (const a of listAccounts(db)) add(accountPluginCheck(a));
  if (!opts.quick) {
    const usesMem = listPersonaIds().some((id) => {
      try {
        return loadPersona(id).plugins["claude-mem"] !== "off";
      } catch {
        return false;
      }
    });
    if (usesMem) add(claudeMemWorkerCheck());
  }

  const whisper = sh("whisper-cli", ["--help"], 5000);
  const ffmpeg = sh("ffmpeg", ["-version"], 5000);
  const model = speechModelStatus(cfg?.speech.model ?? "small");
  const speechReady = !whisper.missing && whisper.ok && ffmpeg.ok && model.present;
  add({ id: "speech", title: "Transkripsi suara", status: speechReady ? "ok" : "warn",
    detail: `whisper-cli: ${whisper.ok ? "tersedia" : "belum tersedia"}; ffmpeg: ${ffmpeg.ok ? "tersedia" : "belum tersedia"}; model ${model.name}: ${model.present ? "tersedia" : "belum diunduh"}${cfg?.speech.engine === "off" ? "; suara nonaktif" : ""}`,
    fix: speechReady ? undefined : "Pasang whisper.cpp dan ffmpeg lewat Homebrew, lalu unduh model melalui Pengaturan → Suara." });

  // 4. Browser & remote
  const chrome = fs.existsSync("/Applications/Google Chrome.app") || !!process.env.CLAUDIA_CHROME;
  add({ id: "chrome", title: "Google Chrome", status: chrome ? "ok" : isMac ? "fail" : "skip", detail: chrome ? "terpasang" : "tidak ditemukan", fix: "brew install --cask google-chrome" });
  const npx = sh("npx", ["--version"]);
  add({ id: "npx", title: "npx (untuk Playwright MCP)", status: npx.ok ? "ok" : "fail", detail: npx.out || "tidak ditemukan", fix: "Pasang ulang Node lewat install.sh" });
  if (isMac) {
    const ts = sh("tailscale", ["status", "--json"]);
    add({ id: "tailscale", title: "Tailscale (remote)", status: ts.ok ? "ok" : "warn", detail: ts.ok ? "tersambung" : "belum tersambung", fix: "Buka aplikasi Tailscale dan login." });
    const fv = sh("fdesetup", ["status"]);
    add({ id: "filevault", title: "FileVault (enkripsi disk)", status: /On/.test(fv.out) ? "ok" : "warn", detail: fv.out || "tidak terbaca", fix: "System Settings → Privacy & Security → FileVault → Turn On" });
    const pm = sh("pmset", ["-g"]);
    const noSleep = /\bsleep\s+0\b/.test(pm.out);
    add({ id: "sleep", title: "Mac tidak tidur", status: noSleep ? "ok" : "warn", detail: noSleep ? "sleep 0" : "Mac bisa tidur", fix: "sudo pmset -a sleep 0 disksleep 0 autorestart 1" });
    for (const label of ["dev.claudia.daemon", "dev.claudia.web"]) {
      const l = sh("launchctl", ["print", `gui/${process.getuid?.() ?? 501}/${label}`]);
      add({ id: `launchd-${label}`, title: `Layanan ${label}`, status: l.ok ? "ok" : "warn", detail: l.ok ? "terdaftar" : "tidak terdaftar", fix: "claudia service install" });
    }
  }

  // 5. Persona, profil, add-on, kanal
  const ids = listPersonaIds();
  if (ids.length === 0) add({ id: "personas", title: "Persona", status: "warn", detail: "belum ada persona", fix: "Buka web UI → Interview" });
  for (const id of ids) {
    try {
      const s = loadPersona(id);
      add({ id: `persona-${id}`, title: `Persona ${s.name}`, status: "ok", detail: `${s.jobs.length} job, ${s.agents.length} agent` });
    } catch (e) {
      add({ id: `persona-${id}`, title: `Persona ${id}`, status: "fail", detail: (e as Error).message, fix: "Perbaiki persona.yaml atau kembalikan versi sebelumnya di halaman Persona." });
    }
  }
  if (db) {
    checks.push(...securityChecks(db));
    for (const pr of listProfiles(db)) {
      add({
        id: `profile-${pr.id}`,
        title: `Login ${pr.label}`,
        status: pr.session_status === "active" ? "ok" : pr.session_status === "expired" ? "fail" : "warn",
        detail: `${pr.session_status}${pr.checked_at ? ` (dicek ${pr.checked_at})` : ""}`,
        fix: `claudia login ${pr.id}`,
      });
    }
    const ftsCount = (db.prepare("SELECT COUNT(*) AS n FROM knowledge_fts").get() as { n: number }).n;
    add({
      id: "knowledge-index",
      title: "Indeks knowledge",
      status: "ok",
      detail: `${ftsCount} dokumen terindeks`,
      autofix: () => `${reindexAll(db!, ids)} dokumen diindeks ulang`,
    });
    const mem = memoryStats(db);
    add({
      id: "memory",
      title: "Ingatan",
      status: mem.chars > 5_000_000 ? "warn" : "ok",
      detail: `${mem.total} ingatan (${mem.pinned} disematkan, ${mem.jejak} jejak misi${mem.usulan ? `, ${mem.usulan} usulan menunggu` : ""})`,
      fix: mem.chars > 5_000_000 ? "Ingatan besar sekali; lupakan jejak lama di Ruang mesin → Ingatan." : undefined,
      autofix: () => (renderMemoryFiles(db!), "file ingatan.md ditulis ulang"),
    });
  }
  const manifests = listAddonManifests();
  add({ id: "addons", title: "Katalog add-on", status: manifests.length ? "ok" : "warn", detail: `${manifests.length} add-on tersedia` });
  if (cfg?.channels.telegram.enabled) {
    const tok = secrets().get(secretKeys.telegramBotToken);
    add({ id: "telegram", title: "Telegram", status: tok ? "ok" : "fail", detail: tok ? `${cfg.channels.telegram.allowlist.length} penerima diizinkan` : "token bot belum disimpan", fix: "Web UI → Setup → Telegram" });
  }
  const mcpBuilt = fs.existsSync(path.join(appRoot(), "packages", "mcp", "dist", "main.js"));
  add({ id: "mcp-claudia", title: "Server MCP Claudia", status: mcpBuilt ? "ok" : "fail", detail: mcpBuilt ? "siap" : "belum dibangun", fix: "cd ~/claudia/app && pnpm build" });
  // Pemeriksaan tambahan saja; tidak mengubah layanan remote atau meminta izin macOS.
  checks.push(...remoteStatus({ claudeBin: bin }).checks);
  return checks;
}

/** Satu pemeriksaan per akun Claude terkelola. Email tidak ditampilkan. */
export function accountCheck(a: ClaudeAccount): Check {
  const base = { id: `akun-${a.id}`, title: `Akun Claude ${a.label}` };
  const login = `claudia akun login ${a.label}`;
  let mode: number | null = null;
  try {
    mode = fs.statSync(a.home).mode & 0o777;
  } catch {
    mode = null;
  }
  if (mode === null) return { ...base, status: "fail", detail: "folder akun tidak ada", fix: `claudia akun hapus ${a.label} lalu claudia akun tambah` };
  if (mode !== 0o700) {
    return { ...base, status: "warn", detail: `izin folder ${mode.toString(8)} (seharusnya 700)`, fix: `chmod 700 "${a.home}"`, autofix: () => (fs.chmodSync(a.home, 0o700), "izin folder 700") };
  }
  if (!readOauthIdentity(a.home)) return { ...base, status: "fail", detail: "belum login", fix: login };
  if (a.signed_out_at) return { ...base, status: "fail", detail: `login keluar sejak ${a.signed_out_at}`, fix: login };
  const notes = [
    a.paused ? "dijeda" : "",
    a.cooldown_until && new Date(a.cooldown_until) > new Date() ? `kuota habis sampai ${a.cooldown_until}` : "",
  ].filter(Boolean);
  return { ...base, status: notes.length ? "warn" : "ok", detail: notes.join(", ") || "siap", fix: a.paused ? `claudia akun lanjut ${a.label}` : undefined };
}

/** Plugin Claude Code di akun terkelola: tanpa tautan, claude-mem/superpowers/caveman tidak aktif saat run memakai akun ini. */
export function accountPluginCheck(a: ClaudeAccount): Check {
  const base = { id: `plugin-akun-${a.id}`, title: `Plugin di akun Claude ${a.label}` };
  if (!fs.existsSync(a.home)) return { ...base, status: "skip", detail: "folder akun tidak ada" };
  const state = accountPluginState(a.home);
  if (state !== "none") return { ...base, status: "ok", detail: state === "linked" ? "memakai plugin ~/.claude" : "folder plugin sendiri" };
  const hasSystem = fs.existsSync(path.join(systemClaudeDir(), "plugins"));
  return {
    ...base,
    status: "warn",
    detail: hasSystem ? "plugin belum ditautkan (claude-mem tidak aktif untuk akun ini)" : "plugin belum terpasang di ~/.claude",
    fix: hasSystem ? "claudia doctor --fix (atau otomatis saat run pertama akun ini)" : "Jalankan ulang install.sh untuk memasang plugin.",
    autofix: hasSystem ? () => `plugin ${linkSystemPlugins(a.home)}` : undefined,
  };
}

/** Folder data claude-mem (bawaan ~/.claude-mem; bisa dialihkan dengan CLAUDE_MEM_DATA_DIR). Hanya membaca port & host. */
export function claudeMemWorkerCheck(): Check {
  const base = { id: "claude-mem-worker", title: "Worker claude-mem" };
  const dir = process.env.CLAUDE_MEM_DATA_DIR || path.join(os.homedir(), ".claude-mem");
  let settings: Record<string, unknown> = {};
  try {
    settings = JSON.parse(fs.readFileSync(path.join(dir, "settings.json"), "utf8")) as Record<string, unknown>;
  } catch {
    return { ...base, status: "skip", detail: "claude-mem belum pernah berjalan di Mac ini" };
  }
  const host = typeof settings.CLAUDE_MEM_WORKER_HOST === "string" ? settings.CLAUDE_MEM_WORKER_HOST : "127.0.0.1";
  const port = Number(settings.CLAUDE_MEM_WORKER_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535 || !/^[\w.:-]+$/.test(host)) {
    return { ...base, status: "skip", detail: "port worker tidak terbaca" };
  }
  const r = sh("curl", ["-s", "-m", "3", `http://${host}:${port}/api/health`], 5_000);
  const ok = r.ok && /"status"\s*:\s*"ok"/.test(r.out);
  return {
    ...base,
    status: ok ? "ok" : "warn",
    detail: ok ? `menjawab di ${host}:${port}` : `tidak menjawab di ${host}:${port}`,
    fix: ok ? undefined : "Biasanya dinyalakan otomatis oleh hook claude-mem saat sesi Claude dimulai. Bila tetap mati: npx claude-mem restart",
  };
}

function diskFreeGb(dir: string): number | null {
  try {
    const st = fs.statfsSync(fs.existsSync(dir) ? dir : os.homedir());
    return (st.bavail * st.bsize) / 1e9;
  } catch {
    return null;
  }
}

export function summarize(checks: Check[]): { ok: number; warn: number; fail: number } {
  return {
    ok: checks.filter((c) => c.status === "ok").length,
    warn: checks.filter((c) => c.status === "warn").length,
    fail: checks.filter((c) => c.status === "fail").length,
  };
}
