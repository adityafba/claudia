# 08 — Pengujian

## Lapisan

| Lapisan | Lokasi | Jalankan |
| --- | --- | --- |
| Unit core | `packages/core/test/unit.test.ts` | `pnpm test` |
| Integrasi alur | `packages/core/test/flow.test.ts` | `pnpm test` |
| Multi-akun Claude (E1–E3) | `packages/core/test/accounts.test.ts` | `pnpm test` |
| API daemon + perintah chat | `apps/daemon/test/api.test.ts`, `apps/daemon/test/accounts.test.ts` | `pnpm test` |
| Uji penerimaan wawancara (latihan) | `apps/daemon/test/uji-wawancara.test.ts` | `pnpm test` (butuh `pnpm build:core`) |
| Pemicu webhook | `packages/core/test/hooks.test.ts`, `apps/daemon/test/hooks.test.ts` | `pnpm test` |
| Installer + copot bersih (stub, HOME palsu) | `packages/core/test/install-uninstall.test.ts`, stub `packages/core/test/fixtures/install-stub.sh` | `pnpm test` (butuh `pnpm build:core` untuk CLI) |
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

## Uji penerimaan wawancara

`scripts/uji-wawancara.mjs` menjalankan daemon sendiri di `CLAUDIA_HOME` sementara, menjeda worker (misi yang lahir tidak
dikerjakan), lalu tiga pemilik tiruan berwawancara lewat API: `dosen` (irit kata), `penjual` (marketplace, melantur), dan
`cs` (admin CS yang tidak tahu istilah). Data `~/claudia` tidak disentuh.

```bash
pnpm build:core
node scripts/uji-wawancara.mjs --palsu                              # claude palsu, gratis
CLAUDIA_UJI_CLAUDE_ASLI=1 node scripts/uji-wawancara.mjs            # Claude ASLI, memakai kuota
```

Tanpa `CLAUDIA_UJI_CLAUDE_ASLI=1` atau `--palsu`, skrip menolak jalan (kode keluar 2). Opsi: `--skenario dosen|penjual|cs`,
`--maks-giliran 40`, `--simpan` (simpan folder uji; selalu disimpan pada Claude asli), `--json`. `CLAUDIA_CLAUDE_BIN`
memilih biner `claude` lain.

Yang diukur per skenario:

1. Wawancara sampai selesai dalam batas giliran.
2. Tidak ada babak dilompati; setiap babak punya ringkasan.
3. Babak ditutup hanya bila slot wajibnya terisi. `lewati` hanya diterima untuk slot yang memang boleh dilewati pemilik tiruan itu.
4. Penanda internal tidak muncul di teks pemilik.
5. Claudia mengusulkan 2–3 peran, ada yang relevan, dan peran terpilih menentukan role pack persona.
6. Setiap misi punya kontrak misi lengkap.
7. Lampiran masuk Arsip persona.

Di akhir dicetak jumlah giliran pemilik, panggilan Claude, token, dan biaya. Biaya adalah jumlah `total_cost_usd` yang
dilaporkan Claude Code (perkiraan setara harga API, bukan tagihan langganan). Kode keluar 1 bila ada butir gagal.

Batas `--palsu`: claude palsu mengisi semua slot setiap dua giliran dan selalu mengusulkan tiga peran toko, jadi butir
"usulan relevan" hanya dicatat, dan kedalaman wawancara **tidak** terbukti. Itu hanya memastikan API, gerbang babak, dan
penilaiannya bekerja. **Uji dengan Claude asli belum pernah dijalankan.** Saat menjalankannya, ingat bahwa `claude`
ikut membaca `~/.claude` (CLAUDE.md dan plugin global) akun yang dipakai; hasilnya bisa terpengaruh. Catat hasil di
`docs/catatan-uji.md`.

## Screenshot UI

Bukti Fase I (dev mode, `CLAUDIA_HOME=/private/tmp/claudia-i-session-dev`, fake Claude, Chrome + Playwright):

