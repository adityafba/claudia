# 07 — Roadmap & tiket

Setiap tiket berdiri sendiri, punya kriteria terima, dan bisa diberikan ke Claude Code dengan `/tiket <kode>`.
Kerjakan berurutan dalam satu fase. Jangan memulai fase berikutnya sebelum gerbangnya terpenuhi.

---

## Fase A — Verifikasi di Mac mini

Gerbang: `install.sh` bersih di Mac baru < 30 menit, `claudia doctor` tanpa "gagal", satu job sungguhan selesai lewat chat.

### A1 — Uji installer di Mac bersih
- Jalankan `CLAUDIA_LOCAL_SRC=<repo> ./install.sh` di user macOS baru. Catat setiap langkah yang gagal di `docs/catatan-uji.md`.
- Perbaiki skrip; jalankan dua kali (idempoten).
- **Terima bila:** dua kali jalan sukses; `claudia doctor` 0 gagal; web UI terbuka.

### A2 — Verifikasi id plugin
- `claude plugin marketplace list` dan `claude plugin list` setelah `claudia plugins`.
- Sesuaikan `packages/core/src/plugins.ts` (`installId`, `marketplace`) dengan nama sebenarnya; pastikan `enabledPlugins`
  di `.claude/settings.json` persona dihormati Claude Code.
- **Terima bila:** doctor menunjukkan ketiga plugin "terpasang"; persona dengan `caveman: off` tidak memuat Caveman.

### A3 — Run sungguhan dengan Claude Code
- Buat persona Dosen lewat interview; jalankan `rekap-tugas-mingguan` uji kering lalu normal.
- Periksa `runs/<id>.jsonl`: format `stream-json` sesuai parser (`session_id`, `result`, `usage`).
- Uji `--allowedTools` dengan pola `mcp__playwright-siakad` (server-level) dan blokir `…__browser_click`.
- **Terima bila:** run sukses; klik pada profil sensitif ditolak di fase normal dan berhasil di fase approved.

### A4 — Telegram end-to-end
- Bot baru, allowlist, kirim perintah, terima hasil, putuskan approval lewat tombol.
- **Terima bila:** alur approval lengkap terjadi hanya dari HP.

### A5 — Add-on pendapat kedua
- Verifikasi perintah: `codex exec --skip-git-repo-check "<prompt>"` dan `gemini -p "<prompt>"`; sesuaikan
  `packages/mcp/src/addons/second-opinion.ts` dan `addons/second-opinion/addon.yaml`.
- **Terima bila:** tes koneksi dari menu Add-on lulus untuk minimal satu provider dengan akun Pro.

### A6 — WhatsApp (opsional)
- **Selesai di kode (diuji dengan Baileys tiruan):** `GET /api/channels/whatsapp/qr`, sambungkan/putuskan, QR tampil di
  Pengaturan (Rasi dan Ruang mesin) dan berganti lewat SSE `channel.whatsapp`.
- **Belum, wajib HP asli:** `claudia channel whatsapp-install`, pindai QR, uji pesan + keputusan lewat teks
  (checklist di `08-pengujian.md`).

---

## Fase B — API untuk Rasi

Gerbang: semua endpoint di `docs/02-api.md` bagian "BARU" tersedia, teruji, dan tercatat.

### B1 — Event bus core
- `packages/core/src/events.ts`: `EventEmitter` bertipe (`ClaudiaEvent` union sesuai tabel di 02-api).
- Pancarkan dari `transition()` (run.started saat → running, run.finished saat status akhir/waiting), `requestApproval`,
  `decideApproval`, `expireApprovals`, `checkSession`, `Worker.pause/resume`, dan langkah dari `runClaude.onEvent`
  (dibatasi 1/detik/run).
- **Terima bila:** tes unit memastikan urutan event untuk alur approval di `flow.test.ts`.

### B2 — `GET /api/events` (SSE) + proxy web
- Rute Fastify `text/event-stream`, heartbeat 15 detik, bersihkan listener saat klien putus.
- Rute web `app/api/d/events/route.ts` meneruskan stream tanpa buffer (cek sesi dulu).
- **Terima bila:** `curl -N` menerima event saat job dijalankan; tidak ada kebocoran listener setelah 100 koneksi buka-tutup.

