# 04 — Design tokens

Sumber tunggal: [`design-tokens.json`](design-tokens.json). Web UI mengubahnya menjadi CSS custom properties
(`--c-space-0`, `--c-gold-500`, …) di `apps/web/styles/tokens.css` lewat skrip build kecil (tiket C1), dan adegan three.js
membacanya langsung sebagai JSON.

## Aturan pemakaian warna

| Warna | Arti | Dipakai untuk |
| --- | --- | --- |
| `space.*` | Latar | Langit, panel gelap |
| `gold.*` | **Butuh perhatianmu** | Approval, menu "Keputusan menunggu", energi kritis. Satu-satunya warna yang berdenyut |
| `teal.*` | Claudia sedang bekerja | Komet, fokus keyboard, tombol utama |
| `status.ok/warn/bad` | Hasil | Kilatan selesai, debu gagal, badge di log |
| `class.*` | Identitas persona | Warna planet dan aksen panel persona |
| `star` | Pemilik | Bintang pusat saja |

- Jangan memakai emas untuk dekorasi. Bila semua berkilau, tidak ada yang penting.
- Teks selalu `text.primary` atau `text.secondary` di atas panel; label kecil di atas langit memakai bayangan teks
  `0 0 8px space.0` agar terbaca.

## Tipografi

- Judul (layar judul, nama planet): `font.display`, huruf kapital, `letterSpacing.title`.
- Isi dan kartu keputusan: `font.body`, minimal 16 px di desktop dan HP.
- Angka, jadwal, log: `font.mono`.
- Fonts di-self-host (`next/font/local`) — Mac mini bisa offline; jangan memuat dari CDN saat runtime.

## Panel

Kaca gelap: `panel.background` + `backdrop-filter: blur(18px)` + `panel.border` 1 px + `radius.lg`.
Fallback tanpa blur (Firefox lama / mode hemat): `space.2` solid.

## Gerak

| Token | Pakai untuk |
| --- | --- |
| `fast` 160 ms | Hover, fokus |
| `base` 280 ms | Panel masuk/keluar |
| `slow` 600 ms | Zoom ke planet |
| `cinematic` 1400 ms | Layar judul, kelahiran planet |
| `approvalPulseMs` | Denyut cahaya emas |
| `transmissionLifeMs` | Lama transmisi tampil |

Semua durasi menjadi 0 (atau pudar 120 ms) saat "Kurangi gerakan" aktif.