- `/private/tmp/claude-502/s/242483329565/scratchpad/screens/i-planet-sesi.png` — header dan pilihan Terminal/Orca.
- `/private/tmp/claude-502/s/242483329565/scratchpad/screens/i-planet-aturan.png` — sakelar, daftar aplikasi dan penyimpanan lewat YAML.
- `/private/tmp/claude-502/s/242483329565/scratchpad/screens/i-pengaturan-remote.png` — pemeriksaan remote tanpa mengubah layanan.
- `/private/tmp/claude-502/s/242483329565/scratchpad/screens/i-planet-mobile.png` — menu pada lebar 390 px, tanpa potongan atau gulir mendatar.

Playwright memeriksa validasi daftar kosong, menyimpan Pages/Numbers/Keynote lalu membaca kembali persona lewat proxy,
menutup menu dengan Escape, dan memastikan menu HP berada di dalam viewport. Tidak ada sesi Claude/Terminal/Orca
sungguhan yang diluncurkan; tidak ada page error. Uji computer use sebenarnya tetap ada di checklist Mac mini.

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

## Rasi HP, aksesibilitas, dan keyboard (C9)

Gunakan Chrome lokal dan direktori data **baru**, tanpa akun Claude. Dari akar repo:

```bash
rtk proxy npx -y pnpm@10.28.0 build:core
export CLAUDIA_HOME=$(mktemp -d /tmp/claudia-c9.XXXXXX)
export CLAUDIA_SECRETS=file CLAUDIA_APP_ROOT=$PWD
rtk proxy node apps/cli/dist/main.js init
rtk proxy node apps/cli/dist/main.js set-pin 2468
rtk proxy node apps/web/e2e/seed.mjs
rtk proxy node apps/daemon/dist/main.js
```

`seed.mjs` memakai API core yang sudah ada untuk membuat 3 persona, dokumen, 3 laporan selesai, dan 1 keputusan
tertunda. Semua misi otomatis dimatikan; `claudeBin` menunjuk `fake-claude.mjs`. Daemon uji memakai 4738.
Di terminal lain, dengan variabel lingkungan yang sama:

```bash
rtk proxy npx -y pnpm@10.28.0 --filter @claudia/web build
rtk proxy npx -y pnpm@10.28.0 --filter @claudia/web exec next start -p 4737 -H 127.0.0.1
```

Jalankan walkthrough dari `apps/web`:

```bash
CLAUDIA_WEB_URL=http://127.0.0.1:4737 rtk proxy npx -y playwright@1 test
```

Tidak ada dependensi baru di `package.json`. Runner mengambil `playwright/test` dari instalasi sementara npx;
Chrome dipilih lewat `channel: "chrome"`. Tes menggunakan login API lalu **hanya keyboard** untuk judul → peta →
daftar → planet → keputusan → menu jeda → pengaturan pada 1440×900 dan 390×844. Tes tambahan memeriksa preferensi
gerakan sistem, perubahan langsung, persistensi sakelar, dan tidak adanya animasi berjalan pada semua rute Rasi.
`CLAUDIA_TEST_PIN` dan `CLAUDIA_TEST_PERSONA_NAME` dapat mengganti PIN/nama fixture.

Untuk Lighthouse, ambil cookie sesi dari login, simpan ke file privat, lalu audit **build produksi**:

```bash
rtk proxy node --input-type=module -e 'import fs from "node:fs"; const r=await fetch("http://127.0.0.1:4737/api/auth/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({pin:"2468"})}); if(!r.ok)throw new Error(await r.text());fs.writeFileSync("/tmp/claudia-c9-headers.json",JSON.stringify({Cookie:r.headers.get("set-cookie").split(";")[0]}),{mode:0o600});'
rtk proxy npx -y lighthouse@12 http://127.0.0.1:4737/peta --only-categories=accessibility,performance --preset=desktop --chrome-flags="--headless=new" --extra-headers=/tmp/claudia-c9-headers.json --output=json --output-path=/tmp/c9-peta-desktop.json
rtk proxy npx -y lighthouse@12 http://127.0.0.1:4737/peta --only-categories=accessibility,performance --form-factor=mobile --chrome-flags="--headless=new" --extra-headers=/tmp/claudia-c9-headers.json --output=json --output-path=/tmp/c9-peta-mobile.json
```

