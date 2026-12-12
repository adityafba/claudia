# 06 — Claudia.app (SwiftUI)

Cangkang tipis: pembuka gaya Setup Assistant, ikon menu bar, notifikasi dengan tombol, dan jendela utama yang memuat web UI.
Inti (daemon Node) tidak ditulis ulang.

## Target

- macOS 14+, Apple Silicon. SwiftUI, SwiftPM (`apps/mac/Package.swift`), mode bahasa Swift 5.
  Dibangun dengan Swift 6.0.3 dari Command Line Tools; tidak memerlukan proyek atau instalasi Xcode.
- Bundle id: `dev.claudia.app`. Sumber: `apps/mac/Sources/Claudia/`.
- Tidak di-sandbox (perlu menjalankan Node, membuka Chrome, membaca `~/claudia`). Hardened Runtime aktif pada rilis Developer ID.

## Build dengan SwiftPM

```bash
cd apps/mac
swift build
swift test
scripts/bundle.sh
open build/Claudia.app
codesign -dv build/Claudia.app
```

`bundle.sh` menjalankan `swift build -c release`, merakit `build/Claudia.app`, lalu menandatangani ad-hoc
(`codesign --force --deep -s -`) dan memverifikasi bundle. Info.plist mengatur `LSUIElement` agar aplikasi berawal dari menu bar
dan `NSUserNotificationAlertStyle=alert`. Pengujian memakai Swift Testing yang tersedia di Command Line Tools Swift 6;
XCTest tidak diperlukan. Bundle dasar memakai daemon/web yang sudah berjalan.
Ikon aplikasi dibentuk dari `apps/web/app/icon.svg` memakai `qlmanage`, `sips`, dan `iconutil` yang tersedia di macOS.
Menu bar tetap memakai SF Symbol `sparkle` agar terbaca pada ukuran kecil; panduan dan panel Tentang memuat kredit
**Claudia by a.f.b.a**.

Untuk membawa runtime, dari akar repo:

```bash
npx -y pnpm@10.28.0 build:core
npx -y pnpm@10.28.0 --filter @claudia/web run build
apps/mac/scripts/bundle.sh --with-runtime
```

Flag ini menyalin biner `node` aktif beserta npm/npx dari distribusi Node yang sama (macOS arm64, Node 22+), hasil build daemon/CLI/core/MCP, dependensi produksi yang
sudah terpasang, role packs, add-on, dan hasil `.next/standalone` beserta `.next/static`/`public` bila ada.
`copy-runtime.mjs` mengikuti graf dependensi lokal dan membuat tautan relatif di dalam bundle; tidak menyelesaikan versi baru
atau mengubah lockfile. Jangan memakai pnpm global versi 8. Jangan menjalankan `next dev` saat merakit runtime karena Next
mengganti folder `.next`; lakukan build web kembali setelah menghentikan mode pengembangan.

## Isi bundle

```
Claudia.app/Contents/
├── MacOS/Claudia                 # biner SwiftUI
├── Resources/
│   ├── runtime/node              # Node 22+ arm64; tidak bergantung fnm
│   ├── runtime/npm, npx          # pembuka relatif ke node bawaan
│   ├── runtime/lib/node_modules/npm # paket npm lengkap, termasuk npx-cli.js
│   └── app/                      # dist + .next standalone + node_modules produksi + launch-agent.mjs
└── Library/LaunchAgents/
    ├── dev.claudia.daemon.plist
    └── dev.claudia.web.plist
```

- Web UI dibangun dengan `output: "standalone"` agar ringan.
- Daemon dan web didaftarkan sebagai **launch agent** lewat `SMAppService.agent(plistName:)` (plist di
  `Contents/Library/LaunchAgents/`), menggantikan `claudia service install` untuk pengguna aplikasi.
- `install.sh` tetap ada untuk pemasangan lewat Terminal.
- Pemilik menekan **Aktifkan layanan Claudia** di panduan (layar 3) atau menu Layanan latar belakang.
  Aplikasi menjalankan CLI `init` bawaan tanpa hak administrator, lalu mendaftarkan kedua agent.
  Bila macOS meminta persetujuan, buka Pengaturan Sistem → Umum → Item Masuk. Layanan juga bisa dinonaktifkan lewat menu.