### B3 — `GET /api/galaxy`
- Agregasi sesuai skema di 02-api. Hitung `prevAt/nextAt` dengan croner; `lastStatus` dari run terakhir per job.
- **Terima bila:** tes API dengan 2 persona; respons < 50 ms dengan 7 persona × 6 job.

### B4 — `GET /api/runs/:id/stream`
- SSE langkah satu run (dari file jsonl yang sedang ditulis + event baru).
- **Terima bila:** halaman laporan misi bisa menampilkan langkah secara langsung.

### B5 — Anggaran energi
- Pengaturan `energyBudget24h` (default 3.000.000 token) di `config.ts` + PUT settings; `energy.level` di `/api/galaxy`.
- **Terima bila:** level turun sesuai rumus di 05; `limitedAt` < 5 jam memaksa level ≤ 0.1.

---

## Fase C — UI Rasi (web)

Gerbang: pemilik awam bisa membuat persona, melihat misi berjalan, dan memutuskan approval hanya dari UI Rasi, di laptop dan HP.

### C1 — Fondasi
- Pasang `three`, `@react-three/fiber`, `@react-three/drei`, `@react-three/postprocessing`, `zustand`.
- Skrip `apps/web/scripts/tokens.mjs`: `docs/design-tokens.json` → `styles/tokens.css` (jalan di `prebuild`).
- Font self-host (Space Grotesk, Inter, JetBrains Mono) via `next/font/local`.
- Pindahkan halaman lama ke "Ruang mesin" (`/mesin/*`), route group baru `(game)`.
- **Terima bila:** build lulus; halaman lama tetap bisa dibuka dari `/mesin`.

### C2 — Store + SSE
- `game/store.ts`, `game/sse.ts` sesuai 05. Indikator koneksi di HUD.
- **Terima bila:** mematikan daemon menampilkan "terputus" ≤ 45 detik dan pulih otomatis.

### C3 — Layar judul (L1)
- **Terima bila:** navigasi keyboard/sentuh; "Keputusan menunggu" emas muncul saat ada approval; kurangi-gerakan dihormati.

### C4 — Peta galaksi + HUD (L2)
- `game/layout.ts` + tes unit; komponen scene; HUD (Energi, Konsol, Transmisi, Log ringkas).
- Konsol memanggil `POST /api/runs` (awalan `@persona`).
- **Terima bila:** anggaran performa di 05 terpenuhi; screenshot 0/1/3/7 persona; tampilan daftar setara.

### C5 — Momen keputusan (L4)
- **Terima bila:** pratinjau data penuh dapat digulir; tombol tidak aktif 1 detik pertama; keputusan tercatat; animasi
  berhenti selama kartu terbuka; bekerja di 390×844.

### C6 — Planet (L3)
- Panel Misi/Kru/Arsip/Stasiun/Aturan; aksi jalankan, uji coba, aktif/nonaktif, login stasiun, seret dokumen.

### C7 — Pembuatan karakter (L5)
- Pilih kelas, nama, dialog bab 1–5 (memakai API interview yang ada), kartu ringkasan, kelahiran planet, luncurkan.
- **Terima bila:** persona lengkap terbentuk tanpa membuka Ruang mesin.

### C8 — Kru, Arsip, Log misi + penggeser waktu (L6–L8)

### C9 — Versi HP (L10) dan aksesibilitas
- **Terima bila:** Lighthouse aksesibilitas ≥ 90 di tampilan daftar; peta 30 fps di iPhone kelas menengah.

### C10 — Suara (opsional), mati bawaan

---

## Fase D — Claudia.app

Gerbang: pengguna awam memasang dari `.dmg` tanpa Terminal.

### D1 — Proyek Xcode + menu bar + SSE
### D2 — Notifikasi dengan aksi approval
### D3 — Pembuka (Setup Assistant) layar 1–10 sesuai 06
### D4 — Jendela utama WKWebView + `POST /api/auth/local-session`
### D5 — Bundel Node + app standalone + SMAppService
### D6 — Tanda tangan, notarisasi, Sparkle

---

## Fase E — Multi-akun Claude (ADR-10, `docs/10-akun-claude.md`)

