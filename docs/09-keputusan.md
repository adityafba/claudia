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
`sensitive: false` atau job `approval: none` secara sadar. Sejak Fase R ada dua jalan tengah yang tidak melepas pagar
(peta halaman dan jelajah sekali izin); lihat ADR-16.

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

### ADR-15 — Pagar keamanan ditegakkan dua lapis; klaim "injeksi tidak bisa lewat" dicabut

Mengganti kalimat terakhir ADR-11 ("Prompt injection dari muatan tidak bisa melewati approval…") dan mempertegas ADR-03
serta ADR-06. Analisa independen ([dokumen 13](13-analisa-kekurangan.md), bagian I) menunjukkan klaim itu terlalu kuat:
agent bekerja di folder persona dengan izin tulis, sementara izinnya dihitung dari `persona.yaml` di folder yang sama;
`WebFetch`/`WebSearch` dan navigasi browser selalu terbuka; `Read` tidak dibatasi; tool browser dipagari dengan daftar hitam.
Penyerang yang dipikirkan: agent yang terkena instruksi titipan dari halaman web, dokumen, lampiran, atau muatan webhook.

**Keputusan.** Setiap pagar punya dua lapis yang tidak saling bergantung: daftar tool yang ditegakkan Claude Code, dan
pemeriksaan di sisi Claudia yang tetap berlaku walau lapis pertama jebol.

| Pagar | Ditegakkan lewat daftar tool / pengaturan Claude Code | Ditegakkan di sisi Claudia |
| --- | --- | --- |
| I1 Berkas aturan persona | `--disallowedTools` dan `.claude/settings.json`: `Edit(/persona.yaml)`, `/policy.yaml`, `/rules/**`, `/.claude/**`, `/.mcp.json`, `/CLAUDE.md`, `/CLAUDE.local.md`, `/.gitignore`, `/.git/**`, `/ingatan.md`. `Write(*)`/`Edit(*)` hanya di folder kerja. `Bash` ditolak kecuali pemilik menulis polanya di `policy.auto`. `--setting-sources user,project` (tanpa `local`). | `persona/guard.ts`: izin dihitung dari **commit tepercaya** (hash disimpan di database, di luar folder persona), bukan dari berkas di disk. Di awal dan akhir setiap run berkas aturan dibandingkan dengan commit itu; yang berbeda disalin ke `~/claudia/karantina`, dikembalikan, dicatat `persona.tampered`, dan pemilik diberi tahu. Commit yang bukan buatan Claudia tidak dipercaya. Persona tanpa riwayat git **tidak dijalankan**. `ingatan.md` ditulis ulang dari database sebelum run. |
| I2 Jalan keluar data | Misi data pribadi (`private_data: true`, atau kosong + memakai profil sensitif): `WebFetch` dan `WebSearch` masuk `--disallowedTools`. | Playwright MCP profil sensitif (dan semua profil pada misi data pribadi) dijalankan dengan `--allowed-origins`: host `login_url`/`check_url`, `allowed_domains` + subdomain, dan enam CDN katalog tertutup (`STATIC_ASSET_HOSTS`). `--no-webmcp` selalu. |
| I3 Baca | Aturan tolak `Read(...)` untuk `config.json`, berkas rahasia, database, `runs/`, `logs/`, `backups/`, `accounts/`, `whatsapp-auth/`, `browser-profiles/`, `karantina/`, `interviews/`, folder persona lain, dan Arsip `pribadi/`; dibuat untuk path apa adanya dan path aslinya. `--settings` per sesi: `blockReadsOutsideWorkingDirectories` dan `blockWritesOutsideWorkingDirectories`; Arsip bersama dibuka dengan `--add-dir` dan ditutup untuk tulis. Sesi wawancara memakai pagar yang sama dengan folder kerja = folder wawancara itu. | Folder data `0700`; `whatsapp-auth` `0700`; doctor memeriksa izin berkas. Dokumen "jangan kirim ke AI" tidak diindeks dan tidak ditulis ke `INDEX.md`, jadi tool `search_knowledge` tidak pernah mengembalikannya. |
| I4 Tool browser | Izin per tool, tidak pernah per server: baca (13 tool) selalu; tulis (11 tool) hanya setelah approval di profil sensitif; `browser_run_code_unsafe` tidak pernah. Tool yang tidak digolongkan tidak diizinkan sama sekali. | Tes unit gagal bila daftar tool versi yang dipin (`test/fixtures/playwright-mcp-tools.json`) memuat tool yang belum digolongkan. Menaikkan versi berarti memperbarui fixture dan golongannya. |

