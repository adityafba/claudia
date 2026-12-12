# Laporan Fase D — Claudia.app

Tanggal verifikasi: 12 Desember 2026. Mesin: macOS 15 / Darwin 24.6, Apple Silicon, Swift 6.0.3 dari Command Line Tools; tanpa Xcode penuh dan tanpa Developer ID. Cabang direbase ke `main` sampai `b63e20f` (C5, C7, E, dan F sudah masuk).

## Hasil implementasi

| Tiket | Hasil |
| --- | --- |
| D1 | Aplikasi SwiftPM macOS 14+, menu bar `sparkle`, status misi/keputusan, denyut emas mengikuti Reduce Motion, snapshot galaxy, SSE dengan autentikasi native, reconnect 1–30 detik dan watchdog 45 detik, jeda/lanjutkan otomasi, tautan doctor `/mesin/setup`. Parser SSE terpisah dan dites. |
| D2 | Kategori notifikasi APPROVAL: Setujui dengan autentikasi, Tolak destruktif, Setujui dengan catatan; keputusan memakai `by: mac-notification`. Notifikasi misi selesai opsional, mati bawaan, disimpan di UserDefaults. |
| D3 | Panduan sepuluh layar 860×600, latar bintang, Lanjutkan/Lewati/Kembali, pemeriksaan health/Claude/doctor/izin/Tailscale dan tautan pengaturan/PIN/persona. Login Claude dibuka manual di Terminal; pengaturan tidur dan Tailscale berupa instruksi. Ikon aplikasi berasal dari logo bersama, kredit Claudia by a.f.b.a di panduan dan Tentang. |
| D4 | WKWebView dengan token sesi lokal 32 byte, file atomik 0600 sejak pembuatan, form POST bootstrap, cookie native dan fallback 409 ke login. Origin dibatasi tepat ke 127.0.0.1:port web, tautan eksternal membuka aplikasi bawaan, bridge hanya menerima pesan notify tervalidasi dari frame utama. |
| D5 | Bundel dasar dan `--with-runtime`, Node arm64 22+, Next standalone, dependensi produksi lokal, CLI/core/MCP/daemon, role packs/add-on, dua plist BundleProgram dan pendaftaran SMAppService setelah klik pemilik. Home khusus dan konflik agent CLI ditolak saat pendaftaran agar data tidak tertukar. |
| D6 | Skrip tanda tangan Mach-O lalu bundle dengan hardened runtime dan entitlements Node, notarisasi ZIP/DMG, staple, pembuatan DMG, serta pesan Indonesia saat identitas tidak tersedia. Rencana appcast Sparkle didokumentasikan, tanpa dependensi Sparkle. |

Tidak ada perubahan perilaku daemon/core dalam commit fase D. Token API hanya dibaca dari config.json untuk permintaan native, tanpa log atau injeksi ke webview. Tidak ada tindakan administrator otomatis.

## Bukti verifikasi

Perintah dijalankan dengan `rtk proxy` dan pnpm versi yang diminta; keluaran relevan:

```text
cd apps/mac && swift build
Build complete! (3.59s)

cd apps/mac && swift test
Test run with 8 tests passed

npx -y pnpm@10.28.0 build:core
core, mcp, daemon, cli: Done

npx -y pnpm@10.28.0 test
packages/core: Tests 73 passed (73)
apps/daemon:  Tests 38 passed (38)

npx -y pnpm@10.28.0 --filter @claudia/web run build
Compiled successfully
Generating static pages (8/8)
Routes include /keputusan/[id], /persona-baru, /mesin/setup

apps/mac/scripts/bundle.sh
Bundle siap: apps/mac/build/Claudia.app

apps/mac/scripts/bundle.sh --with-runtime
Runtime: 156 paket produksi disalin dari instalasi lokal.
Info.plist dan kedua LaunchAgent plist: OK
Bundle siap: apps/mac/build/Claudia.app

codesign --verify --deep --strict apps/mac/build/Claudia.app
exit 0

codesign -dv apps/mac/build/Claudia.app
Identifier=dev.claudia.app
Format=app bundle with Mach-O thin (arm64)
Signature=adhoc
TeamIdentifier=not set
Sealed Resources version=2 rules=13 files=8242

security find-identity -v -p codesigning
0 valid identities found

apps/mac/scripts/release.sh
exit 2
Rilis dihentikan: sertifikat Developer ID Application tidak ditemukan di Keychain.
```

Delapan tes Swift meliputi frame SSE daemon/heartbeat, BOM/CRLF/komentar/multiline, pemisahan frame, ID tidak valid, batas ukuran dan pemulihan parser, token acak/0600/replace symlink aman, origin tepat, serta validasi bridge. Swift Testing dipakai karena XCTest tidak tersedia pada instalasi CLT ini; `swift test` biasa tetap berhasil.

Smoke test runtime menjalankan Node bundel dari `/private/tmp`, di luar working directory repo, dengan home sementara dan `CLAUDIA_SECRETS=file`:

```text
bundled CLI init exit: 0
daemon HTTP 200
web /login HTTP 200
bundled /api/galaxy HTTP 200
symlinks: 264; broken/escaping: 0
```

Sesudah rebase terakhir, bundel dibuat ulang dan daemon/web dari Node bundel juga dijalankan pada port 3738/3737. `lsof` menunjukkan kedua listener hanya pada 127.0.0.1, `/api/health` mengembalikan ok=true, dan `/api/galaxy` merespons 200. Node yang dibawa adalah v22.17.0; dependensi dylib Node hanya framework/library sistem macOS.

`bash -n` untuk kedua skrip shell, `node --check` untuk penyalin runtime, dan `git diff --check` berhasil. Perubahan pnpm-lock.yaml yang sudah ada sebelum tugas tetap dibiarkan terpisah dan tidak dimasukkan ke commit.

## Bukti GUI

Aplikasi diluncurkan dengan `open` terhadap daemon dan Next dev, menggunakan `CLAUDIA_HOME=/private/tmp/claudia-mac-d.qPzOvc`, `CLAUDIA_SECRETS=file`, fake Claude dari test repo, CLI init, dan PIN yang dibuat lewat endpoint setup web. Bootstrap menghasilkan POST 303, cookie tersimpan, dan halaman Ruang mesin berhasil ditampilkan di jendela native tanpa PIN ulang. Pemeriksaan HTTP terpisah mengonfirmasi `session=303`, cookie diterima, halaman pengaturan 200, dan file token sekali pakai telah dihapus.

Pengujian ini menemukan redirect Next ke localhost; aplikasi kini membatalkan redirect bootstrap tersebut dan memuat origin 127.0.0.1 yang benar. Origin localhost tetap dilarang di webview.

Tangkapan `screencapture -x` berikut sudah diperiksa secara visual:

- [Panduan awal dengan kredit](/private/tmp/claude-502/s/242483329565/scratchpad/screens/d-setup.png).
- [Ikon menu bar](/private/tmp/claude-502/s/242483329565/scratchpad/screens/d-menubar.png).
- [Jendela utama WKWebView](/private/tmp/claude-502/s/242483329565/scratchpad/screens/d-main.png).

Cuplikan menu bar membuktikan item sparkle tampil; menu terbuka dan aksi notifikasi sistem belum diuji melalui GUI. Akses menu lewat AppleScript tidak tersedia karena izin assistive access; tidak ada eskalasi atau perubahan izin otomatis.

## Batas dan pekerjaan lanjutan

- Tidak ada hambatan build akibat ketiadaan Xcode penuh: Swift build/test, bundle, ikon, ad-hoc signing, dan peluncuran GUI berhasil dengan CLT.
- Developer ID tidak tersedia, sehingga hardened signature sebenarnya, notarisasi, staple, DMG rilis, dan Gatekeeper di Mac lain belum terverifikasi. Skrip rilis hanya diverifikasi sintaks serta jalur penolakan identitas.
- Pendaftaran/persistensi SMAppService dan perpindahan dari agent CLI harus diuji dari `/Applications` pada akun uji dengan persetujuan Item Masuk pemilik. Pendaftaran tidak dijalankan pada home pengguna mesin ini.
- Pengiriman dan ketiga aksi notifikasi melalui Notification Center, denyut saat approval nyata, pemutusan heartbeat 45 detik, serta fallback 409 di GUI perlu uji penerimaan tambahan. Parser/proteksi origin/file/bridge sudah diuji otomatis; implementasi notifikasi dan stream berhasil dikompilasi.
- Prompt Accessibility/Screen Recording, login Claude asli, Tailscale, kanal chat, dan pengaturan tidur tetap memerlukan tindakan pemilik. Uji ini memakai fake Claude dan tidak menjalankan perintah istimewa.
- Sparkle belum dipasang sesuai lingkup tugas; rencana kunci EdDSA, appcast HTTPS, dan pengujian pembaruan ada di docs/06.

## Commit implementasi

```text
74bb4d6 D1: Tambah menu bar dan aliran peristiwa dengan SwiftPM
b9d5ead D2: Tambah notifikasi keputusan dan aksi pemilik
c30339f D4: Buka ruang kerja lewat sesi lokal WKWebView yang aman
e042011 D3: Tambah panduan awal sepuluh langkah dan pemeriksaan Mac
fd55521 D1: Jalankan tes keamanan dan SSE dengan Swift Testing tanpa Xcode
e29153e D5: Bundel runtime produksi dan daftarkan layanan aplikasi
cf2eb8f D6: Siapkan penandatanganan rilis dan panduan distribusi
1970fe9 D4: Pertahankan origin sesi saat Next mengarahkan ke localhost
c5334a0 D3: Pasang ikon aplikasi dan kredit Claudia pada panduan
```

Commit laporan ini melengkapi daftar tersebut. Artefak `.build/` dan `build/` diabaikan git; bundel lokal tersedia di `apps/mac/build/Claudia.app`.