Gerbang: dua akun bisa didaftarkan tanpa menyentuh token; run berpindah akun saat kuota habis (bila diaktifkan); semua invarian tetap.

### E1 — Akun & spawn bersih
- Migrasi baru `claude_accounts` (tanpa rahasia), `runs.account_id`; folder `accounts/claude/<id>/home` 0700.
- `runner/claude.ts`: env bersih (buang `ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN`, dst.), set `CLAUDE_CONFIG_DIR` hanya untuk akun non-sistem.
- Pemilihan akun per run; `--resume` memakai akun run asal; maksimal 1 run aktif per akun.
- **Terima bila:** tes membuktikan env anak tanpa variabel auth dan `CLAUDE_CONFIG_DIR` = home akun; resume tetap di akun asal.

### E2 — Deteksi limit bertipe + pindah akun
- Ganti regex `classifyFailure` dengan parser event `rate_limit_event` / `error: rate_limit` / 429; `overloaded`/529 bukan kuota.
- `rate_limited` → cooldown akun sampai `resetsAt` (fallback 5 jam), antre ulang di akun berikutnya bila `accounts.autoSwitch`.
- **Terima bila:** tes (a)–(e) di `10-akun-claude.md` §6.7 lulus; fase `approved` tidak diulang.

### E3 — CLI + API + UI akun
- `claudia akun tambah|daftar|login|jeda|lanjut|hapus|urutan`; login manual `claude auth login --claudeai` dengan `stdio: inherit`.
- `GET /api/accounts` (tanpa email lengkap di log), sakelar autoSwitch di Pengaturan; doctor memeriksa tiap akun.
- **Terima bila:** dua akun terdaftar dari CLI; daftar akun tampil di Ruang mesin → Pengaturan.

---

## Fase F — Bot: pemicu kejadian (ADR-11)

Gerbang: satu job persona bangun dari webhook bertanda tangan, hasilnya sampai ke Telegram pemilik, tanpa melonggarkan invarian.

### F1 — Pemicu webhook
- Skema job: `trigger: event` + `event: {source: webhook, max_per_hour, filter?}`; tabel `hooks` + `hook_deliveries` (migrasi ditambah).
- `POST /hooks/:persona/:job` di luar token API, diverifikasi rahasia per pemicu (Keychain); HMAC GitHub atau Bearer; batas 1 MB.
- Buang pengiriman ganda (id delivery / hash), batas per jam (429), muatan dipagari sebagai data tak tepercaya di prompt.
- **Terima bila:** tes: tanda tangan salah 401, ganda tidak menambah run, kelebihan 429, run `source=event` terbentuk.

### F2 — Kelola pemicu (CLI, API, Ruang mesin)
- `claudia pemicu buat|daftar|putar-rahasia|hapus`; rahasia ditampilkan sekali. `GET /api/hooks`, riwayat pengiriman terakhir.
- Doctor: peringatan bila ada pemicu aktif tapi `tailscale funnel` untuk `/hooks/` belum aktif.
- Interview/generator boleh mengusulkan job `trigger: event`.
- **Terima bila:** pemilik bisa membuat pemicu, menyalin URL+rahasia, dan melihat pengiriman terakhir di Ruang mesin.

### F3 — Bot di Rasi
- Job pemicu tampil sebagai satelit "antena" (diam, menyala saat kejadian masuk); transmisi "Kejadian masuk: <judul>".
- **Terima bila:** kejadian webhook terlihat di peta dan log misi secara langsung.

---

## Fase H — Impor persona dari aplikasi lain

Gerbang: pemilik yang sudah memakai Hermes, OpenClaw, atau subagent Claude Code bisa membawa personanya tanpa rahasia ikut terbawa.

### H1 — Pembaca + penyunting rahasia
- `packages/core/src/importers/`: deteksi sumber, pembaca per sumber, `redactSecrets` untuk setiap teks, batas ukuran.
### H2 — Rencana + terapkan
- `planImport` → `PersonaSpec` (gaya kerja → aturan, agent → kru, cron → misi **mati**), `applyImport` lewat `writePersona()` + commit git.
### H3 — CLI, API, Ruang mesin
- `claudia persona impor …`, `GET /api/import/sources`, `POST /api/import/preview|apply`, halaman `/mesin/impor`.
- **Terima bila:** impor nyata dari Hermes + `~/.claude/agents` ke rumah uji berhasil, sumber tidak berubah, tidak ada pola rahasia.

