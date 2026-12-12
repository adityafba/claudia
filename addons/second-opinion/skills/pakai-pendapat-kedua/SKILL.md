---
name: pakai-pendapat-kedua
description: Gunakan sebelum meminta approval untuk keputusan penting (uang, nilai, publikasi, pesan massal) agar pemilik melihat penilaian model AI lain.
---

# Pakai pendapat kedua

Sebelum memanggil `mcp__claudia__request_approval` untuk keputusan penting:

1. Panggil `mcp__addon-second-opinion__ask_second_opinion` dengan keputusan dan konteks datanya.
2. Masukkan hasilnya ke ringkasan approval dengan format:
   `Pendapat kedua: <VERDICT> — <alasan utama>`
3. Jika pendapat kedua TIDAK SETUJU, sebutkan risikonya secara jelas di ringkasan. Jangan mengubah keputusan sendiri; pemilik yang memutuskan.
4. Jika add-on gagal, tetap lanjutkan approval dan tulis "Pendapat kedua tidak tersedia".
