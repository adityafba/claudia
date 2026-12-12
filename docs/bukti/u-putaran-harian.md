# Bukti Fase U — Putaran harian di HP

Tanggal: 2026-12-12. Semua uji memakai claude palsu dan klien Telegram/WhatsApp tiruan; tidak ada pesan yang dikirim ke
Telegram atau WhatsApp asli. Uji HP sungguhan (U7) menunggu pemilik: lihat `docs/08-pengujian.md`, bagian
"Putaran harian di HP (Fase U)".

## Yang diuji otomatis

| Berkas | Isi |
| --- | --- |
| `packages/core/test/harian.test.ts` (14 tes) | pemindai teks `pesan.ts` (tanpa "run #", "job", "approval", "persona"), waktu dalam kata, kartu keputusan terpotong, pengingat + hangus + "Siapkan lagi" dengan jam tiruan, `prepareAgain` tidak pernah mengulang fase approved, energi habis/pulih sekali, "Claudia aktif lagi", ringkasan pagi |
| `apps/daemon/test/harian-chat.test.ts` (15 tes) | perintah Indonesia + alias, kartu tanpa Setujui bila terpotong, tombol palsu ditolak, kode konfirmasi (palsu/chat lain/keputusan lain/kedaluwarsa/sekali pakai/Batal), jalur ketik WhatsApp, foto (0600/0700, kerjakan/simpan, batas), API `daily` |
| `apps/daemon/test/bahasa-chat.test.ts` | diperluas: "persona" dan "run #" ikut dilarang di balasan dan notifikasi |
| `apps/web/game/settings/harian.test.ts` | bawaan, validasi jam dan alamat, teks pilihan |

## Contoh pesan (dari `pesan.ts`)

```
🔐 Keputusan 9 · Dosen
Input nilai
40 mahasiswa

Pratinjaunya terlalu panjang untuk chat, jadi keputusan ini tidak bisa disetujui dari sini.
Lihat lengkap di Claudia: https://mac-mini.contoh.ts.net/keputusan/9
Menolak tetap bisa dari sini.
Berlaku sampai besok pukul 17.00.
```

```
Yakin setujui keputusan 12?
«Kirim rekap nilai ke SIAKAD»
[✅ Ya, setujui] [Batal]
```

```
⌛ Keputusan 12 hangus karena belum dijawab: «Kirim rekap nilai ke SIAKAD» (Dosen). Pekerjaan itu tidak dilakukan.
[🔁 Siapkan lagi]
```

```
🔋 Energi Claudia habis. Misi yang menunggu dilanjutkan otomatis sekitar pukul 14.30.
⚡ Energi pulih. Claudia bekerja lagi.
👋 Claudia aktif lagi setelah mati sekitar 9 jam (sejak Jumat 11 Des pukul 20.10).
```

## Pengaturan (Chrome, Playwright, home sementara)

Alur: nyalakan ringkasan pagi, ubah jam ke 06:30, pengingat 6 jam, foto langsung ke Arsip, alamat salah ditolak, alamat
benar disimpan; `config.json` berisi nilai yang sama dan tetap tampil setelah muat ulang. Tidak ada error halaman.

- `u-pengaturan-harian-awal.png` — keadaan bawaan
- `u-pengaturan-harian-salah.png` — alamat tanpa `https://` ditolak dengan pesan biasa
- `u-pengaturan-harian.png` — setelah disimpan (desktop)
- `u-pengaturan-harian-hp.png` — lebar 390 px

## Batas yang diketahui

- Kode konfirmasi disimpan di memori daemon; daemon yang mulai ulang membatalkan kode yang belum dipakai (pemilik cukup
  menekan Setujui lagi).
- Foto yang dikerjakan tetap di `<persona>/masuk/`; belum ada pembersihan otomatis.
- Kabar "aktif lagi" dikirim 30 detik setelah daemon hidup; WhatsApp yang belum tersambung pada saat itu tidak menerimanya.
- H2 baru ringkasan pagi; rekap mingguan belum. H3 baru kabar dari daemon sendiri; pantauan dari luar belum.
