# 11 — Rencana produk: dari kode sampai siap dipasang

Satu daftar untuk semua yang harus selesai agar Claudia menjadi produk yang bisa dipasang orang awam. Status per 2026-12-12:
sebagian besar fitur sudah ditulis dan lulus tes otomatis, tetapi **belum ada satu pun yang diuji di Mac mini dengan Claude asli**,
dan beberapa masih dikerjakan. Claudia belum siap untuk orang awam ([13](13-analisa-kekurangan.md)).

Arti status: **Selesai** = ada di kode dan diuji (tidak bergantung pada Mac mini atau Claude asli). **Belum diuji nyata** = ada
di kode dan lulus tes dengan tiruan, tetapi perlu Mac mini, Claude asli, atau layanan asli. **Dikerjakan**, **Belum**.
Tiket rinci ada di [07-roadmap-tiket.md](07-roadmap-tiket.md); keputusan di [09-keputusan.md](09-keputusan.md).

## Fitur

| Area | Isi | Status |
| --- | --- | --- |
| Fase B — API Rasi | Event bus, SSE `/api/events` + stream run, `/api/galaxy`, energi | Selesai |
| C1–C2 | Fondasi web (3D, token, font, Ruang mesin), store + SSE + kit UI | Selesai |
| C3–C4 | Layar judul, peta galaksi 3D, HUD, tampilan daftar | Selesai |
| C5 | Momen keputusan (approval) | Selesai |
| C6 | Planet: misi, kru, arsip, stasiun, aturan | Selesai |
| C7 | Pembuatan persona (interview bergaya game) | Belum diuji nyata (mutu wawancara dengan Claude asli belum pernah dicoba) |
| C8 | Kru, Arsip (cari teks penuh), Log misi + penggeser waktu | Selesai |
| C9 | Versi HP + aksesibilitas (Lighthouse ≥ 90) | Selesai (aksesibilitas 100 di semua rute; belum diuji pembaca layar oleh manusia atau di HP asli) |
| C10 | Suara (mati bawaan) | Selesai |
| C11 | **Pengaturan mudah** di Rasi untuk semua fitur (profil, energi, akun, kanal chat, pemicu, pembaruan, impor, tampilan, PIN) | Selesai; penyambungan WhatsApp belum diuji dengan HP asli |
| Desain | Design pass seluruh layar (web + app Mac) oleh Antigravity gemini-4-neon, material ala Apple, Ruang mesin bertema gelap | Selesai (angka kontras 33/33 ≥ 4.5:1 dicatat saat pengerjaan; buktinya tidak disimpan di repo) |
| Merek | Logo bintang + orbit, favicon, footer "Claudia by a.f.b.a" di semua layar, ikon app Mac | Selesai |
| Fase E | Multi-akun Claude (pola Orca), pindah akun saat kuota habis | Belum diuji nyata (hanya claude palsu) |
| Fase F | Bot: pemicu webhook (F1–F2); antena di peta (F3) | Belum diuji nyata (kiriman dari internet lewat `tailscale funnel`) |
| Fase G | Pembaruan satu klik: cek harian, notifikasi, pasang aman + rollback; layar Rasi + menu app Mac | Belum diuji nyata (diuji dengan remote git lokal; launchd dan remote asli belum) |
| Fase H | Impor persona dari Hermes, OpenClaw, subagent Claude Code | Selesai (diuji nyata: Hermes + 4 agent Claude) |
| Fase I | Sesi interaktif (Terminal/Orca), computer use untuk aplikasi desktop (hanya sesi interaktif, daftar aplikasi diizinkan), cek remote (Screen Sharing, Tailscale) | Belum diuji nyata (computer use, Terminal/Orca, Screen Sharing) |
| Copot bersih | Manifest instalasi, `claudia uninstall --bersih`, mode coba `CLAUDIA_COBA=1` | Belum diuji nyata (diuji dengan stub) |
| Fase J | Input suara (whisper lokal, mic di chat interview; voice note WA/Telegram setelah setup) + interview tuntas bergaya chat Claude dengan arah peran (marketplace, CS, …) | Belum diuji nyata (whisper asli dicoba sekali; voice note kanal, izin mikrofon aplikasi Mac, dan wawancara dengan Claude asli belum: `scripts/uji-wawancara.mjs`) |
| Fase K | Ingatan & konteks terhubung: ingatan pemilik + persona + jejak misi, claude-mem, kendali lihat/ubah/lupakan | Belum diuji nyata (claude palsu) |
| Analisa | Analisa kekurangan oleh Claude Fable (`docs/13`) | Selesai — kesimpulan: belum siap untuk orang awam. P0 baru sebagian: B1, B2, C1 lewat J2; I1 dikerjakan (Fase S); perlengkapan pemasangan lewat Fase P; QR WhatsApp lewat A6; nilai pertama <10 menit, C3, E7 belum |
| Fase S | Pengerasan pagar keamanan dari analisa (I1 agent bisa menulis kebijakannya sendiri, I2–I6) | Belum diuji nyata (claude palsu): I1–I6 dikerjakan, ADR-15; uji Claude asli di `docs/08`, bagian "Pagar keamanan (Fase S)"; S4 (web di obrolan persona bersitus sensitif lewat Keputusan) selesai |
| Fase Q | Nilai pertama dalam 10 menit: akhir wizard "Coba dengan berkasmu" (Excel/CSV atau contoh → ringkasan pasti + berkas hasil + misi pertama tanpa login situs), baca Excel di Arsip, tool tabel `table_*`, stasiun belum login ditahan + langkah "Login ke stasiun", misi bawaan mati, hasil misi di tab Hasil dan Telegram/WhatsApp | Belum diuji nyata (claude palsu, kanal palsu): bukti `docs/bukti/q-nilai-pertama.md`; Q6 uji Claude asli belum |
| Fase U | Putaran harian di HP: bahasa awam di chat (E5), kartu keputusan aman + setujui dua langkah (E4), pengingat dan "Siapkan lagi" (D3), kabar energi habis/pulih dan "Claudia aktif lagi" (D2, H3), foto (E2), ringkasan pagi (H2), Pengaturan → Kanal chat | Belum diuji nyata (claude palsu, kanal tiruan): bukti `docs/bukti/u-putaran-harian.md`; U7 uji HP asli belum |
| Fase P | Perlengkapan satu daftar (`prereqs.ts`): Claude Code, login, plugin, Chrome, poppler, whisper + ffmpeg + model suara, Playwright, Codex/Gemini opsional; dipakai `install.sh`, asisten penyiapan Mac, CLI, Pengaturan, doctor; dicatat di manifest copot-pasang | Belum diuji nyata (stub): bukti `docs/bukti/fase-p-perlengkapan.md`; pasang, login, dan unduh model belum dicoba di Mac bersih |
| Fase R | Membaca di stasiun sensitif tanpa melepas pagar: peta halaman per stasiun (`station_pages`) dan jelajah sekali izin per misi (hanya `browser_click` + `browser_select_option`; ketik/isi form/unggah tetap terkunci), ADR-16 | Belum diuji nyata (claude palsu): uji SIAKAD/Seller Center dengan Claude asli di `docs/08` |
| Fase T | Kotak masuk pelanggan (add-on `kotak-masuk`, WhatsApp Business Cloud resmi): pesan pelanggan = data tak tepercaya, balasan selalu draf → Keputusan → kirim persis; impor pesanan Shopee/Tokopedia/TikTok Shop/Lazada + `orders_query`, ADR-17 | Belum diuji nyata: nomor uji Meta dan Claude asli di `docs/08`; Telegram pelanggan dan balasan otomatis belum |
| Fase L | Claudia memakai Orca: delegasi tugas ke agent lain (Codex/Gemini/GLM), persona ↔ bot Orca, konektor Gmail/Slack dengan approval | Sebagian, belum diuji nyata; konektor non-Orca dan agent lain (L7) belum |
| Fase D | Claudia.app (SwiftPM): menu bar, notifikasi approval, setup assistant, jendela utama, launch agent | Belum diuji nyata (build dan tes Swift lulus; menu, notifikasi, pendaftaran layanan belum dicoba; Developer ID, notarisasi, Sparkle menunggu akun Apple) |