- Plist memakai `BundleProgram=Contents/Resources/runtime/node`; pembuka menemukan `Contents/Resources/app` dari lokasi
  biner Node sehingga tidak bergantung lokasi absolut bundle. Web membaca `webPort` dan selalu mengikat `127.0.0.1`;
  pembuka menolak konfigurasi daemon dengan `apiHost` selain alamat tersebut.
- Agent terdaftar memakai data standar `~/claudia`. `CLAUDIA_HOME` khusus didukung aplikasi dan pembuka saat dijalankan
  langsung untuk pengembangan, tetapi pendaftaran SMAppService sengaja menolaknya agar layanan tidak memakai data berbeda.
  Pemasangan CLI lama dengan label sama harus dilepas sendiri lewat `claudia service uninstall` terlebih dahulu.
- Mencopot: `claudia uninstall --bersih` tidak bisa mencabut pendaftaran SMAppService milik aplikasi lain. Bila Claudia.app
  ada di `/Applications` atau `~/Applications`, ringkasan pencopotan mencetak langkahnya: menu bintang → Layanan latar
  belakang → Nonaktifkan layanan aplikasi, Pengaturan Sistem → Umum → Item Masuk, lalu pindahkan aplikasi ke Tong Sampah.

## Pembuka (Setup Assistant)

Jendela dengan judul tersembunyi, 860×600, latar ruang bintang dari Canvas SwiftUI, tombol "Lanjutkan" kanan bawah.
Gerakan mengikuti Reduce Motion. Panduan muncul sekali (UserDefaults), bisa dibuka kembali dari menu **Panduan awal**.

| # | Layar | Implementasi | Selesai bila |
| --- | --- | --- | --- |
| 1 | "halo" tulisan tangan (id, en, jv, su, ar…) → "Halo, saya Claudia" | animasi path (stroke) SwiftUI | — |
| 2 | Bahasa & nama pemilik | informasi Bahasa Indonesia dan tautan Pengaturan untuk nama | pengaturan dilakukan di web |
| 3 | Siapkan mesin | Node pada bundle runtime, jalankan CLI `init` dan daftar agent setelah klik pemilik; periksa setiap 2 detik | `/api/health` ok |
| 4 | Siapkan perlengkapan | menjalankan CLI bawaan `siapkan --ya --json`; status per alat (siap/sedang dipasang/perlu tindakanmu); Terminal hanya untuk Homebrew dan login Claude | pemeriksaan bersama dari `prereqs.ts`; bisa diulang |
| 5 | Izin Mac | **Accessibility**: `AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt: true])`; **Screen Recording**: `CGRequestScreenCaptureAccess()` + cek `CGPreflightScreenCaptureAccess()`; **Screen Sharing**: buka `x-apple.systempreferences:com.apple.Sharing-Settings.extension` | centang hijau otomatis |
| 6 | Mac sebagai server | petunjuk `sudo pmset -a sleep 0 disksleep 0 womp 1`, tombol Salin; tidak menjalankan perintah | pemilik mengatur sendiri |
| 7 | Remote | deteksi Tailscale.app; tombol buka; tampilkan `tailscale serve --bg <webPort>` tanpa menjalankannya | aplikasi terdeteksi; sambungan diatur sendiri |
| 8 | Kanal chat | buka `/pengaturan#kanal`: pindai QR WhatsApp, atau isi token Telegram dan /start | diatur pemilik di web |
| 9 | PIN | buka `/login` untuk setup PIN, atau Pengaturan untuk mengganti PIN | — |
| 10 | "Yang tetap di Mac, yang dikirim ke AI" | ringkasan `PrivacySummary` dari Fase S dan tautan Pengaturan → Privasi | — |
| 11 | "Ceritakan pekerjaanmu" | buka jendela utama di `/persona-baru` | — |