Lighthouse 12 tidak mempunyai `--preset=mobile`; profil HP adalah bawaan (`--form-factor=mobile`).
Untuk tampilan daftar, gunakan Chrome yang sama lewat `--port`, pilih daftar terlebih dahulu, dan tambahkan
`--disable-storage-reset` agar `localStorage` dipertahankan. Audit rute `/`, `/peta` (peta + daftar),
`/planet/dosen`, `/keputusan/1`, `/persona-baru`, `/kru`, `/arsip`, `/log`, `/log/1`, `/pengaturan`.

Harness draw call hanya tersedia di pengembangan. Jalankan pengembangan di 4739 dengan
`CLAUDIA_WEB_DIST=.next-dev` agar tidak menimpa build produksi:

```bash
CLAUDIA_WEB_DIST=.next-dev rtk proxy npx -y pnpm@10.28.0 --filter @claudia/web exec next dev -p 4739 -H 127.0.0.1
CLAUDIA_WEB_URL=http://127.0.0.1:4739 rtk proxy node apps/web/e2e/performance.mjs
```

Skrip mengukur rAF selama 10 detik pada 390×844, DPR 1,5, CPU throttling 4×, kemudian memeriksa
`/peta/uji-performa?hp=1&semua=1` (7 persona × 6 misi). `window.__claudiaPerf` mencatat frame renderer aktual;
angka rAF mengukur kelancaran browser, sedangkan renderer sengaja dibatasi sekitar 30 fps. Saat diam, frameloop
`demand` tidak perlu mencapai 30 render/detik. `CLAUDIA_PERF_REPORT=<file.json>` menyimpan hasil mentah.
Bukti audit, skor tiap rute, dan batas pengukuran tersedia di `docs/bukti/c9-c10.md`.

## Suara opsional (C10)

Suara mati pada profil baru. Aktifkan di **Pengaturan → Tampilan → Suara**; slider
**Volume suara** menyimpan persentase, dan dinonaktifkan saat suara mati. Tidak ada berkas
audio atau dependensi tambahan. AudioContext baru dibuat setelah suara aktif dan interaksi
keyboard/sentuh. Peta mempunyai dengung sangat pelan, transmisi info/selesai satu not,
keputusan baru dua not naik, kegagalan/peringatan rutin diam. Kurangi gerakan tidak
mengubah suara. Tab tersembunyi membisukan dan membatalkan not tertunda.

```bash
rtk proxy npx -y pnpm@10.28.0 --filter @claudia/web test
CLAUDIA_WEB_URL=http://127.0.0.1:4739 rtk proxy node apps/web/e2e/sound.mjs
```

`game/sound.test.ts` memakai AudioContext palsu untuk pemilihan cue, envelope,
prioritas/penggabungan event, pembatalan, volume, dan pembersihan node. Skrip browser
memakai AudioContext Chrome asli dan store **pengembangan** untuk menguji sakelar,
persistensi volume, dengung, transmisi, keputusan, kegagalan diam, simulasi visibilitychange,
serta penutupan konteks. Jalankan pada data uji C9; skrip tidak mengubah daemon/API.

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

## Mencopot Claudia dengan bersih

### Uji otomatis (tanpa menyentuh Mac)

`packages/core/test/install-uninstall.test.ts` menjalankan `install.sh` sungguhan dengan `HOME` di folder sementara dan
`PATH` berisi stub (`brew`, `pmset`, `security`, `launchctl`, `sudo`, `Tailscale`, `claude`, `fnm`, `curl`, `npx`, `open`, …)
yang hanya mencatat argumennya dan menyimpan keadaan palsu. Variabel khusus uji: `CLAUDIA_SKIP_BUILD=1` (lewati
`pnpm install/build`; hasil build sumber ikut disalin) dan `CLAUDIA_APPS_DIR` (pengganti `/Applications`). Yang diuji:

