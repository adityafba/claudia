# 09 — Keputusan arsitektur (ADR)

Format: konteks → keputusan → konsekuensi. Tambah ADR baru di akhir; jangan mengubah yang lama, buat ADR pengganti.

### ADR-01 — TypeScript penuh, bukan Rust
Claude Code, plugin, Playwright MCP, dan library chat semuanya ekosistem Node. Bottleneck ada di model, bukan orkestrator.
**Keputusan:** semua paket TypeScript. Rust hanya bila kelak ada kebutuhan biner kecil (mis. helper Tauri).
**Konsekuensi:** satu bahasa, mudah dikembangkan dengan Claude Code; butuh Node di Mac (dipasang installer via fnm).

### ADR-02 — SQLite bawaan Node (`node:sqlite`), bukan better-sqlite3 + ORM
Modul native bisa gagal dikompilasi di Mac pengguna. **Keputusan:** `node:sqlite` (Node ≥ 22.13), SQL tulis tangan,
migrasi bernomor yang hanya ditambah. **Konsekuensi:** peringatan experimental disembunyikan di `db.ts`; tanpa ORM.

### ADR-03 — Approval ditegakkan dengan daftar tool, bukan instruksi
Instruksi di prompt bisa diabaikan model. **Keputusan:** dua fase. Fase `normal` memblokir tool tulis lewat
`--disallowedTools`; fase `approved` (run lanjutan, `--resume` sesi yang sama) membukanya.
**Konsekuensi:** navigasi yang butuh klik di situs sensitif juga terblokir pada fase normal. Pemilik bisa menandai profil
`sensitive: false` atau job `approval: none` secara sadar.

### ADR-04 — Gateway chat sendiri, bukan OpenClaw
OpenClaw versi terbaru hanya menjalankan agent Pi, bukan Claude Code. **Keputusan:** gateway tipis (grammY / Baileys)
yang meneruskan pesan ke runner Claude Code. **Konsekuensi:** persona, skill, plugin tetap berlaku di chat.

### ADR-05 — Konfigurasi MCP per-run + `--strict-mcp-config`
Rahasia add-on tidak boleh tersimpan di folder persona. **Keputusan:** daemon menulis `runs/<id>.mcp.json` (0600) berisi
rahasia dari Keychain sebagai env, dihapus setelah run. `.mcp.json` persona hanya untuk sesi interaktif, tanpa rahasia.

### ADR-06 — File persona sebagai sumber kebenaran, versi dengan git
Pemilik dan Claude harus bisa membaca/mengubah persona apa adanya. **Keputusan:** `persona.yaml` + file turunan
dihasilkan; setiap perubahan = commit. Database hanya cerminan untuk penjadwalan.

### ADR-07 — UI "Rasi" berbasis web (three.js), bukan mesin game atau SwiftUI penuh
Mac mini sering tanpa monitor; pemilik berinteraksi dari HP/laptop. **Keputusan:** pengalaman bergaya game dibuat di web
(React Three Fiber) sehingga sama di HP, laptop, dan di dalam Claudia.app. **Konsekuensi:** wajib anggaran performa dan
mode "kurangi gerakan" + tampilan daftar (lihat 05).

### ADR-08 — Claudia.app SwiftUI sebagai cangkang tipis
Fitur macOS (izin, Login Items, notifikasi dengan tombol, Keychain) paling andal lewat API Apple.
**Keputusan:** SwiftUI untuk pembuka (Setup Assistant), menu bar, notifikasi; jendela utama memuat web UI lewat WKWebView.
**Konsekuensi:** butuh Xcode untuk build dan Apple Developer Program (USD 99/tahun) untuk tanda tangan + notarisasi.

### ADR-09 — Satu instalasi untuk satu orang
Akun langganan Claude bersifat pribadi. **Keputusan:** tidak ada multi-tenant; persona = peran pemilik yang sama.

### ADR-10 — Multi-akun Claude lewat `CLAUDE_CONFIG_DIR` per akun, bukan token di env
Pemilik bisa punya lebih dari satu langganan Claude; kuota satu akun bisa habis di tengah jadwal. Orca (agent IDE) memecahkan ini
tanpa memegang token: satu folder konfigurasi per akun, login resmi `claude auth login` di folder itu, dan hanya **path** yang
diberikan ke proses anak (lihat `10-akun-claude.md`).
**Keputusan:** Claudia meniru pola itu. Folder `accounts/claude/<id>/home` (0700) per akun, tabel `claude_accounts` tanpa kolom
rahasia, env auth warisan dibuang sebelum spawn, batas limit dibaca dari event `stream-json` bertipe, bukan regex prosa.
Pindah akun otomatis saat kuota habis **mati bawaan** (`accounts.autoSwitch`), dinyalakan pemilik secara sadar.
**Konsekuensi:** token tetap dikelola Claude Code (Keychain), memenuhi invarian 5 dan 7. `--resume` wajib memakai akun yang sama.
Run fase `approved` tetap tidak pernah diulang otomatis, termasuk di akun lain (invarian 2). Perlu diuji di Mac mini: daemon
LaunchAgent bisa membaca login Keychain.

