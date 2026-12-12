# 06 — Claudia.app (SwiftUI)

Cangkang tipis: pembuka gaya Setup Assistant, ikon menu bar, notifikasi dengan tombol, dan jendela utama yang memuat web UI.
Inti (daemon Node) tidak ditulis ulang.

## Target

- macOS 14+, Apple Silicon. Swift 5.10+, SwiftUI, Xcode 16+.
- Bundle id: `dev.claudia.app`. Folder repo: `apps/mac/` (proyek Xcode `Claudia.xcodeproj`).
- Tidak di-sandbox (perlu menjalankan Node, membuka Chrome, membaca `~/claudia`). Hardened Runtime aktif.

## Isi bundle

```
Claudia.app/Contents/
├── MacOS/Claudia                 # biner SwiftUI
├── Resources/
│   ├── runtime/node              # Node 22 arm64 (dibundel; tidak bergantung fnm)
│   ├── app/                      # salinan repo hasil build (dist + .next standalone + node_modules produksi)
│   └── Assets.car
└── Library/LoginItems/           # tidak dipakai; pakai SMAppService.agent
```

- Web UI dibangun dengan `output: "standalone"` agar ringan.
- Daemon dan web didaftarkan sebagai **launch agent** lewat `SMAppService.agent(plistName:)` (plist di
  `Contents/Library/LaunchAgents/`), menggantikan `claudia service install` untuk pengguna aplikasi.
- `install.sh` tetap ada untuk pemasangan lewat Terminal.

## Pembuka (Setup Assistant)

Jendela tanpa judul, 860×600, latar ruang bintang (SpriteKit atau gambar + parallax ringan), tombol "Lanjutkan" kanan bawah.

| # | Layar | Implementasi | Selesai bila |
| --- | --- | --- | --- |
| 1 | "halo" tulisan tangan (id, en, jv, su, ar…) → "Halo, saya Claudia" | animasi path (stroke) SwiftUI | — |
| 2 | Bahasa & nama pemilik | form | tersimpan ke `config.json` lewat `claudia init` + API |
| 3 | Siapkan mesin | Node sudah dibundel, jadi tanpa Homebrew: salin app ke `~/claudia/app`, `claudia init`, daftarkan launch agent | `/api/health` ok |
| 4 | Claude Code | pasang bila belum (`curl … install.sh`), tombol **Login** membuka Terminal dengan `claude` | `doctor` cek `claude-login` ok (polling 2 detik) |
| 5 | Izin Mac | **Accessibility**: `AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt: true])`; **Screen Recording**: `CGRequestScreenCaptureAccess()` + cek `CGPreflightScreenCaptureAccess()`; **Screen Sharing**: buka `x-apple.systempreferences:com.apple.Sharing-Settings.extension` | centang hijau otomatis |
| 6 | Mac sebagai server | jalankan `pmset` lewat `AuthorizationExecuteWithPrivileges` pengganti: helper `osascript -e 'do shell script "…" with administrator privileges'` | pengaturan terbaca |
| 7 | Remote | deteksi Tailscale.app; tombol buka; `tailscale serve --bg 3737` | status tersambung |
| 8 | Kanal chat | Telegram: isi token + kirim /start untuk ambil chat id; WhatsApp: tampilkan QR dari `kv whatsapp.qr` | uji kirim pesan berhasil |
| 9 | PIN | setel PIN web | — |
| 10 | "Ceritakan pekerjaanmu" | buka jendela utama di `/persona-baru` | — |

Setiap layar punya **Lewati untuk sekarang**; item yang dilewati muncul di "Pemeriksaan sistem".

## Menu bar

- Ikon bintang (SF Symbol `sparkle` atau ikon khusus). Berdenyut emas bila ada approval tertunda.
- Menu: status ringkas · Keputusan menunggu (n) → buka L4 · Buka Claudia · Jeda/Lanjutkan otomasi · Pemeriksaan sistem · **Periksa pembaruan** · Keluar.
- **Periksa pembaruan**: `POST /api/update/check`; bila `available`, tampilkan versi + `notes` dan tombol yang membuka `/mesin/pengaturan`
  (pemasangan lewat `POST /api/update/apply`, kemajuan dengan polling `GET /api/update`; lihat `docs/02-api.md` "Pembaruan").
- Sumber data: SSE `/api/events` (URLSession bytes stream) dengan token dari `config.json`.

## Notifikasi

- `UNUserNotificationCenter`, kategori `APPROVAL` dengan aksi **Setujui** (`.authenticationRequired`) dan **Tolak**,
  plus aksi teks **Setujui dengan catatan** (`UNTextInputNotificationAction`).
- Aksi memanggil `POST /api/approvals/:id/decide` dengan `by: "mac-notification"`.
- Notifikasi "misi selesai" tanpa aksi, bisa dimatikan.

## Jendela utama

- `WKWebView` memuat `http://127.0.0.1:3737/` dengan cookie sesi yang dibuat aplikasi:
  aplikasi memanggil daemon `verify-pin`? **Tidak** — aplikasi lokal dipercaya: endpoint baru `POST /api/auth/local-session`
  (hanya dari web server, memvalidasi file token sekali pakai `~/claudia/.local-session` yang ditulis aplikasi, umur 30 detik).
- Bridge `window.webkit.messageHandlers.claudia` untuk: notifikasi native, seret file dari Finder ke Arsip, membuka Chrome login.

## Distribusi

1. Akun Apple Developer Program (USD 99/tahun) → sertifikat **Developer ID Application**.
2. `codesign --deep --options runtime --sign "Developer ID Application: …" Claudia.app` — termasuk biner `node`
   dan semua `.node` di node_modules (tanda tangani satu per satu sebelum bundle).
3. Entitlements: `com.apple.security.cs.allow-jit` dan `allow-unsigned-executable-memory` untuk Node.
4. `xcrun notarytool submit Claudia.dmg --keychain-profile claudia --wait` lalu `xcrun stapler staple`.
5. Pembaruan: Sparkle 2 dengan appcast di GitHub Releases.

## Batas

- Build hanya bisa di Mac dengan Xcode; tidak bisa dari CI Linux.
- Tanpa tanda tangan, pengguna harus klik kanan → Open dan mengizinkan di Privacy & Security.
