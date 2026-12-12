# Dokumen teknis Claudia

| # | Dokumen | Untuk apa |
| --- | --- | --- |
| 01 | [Arsitektur](01-arsitektur.md) | Komponen, alur run, approval, struktur data di disk |
| 02 | [Kontrak API](02-api.md) | Semua endpoint daemon + endpoint baru untuk Rasi |
| 03 | [Desain Rasi](03-desain-rasi.md) | Konsep pengalaman bergaya game: layar, HUD, alur, glosarium teks |
| 04 | [Design tokens](04-design-tokens.md) + [`design-tokens.json`](design-tokens.json) | Warna, tipografi, jarak, gerak |
| 05 | [Teknis galaksi](05-galaksi-teknis.md) | Adegan three.js: pemetaan data → visual, performa, aksesibilitas |
| 06 | [Aplikasi Mac](06-mac-app.md) | Claudia.app (SwiftUI): pembuka, menu bar, notifikasi, distribusi |
| 07 | [Roadmap & tiket](07-roadmap-tiket.md) | Pekerjaan berurutan dengan kriteria terima, siap diberikan ke Claude Code |
| 08 | [Pengujian](08-pengujian.md) | Strategi uji, claude palsu, screenshot UI, checklist Mac mini |
| 09 | [Keputusan arsitektur](09-keputusan.md) | ADR: kenapa begini, bukan begitu |
| 10 | [Multi-akun Claude](10-akun-claude.md) | Riset cara Orca mengelola login agent + desain akun Claude ganda untuk Claudia |
| 11 | [Rencana produk](11-rencana-produk.md) | Daftar induk semua fitur dan langkah rilis sampai siap dipasang |
| 12 | [Sesi interaktif](12-sesi-interaktif.md) | Fakta computer use, akun Terminal/Orca, aplikasi yang diizinkan dan akses jauh |

PRD lengkap ada di Claude Docs ("PRD Claudia — framework otomasi kerja berbasis Claude Code").

## Urutan kerja yang disarankan

1. Jalankan `pnpm install && pnpm build && pnpm test` — semua tes harus lulus.
2. Kerjakan **Fase A** di roadmap (verifikasi di Mac mini) sebelum menambah fitur.
3. Lanjut **Fase B** (API untuk Rasi), lalu **Fase C** (UI Rasi), lalu **Fase D** (Claudia.app).

## Cara memberi tiket ke Claude Code

Di folder repo jalankan `claude`, lalu:

```
/tiket B1
```

Perintah itu (lihat `.claude/commands/tiket.md`) membaca tiket, merencanakan, mengerjakan, menguji, dan melaporkan.
