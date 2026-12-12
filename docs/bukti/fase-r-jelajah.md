# Fase R — membaca di stasiun sensitif tanpa melepas pagar

Batas pengujian: claude palsu dan fixture daftar tool Playwright MCP 0.0.87. Tidak ada Claude asli, tidak ada situs nyata,
dan tidak ada browser yang dikendalikan agent. Stasiun di data uji memakai alamat contoh (`*.example.ac.id`) yang tidak
pernah dibuka. Keputusan dan sisa risiko: ADR-16. Daftar uji situs nyata untuk pemilik: `docs/08-pengujian.md`, bagian
"Membaca di stasiun sensitif (Fase R)".

## Yang dibuktikan tes otomatis

| Hal | Tes |
| --- | --- |
| Kebijakan tool per mode (normal / jelajah disetujui / approved) × stasiun sensitif dan tidak | `packages/core/test/browse.test.ts`, "kebijakan tool per mode" |
| Jelajah berbeda dari fase normal persis dua tool (klik dan pilih); tombol keyboard tetap tertutup; pagar berkas, pola approval, konektor, web tetap tertutup | sama, "izin jelajah tidak membuka gerbang lain" |
| Golongan tool tetap lengkap terhadap fixture; izin jelajah bukan golongan keempat | `packages/core/test/security.test.ts` (I4), `browse.test.ts` |
| Alamat peta halaman di luar stasiun ditolak (Zod dan `validateReferences`); peta tidak melebarkan `--allowed-origins` | `browse.test.ts`, "peta halaman: validasi alamat" |
| Misi ber-`browse_clicks` → satu Keputusan sebelum Claude dipanggil → run lanjutan dengan klik saja | `browse.test.ts`, "jelajah sekali izin: alur run" |
| Ditolak, kedaluwarsa (2 jam), izin terlalu lama, opsi dicabut, tidak diulang otomatis | sama |
| Aksi kirim data tetap lewat approval biasa dan fase `approved` | sama, "aksi yang mengirim data…" |
| Jejak `browse.click` berisi alamat sebelum dan sesudah | sama, dan "jejak jelajah" |
| Rute API, tool `station_pages`, penjelasan satu sumber | `apps/daemon/test/stations.test.ts` |
| Pembantu layar | `apps/web/game/planet/helpers.test.ts`, `apps/web/game/settings/helpers.test.ts` |

Tes ini membuktikan Claudia **mengirim** daftar tool yang benar ke Claude Code. Tes ini tidak membuktikan Claude Code
menegakkannya, dan tidak membuktikan SIAKAD atau Seller Center pemilik bisa dibaca dengan cara ini.

## Cek layar di browser

Mode dev, `CLAUDIA_HOME` sementara, daemon di port 4838 dan web di 4837, Chrome headless lewat `playwright-core`.
Data uji: persona Dosen dengan dua stasiun sensitif (SIAKAD, E-learning) dan satu misi jelajah yang dibiarkan menunggu izin.

| Berkas | Isi |
| --- | --- |
| `r1-stasiun-alamat-ditolak.png` | Planet → Stasiun: alamat situs lain ditolak dengan kalimat "di luar situs stasiun ini" |
| `r1-stasiun-halaman.png` | "Halaman yang sering dibuka": alamat ditempel, nama terisi otomatis, tombol Hapus |
| `r1-stasiun-halaman-hp.png` | Layar yang sama pada lebar 390 px |
| `r2-misi-pilih-stasiun.png` | Planet → Misi: misi tanpa stasiun, pemilik memilih stasiun saat menyalakan opsi |
| `r2-misi-izin-klik-konfirmasi.png` | Konfirmasi "Izinkan klik untuk membuka menu (tanpa mengisi form)" beserta peringatannya |
| `r2-misi-izin-klik.png` | Opsi menyala; keterangan bahwa Claudia tetap bertanya tiap misi jalan |
| `r2-misi-izin-klik-hp.png` | Layar yang sama pada lebar 390 px |
| `r2-keputusan-izin-klik.png` | Kartu Keputusan: misi, stasiun, yang terbuka, yang terkunci, batas 2 jam, peringatan |
| `r3-pengaturan-stasiun-baca.png` | Pengaturan → Keamanan → "Membaca di stasiun sensitif": dua pilihan, batasnya, keadaan tiap stasiun |

