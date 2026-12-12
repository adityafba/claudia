# Claudia

Framework sekali-install yang mengubah Mac mini menjadi asisten kerja pribadi berbasis **Claude Code**.
Claudia mewawancarai pemiliknya, lalu menyusun persona, agent, aturan, login situs, dan otomasi sesuai perannya
(dosen, bisnis, developer, atau peran lain). Semua kerja AI dijalankan oleh Claude Code resmi dengan akun langganan pemilik.

## Dokumen

- `CLAUDE.md` — panduan untuk Claude Code (peta kode, invarian, konvensi)
- `docs/` — arsitektur, API, desain Rasi (gaya game), teknis galaksi, aplikasi Mac, roadmap tiket, pengujian, ADR
- `.claude/commands/` — `/tiket <kode>`, `/cek`, `/uji-mac` untuk Claude Code

## Pasang (Mac mini Apple Silicon, macOS 14+)

```bash
curl -fsSL https://raw.githubusercontent.com/<org>/claudia/main/install.sh | bash
```

Installer aman dijalankan ulang. Ada empat langkah manual yang dipandu:

1. Login akun Claude (`claude` → login di browser)
2. Izin macOS: Accessibility, Screen Recording, Screen Sharing
3. Login Tailscale (untuk akses dari HP/laptop)
4. Login ke situs yang dipakai agent (dilakukan saat interview)

Setelah selesai buka `http://localhost:3737`, buat PIN, atur kanal chat, lalu mulai interview.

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
claudia persona impor --daftar | <hermes|openclaw|claude-agents> --id x --nama "…" [--pratinjau]
claudia run <persona> <job> [--dry-run]
claudia approvals | approve <id> [catatan] | reject <id> [catatan]
claudia login <profil>          buka Chrome untuk login manual
claudia logs [--run <id>] [-f]
claudia pause | resume
claudia channel telegram <token> --allow <chatId>
claudia channel whatsapp-install
claudia service install|restart|uninstall
claudia backup [--with-logins] | restore <arsip>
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
- **Sumber**: remote `origin` repo aplikasi. Belum ada? `claudia update --sumber https://github.com/pemilik/claudia.git`.
- **Otomatis**: Claudia memeriksa sekali sehari dini hari dan memberi tahu lewat Telegram/WhatsApp sekali per versi. "Pasang otomatis" (mati secara bawaan)
  hanya memasang dini hari saat tidak ada pekerjaan berjalan.
- Memakai `corepack pnpm` (atau `npx -y pnpm@<versi di package.json>`), tidak pernah `pnpm` global.

## Pengembangan (Linux/macOS)

```bash
pnpm install
pnpm build
pnpm test                       # 42 tes unit, integrasi, dan API (memakai claude palsu)

export CLAUDIA_HOME=/tmp/claudia-dev CLAUDIA_SECRETS=file
node apps/cli/dist/main.js init
CLAUDIA_LOG_STDOUT=1 node apps/daemon/dist/main.js        # API di 127.0.0.1:3738
cd apps/web && CLAUDIA_HOME=/tmp/claudia-dev pnpm dev     # UI di 127.0.0.1:3737
```

Untuk mencoba tanpa akun Claude, setel `claudeBin` di `config.json` ke `packages/core/test/fake-claude.mjs`.

## Keamanan

- API daemon dan web UI hanya mendengarkan `127.0.0.1`; akses jarak jauh lewat `tailscale serve`.
- Semua rute API memakai token lokal; browser tidak pernah melihat token (diproksikan oleh web UI).
- Web UI memakai PIN (scrypt) dan cookie sesi bertanda tangan HMAC, `SameSite=Strict`.
- Rahasia (token bot, API key add-on) di macOS Keychain; tidak pernah ditulis ke folder persona.
- Password situs tidak pernah disimpan; agent memakai cookie sesi dari login manual.
- Kanal chat hanya melayani pengirim di allowlist.
