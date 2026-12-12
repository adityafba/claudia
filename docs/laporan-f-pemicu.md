# Laporan F1–F2 — Pemicu kejadian

Tanggal: 12 Desember 2026. Branch sudah di-rebase ke main yang memuat Fase E; migrasi pemicu adalah versi **3**, sesudah migrasi akun versi 2.
F3 tidak dikerjakan. Kontrak `/api/galaxy` untuk job event: `cron: null`, `label: "Pemicu: webhook"`, tanpa tanggal orbit.

## Perubahan

- Core: `persona/schema.ts` (event + validasi silang), `db.ts` (migrasi tambahan), `hooks.ts` (rahasia, HMAC/Bearer, penyaring, deduplikasi dan batas per jam), `runner/execute.ts` (notifikasi owner), `galaxy.ts` (label), `index.ts` (ekspor).
- Daemon: plugin `routes/hooks.ts`, parser byte asli maksimal 1 MB yang terisolasi, API pengelolaan, dan perubahan kecil hook autentikasi di `server.ts` berdasarkan template rute yang sudah cocok.
- F2: CLI `pemicu buat|daftar|putar-rahasia|hapus`, pemeriksaan doctor, generator wawancara menerima job event tanpa membuat pemicu otomatis, validasi sebelum `writePersona` menulis file.
- Web: `/mesin/pemicu`, entri navigasi, dan penerusan `Cache-Control: no-store` oleh proxy. URL/rahasia dapat disalin; rahasia hanya berada dalam state komponen setelah dibuat/diputar, tanpa penyimpanan browser.
- Dokumen: `01-arsitektur.md`, `02-api.md`, `08-pengujian.md`; tes core dan daemon baru serta tes generator diperluas.

## Bukti pemeriksaan

Semua perintah menggunakan pnpm 10.28.0, tanpa menambah dependensi:

```text
npx -y pnpm@10.28.0 build:core          → lulus (core, MCP, daemon, CLI)
npx -y pnpm@10.28.0 test                → lulus: 73 core + 38 daemon = 111 tes
npx -y pnpm@10.28.0 typecheck           → lulus, seluruh workspace
npx -y pnpm@10.28.0 --filter @claudia/web run build
                                      → lulus, termasuk /mesin/pemicu
```

Tes meliputi HMAC byte asli, Bearer, tanda tangan salah 401, deduplikasi ID dan hash body tanpa run tambahan,
429 setelah batas accepted per jam, penyaring header/path JSON bertipe, body >1 MB 413 berbahasa Indonesia,
pagar acak yang tidak ada di muatan, pemotongan 20 000 karakter, dan larangan kebocoran rahasia pada daftar/audit/log.
Tes juga memeriksa token API, path traversal yang disamarkan, rotasi/penghapusan, error penyimpanan rahasia yang disamarkan,
validasi skema, generator event tanpa pemicu otomatis, serta izin tool approval dan notifikasi owner tanpa muatan.
Satu putaran yang berjalan bersamaan dengan Chrome terkena timeout 10 detik pada beforeAll tes Galaxy yang sudah ada;
pengulangan seluruh suite tanpa Chrome bersamaan lulus, tanpa mengubah timeout atau tes Galaxy.

## Uji daemon sementara dengan curl

`CLAUDIA_HOME` dibuat dengan `mkdtemp`, `CLAUDIA_SECRETS=file`, `claudeBin` menunjuk `packages/core/test/fake-claude.mjs`.
Daemon dan web hanya mendengarkan `127.0.0.1`, memakai port sementara. Token/rahasia diberikan ke curl melalui konfigurasi stdin,
tanpa ditulis dalam argumen proses atau laporan. Ringkasan hasil nyata:

```text
claudia pemicu buat bot issue
  URL lokal: http://127.0.0.1:52831/hooks/bot/issue
  Rahasia: [DISAMARKAN, 64 hex, ditampilkan sekali]
  tailscale funnel --bg --set-path=/hooks/ http://127.0.0.1:52831/hooks/

curl POST /hooks/bot/issue
  Authorization: Bearer [DISAMARKAN]
  X-GitHub-Delivery: manual-delivery-1
  X-GitHub-Event: issues
  body: {"action":"opened","title":"Uji webhook lokal"}
  → 202 {"runId":1}

curl GET /api/runs/1  [token API disamarkan]
  → source=event, status=succeeded, chat_ref=hook:bot/issue

curl kiriman yang sama
  → 200 {"duplicate":true}
curl GET /api/runs  [token API disamarkan]
  → tepat 1 run
curl GET /api/runs tanpa token
  → 401
```

Log daemon nyata mencatat notifikasi owner selesai dengan nomor laporan, tanpa muatan. Pemeriksaan audit dan log daemon
tidak menemukan rahasia pemicu. CLI daftar tidak menampilkan rahasia. Daemon dan web sementara dihentikan setelah uji.

Playwright + Chrome memeriksa login sesi, membuat pemicu, menyalin rahasia ke clipboard, menutup rahasia,
memutar (rahasia berubah), dan menghapus pemicu. Tidak ada `pageerror`; pada 390×844 dengan reduced motion tidak ada overflow horizontal.
Screenshot diambil setelah kotak rahasia ditutup:

- [Desktop 1280×900](bukti/f-pemicu-desktop.png)
- [HP 390×844](bukti/f-pemicu-mobile.png)

## Invarian dan batas verifikasi

Approval tetap melalui daftar tool; tidak ada perubahan kebijakan atau retry fase approved. Status run tetap melalui jalur runner/transition.
Persona tetap sumber kebenaran, penulisan lewat validasi + writePersona + git. Rahasia tetap di secrets()/Keychain;
tabel hooks tidak memiliki kolom rahasia. Header autentikasi tidak dimasukkan ke prompt, audit, atau log.
Token API tetap di server web; UI memakai proxy sesi. Listener tetap loopback. Migrasi lama tidak diubah.
`app/(game)` dan `game/` tidak disentuh. Perubahan lockfile yang sudah ada sebelum tugas dibiarkan sebagai perubahan lokal dan tidak dikomit.

Yang masih perlu Mac mini/pemilik: koneksi Funnel internet yang benar-benar hanya memetakan `/hooks/`, Keychain dari launchd,
dan pengiriman hasil ke Telegram/WhatsApp sungguhan. Tailscale hanya dibaca (`funnel --help` dan `funnel status`), tidak diaktifkan.
Doctor sengaja memberi peringatan saat pemicu ada karena status CLI tidak membuktikan isolasi path dari luar.
Muatan webhook tersimpan sebagai prompt run dan dapat muncul dalam transkrip Claude; audit dan notifikasi ringkas tidak memuat muatan.
Riwayat kiriman dipertahankan saat pemicu dihapus; belum ada kebijakan pemangkasan khusus hook_deliveries.
