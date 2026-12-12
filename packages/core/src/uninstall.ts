import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { readManifest, writeManifest, manifestPath, type ManifestEntry } from "./install-manifest.js";
import { KEYCHAIN_SERVICE } from "./secrets.js";
import { SERVICE_LABELS } from "./update.js";
import { PLUGINS } from "./plugins.js";

/**
 * `claudia uninstall --bersih`: kembalikan Mac ke keadaan sebelum Claudia berdasarkan manifest
 * instalasi. Hanya yang tercatat sebagai tambahan Claudia yang dicopot; apa pun yang sudah ada
 * sebelumnya tidak disentuh. Bila ragu, perintahnya dicetak alih-alih dijalankan.
 */
export interface UninstallOptions {
  /** HOME pemilik */
  home: string;
  /** folder data Claudia (~/claudia) */
  claudiaHome: string;
  /** lingkungan untuk perintah sistem (PATH) */
  env?: NodeJS.ProcessEnv;
  /** folder aplikasi (bawaan /Applications) */
  appsDir?: string;
  claudeBin?: string;
  uid?: number;
  /** pakai Keychain (`security`) dan launchd (`launchctl`); bawaan: hanya di macOS */
  macos?: boolean;
  /** tanya per kelompok; false = kelompok dilewati */
  confirm: (title: string, lines: string[]) => Promise<boolean>;
  /** konfirmasi terakhir sebelum menghapus folder data (ketik HAPUS) */
  confirmDeleteData: (dir: string) => Promise<boolean>;
  log?: (line: string) => void;
}

export interface LeftItem {
  item: string;
  reason: string;
  command?: string;
}

export interface UninstallReport {
  manifest: boolean;
  removed: string[];
  left: LeftItem[];
}

interface Group {
  title: string;
  lines: string[];
  entries: ManifestEntry[];
  apply: () => void;
}

const SHIM_SIGNATURE = "apps/cli/dist/main.js";

function q(s: string): string {
  return /^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, "'\\''")}'`;
}

/** Konfigurasi serve kosong? undefined/"" = tidak diketahui (dianggap TIDAK kosong). */
export function serveConfigEmpty(json: string | undefined): boolean {
  const t = (json ?? "").trim();
  if (!t) return false;
  if (/no serve config/i.test(t)) return true;
  try {
    const o = JSON.parse(t) as Record<string, unknown>;
    return !!o && typeof o === "object" && Object.values(o).every((v) => v == null || (typeof v === "object" && Object.keys(v as object).length === 0));
  } catch {
    return false;
  }
}

/** Konfigurasi serve hanya berisi https:443 → http://127.0.0.1:3737 milik Claudia? */
export function serveConfigOnlyClaudia(json: string): boolean {
  let o: { TCP?: Record<string, unknown>; Web?: Record<string, { Handlers?: Record<string, { Proxy?: string }> }>; [k: string]: unknown };
  try {
    o = JSON.parse(json);
  } catch {
    return false;
  }
  if (!o || typeof o !== "object") return false;
  for (const [k, v] of Object.entries(o)) {
    if (k === "TCP" || k === "Web") continue;
    if (v != null && !(typeof v === "object" && Object.keys(v as object).length === 0)) return false;
  }
  const tcp = Object.keys(o.TCP ?? {});
  if (tcp.length !== 1 || tcp[0] !== "443") return false;
  let handlers = 0;
  for (const [host, web] of Object.entries(o.Web ?? {})) {
    if (!host.endsWith(":443")) return false;
    for (const h of Object.values(web?.Handlers ?? {})) {
      if (h?.Proxy !== "http://127.0.0.1:3737") return false;
      handlers++;
    }
  }
  return handlers > 0;
}

