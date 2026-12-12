# 08 — Pengujian

## Lapisan

| Lapisan | Lokasi | Jalankan |
| --- | --- | --- |
| Unit core | `packages/core/test/unit.test.ts` | `pnpm test` |
| Integrasi alur | `packages/core/test/flow.test.ts` | `pnpm test` |
| API daemon + perintah chat | `apps/daemon/test/api.test.ts` | `pnpm test` |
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
- [ ] Telegram: allowlist, perintah, tombol approval
- [ ] WhatsApp (Baileys): QR, pesan, "setuju 12"
- [ ] Add-on pendapat kedua: `codex exec` / `gemini -p` dengan akun Pro
- [ ] Keychain: rahasia tersimpan dan terbaca oleh daemon dari launchd
- [ ] `claudia update` gagal → rollback otomatis bekerja
- [ ] Backup harian muncul di `~/claudia/backups`, restore bekerja

Catat hasilnya di `docs/catatan-uji.md` (tanggal, versi macOS, versi Claude Code, hasil, perbaikan).
