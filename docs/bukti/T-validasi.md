# Bukti Fase T — Kotak masuk pelanggan dan pesanan

Validasi lokal 12 Desember 2026 pada worktree `t-kotak-masuk`, setelah rebase ke `origin/main` (`db28430`).
Seluruh kredensial, nomor pelanggan, pertanyaan, dan ekspor dalam pengujian adalah data sintetis.
Tidak ada pengiriman ke Meta, Telegram, atau marketplace nyata.

## Gerbang

Gerbang akhir T6 menjalankan `rtk proxy bash scripts/gerbang.sh --tanpa-swift` sekali, sesuai arahan
koordinator. Skrip memakai pnpm 10.28.0, build core dahulu, kemudian seluruh suite core/daemon, typecheck,
tes web, dan build web secara paralel tanpa menyaring kasus tes. Log per langkah menyimpan keluaran utuh.

| Perintah | Hasil |
| --- | --- |
| `build:core` dalam skrip gerbang | Lulus: core, MCP, daemon, CLI (20 detik) |
| Suite core penuh dalam skrip gerbang | 260 lulus, 3 gagal, 1 integrasi suara dilewati; lihat pengulangan terpisah di bawah |
| Suite daemon penuh dalam skrip gerbang | 122 lulus, 2 gagal; lihat pengulangan terpisah di bawah |
| `typecheck` dalam skrip gerbang | Gagal TS6053: berkas `.next/types/cache-life.d.ts` hilang ketika build Next.js berjalan bersamaan |
| Tes web dalam skrip gerbang | Lulus: 244 tes Vitest dan 1 tes skrip Node (54 detik) |
| Build web dalam skrip gerbang | Lulus: build Next.js dan bundel standalone (84 detik) |
| `rtk proxy node scripts/uji-kotak-masuk.mjs` | Lulus: Chrome desktop/ponsel, edit → izin → kirim tiruan persis sekali, pengaturan sambungan, unggah CSV |

Skrip gerbang keluar 1 setelah 412 detik. Core gagal pada `hooks.test.ts`, `interview.test.ts` (batas 30 detik),
dan `install-uninstall.test.ts` (proses installer berstatus null setelah batas waktu). Daemon gagal pada
`accounts.test.ts` dan `galaxy.test.ts` (batas 30 detik). Tes fitur inbox, impor, dan pembersihan rahasia lulus
dalam suite penuh. Pembatas `maxWorkers` yang pernah ditambahkan telah dilepas sesuai review; konfigurasi
Vitest kini sama dengan main. Batas waktu dan assertion tidak diubah.

Pengulangan setiap berkas gagal dilakukan sendiri setelah skrip selesai, memakai
`rtk proxy npx -y pnpm@10.28.0 --filter <paket> exec vitest run test/<berkas>.test.ts`:

| Pengulangan | Hasil |
| --- | --- |
| Core `hooks` | Lulus 7 tes (11,92 detik) |
| Core `interview` | Lulus 20 tes (7,17 detik) |
| Core `install-uninstall` | Lulus 11 tes (63,07 detik), termasuk Keychain inbox dan tujuan pelanggan |
| Daemon `accounts` | Lulus 4 tes (4,22 detik) |
| Daemon `galaxy` | Lulus 6 tes (24,08 detik); median build 6,65 ms, HTTP 7,53 ms, JSON 13.612 byte |

`rtk proxy npx -y pnpm@10.28.0 typecheck` diulang setelah build web selesai dan lulus untuk seluruh
workspace. Seluruh berkas yang gagal pada gerbang paralel lulus saat diulang terpisah; gerbang paralel
tetap dicatat gagal, bukan dinyatakan lulus berdasarkan pengulangan.

Tes fitur mencakup HMAC byte asli, tanda tangan salah, timestamp/replay/deduplikasi, pagar teks pelanggan,
pembatasan tool semua fase, induk/persona/preview/masa berlaku approval, sekali kirim dan uncertain tanpa retry,
migrasi lama tetap identik, empat ekspor marketplace sintetis, Excel bernilai/rumus, rute serta isolasi persona,
dan mematikan sambungan tanpa mematikan pembacaan pesanan impor.

## Bukti Chrome

