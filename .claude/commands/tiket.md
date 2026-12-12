---
description: Kerjakan satu tiket dari docs/07-roadmap-tiket.md (mis. /tiket B1)
argument-hint: <kode tiket>
---

Kerjakan tiket **$ARGUMENTS** dari `docs/07-roadmap-tiket.md`.

1. Baca `CLAUDE.md`, tiket $ARGUMENTS, dan dokumen yang dirujuknya (02-api, 03-desain-rasi, 05-galaksi-teknis, 06-mac-app sesuai kebutuhan).
2. Tulis rencana singkat: file yang diubah, tes yang ditambah, risiko terhadap invarian di CLAUDE.md. Tanyakan bila kriteria terima ambigu.
3. Kerjakan dalam langkah kecil. Setiap perilaku baru punya tes.
4. Jalankan `pnpm build:core && pnpm test` (dan `pnpm --filter @claudia/web run build` bila menyentuh web). Semua harus lulus.
5. Untuk perubahan UI: ambil screenshot desktop dan 390×844 (lihat docs/08-pengujian.md) dan periksa hasilnya.
6. Centang kriteria terima satu per satu dengan bukti (output tes, screenshot, curl).
7. Commit dengan pesan Bahasa Indonesia: "<KODE>: <ringkasan>".
8. Laporkan: apa yang selesai, apa yang tidak, dan tiket berikutnya yang disarankan.