---

## Fase G — Pembaruan yang mudah

Gerbang: pemilik mendapat perbaikan bug dengan satu klik, aman: gagal di mana pun = versi lama tetap berjalan.

### G1 — Pembaruan bertahap (core, CLI, API, scheduler)
- `update.ts`: kanal `stable` (tag `v*`) / `main`, sumber = `origin` repo aplikasi; klon ke `app.next`, `corepack pnpm` (bukan pnpm global), uji migrasi pada SALINAN DB + doctor + dry-run,
  tukar `app`↔`app.prev`, mulai ulang layanan, verifikasi `/api/health` (commit baru) ≤ 60 dtk, tukar balik otomatis; `claudia rollback`.
- `claudia update [--cek] [--kanal] [--sumber] [--ya]`; `/api/update*` (202 + proses terlepas, state di kv `update.state`); cek harian 03:30, notifikasi sekali per versi, `autoInstall` opsional.
- **Terima bila:** tes dengan remote git lokal (cek stable/main/tanpa remote, tukar, tukar balik saat health gagal, rollback, rute API) dan uji manual v0.1.0 → v0.1.1 → rollback (`docs/bukti/g-pembaruan.md`).

### G2 — Kartu Pembaruan di Ruang mesin
- `/mesin/pengaturan`: versi, kanal, terakhir diperiksa, daftar perubahan, "Perbarui sekarang" (konfirmasi), progres yang tahan restart (polling `/api/d/update`), "Kembali ke versi sebelumnya".

### G3 — Layar Pembaruan di Rasi (selesai)
- Layar ramah di Rasi Pengaturan memakai endpoint G1; menu bar Claudia.app "Periksa pembaruan" (`POST /api/update/check`).

---

## Fase I — Sesi interaktif, computer use, dan remote

Rincian fakta dan batas platform: [12-sesi-interaktif.md](12-sesi-interaktif.md), ADR-12.

| Tiket | Hasil | Status |
| --- | --- | --- |
| I1 | Fakta resmi/lokal; policy desktop mati bawaan, daftar aplikasi, generator dan blokir headless pada semua fase | Selesai; inventaris tool sesi tetap pemeriksaan manual |
| I2 | Peluncur Terminal/Orca terinjeksi, akun bersih, audit, API dan `claudia sesi` | Selesai; Orca akun terkelola fallback Terminal |
| I3 | Menu Sesi interaktif di planet, editor aplikasi di Aturan, status komputer jarak jauh di Pengaturan | Selesai |
| I4 | Doctor read-only, tes core/daemon/web dan bukti layar | Selesai; uji Mac mini di checklist tetap terbuka |
| I5 | Uji manual computer use, izin terminal, akun dan Screen Sharing lewat Tailscale pada Mac mini asli | Belum; wajib pemilik membuka sesi dan menyetujui aplikasi |

## Fase K — Konteks & ingatan

Rincian fakta, pengukuran konteks, dan arsitektur: [14-konteks-ingatan.md](14-konteks-ingatan.md), ADR-13.

| Tiket | Hasil | Status |
| --- | --- | --- |
| K1 | Fakta konteks persona, pengukuran token, perilaku `claude-mem` dan `--system-prompt-snapshot`, serta desain ingatan di `docs/14` | Selesai |
| K2 | Tabel `memories` + `memories_fts` (migrasi 4), redaksi/tolak rahasia, `buildMemoryDigest`, `recordRunJejak`, benih interview, render `ingatan.md` (`.gitignore`), dan symlink plugin akun terkelola | Selesai |
| K3 | Tool MCP `memory_search` / `memory_add`, `/internal/memory/*`, REST `/api/memories` (CRUD + forget + export + stats), perintah chat `ingat:` / `lupakan:`, jendela sesi chat, dan pemeriksaan `doctor` | Selesai |
| K4 | UI Ingatan (Planet → tab Ingatan, Pengaturan → Ingatan pemilik dengan ekspor & lupakan per frasa berpratinjau, Ruang mesin `/mesin/ingatan`), tes Vitest, tangkapan layar desktop/HP, dan ADR-13 di `docs/09` | Selesai |