**Yang sengaja tidak diklaim (sisa risiko).**

1. *Bash tidak bisa dipagari per path.* Aturan `Read`/`Edit` berlaku untuk file tool dan perintah yang dikenali Claude
   Code (`cat`, `sed`, pengalihan), tetapi subproses (`npm test`, `python`, skrip) bisa membaca dan menulis apa saja atas
   nama pengguna Mac, termasuk `config.json`, database (jangkar commit tepercaya), dan dokumen bertanda. Karena itu Bash
   ditolak bawaan dan hanya terbuka lewat pola yang ditulis pemilik. Persona seperti itu (role pack `developer`) hanya
   dilindungi penjaga persona untuk berkas aturannya; doctor menandainya (`pagar-bash`) dan layar privasi menyebutnya.
   Jangan memberi pola Bash ke persona yang memegang data pribadi. Sandbox Claude Code belum dipakai.
2. *`--allowed-origins` bukan batas keamanan penuh.* Menurut Playwright MCP sendiri, pengalihan (redirect) dari server
   tidak ikut diperiksa. Ini pengurang risiko: halaman stasiun yang sah tetap bisa mengalihkan ke luar.
3. *Navigasi GET di dalam domain stasiun tetap terbuka.* `browser_navigate` termasuk tool baca; portal lama yang
   mengubah data lewat tautan GET masih bisa terpicu tanpa approval. Yang dibatasi hanya domainnya. Peta halaman
   (ADR-16) memakai jalur yang sama dan tidak menambah maupun mengurangi risiko ini.
