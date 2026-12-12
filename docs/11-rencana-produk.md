# 11 — Rencana produk: dari kode sampai siap dipasang

Satu daftar untuk semua yang harus selesai agar Claudia menjadi produk yang bisa dipasang orang awam. Status per 2026-12-12: semua fitur selesai; sisa hanya hal yang butuh pemilik (bagian akhir).
Tiket rinci ada di [07-roadmap-tiket.md](07-roadmap-tiket.md); keputusan di [09-keputusan.md](09-keputusan.md).

## Fitur

| Area | Isi | Status |
| --- | --- | --- |
| Fase B — API Rasi | Event bus, SSE `/api/events` + stream run, `/api/galaxy`, energi | Selesai |
| C1–C2 | Fondasi web (3D, token, font, Ruang mesin), store + SSE + kit UI | Selesai |
| C3–C4 | Layar judul, peta galaksi 3D, HUD, tampilan daftar | Selesai |
| C5 | Momen keputusan (approval) | Selesai |
| C6 | Planet: misi, kru, arsip, stasiun, aturan | Selesai |
| C7 | Pembuatan persona (interview bergaya game) | Selesai |
| C8 | Kru, Arsip (cari teks penuh), Log misi + penggeser waktu | Selesai |
| C9 | Versi HP + aksesibilitas (Lighthouse ≥ 90) | Selesai (aksesibilitas 100 di semua rute) |
| C10 | Suara (mati bawaan) | Selesai |
| C11 | **Pengaturan mudah** di Rasi untuk semua fitur (profil, energi, akun, kanal chat, pemicu, pembaruan, impor, tampilan, PIN) | Selesai |
| Desain | Design pass seluruh layar (web + app Mac) oleh Antigravity gemini-4-neon, material ala Apple, Ruang mesin bertema gelap | Selesai (kontras 33/33 ≥ 4.5:1) |
| Merek | Logo bintang + orbit, favicon, footer "Claudia by a.f.b.a" di semua layar, ikon app Mac | Selesai (ikon app di Fase D) |
| Fase E | Multi-akun Claude (pola Orca), pindah akun saat kuota habis | Selesai |
| Fase F | Bot: pemicu webhook (F1–F2); antena di peta (F3) | Selesai |
| Fase G | Pembaruan satu klik: cek harian, notifikasi, pasang aman + rollback; layar Rasi + menu app Mac | Selesai |
| Fase H | Impor persona dari Hermes, OpenClaw, subagent Claude Code | Selesai (diuji nyata: Hermes + 4 agent Claude) |
| Fase I | Sesi interaktif (Terminal/Orca), computer use untuk aplikasi desktop (hanya sesi interaktif, daftar aplikasi diizinkan), cek remote (Screen Sharing, Tailscale) | Selesai (uji computer use nyata di Mac mini) |
| Copot bersih | Manifest instalasi, `claudia uninstall --bersih`, mode coba `CLAUDIA_COBA=1` | Selesai (uji nyata di Mac menunggu pemilik) |
| Fase J | Input suara (whisper lokal, mic di chat interview; voice note WA/Telegram setelah setup) + interview tuntas bergaya chat Claude dengan arah peran (marketplace, CS, …) | Dikerjakan |
| Fase K | Ingatan & konteks terhubung: ingatan pemilik + persona + jejak misi, claude-mem, kendali lihat/ubah/lupakan | Dikerjakan |
| Analisa | Analisa kekurangan oleh Claude Fable (`docs/13`) | Selesai — kesimpulan: belum siap untuk orang awam; P0 ditindaklanjuti |
| Fase S | Pengerasan pagar keamanan dari analisa (I1 agent bisa menulis kebijakannya sendiri, I2–I6) | Dikerjakan |
| Fase L | Claudia memakai Orca: delegasi tugas ke agent lain (Codex/Gemini/GLM), persona ↔ bot Orca, konektor Gmail/Slack dengan approval | Dikerjakan |
| Fase D | Claudia.app (SwiftPM): menu bar, notifikasi approval, setup assistant, jendela utama, launch agent | Selesai (Developer ID, notarisasi, Sparkle menunggu akun Apple) |

## Rilis

| Langkah | Isi | Status |
| --- | --- | --- |
| Installer Terminal | `install.sh` idempoten (Node via fnm, pnpm terkunci lewat corepack, layanan launchd) | Diperbaiki; diuji ulang di akhir |
| Installer `.dmg` | `Claudia.app` berisi runtime Node + app; tanpa Developer ID → ditandatangani ad-hoc (klik kanan → Buka) | Selesai: `apps/mac/build/release/Claudia.dmg` (99 MB, tanda tangan ad-hoc valid) |
| README | Cara pasang (dmg, Terminal, dan **prompt agent** siap tempel untuk Claude Code/Codex), cara update, cara impor persona | Selesai (alamat repo GitHub menunggu pemilik) |
| Uji di mesin ini | Impor persona Hermes + subagent Claude ke rumah uji; alur penuh dengan Claude palsu; `/cek` | Lulus (`docs/bukti/e2e-akhir.md`); 7 catatan QA dirapikan |

## Butuh tindakan pemilik

- Fase A di Mac mini sungguhan: bot Telegram, login Claude, scan QR WhatsApp, `tailscale funnel` untuk `/hooks/` (lihat `08-pengujian.md`).
- Akun Apple Developer (USD 99/tahun) bila ingin `.dmg` tanpa peringatan Gatekeeper; tanpa itu tetap bisa dipasang.
- ~~Repo git jarak jauh~~ — selesai: `github.com/adityafba/claudia` (privat), rilis `v0.1.0` dengan `Claudia.dmg`.
- Rotasi token lokal codex-multi-auth (sempat tercetak di output alat saat riset; hanya berlaku di 127.0.0.1).