## Fase L — Mesin bantuan di balik Claudia

Rincian fakta, perubahan arah pemilik, batas platform dan arsitektur: [15-orca-untuk-claudia.md](15-orca-untuk-claudia.md), ADR-14.

| Tiket | Hasil | Status |
| --- | --- | --- |
| L0 | Bukti help/CLI Orca 1.4.306, bot create/acceptance, konteks konektor, runtime headless, akun dan batas Unknown | Selesai; inspeksi read-only saja |
| L1 | `orca_delegate`, daemon pemantau, cap per persona/hari, biaya/log, timeout/restart tanpa retry; pemanggil CLI bersama Pendapat kedua | Irisan Codex terisolasi; agent lain dan worker-start diblokir sampai pagar tool terbukti |
| L2 | Kru selalu siaga native pada Planet → Kru; paket proposal SOUL dan tautan persona↔bot diverifikasi list JSON di Ruang mesin | Selesai tanpa membuat bot; create headless Orca belum didukung |
| L3 | Add-on Gmail search/read dan Slack read/post; kirim approved-only, payload tepat, sekali pakai, audit; pengaturan caps | Selesai dengan fake CLI; Slack daemon biasa terbatas konteks bot |
| L4 | Templat bot→webhook Fase F bertanda tangan dan rancangan Claudia→bot yang approval-gated | Desain/templat selesai; send bot dan automation nyata belum dipasang |
| L5 | Deteksi/doctor, Tim bantuan AI, runtime child localhost/no-pairing, pakai runtime aktif | Selesai dengan fake executable; verifikasi orcad/LaunchAgent nyata belum dilakukan |
| L6 | Tombol Sambungkan Gmail, URL Google, callback state/origin/path cocok, lima menit, tanpa simpan rahasia | Implementasi + fake tests; schema/TTY CLI nyata masih perlu uji pemilik |
| L7 | Konektor Slack/Composio tanpa ketergantungan UI mesin, agent Gemini/agy/GLM dengan isolasi tool terbukti | Belum; perlukan kontrak resmi atau jalur konektor non-Orca, bukan menulis internal mesin |

**Terima bila:** tes core/daemon/MCP/web dan build/typecheck hijau, fake executable saja, nama mesin hanya di Ruang
mesin/diagnosis teknis, aksi tulis diblokir normal/dry termasuk approval:none, tidak ada token atau perubahan akun/bot
nyata, dan batas runtime nyata dinyatakan jujur. Pemilik tidak diarahkan membuka Orca untuk memakai Claudia.

## Fase S — Pengerasan pagar keamanan

Temuan: [13-analisa-kekurangan.md](13-analisa-kekurangan.md) bagian I. Keputusan dan sisa risiko: ADR-15. Daftar uji nyata:
[08-pengujian.md](08-pengujian.md), bagian "Pagar keamanan (Fase S)".

| Tiket | Hasil | Status |
| --- | --- | --- |
| S1 | I1–I4: penjaga persona dari commit tepercaya (`persona/guard.ts`), aturan tolak tulis/baca di semua fase dan sesi wawancara, blokir folder kerja, daftar putih tool browser + tes golongan tool, `private_data` per misi, `--allowed-origins`. I6: `claudia backup --sandi` / `--ke` / `restore --sandi`, izin folder. Doctor `pagar-*` dan `izin-berkas` | Selesai dengan claude palsu |
| S2 | I5: layar privasi satu sumber (gerbang web sekali-tampil, Pengaturan → Keamanan, asisten penyiapan Mac), tanda Arsip "Jangan kirim ke AI", README Keamanan, ADR-15 | Selesai |
| S3 | Uji semua pagar dengan Claude Code asli dan Playwright MCP nyata di Mac mini | Belum; wajib pemilik |
| S4 | Keputusan pemilik "izinkan, tapi tanya dulu": obrolan tanpa misi pada persona yang punya stasiun sensitif mematikan `WebFetch`/`WebSearch` di fase `normal`/`dry` (`computeToolPolicy` `chatWebGated`, `isChatWebGated`); agent meminta Keputusan "Cari di web" dan hanya fase `approved` yang membukanya. Sisa risiko 4 di ADR-15 tertutup | Selesai dengan claude palsu |
| S5 | Tanda "data pribadi" per misi di layar; cadangan harian terkunci; sesi WhatsApp di Keychain | Belum |

