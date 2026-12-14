<p align="center"><img src="apps/web/public/logo.svg" width="88" alt="Logo Claudia"></p>

# Claudia

Asisten kerja pribadi yang mengubah Mac (idealnya Mac mini yang selalu menyala) menjadi kru AI berbasis **Claude Code**.
Claudia mewawancarai pemiliknya, lalu menyusun persona, kru (agent), aturan, login situs, dan misi otomatis sesuai perannya
(dosen, bisnis, developer, atau peran lain). Semua kerja AI dijalankan oleh Claude Code resmi dengan akun langganan pemilik.

## Fitur

- **Rasi** — antarmuka bergaya game yang tenang: persona = planet, misi = satelit, misi berjalan = komet, keputusan = cahaya emas.
  Ada tampilan daftar yang setara untuk pembaca layar, mode kurangi gerakan, dan versi HP.
- **Keputusan tetap di tanganmu** — aksi tulis di situs sensitif diblokir lewat daftar tool sampai kamu menyetujuinya
  (web, Telegram, notifikasi Mac).
- **Bot** — misi bisa dibangunkan kejadian luar lewat webhook bertanda tangan (GitHub, formulir, layanan lain).
- **Banyak akun Claude** — pindah akun otomatis saat kuota habis (opsional), tanpa Claudia pernah memegang token.
- **Sesi interaktif** — buka Claude di Terminal/Orca dari planet untuk aplikasi desktop dan login manual di Mac mini;
  akses jauh lewat Screen Sharing melalui Tailscale. Computer use mati bawaan dan selalu diblokir pada misi otomatis.
- **Impor persona** dari Hermes Agent, OpenClaw, atau subagent Claude Code; rahasia dan riwayat chat tidak ikut.
- **Pembaruan satu klik** — diuji di folder terpisah dulu, kembali otomatis ke versi lama bila gagal.
- **Pengaturan mudah** untuk semua fitur dalam bahasa sehari-hari; Ruang mesin untuk yang teknis.
- **Claudia.app** — menu bar, notifikasi keputusan dengan tombol Setujui/Tolak, asisten penyiapan 11 langkah (termasuk penjelasan privasi).

## Dokumen

- `CLAUDE.md` — panduan untuk Claude Code (peta kode, invarian, konvensi)
- `docs/` — arsitektur, API, desain Rasi (gaya game), teknis galaksi, aplikasi Mac, roadmap tiket, pengujian, ADR
- `.claude/commands/` — `/tiket <kode>`, `/cek`, `/uji-mac` untuk Claude Code

## Pasang (Mac Apple Silicon, macOS 14+)

Pilih salah satu. Ketiganya menghasilkan instalasi yang sama di `~/claudia` dan aman diulang.

### 1. Aplikasi (`.dmg`) — paling mudah