/** Hapus baris bertanda dari isi .zprofile tanpa mengubah byte lain. */
export function removeZprofileLines(content: string, entries: ManifestEntry[]): string {
  let lines = content.split("\n");
  for (const e of [...entries].reverse()) {
    const idx = lines.lastIndexOf(e.value);
    if (idx < 0) continue;
    lines.splice(idx, 1);
    // installer menambah "\n" sebelum baris ini karena file lama tidak berakhir dengan newline
    if (e.nl === "1" && idx === lines.length - 1 && lines[idx] === "") lines = lines.slice(0, idx);
  }
  return lines.join("\n");
}

function parsePmsetPrev(prev: string): { flag: string; value: string }[] {
  const flags: Record<string, string> = { a: "-a", c: "-c", b: "-b", u: "-u" };
  return prev
    .split(/\s+/)
    .map((t) => t.match(/^([acbu]):(\S+)$/))
    .filter((m): m is RegExpMatchArray => !!m)
    .map((m) => ({ flag: flags[m[1]!]!, value: m[2]! }));
}

/** Perintah `sudo pmset` untuk memulihkan nilai sebelum Claudia, dikelompokkan per sumber daya. */
export function pmsetRestoreCommands(entries: ManifestEntry[]): { commands: string[][]; unknown: string[] } {
  const bySource = new Map<string, string[]>();
  const unknown: string[] = [];
  for (const e of entries) {
    const vals = parsePmsetPrev(e.prev ?? "");
    if (!vals.length) unknown.push(e.value);
    for (const v of vals) bySource.set(v.flag, [...(bySource.get(v.flag) ?? []), e.value, v.value]);
  }
  return { commands: [...bySource.entries()].map(([flag, kv]) => ["pmset", flag, ...kv]), unknown };
}

function insideHome(p: string, home: string): boolean {
  const abs = path.resolve(p);
  return path.isAbsolute(p) && abs === p.replace(/\/+$/, "") && abs.startsWith(home + path.sep) && abs !== home;
}