**Terima bila:** tes core/daemon/web dan build/typecheck hijau dengan claude palsu, tidak ada klaim "semua data tetap di Mac"
di layar maupun dokumen, dan setiap pagar menyebut lapis mana yang menegakkannya serta apa yang belum terbukti.

## Fase T — Kotak masuk pelanggan dan data marketplace

Menutup jalur masuk E7/M1/M2 di [analisis kekurangan](13-analisa-kekurangan.md); batas kepercayaan di ADR-17.

| Tiket | Hasil | Status |
| --- | --- | --- |
| T1 | Add-on `kotak-masuk`, nonaktif bawaan, dipilih per persona; migrasi tambahan untuk sambungan, percakapan, pesan, draf, kaitan run, dan pesanan; tujuan asli di `secrets()` | Selesai dengan data sintetis |
| T2 | Run pelanggan dibatasi ke rujukan dan draf; pagar JSON teks tidak tepercaya; draf → Keputusan → `customer_reply` approved-only, induk/tujuan/teks/masa berlaku cocok, sekali pakai, uncertain tanpa retry | Selesai dengan Claude palsu dan kirim tiruan |
| T3 | WhatsApp Business Cloud API resmi: handshake, HMAC byte asli, timestamp, deduplikasi ID, batas pesan, kirim Graph API dengan fetch suntikan; adapter uji lokal | Selesai di kode; nomor uji Meta menunggu pemilik |
| T4 | Impor CSV/XLSX dari empat marketplace di Arsip, pemetaan kolom terpisah, tabel orders, `orders_query` menurut hari/produk/status; read-excel-file 9.3.26 | Selesai dengan empat fixture sintetis dan XLSX buatan |
| T5 | Kotak masuk per persona, pesan/draf, edit di Keputusan, wizard Pengaturan; tes core/daemon/web, bukti Chrome desktop/HP di `docs/bukti/T-*`, checklist nyata | Selesai dengan data sintetis; checklist Meta belum dijalankan |
| T6 | Ganti pembaca XLSX ke read-excel-file 9.3.26, rapikan berkas Fase T, bersihkan kunci sambungan dan tujuan pelanggan saat persona dihapus atau copot bersih | Selesai; kegagalan gerbang paralel dan pengulangan tercatat di `docs/bukti/T-validasi.md` |

**Di luar fase ini:** balasan otomatis untuk pertanyaan yang sudah disetujui, API marketplace langsung, konektor Telegram
pelanggan (bot terpisah), lampiran/media pelanggan, dan template WhatsApp di luar jendela layanan 24 jam.

## Fase R — Membaca di stasiun sensitif tanpa melepas pagar

Temuan: [13-analisa-kekurangan.md](13-analisa-kekurangan.md) baris C3. Keputusan, pengurang risiko, dan sisa risiko: ADR-16.
Daftar uji situs nyata: [08-pengujian.md](08-pengujian.md), bagian "Membaca di stasiun sensitif (Fase R)".

| Tiket | Hasil | Status |
| --- | --- | --- |
| R1 | Peta halaman: `pages: [{name, url}]` per stasiun, host wajib di dalam stasiun (Zod + `validateReferences`), tool MCP `station_pages`, daftar di `CLAUDE.md` persona, wawancara mencatat alamat yang disebut pemilik, Planet → Stasiun "Halaman yang sering dibuka" (tempel alamat, hapus) | Selesai dengan claude palsu |
| R2 | Jelajah sekali izin: `browse_clicks` per misi, satu Keputusan di awal run sebelum Claude dipanggil, run lanjutan fase `normal` dengan `BROWSER_BROWSE_TOOLS` saja di stasiun yang disetujui, tidak diulang otomatis, batas waktu 2 jam, web dimatikan, jejak `browse.click`; Planet → Misi "Izinkan klik untuk membuka menu (tanpa mengisi form)" | Selesai dengan claude palsu |
| R3 | Penjelasan untuk pemilik: Pengaturan → Keamanan "Membaca di stasiun sensitif" dan doctor `stasiun-baca` (satu sumber `STATION_READING`), ADR-16, daftar uji situs nyata | Selesai; uji situs nyata wajib pemilik |
| R4 | Tinjauan koordinator: `browser_press_key` dikeluarkan dari `BROWSER_BROWSE_TOOLS` (tool itu bisa mengetik huruf dan mengirim form dengan Enter, dan argumennya tidak bisa disaring daftar tool); pengawas penghenti ketikan dan `BROWSE_NAV_KEYS` dihapus, jejak `browse.click` dipertahankan | Selesai dengan claude palsu |
| R5 | Uji di SIAKAD/Seller Center pemilik dengan Claude asli; hook `PreToolUse` yang menyaring argumen sebelum tool dijalankan, sebagai syarat bila tombol berpindah mau dibuka lagi; tampilkan jejak klik di laporan misi | Belum |

