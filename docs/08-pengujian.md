# 08 — Pengujian

## Lapisan

| Lapisan | Lokasi | Jalankan |
| --- | --- | --- |
| Unit core | `packages/core/test/unit.test.ts` | `pnpm test` |
| Integrasi alur | `packages/core/test/flow.test.ts` | `pnpm test` |
| Multi-akun Claude (E1–E3) | `packages/core/test/accounts.test.ts` | `pnpm test` |
| API daemon + perintah chat | `apps/daemon/test/api.test.ts`, `apps/daemon/test/accounts.test.ts` | `pnpm test` |
| Pemicu webhook | `packages/core/test/hooks.test.ts`, `apps/daemon/test/hooks.test.ts` | `pnpm test` |
| UI (screenshot) | skrip Playwright + Chrome | lihat di bawah |
| Nyata | Mac mini | checklist di bawah |

Lingkungan uji dibuat oleh `packages/core/test/setup.ts`: `CLAUDIA_HOME` sementara, rahasia ke file, log senyap.

## Claude palsu

`packages/core/test/fake-claude.mjs` meniru `claude -p --output-format stream-json`. Atur lewat env `FAKE_MODE`:

| Mode | Perilaku |
| --- | --- |
| `success` (bawaan) | init + assistant + result sukses dengan usage |
| `error` | result `is_error`, exit 1 |
| `ratelimit` | pesan "usage limit reached" |
| `auth` | stderr "Please run /login" |
| `crash` | exit 139 tanpa result |
| `hang` | tidak pernah selesai (uji timeout) |
| `ratelimit_event` | `rate_limit_event` `status: rejected` dengan `resetsAt` (`FAKE_RESETS_AT`, epoch detik) |
| `assistant_ratelimit` | pesan `assistant` dengan `error: "rate_limit"` |
| `result429` | `result` `is_error` dengan `api_error_status: 429` |
| `overloaded` | `result` `is_error` 529 (bukan kuota → retry biasa) |
| `overage` | `rate_limit_event` rejected tetapi `isUsingOverage` → tetap sukses |
| `auth_failed` | pesan `assistant` dengan `error: "authentication_failed"` |

Mode per akun: file `$CLAUDE_CONFIG_DIR/fake-mode` menang atas `FAKE_MODE`. `FAKE_ENV_DUMP=<file>` mencatat nama env
yang dilihat proses (tanpa nilai) dan `CLAUDE_CONFIG_DIR`. `claude auth login` palsu menulis `.claude.json` berisi
`oauthAccount` dari `FAKE_LOGIN_EMAIL`/`FAKE_LOGIN_ORG` (tanpa email → tanpa `oauthAccount`; `FAKE_LOGIN_EXIT` = kode keluar).

`FAKE_ECHO_ARGS=1` menambahkan argumen ke hasil untuk memeriksa `--allowedTools` dll.
Untuk tes yang butuh perilaku khusus (meminta approval di tengah run), pakai `runClaudeImpl` seperti di `flow.test.ts`.

## Menjalankan seluruh sistem tanpa akun Claude

```bash
export CLAUDIA_HOME=/tmp/claudia-dev CLAUDIA_SECRETS=file CLAUDIA_APP_ROOT=$PWD
node apps/cli/dist/main.js init
node -e 'const f=process.env.CLAUDIA_HOME+"/config.json";const c=require(f);c.claudeBin=process.cwd()+"/packages/core/test/fake-claude.mjs";require("fs").writeFileSync(f,JSON.stringify(c,null,2))'
CLAUDIA_LOG_STDOUT=1 node apps/daemon/dist/main.js &
(cd apps/web && pnpm build && CLAUDIA_HOME=$CLAUDIA_HOME pnpm start) &
```

## Screenshot UI

```js
// scripts/shots.mjs — node scripts/shots.mjs
import { chromium } from "playwright-core";
const b = await chromium.launch({ channel: "chrome" });
const p = await b.newPage({ viewport: { width: 1280, height: 860 } });
await p.goto("http://127.0.0.1:3737/login");
await p.fill("#pin", process.env.PIN ?? "2468");
await p.click("button[type=submit]");
for (const path of ["/", "/peta", "/keputusan/1"]) {
  await p.goto("http://127.0.0.1:3737" + path);
  await p.waitForTimeout(1500);
  await p.screenshot({ path: `shots${path.replaceAll("/", "_") || "_home"}.png` });
}
await b.close();
```

Ulangi dengan `viewport: { width: 390, height: 844 }` dan `reducedMotion: "reduce"` untuk versi HP dan kurangi-gerakan.

## Uji manual: pembaruan dan rollback (tanpa internet)

Memakai remote git lokal. Aman: `CLAUDIA_HOME` terpisah dan port lain, tidak menyentuh `~/claudia` asli.