Unduh `Claudia.dmg` dari [halaman rilis](https://github.com/adityafba/claudia/releases/latest), seret **Claudia** ke
**Applications**, lalu buka. Asisten penyiapan memandu sisanya. Pada langkah **Siapkan perlengkapan**, tekan tombol untuk
menyiapkan alat yang belum ada. Homebrew meminta kata sandi Mac di Terminal; login Claude kamu lakukan sendiri lewat browser.
Selama aplikasi belum ditandatangani Developer ID, buka pertama kali dengan **klik kanan → Buka** (macOS akan bertanya sekali).
Cocokkan sidik SHA-256 di catatan rilis bila ingin memastikan berkasnya utuh: `shasum -a 256 ~/Downloads/Claudia.dmg`.

### 2. Terminal

Repo ini publik; tidak perlu akun GitHub.

```bash
curl -fsSL https://raw.githubusercontent.com/adityafba/claudia/main/install.sh | bash
```

Lebih hati-hati (baca dulu, lalu jalankan dari salinan lokal, dan kunci ke rilis tertentu):

```bash
git clone https://github.com/adityafba/claudia.git ~/claudia-src
git -C ~/claudia-src checkout v0.2.1      # atau rilis terbaru: git -C ~/claudia-src tag --sort=-v:refname | head -1
less ~/claudia-src/install.sh
CLAUDIA_LOCAL_SRC=~/claudia-src ~/claudia-src/install.sh
```

Variabel opsional: `CLAUDIA_REPO` (URL git repo Claudia, mis. fork kamu), `CLAUDIA_REF` (branch/tag, bawaan `main`),
`CLAUDIA_SKIP_PMSET=1`, `CLAUDIA_SKIP_PLUGINS=1` (tanpa plugin Claude Code global), `CLAUDIA_SKIP_TAILSCALE=1` (tanpa Tailscale).

**Mencoba di Mac yang dipakai sehari-hari:** `CLAUDIA_COBA=1` — pengaturan tidur Mac tidak diubah, plugin Claude Code
global tidak dipasang, `tailscale serve` tidak diatur, dan Google Chrome/Tailscale tidak dipasang (hanya peringatan):

```bash
curl -fsSL https://raw.githubusercontent.com/adityafba/claudia/main/install.sh | CLAUDIA_COBA=1 bash
```

Semua yang ditambah atau diubah installer dicatat (beserta nilai sebelumnya) di `~/claudia/.install-manifest.json`,
supaya bisa dicopot bersih. Lihat [Mencopot Claudia](#mencopot-claudia).

Kedua jalur memakai daftar perlengkapan yang sama: Claude Code, login, plugin ingatan/perencanaan/jawaban ringkas,
Chrome, pembaca PDF, serta alat browser. Aplikasi membawa Node, npm, dan npx sendiri.
Periksa atau ulangi dari menu bintang **Periksa perlengkapan**, atau **Pengaturan → Perlengkapan**.
Alat yang sudah tersedia tidak dipasang lagi; alat yang ditambahkan dicatat untuk copot bersih.

Alat suara whisper-cpp dan ffmpeg ikut disiapkan. Model suara `small` sekitar 470 MB adalah pilihan; unduh sekali ke `~/claudia/models` untuk memakai mikrofon.
Codex dan Gemini juga pilihan untuk **Tim bantuan AI**; setelah dipasang, jalankan masing-masing di Terminal untuk login sendiri.

```bash
claudia siapkan --ya                     # siapkan kebutuhan utama
claudia siapkan --id speech-model --ya   # siapkan suara beserta model small
claudia siapkan --opsional --ya          # sertakan semua pilihan
claudia siapkan --dry-run                # hanya tampilkan rencana
claudia siapkan --ya --coba              # lewati plugin global dan aplikasi cask
```

### 3. Minta agent AI memasangkannya

Tempel prompt ini ke Claude Code, Codex, Gemini CLI, atau agent coding lain yang berjalan **di Mac tujuan**:

```text
Pasang Claudia (https://github.com/adityafba/claudia — asisten kerja pribadi berbasis Claude Code untuk Mac)
di Mac ini, lalu pastikan berjalan. Ikuti langkah berikut berurutan dan laporkan hasil tiap langkah.

1. Prasyarat. Periksa: macOS 14 atau lebih baru (`sw_vers`), Apple Silicon (`uname -m` = arm64), ruang disk
   kosong >= 5 GB (`df -h ~`), koneksi internet. Bila ada yang tidak memenuhi, laporkan dan berhenti.
2. Unduh rilis terbaru dan baca dulu. Jalankan:
     git clone https://github.com/adityafba/claudia.git ~/claudia-src
     TAG=$(git -C ~/claudia-src tag --sort=-v:refname | head -1)
     git -C ~/claudia-src checkout "$TAG"
   Baca ~/claudia-src/install.sh dan ringkas untuk saya apa saja yang akan dipasang atau diubah (Homebrew, Node,
   Claude Code, plugin, Chrome, pengaturan tidur Mac, layanan launchd). Tanyakan apakah saya ingin mode coba
   (CLAUDIA_COBA=1: tidak mengubah pengaturan tidur, tanpa plugin global, tanpa Chrome/Tailscale). Tunggu jawaban saya.
3. Pasang dari salinan yang sudah kamu baca (rilis $TAG):
     CLAUDIA_LOCAL_SRC=~/claudia-src ~/claudia-src/install.sh
   (tambahkan CLAUDIA_COBA=1 di depan bila saya memilih mode coba). Installer aman diulang. Bila gagal, baca
   ~/claudia/logs/install.log, jelaskan penyebabnya, perbaiki yang tidak butuh saya, lalu jalankan ulang.
   Jangan memakai pnpm global dan jangan memakai sudo kecuali installer sendiri yang memintanya.
4. Langkah yang HARUS saya lakukan sendiri. Untuk masing-masing: berhenti, jelaskan caranya, tunggu konfirmasi saya:
   - kata sandi Mac saat Homebrew atau installer memintanya;
   - login akun Claude: jalankan `claude` di Terminal lalu login di browser;
   - izin macOS bila diminta (Accessibility, Screen Recording) di System Settings;
   - membuat PIN web di http://127.0.0.1:3737;
   - token bot Telegram / sambungan WhatsApp dan login ke situs kerja. Claudia dan kamu tidak pernah mengetik
     atau menyimpan password saya.
5. Jalankan `claudia doctor`. Perbaiki butir "gagal" yang tidak butuh tindakan saya dengan `claudia doctor --fix`,
   dan sebutkan yang masih butuh saya.
6. Opsional, bila saya memakai Hermes Agent, OpenClaw, atau subagent Claude Code: `claudia persona impor --daftar`,
   tunjukkan pratinjau (`--pratinjau`), dan impor hanya setelah saya setuju.
7. Laporan akhir: versi terpasang (`claudia --version`), ringkasan `claudia doctor`, alamat web
   (http://127.0.0.1:3737), dan daftar langkah manual yang masih tersisa.

Aturan: jangan pernah menampilkan, menyalin, atau menyimpan token, password, atau kunci API. Jangan mengubah
berkas di luar ~/claudia, ~/claudia-src, dan yang dipasang installer. Untuk mencopot: `claudia uninstall --bersih`.
```

### Setelah terpasang

Langkah manual yang dipandu: login akun Claude, izin macOS, login Tailscale (akses dari HP/laptop), dan login ke situs
yang dipakai kru. Lalu buka `http://localhost:3737`, buat PIN, dan pilih **Persona baru** — atau **Impor persona** bila
sudah punya persona di aplikasi lain.

## Mencopot Claudia

```bash
claudia uninstall              # hanya layanan latar belakang; data di ~/claudia tetap
claudia uninstall --bersih     # kembalikan Mac seperti sebelum Claudia (--purge = sama)
claudia uninstall --bersih --ya  # tanpa bertanya (juga untuk skrip; tanpa --ya di luar terminal = ditolak)
```

`--bersih` membaca manifest instalasi dan mengembalikan, dari yang terakhir dipasang, **hanya** yang ditambahkan Claudia.
Setiap kelompok ditanyakan dulu; apa pun yang sudah ada sebelum Claudia tidak disentuh:

| Diubah installer | Dicopot oleh `--bersih` |
| --- | --- |
| Layanan `dev.claudia.daemon` / `dev.claudia.web` (`~/Library/LaunchAgents`) | dihentikan (`launchctl bootout`) dan plist dihapus |
| Rahasia Keychain layanan `dev.claudia` (token Telegram, rahasia add-on, rahasia pemicu) | dihapus satu per satu, hanya nama layanan persis itu; akun Claude terkelola di-`claude auth logout` |
| `tailscale serve --https=443 → 127.0.0.1:3737` | `tailscale serve reset` hanya bila sebelum Claudia tidak ada konfigurasi serve dan sekarang hanya milik Claudia; selain itu perintahnya dicetak |
| `pmset` sleep/disksleep/displaysleep/autorestart/womp | nilai lama per sumber daya dipulihkan dengan `sudo pmset -c …` (perintah ditampilkan dan ditanyakan) |
| Plugin + marketplace Claude Code yang **baru** dipasang | `claude plugin uninstall` / `claude plugin marketplace remove` |
| Node 22 lewat fnm (bila baru) dan alias default fnm | `fnm uninstall 22`, `fnm default <versi lama>` |
| Formula/cask Homebrew yang **baru** (termasuk dependensi yang ikut terpasang) | `brew uninstall` (tanpa autoremove milik pemilik) |
| Baris `~/.zprofile` bertanda `# claudia` | hanya baris itu yang dibuang; salinan `~/.zprofile.claudia-backup` dibuat dulu |
| Shim `~/.local/bin/claudia` | dihapus |
| Folder/cache yang belum ada sebelum installer (`~/.npm`, `~/.local/share/claude`, folder fnm, …) | cache dihapus; folder induk hanya bila kosong |
| `~/claudia` (data, persona, log, manifest) | terakhir, setelah mengetik `HAPUS` (atau `--ya`) |

Tidak dijalankan otomatis (perintahnya dicetak di ringkasan): mencopot Homebrew sendiri, Xcode Command Line Tools, dan
login Claude Code (`Claude Code-credentials`), karena juga dipakai alat lain. Bila **Claudia.app** dipasang, layanannya
didaftarkan lewat Item Masuk dan hanya bisa dicabut dari aplikasinya: menu bintang → Layanan latar belakang → Nonaktifkan
layanan aplikasi, lalu Pengaturan Sistem → Umum → Item Masuk, lalu pindahkan Claudia.app ke Tong Sampah.

Instalasi lama tanpa manifest: layanan, shim, rahasia Keychain Claudia, dan data tetap dicopot; sisanya (baris `.zprofile`,
paket Homebrew, plugin, `pmset`, `tailscale serve`) didaftar bersama perintah untuk mencopotnya sendiri.
Resep memeriksa hasilnya (cuplikan sebelum/sesudah): `docs/08-pengujian.md` bagian "Mencopot Claudia dengan bersih".

## Cara kerja

```
Web UI / Telegram / WhatsApp / Jadwal
              │
          claudiad  ── antrean job · approval · gateway · add-on · SQLite
              │
     claude -p  di  ~/claudia/personas/<id>/   (CLAUDE.md, agent, skill, aturan)
              │
  Playwright MCP per profil login · computer use (sesi interaktif) · add-on MCP · MCP Claudia
```

- **Satu instalasi = satu orang.** Persona adalah peran-peran orang itu (mis. Dosen dan Bisnis).
- **Approval ditegakkan, bukan sekadar instruksi.** Pada fase normal, tool tulis (klik/ketik/isi form) di situs
  sensitif masuk `--disallowedTools`. Tool itu baru dibuka pada run lanjutan setelah pemilik menyetujui,
  dan run tersebut melanjutkan sesi Claude yang sama (`--resume`).
- **Tidak mengulang aksi yang mungkin sudah terjadi.** Bila eksekusi approval terputus, statusnya `uncertain`
  dan pemilik diminta memeriksa sistem tujuan.
- **File adalah sumber kebenaran.** Persona = folder git biasa; database hanya untuk antrean dan log.
- **Tidak mulai dari nol.** Sudah memakai Hermes Agent, OpenClaw, atau agent Claude Code? `claudia persona impor`
  (atau Ruang mesin → Impor persona) membawa gaya kerja, agent, dan jadwalnya; kunci dan riwayat chat tidak ikut,
  dan jadwal hasil impor mati sampai pemilik menyalakannya.

## Struktur repo

| Folder | Isi |
| --- | --- |
| `packages/core` | Inti: konfigurasi, database (node:sqlite), persona, kebijakan tool, runner, worker, scheduler, approval, add-on, knowledge, doctor |
| `packages/mcp` | Server MCP Claudia (approval, notifikasi, knowledge) + server MCP add-on |
| `apps/daemon` | `claudiad`: API lokal (Fastify), worker, scheduler, gateway Telegram/WhatsApp |
| `apps/cli` | Perintah `claudia` |
| `apps/web` | Web UI (Next.js) |
| `role-packs/` | Templat profesi + templat file persona |
| `addons/` | Add-on bawaan; contoh membuat add-on sendiri di `addons/_contoh` |
| `install.sh` | Installer macOS |

## Perintah

```
claudia doctor [--fix]          cek semua komponen
claudia status                  ringkasan
claudia interview --persona dosen --pack dosen   interview di terminal
claudia persona list|export|import
claudia persona terapkan <id>                    terapkan suntingan tangan pada persona.yaml sebagai versi tepercaya
claudia persona impor --daftar | <hermes|openclaw|claude-agents> --id x --nama "…" [--pratinjau]
claudia run <persona> <job> [--dry-run]
claudia approvals | approve <id> [catatan] | reject <id> [catatan]
claudia login <profil>          buka Chrome untuk login manual
claudia logs [--run <id>] [-f]
claudia pause | resume
claudia channel telegram <token> --allow <chatId>
claudia channel whatsapp-install
claudia service install|restart|uninstall
claudia uninstall [--bersih] [--ya]   copot layanan; --bersih = kembalikan Mac seperti sebelum Claudia
claudia backup [--with-logins] [--sandi] [--ke <folder>] | restore <arsip> [--sandi]
claudia update [--cek] [--kanal stable|main] [--sumber <url>] [--ya]   perbarui dengan aman
claudia rollback                kembali ke versi sebelum update terakhir
claudia plugins                 pasang ulang plugin Claude Code
claudia set-pin <pin>
```

## Memperbarui Claudia

Satu klik di web UI: **Ruang mesin → Pengaturan → Pembaruan → Perbarui sekarang**. Atau dari Terminal:

```bash
claudia update --cek        # hanya periksa; tampilkan daftar perubahan
claudia update              # periksa, tanya, lalu pasang   (--ya = tanpa bertanya)
claudia rollback            # kembali ke versi sebelumnya
```

Aman: versi baru diunduh ke folder terpisah (`~/claudia/app.next`), dibangun dan diuji di sana (migrasi database pada SALINAN, doctor, dry-run satu job),
baru ditukar. Layanan dimulai ulang dan `/api/health` harus melaporkan versi baru dalam 60 detik; bila tidak, Claudia kembali sendiri ke versi lama.
Satu versi sebelumnya selalu disimpan untuk `claudia rollback`. Cadangan database dibuat sebelum update (`~/claudia/backups/pre-update-*.db`); rollback hanya
memulihkannya bila skema database berubah (paksa dengan `--db`, tolak dengan `--tanpa-db`). Log: `~/claudia/logs/update.log`.

- **Kanal**: `stable` (bawaan; tag `v0.1.1`, `v0.2.0`, …) atau `main` (commit terbaru): `claudia update --kanal main`.
- **Sumber**: isi **Sumber pembaruan** di Pengaturan → Pembaruan (juga di Ruang mesin), lalu **Simpan sumber**. Ini mengatur remote `origin` repo aplikasi; CLI alternatif: `claudia update --sumber https://github.com/pemilik/claudia.git`.
- **Otomatis**: Claudia memeriksa sekali sehari dini hari dan memberi tahu lewat Telegram/WhatsApp sekali per versi. "Pasang otomatis" (mati secara bawaan)
  hanya memasang dini hari saat tidak ada pekerjaan berjalan.
- Memakai `corepack pnpm` (atau `npx -y pnpm@<versi di package.json>`), tidak pernah `pnpm` global.

## Pengembangan (Linux/macOS)

Gunakan pnpm yang dikunci proyek (`corepack pnpm …` atau `npx -y pnpm@10.28.0 …`), bukan pnpm global versi lain.

```bash
pnpm install
pnpm build
pnpm test                       # tes core + daemon (memakai claude palsu); web: pnpm --filter @claudia/web test

export CLAUDIA_HOME=/tmp/claudia-dev CLAUDIA_SECRETS=file
node apps/cli/dist/main.js init
CLAUDIA_LOG_STDOUT=1 node apps/daemon/dist/main.js        # API di 127.0.0.1:3738
cd apps/web && CLAUDIA_HOME=/tmp/claudia-dev pnpm dev     # UI di 127.0.0.1:3737
```

Untuk mencoba tanpa akun Claude, setel `claudeBin` di `config.json` ke `packages/core/test/fake-claude.mjs`.

Sesudah build, jalankan web produksi dari akar repo:
`PORT=3737 HOSTNAME=127.0.0.1 node apps/web/.next/standalone/apps/web/server.js`.
Build menyalin `.next/static` dan `public` ke sebelah server; layanan CLI juga memilih server ini,
dengan `next start` sebagai cadangan hanya bila standalone belum ada. Bundel Mac memakai hasil standalone yang sama.

## Keamanan

Claudia berjalan di Mac-mu, tetapi yang berpikir adalah Claude, layanan AI milik Anthropic. **Tidak semua data tetap di
Mac.** Rincian keputusan dan sisa risikonya ada di [ADR-15](docs/09-keputusan.md).

**Tetap di Mac**

- Password situs. Login selalu manual; Claudia tidak menyimpan dan tidak mengetiknya.
- Sesi login browser, PIN, token bot, sesi WhatsApp, login akun Claude (rahasia di macOS Keychain).
- Database, riwayat kerja, log, cadangan, rekaman suara (diubah jadi teks di Mac).
- Dokumen Arsip yang ditandai "Jangan kirim ke AI".

**Dikirim ke Claude (Anthropic) untuk diproses**

- Perintah dan pesan, termasuk dari Telegram atau WhatsApp.
- Aturan dan ingatan persona yang sedang bekerja.
- Dokumen Arsip, berkas di folder persona, dan isi halaman situs yang dibuka agent, termasuk data yang tampil di sana.
- Jawaban dan lampiran wawancara.

Pihak lain: Telegram/WhatsApp membawa pesan lewat server mereka; pencarian web dan situs yang dibuka menerima permintaan
dari Mac; add-on pendapat kedua dan tim bantuan AI (bila diaktifkan) mengirim potongan tugas ke layanan AI lain.

**Pagar**

- API daemon dan web UI hanya mendengarkan `127.0.0.1`; akses jarak jauh lewat `tailscale serve`.
- Semua rute API memakai token lokal; browser tidak pernah melihat token (diproksikan oleh web UI).
- Web UI memakai PIN (scrypt) dan cookie sesi bertanda tangan HMAC, `SameSite=Strict`. Kanal chat hanya melayani allowlist.
- Aksi keluar (kirim, isi, hapus) butuh persetujuan; ditegakkan lewat daftar tool, bukan instruksi.
- Agent tidak bisa mengubah aturannya sendiri: izin dihitung dari versi persona yang terakhir disimpan, dan berkas aturan
  yang berubah di luar Claudia dikembalikan serta dilaporkan ke pemilik.
- Agent tidak bisa membaca konfigurasi, rahasia, database, cadangan, sesi login, atau folder persona lain.
- Misi yang memakai stasiun sensitif: pencarian web dimatikan dan browser hanya boleh membuka domain stasiun itu.
- Cadangan bisa dikunci sandi: `claudia backup --sandi` (sandi tidak disimpan; bila lupa, arsip tidak bisa dibuka).

**Batasnya**

- Pagar ini mengurangi risiko instruksi titipan dari halaman web atau dokumen; bukan jaminan.
- Persona yang diberi izin menjalankan perintah (pola `Bash`) bisa membaca berkas apa pun di Mac. Jangan berikan ke persona
  yang memegang data pribadi. `claudia doctor` menandainya.
- Yang sudah dikirim ke Anthropic tidak bisa ditarik kembali; penyimpanannya mengikuti ketentuan akun Claude-mu.
- Pagar belum diuji dengan Claude Code asli di Mac mini; daftar ujinya ada di [docs/08](docs/08-pengujian.md).

## Aplikasi Mac (pengembangan)

```bash
cd apps/mac && swift build && swift test
apps/mac/scripts/bundle.sh                 # build/Claudia.app (ditandatangani ad-hoc)
apps/mac/scripts/bundle.sh --with-runtime  # + Node dan aplikasi web/daemon di dalam bundle
apps/mac/scripts/release.sh --adhoc       # .dmg tanpa Developer ID (klik kanan → Buka)
apps/mac/scripts/release.sh                # .dmg bertanda tangan + notarisasi (butuh Developer ID)
```

## Lisensi

[MIT](LICENSE) © 2026 adityafba (a.f.b.a). Kontribusi dan laporan masalah lewat GitHub Issues.

---

<p align="center"><sub>Claudia by a.f.b.a</sub></p>