- [Kotak masuk desktop](T-kotak-masuk-desktop.png)
- [Kotak masuk ponsel](T-kotak-masuk-mobile.png)
- [Draf pada viewport ponsel](T-kotak-masuk-mobile-draf.png)
- [Keputusan setelah draf disunting pemilik](T-keputusan-draf.png)
- [Pengaturan sambungan pelanggan](T-pengaturan-pelanggan.png)
- [Impor pesanan desktop](T-impor-pesanan.png)
- [Impor pesanan ponsel](T-impor-pesanan-mobile.png)

Skrip menggunakan home sementara, listener 127.0.0.1, adapter kirim tiruan, dan memblokir permintaan browser
ke internet; home dan proses uji dibersihkan setelah selesai. Tampilan ponsel diperiksa tanpa luapan horizontal.

## Integrasi dan pekerjaan pemilik

Parser berada terpisah di `packages/core/src/orders/import.ts`, memakai read-excel-file 9.3.26 agar dapat dibagi dengan
Fase Q. Dependency ditambahkan di core dan lockfile dibuat oleh pnpm 10.28.0. Tabel baru ditambahkan melalui
migrasi 6; migrasi 1–5 tidak diubah. Rebase ke `origin/main` (`db28430`) dijalankan sebelum commit T6.

Pemilik masih perlu menjalankan [checklist nomor uji Meta](../08-pengujian.md), termasuk Funnel yang membuka
hanya path webhook, Keychain macOS, Claude Code asli, notifikasi kanal pemilik, jendela 24 jam, dan hasil kirim
Graph API nyata. Bot Telegram pelanggan, balasan otomatis untuk pertanyaan yang sudah disetujui, API marketplace
langsung, media, serta template WhatsApp berada di luar fase ini.

## T6 — Tindak lanjut review koordinator

- ExcelJS dilepas seluruhnya. Dependency pembaca dipin ke `read-excel-file` **9.3.26**; tidak ada dependency penulis
  XLSX karena fitur hanya mengimpor. Lockfile diperbarui menggunakan pnpm 10.28.0. Parser tetap terpisah dan
  formula tetap ditolak sebelum pembacaan cache, dengan fixture OOXML sintetis untuk nilai tanggal serta formula.
- `rtk proxy npx -y pnpm@10.28.0 audit --prod` menyisakan 5 advisory bawaan: 4 PostCSS pada jalur
  `apps__web>next>postcss` dan 1 Zod pada `apps__daemon>zod` (3 high, 2 moderate; exit 1). Tidak ada temuan pada
  jalur `packages__core`, dan dependency unzipper/archiver/glob/uuid dari ExcelJS telah hilang.
- Berkas baru Fase T dirapikan dengan spasi dan pernyataan terpisah, termasuk rute, parser, MCP, UI, skrip dan tes.
  Perubahan format tidak mengubah alur pengguna.
- Repo belum memiliki perintah/endpoint khusus hapus persona. Ketika folder persona dihapus, startup atau
  `/api/resync` kini menonaktifkan sambungannya dan membersihkan verifyToken, appSecret, token, salt, serta setiap
  `customer.<hash>` di `secrets()`. Baris identitas dipertahankan sebagai daftar untuk mengulang pembersihan bila
  Keychain gagal; rahasia persona lain tidak disentuh. YAML rusak pada folder yang masih ada tidak dianggap dihapus.
- Tujuan pelanggan baru disimpan setelah transaksi database berhasil, sehingga rollback tidak meninggalkan akun
  Keychain tanpa catatan. Sambungan baru dicatat dalam keadaan nonaktif sebelum kunci konfigurasi disimpan,
  sehingga kegagalan konfigurasi juga tidak meninggalkan kunci tanpa catatan. Tes membuktikan kegagalan konfigurasi,
  rollback, pembersihan persona, isolasi persona lain, dan ulang setelah
  kegagalan penyimpanan. Tes CLI uninstall memakai entri inbox pada Keychain tiruan, termasuk tujuan pelanggan.
- Copot bersih menghapus layanan `dev.claudia` sampai kosong, tanpa batas 1.000 item, dan melaporkan kegagalan akses
  Keychain sebagai sisa. Pilihan pemilik untuk melewati kelompok rahasia tetap dihormati.

Pada percobaan awal T6, seluruh 262 assertion core lulus tetapi Vitest gagal pada transport RPC
`onTaskUpdate`, sehingga daemon belum dijalankan. Pengulangan gerbang lama dihentikan setelah koordinator
meminta pemakaian skrip main. Tes terarah terakhir inbox/impor/pembersihan lulus 20 tes, termasuk tambahan
tes kegagalan konfigurasi; hasil gerbang akhir dan pengulangan tercatat di atas.