**Terima bila:** tes core/daemon/web dan build/typecheck hijau dengan claude palsu; pagar Fase S (aturan tolak berkas,
`--allowed-origins`, data pribadi, web obrolan S4) sama di setiap mode; kebijakan jelajah berbeda dari fase `normal` persis
dua tool (klik dan pilih); dan dokumen menyebut terus terang bahwa satu klik tetap bisa memicu aksi di situs.

## Fase Q — Nilai pertama dalam 10 menit

Temuan: [13-analisa-kekurangan.md](13-analisa-kekurangan.md) A4, C2, C4, C5, F1 dan bagian 3 nomor 2. Keputusan: ADR-18.
Bukti: [bukti/q-nilai-pertama.md](bukti/q-nilai-pertama.md).

| Tiket | Hasil | Status |
| --- | --- | --- |
| Q1 | F1 + C5: Arsip membaca `.xlsx` per lembar (`read-excel-file`, lewat proses anak supaya `extractText` tetap sinkron); `table/index.ts` (CSV `;`/`,`, angka format Indonesia, kueri pasti, ringkasan otomatis, penulis .xlsx); tool MCP `table_read`, `table_query`, `table_write` lewat `/internal/table/*` dengan pagar path; golongan tool `claudia` di `policy.ts` + tes | Selesai dengan claude palsu |
| Q2 | A4: misi yang butuh stasiun `unknown` ditahan dengan pesan sederhana; `checkSession` aktif → misi diantre lagi (`resumeBlockedRuns`); wizard punya langkah opsional "Login ke stasiun" sebelum Luncurkan; tab Misi menampilkan tombol "Login ke stasiun" untuk misi tertahan | Selesai dengan claude palsu; login sungguhan belum |
| Q3 | C2: misi bawaan role pack selalu mati di `mergeWithPack` sampai pemilik menyalakannya atau wawancara memilihnya | Selesai |
| Q4 | A4: langkah terakhir wizard "Coba dengan berkasmu" menggantikan uji kering; unggah Excel/CSV atau contoh per role pack (`role-packs/*/contoh/`); ringkasan pasti + `hasil/*-ringkasan.xlsx` seketika, lalu run sumber `file` memakai kontrak misi `first_mission` (wawancara) tanpa stasiun dan tanpa web; Claude palsu mengenali alurnya dan memakai tool tabel | Selesai dengan claude palsu |
| Q5 | C4: berkas hasil misi di tab Hasil planet (unduh lewat proxy) dan dikirim ke Telegram/WhatsApp pemilik bersama ringkasannya | Selesai dengan kanal palsu; Telegram/WhatsApp nyata belum |
| Q6 | Uji dengan Claude asli: misi pertama dosen dan penjual memakai `table_query`/`table_write` dengan benar, ringkasan ≤ 10 baris, dan waktu dari Luncurkan sampai hasil < 10 menit | Belum; wajib pemilik di Mac mini |

**Terima bila:** tes core/daemon/web, build, dan typecheck hijau dengan claude palsu; tidak ada login situs atau Claude asli
dalam tes; tool tulis tabel hanya bisa menulis di `hasil/`; teks layar utama Bahasa Indonesia tanpa istilah teknis dan tidak
mengklaim data tetap di Mac.

## Fase U — Putaran harian di HP

Temuan: [13-analisa-kekurangan.md](13-analisa-kekurangan.md) D2, D3, E2, E4, E5, H2, H3 dan bagian 3 nomor 3.
Bukti: [bukti/u-putaran-harian.md](bukti/u-putaran-harian.md).

