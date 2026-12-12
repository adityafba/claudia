# J1 — Input suara

Verifikasi pada Mac Apple Silicon, 12 Desember 2026. Tidak ada dependensi baru dan tidak ada model yang dipasang ke `~/claudia`.

## Perilaku

- Pengaturan → Suara menyediakan sakelar, pilihan `base` (~150 MB), `small` (~470 MB, bawaan untuk bahasa Indonesia), `large-v3-turbo` (~1,6 GB), unduh, kemajuan, hapus, dan uji mikrofon 3 detik. Suara awalnya nonaktif; unduhan hanya berjalan setelah perintah eksplisit.
- Tombol mikrofon tersedia di wawancara pembuatan persona, konsol HUD, catatan keputusan, serta wawancara Ruang mesin. Ketuk untuk mulai/berhenti, atau tahan pada layar sentuh; batas rekaman UI 3 menit. Hasil ditambahkan ke draf yang bisa disunting, tanpa mengirim otomatis.
- Telegram dan WhatsApp memeriksa allowlist sebelum mengunduh dan sebelum memproses hasil, mengirim `🎙️ Terdengar: «…»`, kemudian memakai jalur pesan teks/persona yang sama. Keduanya untuk penggunaan setelah penyiapan; wawancara tetap di web/aplikasi Claudia.
- Pemrosesan memakai ffmpeg dan whisper-cli lokal, argumen array tanpa shell, batas 25 MiB/10 menit, timeout, direktori sementara 0700, berkas 0600, serta pembersihan di `finally`.
- Model diambil dari `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-<name>.bin`, sesuai dokumentasi whisper.cpp Homebrew 1.9.5. Unduhan `.part` dilanjutkan dengan Range; ukuran dan SHA-256 diperiksa terhadap metadata LFS resmi sebelum rename.
- Izin mikrofon WKWebView diberikan hanya ke frame utama `http://127.0.0.1:<port-web>` untuk audio. Info.plist memuat alasan berbahasa Indonesia dan entitlement audio-input disertakan. Doctor memeriksa whisper-cli, ffmpeg, dan model terpilih.

## API

Semua endpoint daemon memerlukan Bearer token lokal. Browser mengakses `/api/d/*`; proxy tidak pernah mengirim token daemon ke browser.

| Endpoint | Masukan / hasil |
| --- | --- |
| `POST /api/transcribe` | Body biner `audio/webm`, `ogg`, `mp4`, `mpeg`, atau `wav` (parameter codec diterima); hasil `{text,durationSec,engine}`. Ukuran/durasi berlebih 413, format 415, suara nonaktif/model belum ada 409. |
| `GET /api/speech/status` | Engine, model, keberadaan/ukuran model, daftar pilihan, dan progres unduhan dari kv. Tidak memulai unduhan. |
| `PUT /api/speech` | `{engine:"off"|"whisper-local",model:"base"|"small"|"large-v3-turbo"}`. |
| `POST /api/speech/model` | `{name}`; 202, unduh di latar belakang. Nama tidak valid 400, unduhan bersamaan 409. |
| `DELETE /api/speech/model` | `{name}` opsional; tanpa body menghapus model terpilih. Menghapus `.bin` dan `.part`; menolak penghapusan selama unduhan. |

## Transkripsi nyata

Satu model `base` diunduh dengan fungsi produksi ke `$CLAUDIA_HOME` sementara (ukuran 147.951.465 byte; SHA-256 resmi `60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe`). Audio dibuat dengan:

```sh
say -v Damayanti "Rekap tugas tiap Senin pagi" -o x.aiff
ffmpeg -nostdin -loglevel error -y -i x.aiff x.wav
```

WAV dikirim lewat HTTP ke daemon pada `127.0.0.1` dengan `POST /api/transcribe`. Balasan nyata HTTP 200:

```json
{"text":"Rekak tugas tiap senin pagi.","durationSec":2.085125,"engine":"whisper-local"}
```

`base` salah menangkap kata “Rekap”; karena itu hasil tetap perlu diperiksa pemilik dan `small` menjadi model bawaan. Folder sementara beserta model dan audio kemudian dihapus. Tes integrasi opsional dengan `WHISPER_TEST_MODEL` juga dijalankan dan lulus sebelum model dihapus.

## Bukti uji

- `rtk proxy npx -y pnpm@10.28.0 build:core` — lulus.
- `rtk proxy npx -y pnpm@10.28.0 test` — 151 tes core dan 70 tes daemon lulus; integrasi opsional dilewati di suite normal. Setelah satu tes tambahan penghapusan model, 11 tes suara/gateway daemon lulus.
- `rtk proxy npx -y pnpm@10.28.0 typecheck` — lulus.
- `rtk proxy npx -y pnpm@10.28.0 --filter @claudia/web test` — 210 tes Vitest dan 1 tes aset standalone lulus.
- `rtk proxy npx -y pnpm@10.28.0 --filter @claudia/web build` — lulus.
- `cd apps/mac && swift build && swift test` (masing-masing melalui `rtk proxy`) — build lulus, 10 tes Swift lulus.
- Chrome melalui Playwright dengan perangkat mikrofon palsu: aktifkan/unduh model secara eksplisit, rekam uji 3 detik, mulai/berhenti melalui keyboard, meter suara, keadaan mentranskripsi, draf ditambahkan tanpa menimpa ketikan, tidak mengirim otomatis, draf bisa disunting, izin ditolak dan dicoba ulang, tahan-untuk-bicara pada layar sentuh, mouse setelah sentuhan, lebar layar 390 px tanpa luapan horizontal, serta semua track mikrofon berhenti setelah navigasi SPA. Tidak ada header otorisasi daemon di permintaan browser.

Screenshot UI memakai transcriber dan unduhan palsu di direktori sementara; hasil di bagian “Transkripsi nyata” berasal dari whisper sungguhan:

- [Pengaturan Suara](j1-pengaturan-suara.png)
- [Wawancara sedang mendengar](j1-wawancara-mendengar.png)
- [Draf wawancara setelah transkripsi](j1-wawancara-draf.png)
- [Wawancara pada layar sentuh](j1-wawancara-sentuh.png)

Pesan Telegram/WhatsApp diuji melalui handler bersama dengan transcriber palsu; akun kanal langsung belum diuji. Dialog izin mikrofon aplikasi Mac yang ditandatangani belum diuji secara interaktif; build, pembatasan origin, dan entitlement sudah tersedia.