### ADR-11 — "Bot" Claudia = persona + pemicu kejadian, bukan agent terpisah
Orca punya *bot*: agent tetap yang punya chat, tool (MCP) sendiri, dan bangun karena kejadian luar (pesan Slack, issue/PR
GitHub, webhook), lalu membalas di tempat ia dibangunkan. Di Claudia, persona sudah punya chat (Telegram/WhatsApp), tool
(add-on), dan jadwal; yang kurang hanya **bangun karena kejadian**.
**Keputusan:** job dengan `trigger: event` dihubungkan ke **pemicu** webhook `POST /hooks/:persona/:job`. Pemicu diverifikasi
dengan rahasia per pemicu (HMAC `X-Hub-Signature-256` gaya GitHub, atau `Authorization: Bearer`), disimpan di Keychain.
Muatan kejadian masuk ke prompt sebagai **data tak tepercaya** (dipagari, dipotong). Pengiriman ganda dibuang (id delivery),
dibatasi per jam. Hasil dikirim ke kanal pemilik (`report_to`); membalas ke sumber (komentar GitHub, dsb.) hanya lewat
add-on dan tunduk pada approval seperti aksi tulis lain.
**Konsekuensi:** daemon tetap hanya di `127.0.0.1` (invarian 8); pengirim di internet butuh `tailscale funnel` yang
dinyalakan pemilik secara sadar untuk path `/hooks/` saja. Prompt injection dari muatan tidak bisa melewati approval karena
approval ditegakkan lewat daftar tool (invarian 1).

### ADR-12 — Computer use hanya dalam sesi interaktif milik pemilik

PRD merakit Playwright untuk browser, computer use untuk aplikasi desktop, dan Orca sebagai kokpit. MCP bawaan
`computer-use` Claude Code hanya tersedia dalam sesi interaktif dengan login claude.ai yang memenuhi syarat;
nama server dicadangkan dan tidak dapat diganti definisi stdio dalam `.mcp.json`.
**Keputusan:** persona menyimpan `policy.computer_use` (mati bawaan, daftar aplikasi). Generator menulis deny saat mati,
ask saat aktif, serta aturan aplikasi; pemilik tetap mengaktifkan server lewat `/mcp` dan menyetujui aplikasi per sesi.
Semua headless memakai `--disallowedTools` untuk seluruh server computer use, juga fase approved dan interview.
Sesi dibuka melalui API/CLI/tombol web dengan env bersih dan akun yang dipilih `pickAccount`, tanpa token.
Akun Claudia terkelola selalu dibuka di Terminal karena env per sesi Orca belum terverifikasi; Orca hanya untuk
akun sistem setelah status akun host dipastikan. Kegagalan balasan launch Orca tidak diulang otomatis.
**Konsekuensi:** daftar aplikasi bukan sandbox OS; dialog per aplikasi Claude tetap keputusan pemilik. Status remote
hanya membaca layanan dan memberi petunjuk izin; tidak mengaktifkan Screen Sharing/Tailscale. Fakta, batas versi,
ketidakpastian dan kontrak peluncur dicatat di [dokumen 12](12-sesi-interaktif.md).

### ADR-13 — Ingatan pemilik, ingatan persona, dan jejak misi disimpan di SQLite + berkas `ingatan.md` tanpa git

Konteks persona sebelum Fase K hanya terdiri atas spesifikasi persona (`persona.yaml`, `CLAUDE.md`, `rules/aturan.md`)
dan dokumen Knowledge; tidak ada lapisan ingatan terstruktur lintas sesi yang bisa dilihat, disematkan, atau dilupakan
pemilik. Plugin `claude-mem` bersifat pasif (MCP-nya terblokir oleh `--strict-mcp-config` pada run headless, dan akun
terkelola tidak otomatis memiliki `plugins/`), sedangkan menyimpan ingatan di git persona membuat perintah "lupakan"
tetap menyisakan teks di riwayat commit. Fakta dan pengukuran lengkap dicatat di [dokumen 14](14-konteks-ingatan.md).