## Rilis

| Langkah | Isi | Status |
| --- | --- | --- |
| Installer Terminal | `install.sh` idempoten (Node via fnm, pnpm terkunci lewat corepack, layanan launchd) | Belum diuji nyata (tes otomatis dengan stub; belum di Mac bersih) |
| Installer `.dmg` | `Claudia.app` berisi runtime Node + app; tanpa Developer ID → ditandatangani ad-hoc (klik kanan → Buka) | Belum diuji nyata: dibuat dan ditandatangani ad-hoc; belum dipasang di akun Mac baru. Rilis `v0.2.0` (2026-12-13) memuat Fase J–U; `.dmg` dibuat ulang dan diverifikasi `hdiutil verify`, belum dipasang di akun Mac baru |
| README | Cara pasang (dmg, Terminal, dan **prompt agent** siap tempel untuk Claude Code/Codex), cara update, cara impor persona | Selesai |
| Uji di mesin ini | Impor persona Hermes + subagent Claude ke rumah uji; alur penuh dengan Claude palsu; `/cek` | Lulus dengan Claude palsu (`docs/bukti/e2e-akhir.md`); 7 catatan QA dirapikan |

## Butuh tindakan pemilik

- Fase A di Mac mini sungguhan: bot Telegram, login Claude, `tailscale funnel` untuk `/hooks/` (lihat `08-pengujian.md`). WhatsApp: pindai QR dengan HP bernomor khusus (checklist di `08-pengujian.md`).
- Uji wawancara dengan Claude asli: `CLAUDIA_UJI_CLAUDE_ASLI=1 node scripts/uji-wawancara.mjs` (memakai kuota).
- Akun Apple Developer (USD 99/tahun) bila ingin `.dmg` tanpa peringatan Gatekeeper; tanpa itu tetap bisa dipasang.
- ~~Repo git jarak jauh~~ — selesai: `github.com/adityafba/claudia` (privat), rilis `v0.1.0` dengan `Claudia.dmg`.
- Rotasi token lokal codex-multi-auth (sempat tercetak di output alat saat riset; hanya berlaku di 127.0.0.1).