```bash
T=$(mktemp -d); export CLAUDIA_HOME=$T/home CLAUDIA_SECRETS=file CLAUDIA_APP_ROOT=$T/home/app
git init --bare --initial-branch=main $T/remote.git
git clone $PWD $T/work && cd $T/work && git remote set-url origin $T/remote.git
git tag v0.1.0 && git push origin main --tags             # rilis v0.1.0
git clone $T/remote.git $CLAUDIA_APP_ROOT && (cd $CLAUDIA_APP_ROOT && corepack pnpm install --frozen-lockfile && corepack pnpm build)
node $CLAUDIA_APP_ROOT/apps/cli/dist/main.js init
# ubah apiPort di $CLAUDIA_HOME/config.json (mis. 4738) supaya tidak bentrok; jalankan daemon dari app/
(cd $T/work && sed -i '' 's/"version": "0.1.0"/"version": "0.1.1"/' package.json && git commit -qam "Perbaiki contoh" && git tag v0.1.1 && git push -q origin main --tags)
export CLAUDIA_SERVICE_CMD=$T/svc.sh                       # skrip restart|stop|start untuk daemon uji (tanpa launchd)
claudia update --cek      # → "Pembaruan tersedia", daftar perubahan
claudia update --ya       # → bangun di app.next, uji, tukar, health baru ✔
claudia rollback --ya     # → kembali ke v0.1.0
```

Periksa: `app.prev` ada setelah update dan hilang setelah rollback; `logs/update.log` mencatat setiap langkah; `kv update.state` berakhir `done`.
Kegagalan: rusakkan build di tag baru (mis. `exit 1` di skrip `build`) → update gagal, `app` tidak berubah. Matikan daemon baru setelah swap → health
gagal dan Claudia kembali sendiri. Bukti eksekusi: `docs/bukti/g-pembaruan.md`.

## Checklist Mac mini (belum terverifikasi)

- [ ] `install.sh` dua kali berturut-turut sukses di user macOS baru
- [ ] `claude --version` ≥ versi minimum di `doctor.ts` (`MIN_CLAUDE`)
- [ ] Deteksi login Claude (`~/.claude/.credentials.json` atau Keychain "Claude Code-credentials") benar
- [ ] Id marketplace plugin: `claude-mem@thedotmack`, `superpowers@claude-plugins-official`, `caveman@caveman`
- [ ] `enabledPlugins` di `.claude/settings.json` proyek dihormati
- [ ] `--allowedTools mcp__playwright-<id>` (level server) diterima; `--disallowedTools mcp__…__browser_click` memblokir
- [ ] `--strict-mcp-config` mengabaikan `.mcp.json` proyek
- [ ] Playwright MCP `0.0.87` dengan `--browser chrome --user-data-dir` memakai cookie dari `claudia login`
- [ ] `checkSession` (playwright-core, channel chrome, headless) membaca profil yang sama
- [ ] launchd: daemon & web hidup setelah reboot dan setelah `kill -9`
- [ ] `tailscale serve --bg --https=443 http://127.0.0.1:3737` bisa dibuka dari HP
- [ ] Pemicu di Mac mini: `tailscale funnel --bg --set-path=/hooks/ http://127.0.0.1:3738/hooks/`; kiriman HMAC dari internet diterima, duplikat tidak menambah run, hasil diberitahukan ke Telegram pemilik. Periksa `tailscale funnel status`: hanya `/hooks/` terbuka; `/api/`, `/internal/`, dan `/` tidak terpetakan, tanpa penerusan TCP seluruh port; Keychain tetap terbaca oleh launchd setelah reboot.
- [ ] Telegram: allowlist, perintah, tombol approval
- [ ] WhatsApp (Baileys): QR, pesan, "setuju 12"
- [ ] Add-on pendapat kedua: `codex exec` / `gemini -p` dengan akun Pro
- [ ] Keychain: rahasia tersimpan dan terbaca oleh daemon dari launchd
- [ ] Multi-akun: `claudia akun tambah` → `claude auth login --claudeai` dengan `CLAUDE_CONFIG_DIR=<akun>/home` menulis
      `oauthAccount` ke `<home>/.claude.json` (dan item Keychain `Claude Code-credentials-<hash8>`)
- [ ] Multi-akun: daemon dari LaunchAgent (sesi GUI pemilik) bisa membaca login Keychain dengan `CLAUDE_CONFIG_DIR` non-default
      (`claude -p "hi"` dari proses launchd memakai folder akun); LaunchDaemon tidak didukung
- [ ] Multi-akun: event `rate_limit_event` / `error: "rate_limit"` / 429 benar-benar muncul di stream-json saat kuota habis,
      dan `resetsAt` sesuai
- [ ] Multi-akun: `claude auth logout` dengan `CLAUDE_CONFIG_DIR` akun mencabut item Keychain akun itu (belum dipakai Claudia)
- [ ] `claudia update` gagal → rollback otomatis bekerja
- [ ] `claudia update` pada Mac mini: `corepack pnpm` ada (atau `npx -y pnpm@10.28.0` bisa mengunduh); `launchctl kickstart -k` memulai ulang daemon dan web dari `app/` yang baru
- [ ] Proses `claudia update --ya` yang dilepas daemon (`detached`) TIDAK ikut mati saat launchd me-restart daemon (`AbandonProcessGroup` ada di plist baru; `claudia service install` ulang untuk instalasi lama)
- [ ] `next start` tetap jalan setelah folder `app.next` diganti nama menjadi `app` (build Next tidak menyimpan path absolut yang rusak)
- [ ] Pembaruan dari UI web: progres tetap tampil melewati restart; notifikasi harian sekali per versi
- [ ] Backup harian muncul di `~/claudia/backups`, restore bekerja

Catat hasilnya di `docs/catatan-uji.md` (tanggal, versi macOS, versi Claude Code, hasil, perbaikan).