**Keputusan:** sumber kebenaran ingatan adalah tabel `memories` + indeks `memories_fts` (migrasi 4) — terpisah dari
spesifikasi persona (invarian 4 tetap untuk persona). Ingatan memiliki dua cakupan (`owner` untuk semua persona,
`persona` untuk satu persona), empat jenis (`fakta`, `preferensi`, `keputusan`, `jejak`), dan status `aktif` atau
`usulan`. Ingatan yang disematkan dirender ke `personas/<id>/ingatan.md` (dimuat lewat `@ingatan.md` di `CLAUDE.md`
sehingga hadir di sesi headless maupun interaktif) dan `shared/INGATAN.md`; kedua berkas dimasukkan ke `.gitignore`
agar perintah "lupakan" benar-benar menghapus isi. Pada run headless baru, ringkasan ingatan non-sematan dan jejak misi
terbaru (maks 20 per job) disuntikkan ke prompt sistem dalam anggaran karakter `memory.digestChars`; pada sesi chat
lanjutan (jendela `memory.chatResumeHours`), ingatan baru disisipkan di awal pesan untuk menghindari `--system-prompt-snapshot`.
Agent hanya dapat mencari/menambah lewat tool MCP `memory_search` dan `memory_add` (`memory_add` diblokir pada dry-run;
usulan cakupan pemilik berstatus `usulan` sampai disetujui pemilik). Masukan berisi pola password/PIN/OTP/token ditolak
dan jejak disunting otomatis; log audit tidak menyimpan teks ingatan. Perintah "lupakan" mengosongkan kolom `text`,
menghapus dari FTS, mencatat `forgotten_at`, dan merender ulang `ingatan.md`.

**Konsekuensi:** pemilik mendapat kendali penuh (tambah, ubah, sematkan, setujui/tolak usulan, lupakan satu atau per
frasa, ekspor JSON) di Planet → Ingatan, Pengaturan → Ingatan pemilik, dan Ruang mesin `/mesin/ingatan` tanpa melanggar
invarian 5 atau 6. `claude-mem` tetap pelengkap pasif (akun terkelola mendapat symlink `~/.claude/plugins`) dan Claudia
tidak bergantung padanya. Riwayat perubahan ingatan sengaja tidak di-versioning di git demi jaminan penghapusan permanen.

### ADR-14 — Orca opsional di balik Claudia; delegasi memakai pagar alat yang terverifikasi

PRD menyebut Orca kokpit. Pemilik memperjelas bahwa orang awam tetap berinteraksi seluruhnya di Claudia; nama mesin hanya
di Ruang mesin. Inspeksi CLI 1.4.306 membuktikan worker-start tidak mengekspos read-only/tool-deny, bot create hanya
menawarkan kartu yang diterima owner di chat bot, dan Slack memerlukan konteks bot. Lihat [dokumen 15](15-orca-untuk-claudia.md).

**Keputusan:** integrasi mati bawaan, aktif hanya bila CLI terdeteksi. Gunakan CLI JSON sebagai kontrak, bukan file/DB
internal Orca. Runtime yang sudah aktif dipakai kembali; child headless milik Claudia hanya pada bukti runtime mati,
`serve --supervise --bind 127.0.0.1 --refuse-public --no-pairing`, runtime orcad, tanpa force/reclaim lock.
`orca_delegate` memakai CLI Codex langsung dengan sandbox read-only dan tool shell/exec/browser/apps/plugins/hooks/MCP
dinonaktifkan, cwd sementara kosong, env allowlist, cap harian dan pemantauan daemon. Agent lain ditolak sampai pagar
setara terverifikasi. Larangan di spec worker bukan penegakan; tidak ada worker-start produksi yang mengandalkannya.
Pemanggil CLI dibagi dengan add-on Pendapat kedua tanpa dependensi baru.

Kru selalu siaga tetap persona + jadwal + webhook Fase F. Proposal SOUL dan tautan bot terverifikasi tersedia di Ruang
mesin sebagai metadata; tidak membuat bot, memalsukan acceptance, atau menyuruh pemilik berpindah ke Orca. Login Gmail
dibungkus Claudia sebagai URL Google + callback sekali pakai maksimal lima menit; kunci tetap dikelola mesin/provider.
Slack/Composio yang belum memiliki kontrak headless ditandai terbatas.

**Konsekuensi:** tools kirim Orca wajib diblokir pada normal/dry walau approval:none; hanya approved dengan payload sama
persis dan approval yang sah dapat memanggil CLI sekali. Timeout/receipt ambigu tidak diulang, audit tanpa rahasia.
Delegasi multi-agent penuh lewat Orca ditunda sampai read-only dapat ditegakkan; bantuan Codex terisolasi tersedia
sebagai irisan aman. Tidak ada kewajiban bot Orca untuk menjalankan Claudia. Runtime/login nyata tetap gerbang uji pemilik.