- Mac kosong: manifest mencatat semua tambahan (formula + dependensi baru, cask, baris `.zprofile`, Node fnm, Claude Code,
  `pmset` dengan nilai lama, `tailscale serve` dengan status lama, shim, launch agent, folder/cache baru); installer kedua
  tidak menggandakan entri dan nilai lama tetap; `claudia uninstall --bersih --ya` memulihkan semua keadaan stub dan
  pohon file `HOME` sama persis dengan sebelum instalasi.
- Mac terpakai: paket, plugin, Node, `.zprofile`, Keychain, dan `tailscale serve` milik pemilik tidak disentuh; `.zprofile`
  kembali byte demi byte; Keychain hanya layanan persis `dev.claudia` yang dihapus.
- `CLAUDIA_COBA=1` tidak memanggil `pmset`, `claude plugin`, `tailscale serve`, atau `brew install --cask`.
- Tanpa `--ya` di luar terminal: ditolak tanpa perubahan. Tanpa manifest: cara lama + daftar sisa. Kelompok yang ditolak
  tetap tercatat di manifest.

### Resep di Mac sungguhan (pemilik, nanti)

Ambil cuplikan sebelum memasang, pasang, copot bersih, ambil cuplikan lagi, lalu bandingkan. Hasil `diff` harus kosong
(kecuali `~/.zprofile.claudia-backup` bila `.zprofile` sudah ada sebelumnya — salinan pengaman, hapus sendiri).

```bash
cuplikan() {
  { echo "## brew";        brew list --formula; brew list --cask
    echo "## plugin";      claude plugin list
    echo "## marketplace"; claude plugin marketplace list
    echo "## pmset";       pmset -g
    echo "## zprofile";    cat ~/.zprofile
    echo "## LaunchAgents"; ls ~/Library/LaunchAgents
    echo "## local-bin";   ls ~/.local/bin
    echo "## keychain";    security dump-keychain | grep -c claudia     # hanya jumlah nama, tanpa isi rahasia
    echo "## tailscale";   tailscale serve status
  } > "$1" 2>&1
}
cuplikan ~/sebelum.txt
CLAUDIA_LOCAL_SRC=~/claudia-src ~/claudia-src/install.sh      # atau dengan CLAUDIA_COBA=1
claudia uninstall --bersih
cuplikan ~/sesudah.txt
diff ~/sebelum.txt ~/sesudah.txt && echo "BERSIH"
```

## Checklist Mac mini (belum terverifikasi)

Fase I (jangan dijalankan otomatis oleh tes):

- [ ] Dari planet → Sesi interaktif → Terminal, pastikan cwd folder persona dan akun terkelola yang dipilih benar lewat `/status`; env tidak memakai API key/token warisan.
- [ ] Pada macOS ≥14, akun claude.ai Pro/Max yang memenuhi syarat, aktifkan `computer-use` lewat `/mcp` di sesi itu. Pastikan nama server dan pola `mcp__computer-use__*` masih cocok dengan konstanta; catat inventaris tool yang tampil.
- [ ] Beri Accessibility/Screen Recording kepada Terminal/Orca yang menjalankan Claude; bila perlu mulai ulang sesi. Doctor harus tetap menyebut pemeriksaan manual, bukan mengklaim izin siap dari daemon.
- [ ] Aktifkan daftar aplikasi persona (misalnya Pages), simpan Aturan, buka sesi baru, setujui hanya aplikasi itu; tolak permintaan aplikasi lain. Buktikan desktop bisa dibaca/dikendalikan sesuai izin Claude.
- [ ] Matikan aplikasi desktop di Aturan, buka sesi baru: tool computer use harus ditolak settings. Jalankan dry/normal/approved dengan fake Claude: pola server selalu ada pada `--disallowedTools`, termasuk approval none.
- [ ] Dari laptop pemilik yang tersambung Tailscale, buka web port 3737 dan Screen Sharing ke Mac mini. Terminal sesi dan Chrome login terlihat di Mac mini; password/OTP diketik pemilik sendiri.
- [ ] Cek Pengaturan → Komputer jarak jauh dan `claudia doctor`: Screen Sharing/Tailscale/serve sesuai keadaan. Matikan sambungan secara manual lalu pastikan peringatan muncul; doctor tidak mengubah layanan.
- [ ] Orca dengan akun sistem: folder persona terdaftar sekali, sesi baru membuka CLI di folder itu. Akun terkelola Claudia atau Orca harus fallback Terminal dengan pesan jelas; akun Orca tidak berubah.
- [ ] `.command` sementara mode 0700, tanpa rahasia, terhapus saat sesi dimulai; kegagalan membuka Terminal membersihkan berkas. Jangan menjalankan Claude sungguhan dari tes.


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
- [ ] WhatsApp (Baileys ≥ 6.7.22), pakai nomor khusus:
  - [ ] `claudia channel whatsapp-install` berhasil di instalasi terpasang
  - [ ] Pengaturan → Sambungkan WhatsApp menampilkan QR yang bisa dipindai; QR berganti sendiri; status jadi Tersambung
  - [ ] Pesan dari nomor di daftar izin dibalas (termasuk bila WhatsApp mengirim alamat `@lid`, bukan nomor); nomor lain diabaikan
  - [ ] "setuju 12" / "tolak 12 alasan" memutuskan izin; pemberitahuan sampai
  - [ ] Tetap tersambung setelah daemon di-restart; "Putuskan" menghilangkan perangkat di HP
  - [ ] Putuskan dari HP → Claudia menampilkan "diputus" dan bisa disambungkan lagi
