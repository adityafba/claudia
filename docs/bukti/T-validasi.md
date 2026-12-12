# Bukti Fase T — Kotak masuk pelanggan dan pesanan

Validasi lokal 12 Desember 2026 pada worktree `t-kotak-masuk`, berbasis `main`.
Seluruh kredensial, nomor pelanggan, pertanyaan, dan ekspor dalam pengujian adalah data sintetis.
Tidak ada pengiriman ke Meta, Telegram, atau marketplace nyata.

## Gerbang

Semua perintah memakai keluaran utuh (`rtk proxy`) dan pnpm 10.28.0.

| Perintah | Hasil |
| --- | --- |
| `rtk proxy npx -y pnpm@10.28.0 build:core` | Lulus: core, MCP, daemon, CLI |
| `rtk proxy npx -y pnpm@10.28.0 test` | Lulus: core 260 tes + 1 integrasi suara dilewati; daemon 124 tes |
| `rtk proxy npx -y pnpm@10.28.0 typecheck` | Lulus untuk seluruh workspace |
| `rtk proxy npx -y pnpm@10.28.0 --filter @claudia/web run test` | Lulus: 244 tes Vitest dan 1 tes skrip Node |
| `rtk proxy npx -y pnpm@10.28.0 --filter @claudia/web run build` | Lulus: build Next.js dan bundel standalone |
| `rtk proxy node scripts/uji-kotak-masuk.mjs` | Lulus: Chrome desktop/ponsel, edit → izin → kirim tiruan persis sekali, pengaturan sambungan, unggah CSV |

Pengulangan awal gerbang utuh menemukan timeout pada fixture git/installer lama saat beberapa worktree
menguji bersamaan. Fork core dibatasi dua dan daemon satu; jumlah tes, timeout, dan assertion tidak dilonggarkan.
Pada percobaan dua worker daemon, tes galaxy sempat timeout 30 detik saat menyiapkan tujuh persona,
meskipun median `buildGalaxy` 5,79 ms, HTTP 5,84 ms, dan respons 13.612 byte memenuhi batasnya.
Gerbang utuh terakhir lulus: core 267,00 detik, daemon 63,88 detik; tes galaxy selesai dalam 9,16 detik
dengan median `buildGalaxy` 7,39 ms, HTTP 7,50 ms, dan respons 13.612 byte.

Tes fitur mencakup HMAC byte asli, tanda tangan salah, timestamp/replay/deduplikasi, pagar teks pelanggan,
pembatasan tool semua fase, induk/persona/preview/masa berlaku approval, sekali kirim dan uncertain tanpa retry,
migrasi lama tetap identik, empat ekspor marketplace sintetis, Excel bernilai/rumus, rute serta isolasi persona,
dan mematikan sambungan tanpa mematikan pembacaan pesanan impor.

## Bukti Chrome

- [Kotak masuk desktop](T-kotak-masuk-desktop.png)
- [Kotak masuk ponsel](T-kotak-masuk-mobile.png)
- [Keputusan setelah draf disunting pemilik](T-keputusan-draf.png)
- [Pengaturan sambungan pelanggan](T-pengaturan-pelanggan.png)
- [Impor pesanan desktop](T-impor-pesanan.png)
- [Impor pesanan ponsel](T-impor-pesanan-mobile.png)

Skrip menggunakan home sementara, listener 127.0.0.1, adapter kirim tiruan, dan memblokir permintaan browser
ke internet; home dan proses uji dibersihkan setelah selesai. Tampilan ponsel diperiksa tanpa luapan horizontal.

## Integrasi dan pekerjaan pemilik

Parser berada terpisah di `packages/core/src/orders/import.ts`, memakai ExcelJS 4.4.0 agar dapat dibagi dengan
Fase Q. Dependency ditambahkan di core dan lockfile dibuat oleh pnpm 10.28.0. Tabel baru ditambahkan melalui
migrasi 6; migrasi 1–5 tidak diubah. `git rebase main` dijalankan sebelum commit validasi terakhir.

Pemilik masih perlu menjalankan [checklist nomor uji Meta](../08-pengujian.md), termasuk Funnel yang membuka
hanya path webhook, Keychain macOS, Claude Code asli, notifikasi kanal pemilik, jendela 24 jam, dan hasil kirim
Graph API nyata. Bot Telegram pelanggan, balasan otomatis untuk pertanyaan yang sudah disetujui, API marketplace
langsung, media, serta template WhatsApp berada di luar fase ini.