| Tiket | Hasil | Status |
| --- | --- | --- |
| U1 | E5: satu sumber teks chat `core/pesan.ts` (glosarium: misi, Keputusan, energi, stasiun, Arsip, peran); perintah Indonesia `/misi`, `/jalankan`, `/keputusan`, `/setuju`, `/tolak`, `/peran`, `/hentikan`, `/bantuan` dengan alias lama (`/jobs`, `/run`, `/approve`, `/reject`, `/persona`, `/stop`, `/help`) yang tidak ditampilkan; menu Telegram berbahasa Indonesia; label misi «judul» (Peran) di notifikasi selesai/gagal; tes memindai semua teks `pesan.ts` dan balasan chat untuk "run #", "job", "approval", "persona" | Selesai dengan kanal tiruan |
| U2 | E4: kartu keputusan yang isinya tidak muat satu pesan tidak punya tombol/petunjuk Setujui, hanya ringkasan + "Lihat lengkap di Claudia" (`daily.webUrl`) atau "buka Claudia di Mac"; menyetujui dari chat selalu dua langkah lewat kode 6 angka sekali pakai (2 menit, terikat chat + nomor keputusan) yang diperiksa di `gateway/keputusan.ts`, juga untuk tombol yang dipalsukan dan jalur ketik WhatsApp (`setuju 12` → `ya <kode>`) | Selesai dengan kanal tiruan |
| U3 | D3: pengingat sekali `daily.reminderHours` (bawaan 3) jam sebelum keputusan hangus (kartu yang sama bertanda pengingat; izin berumur lebih pendek tidak diingatkan); kabar saat hangus dengan pilihan "Siapkan lagi" → `prepareAgain()` membuat run BARU fase normal dari misi asal (tanpa sesi, izin klik, atau induk; draf pelanggan ditolak) | Selesai dengan kanal tiruan |
| U4 | D2/H3: satu kabar "energi habis, dilanjutkan sekitar pukul X" per jendela cooldown (juga saat semua akun habis), satu kabar "energi pulih" saat misi pertama berhasil lagi; daemon yang mati > 10 menit mengirim "Claudia aktif lagi" berisi lama mati, jadwal yang dikerjakan/dilewati, dan misi terputus | Selesai dengan kanal tiruan |
| U5 | E2: foto Telegram (`message:photo`) dan gambar WhatsApp (maks 10 MB, JPG/PNG/WEBP/HEIC) disimpan di `<persona>/masuk/` (folder 0700, berkas 0600, tidak ikut git persona), lalu ditanya "Simpan ke Arsip atau kerjakan sekarang?"; kerjakan = misi obrolan dengan path foto untuk tool Read; simpan = Arsip 0600; pengaturan bisa langsung ke Arsip atau menolak foto | Selesai dengan kanal tiruan |
| U6 | H2 + Pengaturan: ringkasan pagi (bawaan mati, jam disetel, zona waktu pemilik, sampai 3 jam terlambat) berisi misi selesai, gagal, keputusan menunggu, energi; kartu "Putaran harian di HP" di Pengaturan → Kanal chat (pengingat, ringkasan pagi, foto, alamat Claudia dari HP) | Selesai; diperiksa di Chrome |
| U7 | Uji di HP sungguhan: Telegram dan WhatsApp asli, kartu panjang, dua kali tekan, pengingat, hangus + Siapkan lagi, foto, ringkasan pagi, kabar energi dan "aktif lagi" | Belum; wajib pemilik (checklist di `docs/08`) |

**Terima bila:** tes core/daemon/web hijau dengan claude palsu dan klien kanal tiruan (tidak pernah menghubungi
Telegram/WhatsApp asli); approval tetap ditegakkan lewat tool; run fase approved tidak pernah diulang (Siapkan lagi selalu
run baru fase normal); tidak ada rahasia di log; teks chat tanpa istilah teknis.

## Templat tiket baru

```
### <KODE> — <judul singkat>
- Konteks: <kenapa>
- Kerjakan: <poin>
- Jangan: <batas, invarian yang relevan dari CLAUDE.md>
- **Terima bila:** <kriteria yang bisa diuji>
```