Setiap layar punya **Lewati untuk sekarang**; pilihan lewati dicatat di UserDefaults.
Pemeriksaan layanan, login, tidur Mac, Tailscale, kanal, dan persona memakai doctor web
yang sudah ada di `/mesin/setup`. Panduan tidak menjalankan `sudo`, `pmset`, atau AppleScript administrator. Tombol **Siapkan perlengkapan** menjalankan pemasangan lewat CLI bawaan; keluarannya hanya status berbahasa Indonesia, bukan keluaran mentah installer.
Homebrew dan login Claude membuka file `.command` sementara (0700), menjalankan `siapkan --id … --interaktif`, lalu membersihkan file saat keluar. Kata sandi dan login diisi pemilik sendiri.
Menu **Periksa perlengkapan** membuka kembali langkah 4, termasuk bila daemon belum berjalan.

`packages/core/src/prereqs.ts` menjadi sumber pemeriksaan, rencana array perintah, ketergantungan antaralat, dan manifest. CLI, API `GET /api/prereqs` / `POST /api/prereqs/install {id}`, serta doctor memakai daftar ini. Alat suara whisper-cpp/ffmpeg ikut disiapkan; unduhan model small 470 MB dipilih pemilik. Pemasangan API berjalan di latar dan dipantau melalui GET; API menolak perintah bebas dan langkah manual.
Playwright MCP memakai versi `0.0.87` dan cache npm khusus di `$CLAUDIA_HOME/cache/npm`, sama saat persiapan dan menjalankan browser. npm/npx dibundel agar jalur runtime sama dengan Terminal tanpa menambahkan paket atau mengubah lockfile. `bundle.sh --with-runtime` memeriksa `npx --help` dan `node --version` dari runtime hasil salinan.

## Menu bar

- Ikon bintang (SF Symbol `sparkle` atau ikon khusus). Berdenyut emas bila ada approval tertunda.
- Menu: status ringkas · Keputusan menunggu (n) → buka L4 · Buka Claudia · Jeda/Lanjutkan otomasi · Pemeriksaan sistem · **Periksa pembaruan** · Keluar.
- **Periksa pembaruan**: `POST /api/update/check`; bila `available`, tampilkan versi + `notes` dan tombol yang membuka `/mesin/pengaturan`
  (pemasangan lewat `POST /api/update/apply`, kemajuan dengan polling `GET /api/update`; lihat `docs/02-api.md` "Pembaruan").
- Sumber data: SSE `/api/events` (URLSession bytes stream) dengan token dari `config.json`.
- Muat snapshot `/api/galaxy` setelah berlangganan stream, lalu ikuti event. Hubungkan ulang dengan jeda 1, 2, 4, …, 30 detik;
  watchdog memutus stream bila heartbeat hilang 45 detik. Token API hanya hidup di proses aplikasi, tidak dicatat atau diberikan ke web.
- Jeda/Lanjutkan memanggil `/api/worker/pause|resume`. Pemeriksaan sistem membuka `/mesin/setup`.

## Notifikasi

- `UNUserNotificationCenter`, kategori `APPROVAL` dengan aksi **Setujui** (`.authenticationRequired`) dan **Tolak**,
  plus aksi teks **Setujui dengan catatan** (`UNTextInputNotificationAction`).
- Aksi memanggil `POST /api/approvals/:id/decide` dengan `by: "mac-notification"`.
- Notifikasi "misi selesai" tanpa aksi, mati bawaan; sakelar disimpan di UserDefaults.

## Jendela utama

- `WKWebView` memuat `http://127.0.0.1:3737/` dengan cookie sesi yang dibuat aplikasi:
  aplikasi memanggil daemon `verify-pin`? **Tidak** — aplikasi lokal dipercaya: endpoint baru `POST /api/auth/local-session`
  (hanya dari web server, memvalidasi file token sekali pakai `~/claudia/.local-session` yang ditulis aplikasi, umur 30 detik).