export async function cleanUninstall(o: UninstallOptions): Promise<UninstallReport> {
  const env = o.env ?? process.env;
  const home = path.resolve(o.home);
  const claudiaHome = path.resolve(o.claudiaHome);
  const appsDir = o.appsDir ?? "/Applications";
  const claudeBin = o.claudeBin ?? "claude";
  const uid = o.uid ?? process.getuid?.() ?? 501;
  const macos = o.macos ?? process.platform === "darwin";
  const log = o.log ?? ((s: string) => console.log(s));
  const removed: string[] = [];
  const left: LeftItem[] = [];
  const done = new Set<ManifestEntry>();

  const mfile = manifestPath(claudiaHome);
  const manifest = readManifest(mfile);
  const entries = manifest ?? [];
  const of = (...kinds: string[]) => entries.filter((e) => kinds.includes(e.kind));

  const run = (cmd: string, args: string[], inherit = false) => {
    const r = spawnSync(cmd, args, { env, encoding: "utf8", stdio: inherit ? "inherit" : "pipe", timeout: 600_000 });
    const missing = (r.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT";
    return { ok: r.status === 0, status: r.status, out: `${r.stdout ?? ""}${r.stderr ?? ""}`.trim(), missing };
  };
  const firstLine = (s: string) => s.split("\n").find((l) => l.trim())?.trim() ?? "";
  const groups: Group[] = [];

  if (home === "/" || claudiaHome === "/" || home.startsWith(claudiaHome + path.sep) || home === claudiaHome) {
    throw new Error(`Folder data Claudia tidak aman untuk dihapus: ${claudiaHome}`);
  }

  /* 1. layanan latar belakang */
  const agentsDir = path.join(home, "Library", "LaunchAgents");
  const labels = [...new Set<string>([...SERVICE_LABELS, ...of("launch_agent").map((e) => e.value)])].filter((l) => /^dev\.claudia\.[a-z0-9.-]+$/.test(l));
  groups.push({
    title: "Layanan latar belakang (launchd)",
    lines: labels.map((l) => `${l}${fs.existsSync(path.join(agentsDir, `${l}.plist`)) ? "" : " (plist tidak ada)"}`),
    entries: of("launch_agent"),
    apply: () => {
      for (const l of labels) {
        if (macos) run("launchctl", ["bootout", `gui/${uid}/${l}`]);
        const file = path.join(agentsDir, `${l}.plist`);
        const had = fs.existsSync(file);
        fs.rmSync(file, { force: true });
        removed.push(`layanan ${l}${had ? ` (${file})` : ""}`);
      }
    },
  });

  /* 2. Keychain: HANYA layanan dev.claudia, plus logout akun Claude terkelola */
  if (macos) {
    const accountsDir = path.join(claudiaHome, "accounts", "claude");
    const managed = fs.existsSync(accountsDir)
      ? fs.readdirSync(accountsDir).map((id) => path.join(accountsDir, id, "home")).filter((h) => fs.existsSync(h))
      : [];
    groups.push({
      title: `Rahasia Keychain milik Claudia (layanan "${KEYCHAIN_SERVICE}")`,
      lines: [
        `semua item dengan layanan persis "${KEYCHAIN_SERVICE}" (token Telegram, rahasia add-on/pemicu, kunci kotak masuk dan tujuan pelanggan)`,
        ...managed.map((h) => `logout akun Claude terkelola di ${h}`),
      ],
      entries: [],
      apply: () => {
        const accounts: string[] = [];
        // One destination per customer can exceed 1,000 items; continue until the service is exhausted.
        for (;;) {
          const r = run("security", ["delete-generic-password", "-s", KEYCHAIN_SERVICE]);
          if (!r.ok) {
            if (r.status !== 44) {
              left.push({
                item: `Keychain "${KEYCHAIN_SERVICE}"`,
                reason: "penghapusan rahasia gagal; kunci kotak masuk atau tujuan pelanggan mungkin tersisa",
                command: `security delete-generic-password -s ${KEYCHAIN_SERVICE}   (ulangi sampai tidak ada item)`,
              });
            }
            break;
          }
          accounts.push(r.out.match(/"acct"<blob>="([^"]*)"/)?.[1] ?? "?");
        }
        removed.push(accounts.length ? `Keychain "${KEYCHAIN_SERVICE}": ${accounts.length} item (${accounts.join(", ")})` : `Keychain "${KEYCHAIN_SERVICE}": tidak ada item`);
        for (const h of managed) {
          const r = spawnSync(claudeBin, ["auth", "logout"], { env: { ...env, CLAUDE_CONFIG_DIR: h }, encoding: "utf8", stdio: "pipe", timeout: 60_000 });
          if (r.status === 0) removed.push(`login akun Claude terkelola (${h})`);
          else left.push({ item: `login akun Claude terkelola (${h})`, reason: "logout gagal; item Keychain akun ini mungkin tersisa", command: `CLAUDE_CONFIG_DIR=${q(h)} ${q(claudeBin)} auth logout` });
        }
      },
    });
  }

  if (manifest) {
    /* 3. tailscale serve */
    for (const e of of("tailscale_serve")) {
      const bin = e.bin && fs.existsSync(e.bin) ? e.bin : "tailscale";
      const cur = run(bin, ["serve", "status", "--json"]);
      const offCmd = `${q(bin)} serve --https=443 off`;
      if (serveConfigEmpty(e.prev) && cur.ok && serveConfigOnlyClaudia(cur.out)) {
        groups.push({
          title: "Tailscale serve",
          lines: [`${q(bin)} serve reset (sebelum Claudia tidak ada konfigurasi serve; sekarang hanya milik Claudia)`],
          entries: [e],
          apply: () => {
            const r = run(bin, ["serve", "reset"]);
            if (r.ok) removed.push("tailscale serve (dikosongkan seperti semula)");
            else left.push({ item: "tailscale serve", reason: `reset gagal: ${firstLine(r.out)}`, command: `${q(bin)} serve reset` });
          },
        });
      } else {
        const why = !serveConfigEmpty(e.prev)
          ? `sebelum Claudia sudah ada (atau tidak terbaca) konfigurasi serve: ${(e.prev ?? "").replace(/\s+/g, " ").slice(0, 300) || "(kosong/tidak terbaca)"}`
          : !cur.ok ? "status serve sekarang tidak terbaca" : "sekarang ada konfigurasi serve lain selain milik Claudia";
        left.push({ item: "tailscale serve https:443 → 127.0.0.1:3737", reason: `${why}; tidak diubah otomatis`, command: offCmd });
      }
    }

    /* 4. pengaturan daya */
    const pm = of("pmset");
    if (pm.length) {
      const { commands: cmds, unknown } = pmsetRestoreCommands(pm);
      for (const k of unknown) left.push({ item: `pmset ${k}`, reason: "nilai sebelum Claudia tidak tercatat", command: "pmset -g   (lalu atur di Pengaturan Sistem → Energi)" });
      groups.push({
        title: "Pengaturan daya Mac (butuh password admin)",
        lines: cmds.map((c) => `sudo ${c.join(" ")}`),
        entries: pm,
        apply: () => {
          for (const c of cmds) {
            const r = run("sudo", c, true);
            if (r.ok) removed.push(`pengaturan daya dipulihkan: ${c.join(" ")}`);
            else left.push({ item: "pengaturan daya", reason: "sudo pmset gagal atau dibatalkan", command: `sudo ${c.join(" ")}` });
          }
        },
      });
    }

    /* 5. plugin Claude Code */
    const cp = of("claude_plugin", "claude_marketplace").reverse();
    if (cp.length) {
      groups.push({
        title: "Plugin Claude Code yang dipasang Claudia",
        lines: cp.map((e) => (e.kind === "claude_plugin" ? `plugin ${e.value}` : `marketplace ${e.value}`)),
        entries: cp,
        apply: () => {
          for (const e of cp) {
            const args = e.kind === "claude_plugin" ? ["plugin", "uninstall", e.value] : ["plugin", "marketplace", "remove", e.value];
            const r = run(claudeBin, args);
            if (r.ok) removed.push(`${e.kind === "claude_plugin" ? "plugin" : "marketplace"} Claude Code ${e.value}`);
            else left.push({ item: `${e.kind === "claude_plugin" ? "plugin" : "marketplace"} ${e.value}`, reason: firstLine(r.out) || "perintah gagal", command: `claude ${args.join(" ")}` });
          }
        },
      });
    }

    /* 6. Node lewat fnm */
    const fn = of("fnm_node", "fnm_default").reverse();
    if (fn.length) {
      groups.push({
        title: "Node.js lewat fnm",
        lines: fn.map((e) => (e.kind === "fnm_node" ? `fnm uninstall ${e.value}` : e.prev ? `fnm default ${e.prev}` : "alias default fnm (tidak ada sebelumnya)")),
        entries: fn,
        apply: () => {
          for (const e of fn) {
            if (e.kind === "fnm_default" && !e.prev) continue;
            const args = e.kind === "fnm_node" ? ["uninstall", e.value] : ["default", e.prev!];
            const r = run("fnm", args);
            if (r.ok) removed.push(`fnm ${args.join(" ")}`);
            else left.push({ item: `fnm ${args.join(" ")}`, reason: r.missing ? "fnm tidak ditemukan" : firstLine(r.out) || "perintah gagal", command: `fnm ${args.join(" ")}` });
          }
        },
      });
    }

    /* 7. Homebrew */
    const casks = of("brew_cask").reverse();
    const formulae = of("brew_formula").reverse();
    if (casks.length || formulae.length) {
      const benv = { ...env, HOMEBREW_NO_AUTOREMOVE: "1", HOMEBREW_NO_AUTO_UPDATE: "1", HOMEBREW_NO_INSTALL_CLEANUP: "1" };
      const brew = (args: string[]) => {
        const r = spawnSync("brew", args, { env: benv, encoding: "utf8", stdio: "pipe", timeout: 600_000 });
        return { ok: r.status === 0, out: `${r.stdout ?? ""}${r.stderr ?? ""}`.trim() };
      };
      groups.push({
        title: "Paket Homebrew yang dipasang Claudia",
        lines: [...casks.map((e) => `cask ${e.value}`), ...formulae.map((e) => `formula ${e.value}${e.dep_of ? ` (dependensi ${e.dep_of})` : ""}`)],
        entries: [...casks, ...formulae],
        apply: () => {
          const installedCasks = new Set(brew(["list", "--cask", "-1"]).out.split("\n"));
          for (const e of casks) {
            if (!installedCasks.has(e.value)) continue;
            const r = brew(["uninstall", "--cask", e.value]);
            if (r.ok) removed.push(`brew cask ${e.value}`);
            else left.push({ item: `brew cask ${e.value}`, reason: firstLine(r.out) || "gagal", command: `brew uninstall --cask ${e.value}` });
          }
          const installed = new Set(brew(["list", "--formula", "-1"]).out.split("\n"));
          const names = formulae.map((e) => e.value).filter((n) => installed.has(n));
          if (names.length) {
            const all = brew(["uninstall", "--formula", ...names]);
            if (all.ok) removed.push(...names.map((n) => `brew formula ${n}`));
            else {
              for (const n of names) {
                const r = brew(["uninstall", "--formula", n]);
                if (r.ok) removed.push(`brew formula ${n}`);
                else left.push({ item: `brew formula ${n}`, reason: `masih dipakai atau gagal: ${firstLine(r.out)}`, command: `brew uses --installed ${n}; brew uninstall --formula ${n}` });
              }
            }
          }
          if (casks.some((e) => e.value === "google-chrome")) {
            const prof = path.join(home, "Library", "Application Support", "Google", "Chrome");
            if (fs.existsSync(prof)) left.push({ item: prof, reason: "data profil Chrome (bisa berisi data pribadi) tidak dihapus otomatis", command: `rm -rf ${q(prof)}` });
          }
        },
      });
    }

    /* 8. .zprofile */
    const zprofile = path.join(home, ".zprofile");
    const zl = of("zprofile_line");
    const zNew = of("new_file").filter((e) => e.value === zprofile);
    if (zl.length || zNew.length) {
      groups.push({
        title: "Baris ~/.zprofile bertanda # claudia",
        lines: zl.map((e) => e.value),
        entries: [...zl, ...zNew],
        apply: () => {
          if (!fs.existsSync(zprofile)) return;
          const before = fs.readFileSync(zprofile, "utf8");
          const after = removeZprofileLines(before, zl);
          if (zNew.length && after.trim() === "") {
            // dibuat installer dan hanya berisi baris Claudia: kembali ke keadaan semula (tidak ada file)
            fs.rmSync(zprofile);
            removed.push("~/.zprofile (dibuat oleh installer; hanya berisi baris Claudia)");
            return;
          }
          if (after !== before) {
            let backup = `${zprofile}.claudia-backup`;
            if (fs.existsSync(backup)) backup = `${backup}-${Date.now()}`;
            fs.copyFileSync(zprofile, backup);
            left.push({ item: backup, reason: "salinan .zprofile sebelum dicopot; hapus bila sudah yakin", command: `rm ${q(backup)}` });
            fs.writeFileSync(zprofile, after);
            const had = new Set(before.split("\n"));
            removed.push(`${zl.filter((e) => had.has(e.value)).length} baris bertanda # claudia dari ~/.zprofile`);
          }
          if (zNew.length) left.push({ item: zprofile, reason: "dibuat installer tetapi kini berisi baris lain; dibiarkan" });
        },
      });
    }
  }

  /* 9. shim perintah claudia */
  const shims = manifest ? of("shim") : [{ kind: "shim", value: path.join(home, ".local", "bin", "claudia") }];
  const shimFiles = shims.filter((e) => fs.existsSync(e.value));
  for (const e of shimFiles) {
    const content = fs.readFileSync(e.value, "utf8");
    if (!content.includes(SHIM_SIGNATURE)) {
      left.push({ item: e.value, reason: "bukan shim Claudia; tidak disentuh" });
      done.add(e);
    }
  }
  const ourShims = shimFiles.filter((e) => !done.has(e));
  if (ourShims.length) {
    groups.push({
      title: "Perintah claudia di PATH",
      lines: ourShims.map((e) => e.value),
      entries: shims,
      apply: () => {
        for (const e of ourShims) {
          fs.rmSync(e.value, { force: true });
          removed.push(`shim ${e.value}`);
        }
      },
    });
  } else for (const e of shims) done.add(e);

  if (manifest) {
    /* 10. berkas, cache, dan folder yang dibuat installer */
    const zprofile = path.join(home, ".zprofile");
    const fresh = of("new_cache", "new_file", "new_dir").filter((e) => e.value !== zprofile).reverse();
    // Models and the private browser cache belong to the final data confirmation.
    const inData = fresh.filter((e) => e.value === claudiaHome || e.value.startsWith(claudiaHome + path.sep));
    for (const e of inData) done.add(e);
    const unsafe = fresh.filter((e) => !inData.includes(e) && !insideHome(e.value, home));
    for (const e of unsafe) {
      left.push({ item: e.value, reason: "di luar HOME atau di folder data; tidak dihapus otomatis" });
      done.add(e);
    }
    const todo = fresh.filter((e) => !unsafe.includes(e) && !inData.includes(e));
    const existing = todo.filter((e) => fs.existsSync(e.value) || fs.lstatSync(e.value, { throwIfNoEntry: false }));
    for (const e of todo) if (!existing.includes(e)) done.add(e);
    if (existing.length) {
      groups.push({
        title: "Berkas, cache, dan folder yang dibuat installer",
        lines: existing.map((e) => `${e.value} ${e.kind === "new_cache" ? "(cache/data alat yang dipasang Claudia)" : e.kind === "new_dir" ? "(hanya jika kosong)" : "(file)"}`),
        entries: existing,
        apply: () => {
          for (const e of existing) {
            if (e.kind === "new_dir") {
              let items: string[] = [];
              try {
                items = fs.readdirSync(e.value).filter((n) => n !== ".DS_Store");
              } catch {
                continue;
              }
              if (items.length) {
                left.push({ item: e.value, reason: `folder tidak kosong (${items.slice(0, 3).join(", ")}${items.length > 3 ? ", …" : ""}); dibiarkan` });
                continue;
              }
            }
            fs.rmSync(e.value, { recursive: true, force: true });
            removed.push(e.value);
          }
        },
      });
    }

    /* tidak dijalankan otomatis: dipakai luas atau butuh langkah sistem */
    for (const e of of("homebrew")) {
      left.push({ item: `Homebrew (${e.value})`, reason: "dipasang installer Claudia, tetapi bisa dipakai aplikasi lain; copot manual bila yakin", command: 'NONINTERACTIVE=1 /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/uninstall.sh)"' });
      done.add(e);
    }
    for (const e of of("xcode_clt")) {
      left.push({ item: "Xcode Command Line Tools", reason: "dipasang lewat installer Claudia; dipakai banyak alat lain, copot manual bila yakin", command: "sudo rm -rf /Library/Developer/CommandLineTools" });
      done.add(e);
    }
    for (const e of of("claude_code")) {
      left.push({ item: 'Keychain "Claude Code-credentials"', reason: "login Claude Code bukan rahasia Claudia; hapus bila Claude Code tidak dipakai lagi", command: 'security delete-generic-password -s "Claude Code-credentials"' });
      done.add(e);
    }
  }

  /* jalankan kelompok sesuai urutan, tanya dulu per kelompok */
  for (const g of groups) {
    if (!g.lines.length) {
      for (const e of g.entries) done.add(e);
      continue;
    }
    if (await o.confirm(g.title, g.lines)) {
      g.apply();
      for (const e of g.entries) done.add(e);
    } else {
      log(`  dilewati: ${g.title}`);
      for (const l of g.lines) left.push({ item: l, reason: "dilewati pemilik" });
    }
  }

  /* aplikasi Mac mendaftarkan layanan sendiri (SMAppService); CLI tidak bisa mencabutnya */
  for (const app of [path.join(appsDir, "Claudia.app"), path.join(home, "Applications", "Claudia.app")]) {
    if (!fs.existsSync(app)) continue;
    left.push({
      item: app,
      reason: "Claudia.app mendaftarkan layanannya sendiri lewat Item Masuk; hanya aplikasi itu yang bisa mencabutnya",
      command: `Buka Claudia → menu bintang → Layanan latar belakang → Nonaktifkan layanan aplikasi; lalu Pengaturan Sistem → Umum → Item Masuk: hapus Claudia; lalu pindahkan ${app} ke Tong Sampah`,
    });
  }

  /* kemungkinan sisa dari instalasi lama tanpa manifest */
  if (!manifest) left.push(...legacyLeftovers(home, run));

  /* 11. data Claudia (terakhir) */
  let dataDeleted = false;
  if (fs.existsSync(claudiaHome)) {
    if (await o.confirmDeleteData(claudiaHome)) {
      fs.rmSync(claudiaHome, { recursive: true, force: true });
      removed.push(`${claudiaHome} (semua data, persona, log, dan manifest)`);
      dataDeleted = true;
    } else left.push({ item: claudiaHome, reason: "data dipertahankan atas pilihan pemilik", command: `rm -rf ${q(claudiaHome)}` });
  }
  if (manifest && !dataDeleted && fs.existsSync(claudiaHome)) writeManifest(entries.filter((e) => !done.has(e)), mfile);

  return { manifest: !!manifest, removed, left };
}

function legacyLeftovers(home: string, run: (cmd: string, args: string[]) => { ok: boolean; out: string }): LeftItem[] {
  const out: LeftItem[] = [];
  const reason = "instalasi lama tanpa manifest: mungkin ditambahkan installer Claudia, mungkin sudah ada sebelumnya";
  const zprofile = path.join(home, ".zprofile");
  if (fs.existsSync(zprofile)) {
    for (const l of fs.readFileSync(zprofile, "utf8").split("\n")) {
      if (/brew shellenv|fnm env|\.local\/bin/.test(l)) out.push({ item: `~/.zprofile: ${l}`, reason, command: "hapus baris ini dari ~/.zprofile bila tidak dipakai" });
    }
  }
  out.push({ item: "Homebrew: fnm, poppler, git", reason, command: "brew uses --installed <nama>; brew uninstall --formula fnm poppler" });
  out.push({ item: "Homebrew cask: google-chrome, tailscale", reason, command: "brew uninstall --cask google-chrome tailscale" });
  out.push({ item: "Node 22 lewat fnm", reason, command: "fnm uninstall 22" });
  for (const p of PLUGINS) {
    out.push({ item: `plugin Claude Code ${p.installId}`, reason, command: `claude plugin uninstall ${p.installId}${p.marketplace ? ` && claude plugin marketplace remove ${p.installId.split("@")[1]}` : ""}` });
  }
  const pm = run("pmset", ["-g"]);
  const cur = pm.ok
    ? ["sleep", "disksleep", "displaysleep", "autorestart", "womp"].map((k) => `${k} ${pm.out.match(new RegExp(`^\\s*${k}\\s+(\\S+)`, "m"))?.[1] ?? "?"}`).join(", ")
    : "tidak terbaca";
  out.push({ item: `pengaturan daya (sekarang: ${cur})`, reason: "installer lama memasang sleep 0, disksleep 0, displaysleep 15, autorestart 1, womp 1 tanpa mencatat nilai lama", command: "sudo pmset -a sleep 1 disksleep 10 displaysleep 10 autorestart 0 womp 1   (contoh nilai bawaan Mac mini)" });
  out.push({ item: "tailscale serve https:443 → 127.0.0.1:3737", reason, command: "tailscale serve status; tailscale serve --https=443 off" });
  return out;
}