4. *Percakapan (run tanpa misi) tidak dianggap data pribadi.* Ditutup lewat keputusan pemilik S4 ("izinkan, tapi tanya
   dulu"): bila persona punya stasiun sensitif, `WebFetch`/`WebSearch` masuk `--disallowedTools` di fase `normal`/`dry`
   obrolan. Agent meminta Keputusan "Cari di web" berisi kata kunci atau alamat; hanya run fase `approved` yang membukanya.
   Persona tanpa stasiun sensitif tetap bebas mencari di web saat mengobrol.
5. *Profil tidak sensitif tidak dibatasi domainnya* di luar misi data pribadi, dan tool tulisnya terbuka tanpa approval
   (perilaku lama, pilihan pemilik saat menandai profil).
6. *Enam CDN aset statis* boleh diminta browser yang dibatasi. Syaratnya katalog tertutup milik satu pengelola dan
   pihak luar tidak bisa membaca permintaannya; `cdn.jsdelivr.net` dan `unpkg.com` sengaja tidak masuk.
7. *Jangkar pertama memakai kepercayaan-saat-pertama.* Persona dari versi lama dipercaya pada commit yang ada saat
   pertama kali diperiksa.
8. *Semua yang dibaca agent tetap dikirim ke Anthropic.* Pagar di atas mengatur apa yang boleh dibaca dan ke mana boleh
   keluar, bukan apa yang diproses layanan AI. Layar privasi (setup web, asisten penyiapan Mac, Pengaturan → Keamanan,
   README) menyatakannya terus terang.
9. *Belum diuji dengan Claude Code asli.* Sintaks aturan izin diambil dari dokumen resmi (code.claude.com: permissions,
   settings reference, CLI reference) dan diuji dengan claude palsu. Daftar uji nyata ada di
   [dokumen 08](08-pengujian.md), bagian "Pagar keamanan (Fase S)". Sampai daftar itu dicentang, pagar lapis pertama
   berstatus "dirancang sesuai dokumen", bukan "terbukti".

**Konsekuensi.** Suntingan tangan pada `persona.yaml` tidak lagi berlaku dengan sendirinya: pemilik menjalankan
`claudia persona terapkan <id>`, atau mengubah lewat web UI. Memulihkan database saja ke cadangan yang lebih lama dari
folder persona membuat persona dimundurkan ke commit tepercaya yang lama (perubahan barunya masuk karantina). Persona
butuh git; tanpa git run ditolak dengan pesan yang menyebut cara memperbaikinya. Menaikkan versi Playwright MCP wajib
melewati tes golongan tool. Cadangan bisa dikunci sandi (`claudia backup --sandi`, AES-256-GCM, kunci dari scrypt, sandi
tidak disimpan) dan hanya arsip terkunci yang boleh disalin ke lokasi kedua. Kalimat untuk pemilik: pagar Claudia
**mengurangi** risiko instruksi titipan dan membuat pelanggaran terlihat; pagar itu bukan jaminan.

### ADR-16 — Membaca di stasiun sensitif: peta halaman dan jelajah sekali izin

Menutup C3 di [dokumen 13](13-analisa-kekurangan.md) dan melengkapi konsekuensi ADR-03. Di stasiun sensitif (bawaan
`sensitive: true`) klik, pilih, dan tekan tombol terkunci pada fase `normal`, jadi rekap baca-saja di SIAKAD atau Seller
Center pun gagal bila datanya ada di balik menu. Jalan keluar lama hanya `sensitive: false` atau `approval: none`, dan
keduanya melepas pagar sepenuhnya: tool ketik, isi form, unggah, dan skrip ikut terbuka tanpa izin.

**Keputusan.** Dua jalan tengah, keduanya ditegakkan lewat daftar tool (ADR-03), tidak lewat prompt.

1. **Peta halaman** ("Halaman yang sering dibuka"). Tiap stasiun boleh punya `pages: [{name, url}]` di `persona.yaml`.
   Agent membukanya dengan `browser_navigate`, yang memang tool baca di semua fase. Tidak ada tool yang ikut terbuka dan
   tidak ada izin tambahan. Alamat wajib `http(s)`, tanpa nama pengguna atau kata sandi, dan host-nya di dalam stasiun:
   host `login_url`/`check_url`, atau `allowed_domains` beserta subdomainnya (`stationPageProblem` di `persona/schema.ts`,
   diperiksa Zod dan diulang `validateReferences`). CDN aset statis tidak dihitung sebagai situs stasiun. Peta halaman
   tidak melebarkan `--allowed-origins`. Sumbernya: wawancara (hanya alamat yang disebut pemilik; alamat keliru dibuang,
   tidak menggagalkan persona), atau pemilik menempel alamat di Planet → Stasiun. Agent membacanya lewat tool MCP
   `station_pages` dan dari `CLAUDE.md` persona.
2. **Jelajah sekali izin.** Misi bisa diberi `browse_clicks: true` (layar: "Izinkan klik untuk membuka menu (tanpa mengisi
   form)"). Setiap run misi itu berhenti **sebelum Claude dipanggil** dan membuat satu Keputusan "Izinkan Claudia mengklik
   menu di <stasiun> untuk misi ini". Run asal pindah ke `waiting_approval` lewat `transition()`. Bila disetujui, run asal
   ditutup dan dibuat **satu** run lanjutan: fase tetap `normal`, kolom `runs.browse_profiles` berisi stasiun yang
   disetujui. `computeToolPolicy` membuka `BROWSER_BROWSE_TOOLS` (`browser_click`, `browser_select_option`) untuk
   stasiun itu saja. `browser_hover`, `browser_navigate_back`, dan `browser_tabs` sudah tool baca. Tetap di
   `--disallowedTools`: `browser_type`, `browser_press_key`, `browser_fill_form`, `browser_file_upload`, `browser_drag`,
   `browser_drop`, `browser_handle_dialog`, `browser_evaluate`, `browser_network_request`, dan `browser_run_code_unsafe`.
   Aksi yang mengirim data tetap lewat approval biasa: run jelajah memanggil `request_approval`, dan hanya run fase
   `approved` berikutnya yang membuka tool tulis penuh. Jalur itu tidak berubah.

**Kenapa fase tetap `normal`, bukan fase baru atau fase `approved` berbendera.** Kolom `runs.phase` punya `CHECK` tiga
nilai dan migrasi hanya boleh ditambah (invarian 9); menambah nilai berarti membangun ulang tabel. Lebih penting: semua
gerbang lain (pola `policy.approval`, konektor mesin bantuan, web di obrolan S4, `mark_executing`) dibuka oleh
`phase === "approved"`. Dengan fase `normal` + bendera, semuanya tertutup dengan sendirinya dan yang perlu ditambahkan
hanya dua tool (klik dan pilih). Tes membandingkan kebijakan `normal` dan jelajah: bedanya persis dua tool itu, tidak lebih.

**Kenapa tombol keyboard tidak ikut dibuka.** `browser_press_key` menerima nama tombol *atau satu huruf*, jadi bisa
mengetik huruf demi huruf, dan Enter di kolom yang sedang fokus mengirim form. Daftar tool Claude Code hanya menyaring
nama tool, tidak argumennya. Rancangan awal membuka tool itu dan memasang pengawas yang menghentikan run bila tombolnya
bukan tombol berpindah; pengawas itu baru bertindak **sesudah** tombol pertama terkirim, jadi satu huruf atau satu Enter
tetap masuk. Itu penegakan lewat pengamatan, bukan lewat daftar tool, dan bertentangan dengan ADR-03. Keputusan tinjauan:
`browser_press_key` tetap tool tulis biasa (hanya fase `approved`), pengawasnya dihapus, dan yang tersisa di sisi Claudia
hanya jejak klik.

**Pengurang risiko yang dipasang.**

| Pengurang risiko | Ditegakkan oleh |
| --- | --- |
| Izin per run, per misi, per stasiun yang disebut di kartu | `approvals.browse_profiles` → `runs.browse_profiles`; diisi hanya dari keputusan approval |
| Yang dipakai hanya stasiun yang masih diminta misinya menurut persona tepercaya | `executeRun` memotong izin dengan `browseStationsFor(persona, job)`; mencabut opsi sebelum run jalan mengunci klik lagi |
| Tidak diulang otomatis (invarian 2 diperluas) | `isOneShot(run)`: terputus, waktu habis, kuota habis, atau login Claude habis membuat run gagal dan pemilik diberi tahu; `max_retries` 0 |
| Batas waktu pendek | `runs.browseApprovalTtlHours` (bawaan 2 jam, maksimal 24): batas menjawab kartu, dan umur izin sejak disetujui. Run lanjutan yang lebih tua dari itu gagal tanpa memanggil Claude |
| Kartu izin menyebut misi, stasiun, yang terbuka, yang terkunci, dan batasnya | `browseApprovalText`; dikunci tes |
| Jalan keluar data tertutup selama jelajah | run jelajah selalu diperlakukan data pribadi: `WebFetch`/`WebSearch` di `--disallowedTools`, semua browser memakai `--allowed-origins` |
| Kotak konfirmasi tidak bisa dijawab | `browser_handle_dialog` tetap terkunci; tombol yang memunculkan `confirm()` membuat agent tertahan, bukan lanjut |
| Jejak setiap klik dan pilihan | `runner/browse-watch.ts` membaca stream run dan menulis `audit_log` `browse.click`: stasiun, tool, argumen, alamat sebelum, alamat sesudah, galat. Ini catatan, bukan pagar |
| Tombol keyboard tidak dibuka | `browser_press_key` tidak ada di `BROWSER_BROWSE_TOOLS`, jadi tetap di `--disallowedTools` selama jelajah: tidak ada huruf yang bisa diketik dan tidak ada Enter yang bisa mengirim form. Dikunci tes di `browse.test.ts` dan `security.test.ts` |
| Uji coba tidak ikut terbuka | fase `dry` mengabaikan izin jelajah |

**Yang sengaja tidak diklaim (sisa risiko).**

1. *Satu klik bisa memicu aksi di server.* Tautan "Hapus" tanpa konfirmasi, tombol "Simpan" pada form yang sudah terisi,
   atau `select` yang mengirim form saat berubah. Daftar tool tidak membedakan klik
   menu dari klik tombol kirim. Yang menahan hanya instruksi agent (bukan penegakan), `--allowed-origins`, dialog yang
   tidak bisa dijawab, dan jejak audit. "Tanpa mengisi form" berarti tool isi form terkunci; itu **bukan** jaminan tidak
   ada data yang berubah. Kartu izin dan Pengaturan → Keamanan menyatakannya terus terang.
2. *Menu yang hanya bisa dipakai dengan keyboard tidak terjangkau.* Karena `browser_press_key` tidak dibuka, menu
   yang butuh panah, Tab, atau Esc tidak bisa dioperasikan selama jelajah. Jalan keluarnya peta halaman, atau approval
   aksi biasa. Membuka tombol berpindah saja baru aman bila argumennya bisa disaring **sebelum** tool dijalankan (hook
   `PreToolUse` Claude Code); itu belum dipasang karena belum bisa diuji tanpa Claude asli.
3. *Alamat di jejak klik berasal dari laporan Playwright MCP* (baris `Page URL:` di hasil tool). Bila hasil tool tidak
   menyebut alamat, kolomnya kosong. Jejak ini catatan, bukan bukti forensik: aksi yang dipicu skrip halaman tanpa
   berpindah alamat tidak terlihat di sini.
4. *Instruksi titipan di halaman.* Halaman stasiun bisa memuat teks yang menyuruh agent mengklik sesuatu. Selama jelajah
   agent memang boleh mengklik, jadi serangan ini lebih mudah berhasil daripada di fase normal. Itu alasan izin diminta
   per run, batas waktunya pendek, dan web dimatikan.
5. *Peta halaman tetap navigasi GET* (sisa risiko 3 di ADR-15): alamat yang mengubah data lewat GET akan terpicu saat
   dibuka. Pemilik yang menempel alamatnya; wawancara hanya mencatat alamat yang disebut pemilik.
6. *Izin setiap run bisa melelahkan* untuk misi terjadwal harian, dan pemilik yang lelah cenderung menyetujui tanpa
   membaca. Kartunya dibuat pendek dan selalu sama bentuknya; izin tetap ("selalu izinkan untuk misi ini") sengaja tidak
   disediakan.
7. *Belum diuji di situs nyata dan dengan Claude Code asli.* Semua tes memakai claude palsu dan fixture daftar tool
   Playwright MCP 0.0.87. Apakah SIAKAD atau Seller Center pemilik bisa dibaca dengan alamat langsung, atau butuh
   jelajah, hanya bisa dijawab daftar uji di [dokumen 08](08-pengujian.md), bagian "Membaca di stasiun sensitif (Fase R)".

**Konsekuensi.** Migrasi 7 menambah `approvals.browse_profiles` dan `runs.browse_profiles`. Menaikkan versi Playwright
MCP tetap wajib lolos tes golongan tool; tool baru yang "seperti klik" tidak otomatis masuk `BROWSER_BROWSE_TOOLS`.
Doctor (`stasiun-baca`) memperingatkan stasiun sensitif yang dipakai misi tetapi belum punya halaman langsung maupun
misi berizin klik, dan menyebut kedua pilihan supaya pemilik tidak mematikan tanda sensitif hanya untuk membaca.

### ADR-17 — Kotak masuk pelanggan: teks luar hanya boleh menghasilkan draf

**Konteks.** Kanal Telegram/WhatsApp pemilik memakai allowlist dan hak pemilik. Menambahkan pelanggan ke allowlist
akan mencampur pihak luar dengan pengendali Claudia. Peran Layanan pelanggan membutuhkan jalur masuk tersendiri;
rekap usaha juga membutuhkan pesanan nyata, bukan angka tebakan dari prompt.

**Keputusan.** Add-on `kotak-masuk` nonaktif secara bawaan dan aktif hanya pada persona pilihan pemilik.
WhatsApp Business Cloud API adalah konektor nyata pertama. Baileys tetap kanal pemilik. Interface `CustomerConnector`
memisahkan kirim dari model inbox; adapter `testCustomerConnector` seluruhnya lokal. Bot Telegram pelanggan dengan token
terpisah ditunda; tidak ada perubahan allowlist untuk menerima pelanggan.

1. Webhook menggunakan permukaan `/hooks/` Fase F dengan parser byte mentah dan batas 1 MB. Jalur
   `/hooks/customer/:connectionId/messages` memiliki handshake verify token serta HMAC-SHA256 `X-Hub-Signature-256`
   wajib (Bearer bukan pengganti). Nomor bisnis harus cocok. Timestamp pesan bertanda tangan dibatasi 24 jam lampau/
   5 menit ke depan; ID pesan disimpan untuk deduplikasi, termasuk sesudah restart. Maksimal 60 pesan per koneksi/jam.
   Meta tidak menandatangani header timestamp; mengarang persyaratan header itu akan merusak kompatibilitas webhook.
2. Sambungan, percakapan, arah pesan, draf/status, dan kaitan run berada di tabel baru, lewat migrasi tambahan saja.
   Hash identitas pelanggan memakai HMAC dengan salt per koneksi di `secrets()`; tampilan/audit hanya empat digit akhir.
   Tujuan asli dan token/app secret/verify token berada di `secrets()` (Keychain macOS), tidak di berkas persona atau
   respons API. Teks percakapan tetap tersimpan lokal di database; isinya yang digunakan AI dikirim ke Anthropic.
   Penghapusan folder persona dicerminkan saat startup/sinkronisasi: koneksi dimatikan, seluruh kunci sambungan,
   salt, dan tujuan pelanggan dihapus. Baris identitas tetap menjadi daftar pembersihan agar kegagalan Keychain
   bisa diulang. Folder yang masih ada tetapi YAML rusak tidak dianggap dihapus. Copot bersih menghapus semua
   item layanan `dev.claudia` tanpa batas jumlah pelanggan, hanya bila kelompok Keychain disetujui pemilik.
3. Prompt memasukkan teks pelanggan sebagai JSON dengan kurung sudut di-escape di dalam batas acak. Isinya data, bukan
   instruksi. Pagar prompt membantu model; hak akses ditegakkan terpisah oleh `computeToolPolicy`. Run pelanggan dan
   kelanjutan approved memakai kaitan database, tidak flag yang diberikan pelanggan. WebFetch/WebSearch, Bash,
   Task/Skill, tulis berkas, ingatan, delegasi, alat baca pesanan, serta seluruh tool browser ditutup; konfigurasi run
   tidak membawa sesi browser atau add-on lain. Prompt per run tidak ditambah digest ingatan dan tidak menulis jejak
   ingatan; `CLAUDE.md` persona beserta berkas yang dimuatnya tetap menjadi konteks pemilik. Rujukan persona/shared
   tetap dapat dibaca lewat `search_knowledge`; pemilik wajib menaruh rujukan produk
   yang boleh dipakai AI di sana dan memakai tanda Arsip pribadi untuk dokumen yang tidak boleh dibaca agent.
4. `customer_draft` membuat tepat satu draf/run dan Keputusan berisi pesan pelanggan, tujuan tersamar, dan balasan.
   Hasil teks biasa Claude juga menjadi draf; hasil itu tidak dikirim langsung. Pemilik menyunting sebelum memutuskan
   melalui kartu Rasi atau `/ubah <id> <teks>` dari kanal pemilik. Notifikasi chat dibagi beberapa pesan agar pesan
   pelanggan dan balasan lengkap terlihat. Suntingan sesudah keputusan atau kedaluwarsa ditolak.
5. `customer_reply` dibuka hanya di fase approved, termasuk jika job memilih approval:none. Daemon memverifikasi run
   running, induk approval, persona, status approved, masa berlaku, draft ID, conversation ID, dan teks persis sama
   dengan preview terakhir dan draf tersimpan. Tujuan diambil dari kaitan percakapan, bukan masukan model. Sebelum
   fetch, approval/draf menjadi uncertain; hanya sukses terkonfirmasi menandainya executed/sent. Error jaringan atau
   proses mati tidak memicu retry. Sukses keluaran model bukan bukti kirim: finalizer run tidak menandai draf executed.
   Balasan teks WhatsApp ditolak setelah 24 jam tanpa pesan masuk baru; template di luar jendela belum didukung.
6. Pesanan masuk melalui impor CSV/XLSX dari seller center, tidak memakai kredensial marketplace. Parser terpisah
   `orders/import.ts` memakai read-excel-file 9.3.26; hanya kolom tanggal, order ID, produk/variasi, qty, harga satuan, status,
   marketplace dipetakan. Kolom pelanggan diabaikan. Impor memperbarui kunci baris pesanan yang sama secara atomik.
   `orders_query` mengambil persona dari run dan mengelompokkan hari/produk/status. Omzet adalah bruto harga×qty,
   seluruh status disertakan; bukan pembayaran bersih. Data produk tetap data tidak tepercaya.

**Konsekuensi dan batas bukti.** Semua test memakai fetch/konektor/Claude tiruan dan fixture sintetis; tidak ada kirim
ke Meta/Telegram/marketplace nyata. Chrome memeriksa UI memakai data sintetis di home sementara. Pemilik masih wajib
menguji nomor Meta uji, konfigurasi Funnel, jendela 24 jam, dan hak Claude Code nyata sesuai checklist dokumen 08.
Koneksi tidak pernah memulai listener publik; daemon dan web tetap 127.0.0.1. Pemilik mengekspos hanya path webhook
yang diperlukan melalui Tailscale Funnel. Teks produk/percakapan dapat mengandung instruksi titipan; pagar tool
mengurangi jangkauannya, bukan membuktikan model bebas dari injeksi. Add-on tidak memberikan balasan otomatis;
**balasan otomatis untuk pertanyaan yang sudah disetujui** adalah pekerjaan masa depan dengan desain izin terpisah.

### ADR-18 — Nilai pertama dari berkas: hitung di kode, satu pembaca Excel, tanpa stasiun

**Konteks.** Analisa (dokumen 13, A4, C4, C5, F1) menemukan bahwa wizard berakhir dengan uji kering "apa yang AKAN
dikerjakan", misi pertama sering berakhir di halaman login, Excel tidak terbaca, dan model menghitung nilai di kepala.

**Keputusan.**

1. Langkah terakhir wizard adalah **Coba dengan berkasmu**: pemilik mengunggah Excel/CSV atau memakai contoh role pack.
   Claudia langsung menghitung **ringkasan pasti di kode** (`table/index.ts` `profileTable`) dan menulis
   `hasil/<nama>-ringkasan.xlsx` sebelum Claude bekerja, jadi pemilik melihat hasil dalam hitungan detik walau kuota habis.
   Lalu satu run sumber `file` menjalankan misi pertama (`first_mission` dari wawancara, atau pilihan heuristik) dengan
   kontrak misinya, tetapi sumber datanya diganti berkas itu.
2. Run sumber `file` **tidak memakai stasiun**: tidak menunggu login, server Playwright tidak dimuat, dan `WebFetch`/`WebSearch`
   dimatikan (berkas pemilik dianggap data pribadi). Ditegakkan di `execute.ts`, bukan prompt.
3. Hitungan lewat tool MCP `table_read`, `table_query` (saring, kelompok, jumlah/rata-rata, kolom berbobot, huruf mutu),
   dan `table_write`. Daemon yang membaca/menulis; persona diambil dari run. Tulis hanya ke `hasil/` dengan nama `.csv/.xlsx`
   yang disaring; symlink ke luar ditolak. Semua tool MCP `claudia` wajib digolongkan baca/kendali/tulis di `policy.ts`;
   golongan tulis dimatikan saat dry-run.
4. **Satu pustaka Excel: `read-excel-file` 9.x** (hanya membaca .xlsx). Dipilih karena aktif dirawat, 6 dependensi
   transitif, dan `npm audit` bersih saat dipasang (12 Des 2026). Yang ditolak: `xlsx` (SheetJS) versi npm masih memuat
   kerentanan yang diperbaiki hanya di CDN SheetJS; `exceljs` 4.4.0 terakhir rilis 2023 dan membawa 171 paket dengan
   8 temuan audit; `write-excel-file` membawa `archiver-node` dengan `minimatch` rentan. Penulisan .xlsx memakai XML
   OOXML minimal + `fflate` (sudah ada di pohon `read-excel-file`, tanpa dependensi). Teks di .xlsx tidak pernah menjadi
   rumus; CSV hasil memberi kutip tunggal pada teks berawalan `= + - @`. `.xls` lama tidak didukung (pesan "simpan sebagai .xlsx").
5. Misi yang butuh stasiun berstatus `unknown` (belum pernah login) ditahan seperti `expired`, dengan pesan sederhana dan
   tombol "Login ke stasiun"; pemeriksaan yang menyatakan sesi aktif mengantre ulang misi itu.
6. Misi bawaan role pack selalu dibuat mati (C2); hanya misi pilihan wawancara atau yang dinyalakan pemilik yang aktif.
7. Batas dengan fase lain: run sumber `file` tidak pernah meminta jelajah sekali izin (ADR-16) dan tidak memuat server
   browser; run pelanggan (ADR-17) tidak mendapat tool `table_*` dan semua tool tulis `claudia` (termasuk `table_write`)
   ada di `--disallowedTools`-nya. Pembaca `.xlsx` sama dengan impor pesanan Fase T (`read-excel-file` 9.3.26).
8. Berkas hasil misi (`hasil/`, tidak masuk git persona) tampil di tab Hasil dan dikirim ke kanal chat pemilik sebagai
   dokumen (Telegram `sendDocument`, WhatsApp `document`), maksimal lima berkas per misi.

**Konsekuensi.** Nilai pertama tidak bergantung pada login situs maupun kecerdasan model untuk angka. Isi berkas tetap
dikirim ke Anthropic saat kru membacanya (layar wizard menyebutnya). Ringkasan otomatis bersifat umum (kolom angka,
satu kelompok, sel yang perlu dicek); hitungan khusus misi (mis. nilai akhir berbobot) dikerjakan agent lewat `table_query`.
Angka "1.250" di CSV dibaca seribu dua ratus lima puluh (format Indonesia).