- Aplikasi membuat 32 byte acak menjadi hex. File sementara dibuat dengan mode 0600 sejak `open(O_CREAT|O_EXCL|O_NOFOLLOW)`,
  lalu diganti atomik lewat rename. WKWebView mengirim form `token=` ke endpoint tersebut; redirect 303 menyimpan cookie di store WKWebView.
  Respons 409 membuka `/login`. Token API tidak dipakai pada permintaan ini.
- Next dapat membentuk lokasi redirect bootstrap sebagai `http://localhost:<webPort>/`. Aplikasi membatalkan redirect
  khusus itu dan memuat ulang `/` pada origin `127.0.0.1` yang menyimpan cookie; `localhost` tetap tidak boleh dimuat di webview.
- Navigasi hanya boleh ke `http://127.0.0.1:<webPort>`; tautan http/https/mailto lain dibuka dengan aplikasi bawaan.
  Skema berbahaya diabaikan. Bridge `window.webkit.messageHandlers.claudia` hanya menerima `{type:"notify",title,body}`
  dari frame utama dengan origin lokal yang tepat, dengan batas ukuran dan validasi tipe. Seret file/Chrome login native belum ditambahkan;
  login situs tetap manual lewat alur web yang sudah ada.

## Distribusi

1. Akun Apple Developer Program (USD 99/tahun) → sertifikat **Developer ID Application**.
2. `apps/mac/scripts/release.sh` menandatangani setiap Mach-O, termasuk Node dan semua `.node`, sebelum bundle luar,
   dengan timestamp dan hardened runtime. Developer ID dipilih dari Keychain (atau `CLAUDIA_SIGN_IDENTITY`).
3. Entitlements: `com.apple.security.cs.allow-jit` dan `allow-unsigned-executable-memory` untuk Node.
4. Siapkan kredensial notarisasi bernama `claudia`. Skrip mengirim ZIP aplikasi lewat
   `xcrun notarytool submit … --keychain-profile claudia --wait`, melakukan staple aplikasi,
   membuat `.dmg` dengan `hdiutil`, menandatangani dan mengirim DMG, lalu `xcrun stapler staple` dan validate.
   Hasilnya `apps/mac/build/release/Claudia.dmg`. Skrip berhenti dengan pesan Indonesia bila Developer ID tidak tersedia.
5. Pembaruan: rencana Sparkle 2 dengan appcast HTTPS di GitHub Releases. Setelah Developer ID tersedia, tambahkan framework,
   `SUFeedURL` dan kunci publik EdDSA di Info.plist; simpan kunci privat di rahasia CI, tandatangani arsip pembaruan dan appcast,
   sertakan minimum macOS/versi/ukuran/catatan rilis, lalu uji pembaruan dan rollback di Mac lain. Dependensi Sparkle belum dipasang.

## Batas

- Build native memerlukan Mac dengan Command Line Tools dan Swift; tidak bisa dari CI Linux. Xcode penuh tidak diperlukan
  untuk SwiftPM, tetapi alat notarisasi/stapler perlu dipasang untuk rilis bila belum ada.
- Mesin pengembangan hanya mempunyai Swift 6.0.3/CLT, macOS 15 Apple Silicon, tanpa Developer ID.
  Ad-hoc berguna untuk pengujian lokal; distribusi Gatekeeper, notarisasi, dan pembaruan Sparkle belum dapat diverifikasi.
- Izin notifikasi, Accessibility, perekaman layar, serta persetujuan Item Masuk tetap keputusan pemilik di macOS.
  Pendaftaran/persistensi agent dan migrasi pemasangan CLI harus diuji dari `/Applications` pada akun uji sebelum distribusi.
- Layar bahasa/nama dan pengaturan tidur berupa informasi/petunjuk. Instalasi Claude, konfigurasi Tailscale,
  kanal chat, dan login situs tetap dilakukan pemilik. Tidak ada tindakan administrator otomatis.
- `/keputusan/<id>` dan `/persona-baru` memakai halaman Rasi fase C5/C7; halaman lama `/mesin/approval` dan
  `/mesin/interview` tetap tersedia di Ruang mesin.