Yang diperiksa skrip: alamat luar ditolak (HTTP 400, pesan Indonesia tampil), alamat dalam stasiun tersimpan dan muncul
di daftar, opsi klik menyala setelah konfirmasi, kartu Keputusan memuat teks izin, kartu Keamanan memuat kedua pilihan,
dan pada lebar 390 px tidak ada gulir mendatar (luapan 0 px). Satu-satunya galat konsol adalah jawaban 400 dari
penolakan alamat yang memang diuji.

Yang tidak diperiksa di browser: menekan "Setujui" pada kartu (alurnya diuji di `browse.test.ts`), dan run jelajah
sungguhan.

## Gerbang (tanpa saringan, 12 Desember 2026)

Dijalankan berurutan lewat `rtk proxy npx -y pnpm@10.28.0 …`, tanpa proses lain milik pekerjaan ini yang berjalan.

| Gerbang | Hasil |
| --- | --- |
| `build:core` | keluar 0 |
| `typecheck` | keluar 0 |
| `--filter @claudia/web run test` | keluar 0; 27 berkas, 245 tes lulus |
| `--filter @claudia/web run build` | keluar 0 |
| `test` | keluar 0; core 18 berkas lulus dan 1 dilewati (271 tes lulus, 1 dilewati), daemon 19 berkas (122 tes lulus) |

Putaran pertama `test` gagal di tiga tes lama (`hooks.test.ts` satu tes, `install-uninstall.test.ts` dua tes) karena
batas waktu: saat itu server dev dan Chrome untuk cek layar berjalan bersamaan. Ketiganya lulus saat diulang sendiri
(18/18) dan pada putaran penuh di atas. Tidak ada tes lama yang diubah selain tambahan pemeriksaan di `security.test.ts`.

## R4 — tombol keyboard ditutup di mode jelajah (tinjauan koordinator)

`browser_press_key` dikeluarkan dari `BROWSER_BROWSE_TOOLS`; mode jelajah hanya membuka `browser_click` dan
`browser_select_option`. Pengawas penghenti ketikan dan `BROWSE_NAV_KEYS` dihapus; jejak `browse.click` tetap. Migrasi
Fase R dinomori 7 (versi 6 dipakai Fase T). Tangkapan layar di atas diambil ulang dengan teks kartu yang baru.

| Pemeriksaan | Hasil |
| --- | --- |
| `build:core`, `typecheck`, `--filter @claudia/web run test` (245 tes), `--filter @claudia/web run build` | keluar 0 |
| `packages/core`: `browse.test.ts` + `security.test.ts` | 63 dari 63 lulus |
| `test` penuh, dua putaran | **keluar 1 di keduanya** |

`test` penuh tidak pernah hijau pada putaran R4. Putaran pertama gagal di tiga tes (`memory.test.ts`, `hooks.test.ts`,
`install-uninstall.test.ts`), putaran kedua di satu tes (`install-uninstall.test.ts`, 270 dari 271 lulus). Semuanya batas
waktu: 30 detik per tes, atau 120 detik untuk `install.sh`. Saat itu beban mesin 13 sampai 25 karena pekerjaan lain
berjalan bersamaan. Ketiga berkas itu lulus saat dijalankan sendiri (33 dari 33). Karena core gagal lebih dulu, tes daemon
tidak ikut jalan di putaran itu; dijalankan terpisah hasilnya 121 dari 122, satu-satunya yang gagal adalah tes performa
`/api/galaxy` yang juga kena batas 30 detik. Tidak ada tes yang gagal karena isi perubahan ini, tetapi gerbang `test`
perlu diulang saat mesin sepi sebelum digabung.