- [ ] Add-on pendapat kedua: `codex exec` / `gemini -p` dengan akun Pro
- [ ] Keychain: rahasia tersimpan dan terbaca oleh daemon dari launchd
- [ ] Multi-akun: `claudia akun tambah` → `claude auth login --claudeai` dengan `CLAUDE_CONFIG_DIR=<akun>/home` menulis
      `oauthAccount` ke `<home>/.claude.json` (dan item Keychain `Claude Code-credentials-<hash8>`)
- [ ] Multi-akun: daemon dari LaunchAgent (sesi GUI pemilik) bisa membaca login Keychain dengan `CLAUDE_CONFIG_DIR` non-default
      (`claude -p "hi"` dari proses launchd memakai folder akun); LaunchDaemon tidak didukung
- [ ] Multi-akun: event `rate_limit_event` / `error: "rate_limit"` / 429 benar-benar muncul di stream-json saat kuota habis,
      dan `resetsAt` sesuai
- [ ] Multi-akun: `claude auth logout` dengan `CLAUDE_CONFIG_DIR` akun mencabut item Keychain akun itu (dipakai `claudia uninstall --bersih`)
- [ ] Copot bersih: resep cuplikan di atas menghasilkan `diff` kosong, sekali untuk instalasi biasa dan sekali dengan `CLAUDIA_COBA=1`
- [ ] Format asli `pmset -g custom`, `fnm list`, `claude plugin list`, `claude plugin marketplace list`, dan
      `tailscale serve status --json` (kosong = `{}`) sesuai yang diurai installer dan `uninstall.ts`
- [ ] `brew uninstall --formula <beberapa nama>` sekaligus menerima formula yang saling bergantung
- [ ] `claudia update` gagal → rollback otomatis bekerja
- [ ] `claudia update` pada Mac mini: `corepack pnpm` ada (atau `npx -y pnpm@10.28.0` bisa mengunduh); `launchctl kickstart -k` memulai ulang daemon dan web dari `app/` yang baru
- [ ] Proses `claudia update --ya` yang dilepas daemon (`detached`) TIDAK ikut mati saat launchd me-restart daemon (`AbandonProcessGroup` ada di plist baru; `claudia service install` ulang untuk instalasi lama)
- [ ] `next start` tetap jalan setelah folder `app.next` diganti nama menjadi `app` (build Next tidak menyimpan path absolut yang rusak)
- [ ] Pembaruan dari UI web: progres tetap tampil melewati restart; notifikasi harian sekali per versi
- [ ] Backup harian muncul di `~/claudia/backups`, restore bekerja

Catat hasilnya di `docs/catatan-uji.md` (tanggal, versi macOS, versi Claude Code, hasil, perbaikan).
