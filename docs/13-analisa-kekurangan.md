# 13 — Analisa kekurangan Claudia

Tanggal: 2026-12-12. Penulis: Claude Fable (peninjau produk + teknik). Dasar: kode `main` di `a8fec5d`; nomor baris dokumen mengikuti `8ed38b8`.

**Cara kerja analisa ini.** Hanya membaca: `CLAUDE.md`, `README.md`, dokumen 00–12, `docs/bukti/*`, laporan fase, dan kode
(`gen/`, `runner/`, `policy.ts`, `approvals.ts`, `knowledge.ts`, `scheduler.ts`, gateway, `role-packs/`, `addons/`, wizard
persona, layar keputusan, Ruang mesin, `apps/mac`, `install.sh`). Tidak ada yang dijalankan. Temuan bertanda **(perlu uji)**
adalah kesimpulan dari pembacaan kode yang belum dibuktikan dengan Claude Code asli.

Singkatan path: `core/` = `packages/core/src/`, `daemon/` = `apps/daemon/src/`, `web/` = `apps/web/`, `mac/` = `apps/mac/`.

**Perkembangan Fase T:** E7/M2 kini memiliki add-on kotak masuk WhatsApp Business resmi dengan alur draf → izin → kirim,
teruji memakai konektor/Claude tiruan dan Chrome. Langkah awal M1 berupa impor CSV/XLSX empat marketplace dan rekap
pesanan sudah tersedia; API pesanan/stok/chat langsung belum dibuat. Pengujian nomor Meta nyata masih menunggu pemilik.
Lihat [tiket T1–T5](07-roadmap-tiket.md#fase-t--kotak-masuk-pelanggan-dan-data-marketplace),
[ADR-17](09-keputusan.md#adr-17--kotak-masuk-pelanggan-teks-luar-hanya-boleh-menghasilkan-draf), dan
[bukti Fase T](bukti/T-validasi.md). Temuan di bawah tetap merekam keadaan saat analisa awal.

**Perkembangan Fase U:** bagian 3 nomor 3 (putaran harian di HP) dikerjakan: D2, D3, E2, E4, E5 beres; H2 dan H3
sebagian. Diuji dengan klien Telegram/WhatsApp tiruan; uji HP asli menunggu pemilik. Lihat
[tiket U1–U7](07-roadmap-tiket.md#fase-u--putaran-harian-di-hp) dan [bukti Fase U](bukti/u-putaran-harian.md).

Sedang dikerjakan dan tidak diusulkan ulang di sini: **Fase J** (input suara: whisper.cpp lokal, tombol mikrofon, pesan suara
Telegram/WhatsApp) dan **wawancara v2** (berbasis slot, pengarahan peran, role pack marketplace dan CS). Bagian B berisi bukti
keadaan sekarang dan kritik atas rencana itu. **Fase K** (ingatan) dan **Fase L** (delegasi lewat Orca, konektor Gmail/Slack) masuk
rencana (`docs/11-rencana-produk.md:29-31`) setelah analisa ini dimulai; keduanya tidak dinilai di sini.

## 1. Ringkasan

Hari ini Claudia belum siap dipakai orang awam: belum ada satu misi pun yang pernah berjalan dengan Claude asli, situs asli,
atau Telegram asli, karena semua bukti memakai Claude palsu (`docs/bukti/e2e-akhir.md:192-194`; `docs/catatan-uji.md` masih kosong).
Kerangkanya kuat dan teruji rapi di lingkungan uji: antrean dan mesin status, approval dua fase, pembaruan dengan rollback,
copot bersih, dan UI Rasi.
Isinya yang lemah: wawancara dangkal dan peran dipilih sebelum wawancara, misi hasil generator hanya satu kalimat, add-on hanya
dua, dan di situs sensitif agent tidak boleh klik sehingga laporan baca-saja pun sering tidak bisa dibuat.
Jalur pasang "paling mudah" (`.dmg`) tidak memasang Claude Code, Chrome, atau `npx`, jadi pemilik awam tetap berakhir di
Terminal, dan nilai pertama dalam 10 menit tidak tercapai lewat jalur mana pun.
Beberapa janji keamanan lebih kuat di dokumen daripada di kode (berkas kebijakan bisa ditulis agent, navigasi dan WebFetch
tidak dipagari) dan harus diuji sebelum nilai mahasiswa atau data pelanggan sungguhan masuk.

## 2. Tabel kekurangan

Prioritas: **P0** = memblokir pemakaian oleh orang awam atau merusak janji inti; **P1** = penting; **P2** = nanti.

### A. Pemasangan sampai nilai pertama

| # | Masalah konkret (bukti) | Dampak bagi pemilik | Prio | Usulan singkat |
| --- | --- | --- | --- | --- |
| A1 | Fase A (verifikasi di Mac sungguhan) belum pernah dijalankan. Gerbangnya ada di `docs/07-roadmap-tiket.md:8-10`, `docs/00-index.md:23` meminta Fase A sebelum fitur baru, tetapi `docs/catatan-uji.md` hanya berisi kepala tabel dan seluruh checklist `docs/08-pengujian.md:234-281` belum dicentang. Uji E2E memakai Claude palsu yang dibungkus skrip (`docs/bukti/e2e-akhir.md:9-12`). | Tidak ada yang tahu apakah pemasangan, izin tool, login situs, atau Telegram bekerja. Orang awam akan menjadi penguji pertama. | P0 | Jalankan Fase A sekarang dengan satu persona nyata; catat hasil di `catatan-uji.md`; hentikan fitur baru sampai selesai. |
| A2 | Jalur `.dmg` tidak membawa prasyarat. Bundel hanya menyalin biner `node` (`mac/scripts/bundle.sh:43`), sedangkan browser dijalankan lewat `npx` (`core/browser.ts:41`) dengan PATH layanan yang tidak punya `npx` kecuali Homebrew sudah ada (`mac/Resources/launch-agent.mjs:12-13`). Asisten penyiapan langkah 4 hanya memberi tombol "Login di Terminal" dan tautan panduan berbahasa Inggris (`mac/Sources/Claudia/SetupAssistant.swift:196-203`). Chrome, `pdftotext`, dan git hanya dipasang oleh `install.sh:160-223`. | Pemilik yang memilih jalur "paling mudah" (`README.md:34-37`) mendapat aplikasi yang terbuka tetapi misi browser gagal, PDF tidak terindeks, dan Claude Code harus dipasang sendiri. | P0 | Sertakan `npx`/npm atau paket Playwright MCP di bundel; biarkan asisten memasang Claude Code dan Chrome dengan satu tombol; doctor menandai yang kurang dengan tombol perbaikan, bukan perintah. |
| A3 | Jalur Terminal butuh akun GitHub dengan akses repo privat dan `gh auth login` (`README.md:41-47`), Xcode CLT, Homebrew, `sudo pmset`, lalu login Claude di "jendela Terminal BARU … ketik /exit" (`install.sh:242-256`). Gerbang resminya sendiri "< 30 menit" (`docs/07-roadmap-tiket.md:10`). | Dosen atau pemilik UMKM tidak akan melewati ini sendiri. | P1 | Terima sebagai jalur teknisi; arahkan orang awam ke `.dmg` setelah A2 beres, atau sediakan pemasangan oleh orang lain (prompt agent di README sudah baik). **Selesai (2026-12-14):** repo publik; `curl … \| bash` atau `git clone` tanpa akun GitHub, prompt agent diperbarui. |
| A4 | Tidak ada nilai pertama tanpa login situs. Setelah "Luncurkan", wizard hanya memicu uji coba (`web/game/create/StepPlanetBirth.tsx:102`) yang prompt-nya "rangkum apa yang AKAN kamu lakukan" (`core/gen/generate.ts:244`). Stasiun yang belum pernah login berstatus `unknown` dan tidak diblokir (`core/runner/execute.ts:91` hanya memeriksa `expired`), jadi misi pertama berakhir di halaman login. Login harus dilakukan di layar Mac mini (`core/browser.ts:74`). | Setelah wawancara panjang, pemilik tidak menerima hasil kerja apa pun. Kesan pertama: "tidak terjadi apa-apa". | P0 | Akhiri wizard dengan satu hasil nyata yang tidak butuh login (lihat bagian 3 nomor 2); tambahkan langkah "Login ke stasiun" sebelum Luncurkan; blokir misi yang stasiunnya `unknown` dengan pesan jelas. |
| A5 | README menyuruh "klik kanan → Buka" untuk aplikasi bertanda tangan ad-hoc (`README.md:37`). Di macOS 15 jalan pintas itu sudah dihapus Apple; pemilik harus lewat Pengaturan Sistem → Privasi & Keamanan → Buka Saja **(perlu uji)**. Mesin pengembang sendiri macOS 15 (`docs/06-mac-app.md:150`). | Aplikasi tampak "rusak" pada percobaan pertama. | P1 | Uji di Mac lain; perbarui petunjuk; pertimbangkan Developer ID (USD 99/tahun, `docs/11-rencana-produk.md:46`) sebagai syarat rilis ke orang awam. |
| A6 | Layanan adalah LaunchAgent, yang baru hidup setelah pemilik login ke macOS. Doctor menyarankan FileVault menyala (`core/doctor.ts:158`), yang mematikan login otomatis. Tidak ada dokumen yang membahas login otomatis. | Setelah listrik padam, Mac mini menyala lagi tetapi Claudia mati sampai seseorang mengetik password di depan Mac **(perlu uji)**. Tidak ada yang memberi tahu pemilik (lihat H3). | P1 | Putuskan satu sikap dan tulis di panduan: FileVault mati + login otomatis untuk Mac mini khusus, atau FileVault menyala dengan risiko ini dijelaskan. |

### B. Wawancara dan pengarahan peran

| # | Masalah konkret (bukti) | Dampak bagi pemilik | Prio | Usulan singkat |
| --- | --- | --- | --- | --- |
| B1 | Kedalaman ditentukan model, bukan sistem. Babak ditutup "saat satu babak cukup informasinya" (`core/gen/interview.ts:55-61`) tanpa daftar hal yang wajib diketahui. Kode menerima nomor babak apa pun dari model (`interview.ts:134-140`: tidak memeriksa `n` sama dengan babak aktif), jadi babak bisa dilompati; ringkasan yang hilang diabaikan diam-diam (`:138`). Panduan per babak hanya 1–4 pertanyaan (`role-packs/bisnis/pack.yaml:10-42`; `role-packs/umum/pack.yaml:9-34` satu pertanyaan per babak). | Wawancara bisa selesai dalam beberapa giliran dengan jawaban dangkal. Persona yang lahir generik. Ini keluhan pemilik produk yang sudah diketahui. | P0 | Sedang dikerjakan (wawancara v2). Lihat kritik di bawah tabel. |
| B2 | Peran dipilih sebelum wawancara. `startInterview` mewajibkan `rolePack` (`interview.ts:68-70`; `daemon/server.ts:309-315`), dan pilihannya hanya dosen, bisnis, developer, umum. Role pack bisnis mencampur penjualan, layanan pelanggan, dan konten dalam satu peran (`role-packs/bisnis/pack.yaml:3-9`). | Penjual marketplace, admin CS, dan pemilik toko fisik diperlakukan sama. Claudia tidak pernah bertanya "saya sebaiknya jadi apa untukmu". | P0 | Sedang dikerjakan. Jadikan role pack **hasil** wawancara pembuka, bukan masukan. |
| B3 | Setiap giliran menjalankan proses `claude -p` baru dan menunggu jawaban utuh, batas 300 detik (`interview.ts:112-121`); UI memanggil sekali lalu memuat ulang (`web/game/create/PersonaCreateWizard.tsx:123-124`). Tidak ada streaming. | Jeda panjang tanpa tanda hidup di setiap pertanyaan; pemilik mengira macet. | P1 | Sudah diputuskan (chat streaming di web). Pastikan giliran pertama terasa cepat. |
| B4 | Pewawancara tidak bisa melihat bukti. Tool hanya `Read` di folder wawancara (`interview.ts:116-117`); tidak ada unggah berkas atau membuka situs selama wawancara. | Claudia menebak bentuk data (kolom nilai, format pesanan) dari cerita, lalu menulis misi yang tidak cocok dengan kenyataan. | P1 | Izinkan unggah contoh (rekap nilai, ekspor pesanan, tangkapan layar) di tengah wawancara dan pakai sebagai isi slot. |
| B5 | Persona tidak bisa diwawancarai ulang. Pesan galat merujuk "interview --update dari halaman Persona" (`daemon/server.ts:314`) yang tidak ada di kode. Mengubah misi berarti menyunting YAML di Ruang mesin (`web/app/mesin/persona/[id]/page.tsx:82-90`); layar planet hanya bisa jalankan dan aktif/nonaktif. | Persona membeku di hari pertama. Orang awam tidak bisa menambah atau memperbaiki misi. | P1 | "Ajari lagi": lanjutkan wawancara pada persona yang ada; formulir misi sederhana (apa, kapan, dari mana, perlu izin atau tidak). |
| B6 | Transkrip untuk ekstraksi dipotong dari depan (`interview.ts:208`, 60.000 karakter terakhir). Bila giliran gagal, pesan pemilik sudah tersimpan (`:109`) dan akan ganda saat dicoba lagi. | Wawancara panjang justru kehilangan babak awal (identitas, rutinitas). | P2 | Ekstraksi dari isi slot, bukan dari transkrip mentah. |

**Kritik atas rencana wawancara v2.** Arah slot dan pengarahan peran sudah benar. Lima hal yang menentukan berhasil atau tidaknya:

1. Slot harus menghasilkan **kontrak misi**, bukan hanya profil: sumber data (berkas atau URL persis), langkah, bentuk keluaran,
   penerima, kapan minta izin, dan apa yang dilakukan bila gagal. Tanpa itu C1 tetap terjadi walau wawancara lebih dalam.
2. "Lengkap" perlu diukur kode, bukan dirasakan model: babak baru boleh ditutup bila slot wajib terisi, dan nomor babak divalidasi.
3. Uji penerimaan harus memakai Claude asli dengan pemilik tiruan berskenario (dosen yang irit kata, penjual yang melantur).
   Claude palsu menutup babak setelah dua giliran (`docs/bukti/e2e-akhir.md:150`), jadi tidak membuktikan kedalaman.
4. Role pack marketplace dan CS tidak bernilai tanpa jalan masuk data: CS butuh kanal pelanggan (E7) dan marketplace butuh
   klik di Seller Center (C3). Kerjakan keduanya bersamaan, atau jujur di wawancara tentang apa yang belum bisa.
5. Beri batas lelah: tampilkan kemajuan slot dan izinkan "cukup dulu, mulai dari satu misi".

### C. Mutu persona dan misi yang dihasilkan

| # | Masalah konkret (bukti) | Dampak bagi pemilik | Prio | Usulan singkat |
| --- | --- | --- | --- | --- |
| C1 | Prompt misi satu kalimat. Bawaan: "Rekap pesanan dan omzet hari ini, lalu kirim ringkasannya ke pemilik." (`role-packs/bisnis/pack.yaml:70`), "Rekap tugas yang masuk minggu lalu per kelas…" (`role-packs/dosen/pack.yaml:87`). Spesifikasi ekstraksi hanya meminta `"prompt": string` (`interview.ts:168-170`), dan skema hanya mewajibkan tidak kosong (`core/persona/schema.ts:45`). Tidak ada sumber, langkah, format keluaran, atau penanganan gagal. | Misi tanpa pengawasan akan menebak: dari mana pesanan diambil? Hasil berubah-ubah tiap malam atau berisi "saya tidak menemukan data". | P0 | Wajibkan kontrak misi (lihat kritik nomor 1) dalam skema dan tolak ekstraksi yang tidak mengisinya. |
| C2 | Misi bawaan role pack selalu ikut. `mergeWithPack` menggabungkan `d.jobs` dengan hasil wawancara (`core/gen/generate.ts:44`) dan `enabled` bawaannya `true` (`schema.ts:53`). Wizard memanggil generate tanpa `enableJobs` (`StepPlanetBirth.tsx:57-58`), jadi semua misi aktif begitu persona ditulis, sebelum "Luncurkan". | Pemilik toko fisik tetap mendapat "Rekap pesanan harian" pukul 21:00 yang memakan kuota dan mengirim laporan kosong. | P1 | Misi bawaan hanya sebagai usulan mati; aktif setelah pemilik memilih di layar Luncurkan. |
| C3 | Di stasiun sensitif (bawaan `sensitive: true`, `schema.ts:68`), klik, ketik, pilih, dan tekan tombol diblokir pada fase normal (`core/policy.ts:7-17`, `:77-88`). ADR-03 mengakuinya: "navigasi yang butuh klik … juga terblokir" (`docs/09-keputusan.md:17-18`). Jalan keluarnya hanya `sensitive: false` atau `approval: none`, yang mematikan pagar sepenuhnya. | Seller Center, SIAKAD, dan e-learning modern butuh klik untuk membuka menu, memilih kelas, atau berpindah halaman. Rekap baca-saja pun gagal, atau pemilik dipaksa melepas pengaman. | P0 | Buktikan dulu di situs nyata. Lalu sediakan jalan tengah: "peta halaman" berisi URL langsung per situs, atau sesi jelajah yang disetujui sekali per misi dengan pengiriman form tetap dikunci. **Fase R (ADR-16): keduanya sudah dibuat dan diuji dengan claude palsu; bukti di situs nyata belum ada.** |
| C4 | Keluaran berkas tidak sampai ke pemilik. Agent disuruh menyimpan CSV di `hasil/` (`role-packs/dosen/pack.yaml:65,72`; `bisnis/pack.yaml:57`), tetapi tidak ada layar yang menampilkan folder itu dan Telegram hanya mengirim teks (`daemon/gateway/telegram.ts:72-77`). | Rekap nilai 40 mahasiswa ada di disk Mac mini; pemilik hanya melihat ringkasan teks yang dipotong. | P1 | Tab "Hasil" di planet dan kirim berkas ke Telegram. |
| C5 | Tidak ada alat hitung. `Bash` tidak diizinkan (`policy.ts:20-34`), jadi "asisten nilai" menghitung nilai akhir per mahasiswa di dalam kepala model (`role-packs/dosen/pack.yaml:69-73`). | Salah hitung pada nilai adalah kesalahan paling mahal bagi dosen, dan sulit terlihat di tabel panjang. | P1 | Tool MCP kecil untuk tabel (jumlah, bobot, pembulatan) atau hitung di kode dari CSV; tampilkan rumus dan pemeriksaan total di kartu izin. |
| C6 | Uji coba tidak membuktikan misi bekerja: tanpa tulis, tanpa izin, hanya rencana (`generate.ts:244`; `policy.ts:119-121`). Statusnya tetap "berhasil". | Pemilik melihat centang hijau lalu kecewa saat misi sungguhan gagal. | P1 | Uji coba harus sampai membaca sumber data nyata dan menampilkan contoh keluaran; beri status "belum bisa" bila sumber tak terjangkau. |
| C7 | Templat menyebut "Peta halaman penting tiap situs disimpan di `knowledge/sites/`" (`role-packs/_templates/CLAUDE.md.hbs:40`), tetapi tidak ada kode yang membuat atau mengisinya. | Agent mencari berkas yang tidak ada di setiap run. | P2 | Hapus kalimatnya, atau wujudkan sebagai bagian dari C3. |
| C8 | Tidak ada jalur umpan balik. Pemilik tidak bisa menandai "hasil ini salah" agar misi diperbaiki. | Kesalahan yang sama berulang tiap jadwal. | P2 | Tombol "kurang tepat" di laporan misi yang menambah catatan ke kontrak misi. |

### D. Keandalan

| # | Masalah konkret (bukti) | Dampak bagi pemilik | Prio | Usulan singkat |
| --- | --- | --- | --- | --- |
| D1 | Dua run boleh berjalan bersamaan (`core/config.ts:14`), tanpa kunci per persona atau per stasiun (`core/runs/repo.ts:147-177`), padahal tiap stasiun memakai satu folder profil Chrome (`core/browser.ts:39`). Jendela login yang lupa ditutup juga mengunci profil (`browser.ts:74`). | Misi browser gagal acak saat jadwal bertabrakan atau saat pemilik sedang chat **(perlu uji)**. | P1 | Satu run per stasiun; pesan "tutup jendela login" bila profil terkunci. |
| D2 | Kuota habis pada instalasi satu akun tidak diberitahukan. Run ditunda 30 menit berulang sampai 24 jam (`core/runner/execute.ts:212-221`, `config.ts:74`) tanpa panggilan `notifier`. Pemberitahuan hanya ada di jalur multi-akun (`:227`). | Pemilik menerima "⏳ Sedang dikerjakan" lalu sunyi berjam-jam. | P1 | Kirim satu pesan: "energi habis, dilanjutkan sekitar pukul X". **Beres, Fase U (U4)**: satu kabar habis per jendela + satu kabar pulih. |
| D3 | Izin kedaluwarsa setelah 24 jam (`config.ts:75`) tanpa pengingat; `expireApprovals` hanya memancarkan event (`core/approvals.ts:175-187`, dipanggil di `core/scheduler.ts:51`). | Permintaan yang masuk Jumat sore hangus Sabtu sore; pekerjaan yang sudah disiapkan terbuang tanpa kabar. | P1 | Pengingat sebelum kedaluwarsa dan pesan saat hangus dengan tombol "siapkan lagi". **Beres, Fase U (U3)**: pengingat sekali (bawaan 3 jam), kabar hangus + "Siapkan lagi" (run baru fase normal). |
| D4 | Fase `approved` membuka **semua** tool tulis di semua stasiun sensitif (`policy.ts:83-85`); "kerjakan HANYA aksi yang disetujui" hanyalah kalimat prompt (`approvals.ts:134-141`). Bila run sukses, izin ditandai `executed` walau agent tidak pernah memanggil `mark_executing` (`execute.ts:344-352`). | Yang disetujui pemilik (pratinjau) tidak terikat dengan yang dikerjakan; catatan "sudah dikerjakan" bisa tidak benar. | P1 | Buka hanya stasiun yang disebut izin; tandai `executed` hanya dari `mark_executed`, selain itu "perlu diperiksa". |
| D5 | Tanpa kanal chat, pemberitahuan pemilik hanya masuk log (`core/notify.ts:46`), termasuk "login kedaluwarsa" dan "login Claude habis". | Pemilik yang hanya memakai web tidak tahu otomasi berhenti. | P2 | Simpan sebagai transmisi tersemat di Rasi dan notifikasi Mac. |

### E. Kanal (Telegram, WhatsApp)

| # | Masalah konkret (bukti) | Dampak bagi pemilik | Prio | Usulan singkat |
| --- | --- | --- | --- | --- |
| E1 | Pesan suara dibalas "butuh add-on Transkripsi. Aktifkan di menu Add-on" (`telegram.ts:49-51`), padahal add-on itu tidak ada (`addons/` hanya `dewan-keputusan`, `second-opinion`, `_contoh`). | Petunjuk ke menu yang tidak berisi apa-apa. | — | Sedang dikerjakan (Fase J). Sampai selesai, ganti teksnya menjadi jujur. |
| E2 | Foto tidak ditangani sama sekali (tidak ada handler `message:photo`; hanya teks, dokumen, suara di `telegram.ts:32-51`). Dokumen selalu masuk Arsip (`:37-47`) dan tidak bisa menjadi bahan tugas ("rekap berkas ini"). | Tangkapan layar pesanan atau foto nota, cara kerja utama UMKM, hilang tanpa balasan. | P1 | Terima foto; tanya "simpan ke Arsip atau kerjakan sekarang?". **Beres, Fase U (U5)**: foto Telegram/WhatsApp → simpan ke Arsip atau kerjakan. Dokumen tetap langsung ke Arsip. |
| E3 | Hasil dikirim sebagai teks polos, dipotong di 3.500 karakter (`notify.ts:66-69`), tanpa format dan tanpa berkas. | Tabel rekap tampil sebagai garis dan pipa lalu terpotong. | P1 | Pecah pesan panjang, kirim tabel sebagai berkas atau gambar, sertakan tautan laporan. |
| E4 | Kartu izin Telegram memuat pratinjau mentah yang ikut dipotong 3.500 karakter (`telegram.ts:78-90`), tanpa tautan ke layar keputusan, dan tombol Setujui langsung berlaku tanpa konfirmasi. | Dosen bisa menyetujui input nilai 40 mahasiswa setelah melihat 15 baris. Ini titik paling berisiko dari seluruh alur. | P1 | Bila pratinjau terpotong, jangan tampilkan tombol Setujui; beri tautan "Lihat lengkap" atau kirim pratinjau sebagai berkas. **Beres, Fase U (U2)**: tanpa Setujui bila terpotong + tautan; setujui selalu dua langkah dengan kode di daemon. |
| E5 | Bahasa chat teknis: `/jobs`, `/run <job>`, "Run terakhir: #5 …" (`daemon/gateway/commands.ts:37-47`, `:63-74`), "🔐 Approval #12 — persona dosen" (`telegram.ts:81`), "Job \"rekap-harian\" (bisnis) gagal" (`execute.ts:337`, `:356-359`). Ini melanggar glosarium (`docs/03-desain-rasi.md:113-129`) dan invarian 10. | Kanal yang paling sering dipakai justru yang paling tidak ramah. | P1 | Pakai judul misi dan nama persona; ganti istilah sesuai glosarium; tombol menu sebagai pengganti perintah. **Beres, Fase U (U1)**: `core/pesan.ts`, perintah Indonesia + alias lama, menu Telegram, tes pemindai kata. |
| E6 | QR WhatsApp tidak tampil di mana pun. Kode disimpan ke `kv` (`daemon/gateway/whatsapp.ts:38-41`) dengan `printQRInTerminal: false` (`:35`), tidak ada endpoint yang membacanya (rencana A6, `docs/07-roadmap-tiket.md:38-40`, belum dibuat). Ruang mesin berkata "scan QR yang muncul di log" (`web/app/mesin/pengaturan/page.tsx:179`), sedangkan log berkata QR "tersedia di web UI". Pemasangan pun lewat CLI (`claudia channel whatsapp-install`). | WhatsApp, kanal utama di Indonesia, tidak bisa disambungkan oleh siapa pun tanpa membuka database. | P1 | Endpoint QR dan tampilan di Pengaturan Rasi; pasang paket dari tombol. Tetap jelaskan risiko blokir Baileys (`whatsapp.ts:5-10`). |
| E7 | Kedua kanal hanya melayani pemilik di allowlist (`telegram.ts:20-30`; `whatsapp.ts:58-61`). Tidak ada kanal yang menerima pesan **pelanggan**. Agent "Layanan pelanggan" (`role-packs/bisnis/pack.yaml:58-63`) tidak punya sumber pertanyaan. | Peran CS belum bisa ada: Claudia tidak pernah melihat chat pelanggan. | P0 untuk peran CS | Kotak masuk pelanggan (WhatsApp Business resmi atau chat marketplace) dengan alur "draf → izin → kirim". |

### F. Arsip (knowledge)

| # | Masalah konkret (bukti) | Dampak bagi pemilik | Prio | Usulan singkat |
| --- | --- | --- | --- | --- |
| F1 | Yang terbaca: teks, PDF lewat `pdftotext`, dan Word/RTF/Pages lewat `textutil` (`core/knowledge.ts:8`, `:22-34`). Excel dan PowerPoint tidak dibaca; PDF hasil pindai menghasilkan teks kosong (tanpa OCR); `pdftotext` tidak ada pada jalur `.dmg` (A2). UI hanya mendapat `indexed: false`. | Daftar harga, stok, dan rekap nilai hampir selalu Excel; surat edaran kampus sering berupa pindaian. Dokumen "tersimpan" tetapi tidak pernah ditemukan. | P1 | Baca `.xlsx` (ubah ke CSV per lembar), OCR bawaan macOS untuk pindaian, dan pesan jelas "belum bisa dibaca" beserta sebabnya. |
| F2 | Pencarian memakai FTS5 dengan kata-kata di-OR dan awalan (`knowledge.ts:84-98`), satu dokumen satu baris dipotong 2 juta karakter (`:53`), cuplikan 24 token. Tanpa pemotongan per bagian. | Pertanyaan dengan kata berbeda dari dokumen ("pengembalian barang" lawan "retur") tidak ketemu; agent harus membaca seluruh berkas. | P2 | Potong per bagian dan kembalikan bagian utuh; ukur dulu dengan 20 pertanyaan nyata sebelum menambah pencarian makna. |

### G. Keputusan dari HP

| # | Masalah konkret (bukti) | Dampak bagi pemilik | Prio | Usulan singkat |
| --- | --- | --- | --- | --- |
| G1 | Layar keputusan web sudah baik (pratinjau tabel, jeda 1 detik, catatan). Tetapi membukanya dari HP butuh Tailscale di HP dan PIN, dan satu-satunya dorongan ke HP adalah Telegram, yang kartunya bermasalah (E4). Aksi notifikasi Mac belum diuji lewat GUI (`docs/laporan-fase-d.md:95`). | Jalur aman (web) berat dijangkau; jalur mudah (Telegram) kurang aman. | P1 | Perbaiki E4 dan D3 lebih dulu; tautan sekali pakai dari Telegram ke layar keputusan. |

### H. Pemantauan untuk pemilik awam

| # | Masalah konkret (bukti) | Dampak bagi pemilik | Prio | Usulan singkat |
| --- | --- | --- | --- | --- |
| H1 | Pesan gagal memuat teks mentah: "Claude melaporkan error. <ekor stderr>" (`core/runner/claude.ts:305-310`) ditampilkan sebagai "Kendala: …" (`web/game/log/MissionReportScreen.tsx:285-287`). Petunjuk perbaikan berupa perintah Terminal: "Jalankan `claude` … kemudian `claudia resume`" (`execute.ts:235`), `sudo pmset …` (`doctor.ts:161`). | Pemilik tahu ada yang gagal tetapi tidak tahu harus berbuat apa. | P1 | Petakan sebab umum ke kalimat dan satu tombol: "Login ulang", "Coba lagi", "Hubungi pemasang". |
| H2 | Tidak ada ringkasan nilai. Yang ada: transmisi 8 detik, log per run, dan `/status` teknis. | Pemilik tidak bisa menjawab "minggu ini Claudia membantu apa?", dan itu alasan untuk terus berlangganan. | P1 | Ringkasan pagi atau mingguan lewat Telegram: yang selesai, yang menunggu izin, yang gagal dan sebabnya. **Beres sebagian, Fase U (U6)**: ringkasan pagi harian (bawaan mati); rekap mingguan belum. |
| H3 | Tidak ada tanda bahaya bila Mac atau daemon mati. Semua pemberitahuan berasal dari daemon itu sendiri. | Otomasi berhenti berhari-hari tanpa ada yang tahu (lihat A6). | P1 | Pesan "saya kembali, N jadwal terlewat" saat hidup lagi; pantauan dari luar sebagai pilihan. **Beres sebagian, Fase U (U4)**: "Claudia aktif lagi" saat hidup kembali; pantauan dari luar belum. |

### I. Klaim keamanan dan privasi dibanding kenyataan

| # | Masalah konkret (bukti) | Dampak bagi pemilik | Prio | Usulan singkat |
| --- | --- | --- | --- | --- |
| I1 | Berkas kebijakan bisa ditulis agent. Run berjalan di folder persona dengan `Write` dan `Edit` diizinkan (`policy.ts:25-27`); `settings.json` hanya menolak `policy.deny` dan computer use (`generate.ts:141-147`). Setiap run membaca `persona.yaml` dari disk (`execute.ts:79`) dan menghitung izin dari isinya (`:111`). Agent yang keliru atau terkena injeksi bisa mengubah `sensitive: false` atau menambah `policy.auto`, dan run **berikutnya** berjalan tanpa pagar **(perlu uji)**. Ini juga melewati `writePersona()` (invarian 4). | Janji inti "approval ditegakkan lewat tool, bukan prompt" (invarian 1) bergantung pada berkas yang bisa diubah pihak yang dipagari. | P0 | Tolak tulis ke `persona.yaml`, `policy.yaml`, `rules/`, `.claude/`, `.mcp.json`; hitung kebijakan dari versi yang terakhir di-commit `writePersona()`; uji dengan Claude asli. |
| I2 | Jalan keluar data tidak dipagari. `WebFetch` dan `WebSearch` selalu boleh (`policy.ts:31-32`), dan `browser_navigate` tidak termasuk tool tulis (`:7-17`). Data bisa dikirim lewat URL, dan portal lama yang mengubah data lewat tautan GET bisa terpicu tanpa izin. `private_data` hanya kalimat prompt (`policy.ts:108-112`). Klaim ADR-11 "prompt injection … tidak bisa melewati approval" (`docs/09-keputusan.md:66-67`) terlalu kuat. | Nilai mahasiswa atau data pelanggan bisa bocor oleh halaman web atau muatan webhook yang menyisipkan perintah. | P1 | Batasi navigasi stasiun sensitif ke domain stasiun itu; matikan `WebFetch` pada misi yang menyentuh data pribadi; perbaiki kalimat ADR. |
| I3 | `Read` tidak dibatasi ke folder persona. Tidak ada aturan tolak untuk membaca `~/claudia/config.json` (token API dan rahasia sesi, `config.ts:13`, `:66`) atau folder persona lain **(perlu uji)**. | Persona Bisnis bisa membaca data persona Dosen; token lokal bisa terbaca agent. | P1 | Uji; lalu tolak baca di luar folder persona dan Arsip bersama. |
| I4 | Pagar browser berupa daftar hitam nama tool untuk Playwright MCP 0.0.87 (`policy.ts:7-17`; `browser.ts:9`), sedangkan izin diberikan di tingkat server (`policy.ts:73`). Tool tulis yang tidak ada di daftar otomatis terbuka. Inventaris tool nyata belum pernah diperiksa (`docs/08-pengujian.md:254`). | Naik versi Playwright MCP bisa membuka aksi tulis tanpa ada yang sadar. | P1 | Balik menjadi daftar putih tool baca; tes yang gagal bila server punya tool yang belum digolongkan. |
| I5 | README bagian Keamanan (`README.md:237-244`) tidak menyebut bahwa isi dokumen, halaman situs, dan chat dikirim ke layanan Claude untuk diproses. Semua jaminan yang ditulis bersifat lokal (127.0.0.1, Keychain). | Dosen dan pemilik usaha memegang data pribadi orang lain (UU PDP) dan tidak diberi tahu ke mana data itu pergi. | P1 | Satu layar jujur saat penyiapan: apa yang tetap di Mac, apa yang dikirim ke Claude, dan cara mengecualikan dokumen. |
| I6 | Sesi WhatsApp disimpan sebagai berkas di `~/claudia/whatsapp-auth` (`whatsapp.ts:27`), bukan Keychain. Cadangan memuat `config.json` beserta token tanpa enkripsi dan berada di disk yang sama (`core/backup.ts:19`). Rotasi token codex-multi-auth masih terbuka (`docs/11-rencana-produk.md:48`). | Risiko kecil pada mesin satu orang, tetapi cadangan tidak menolong bila disk rusak. | P2 | Cadangan terenkripsi ke lokasi kedua; selesaikan rotasi token. |

**Status bagian I setelah Fase S (2026-12-12, [ADR-15](09-keputusan.md)).** Tabel di atas dibiarkan sebagai catatan
temuan; nomor barisnya merujuk kode sebelum perbaikan.

| # | Status | Yang dikerjakan | Yang tersisa |
| --- | --- | --- | --- |
| I1 | Diperbaiki, belum diuji dengan Claude asli | Izin dihitung dari commit tepercaya (`core/persona/guard.ts`); berkas aturan yang berubah dikarantina, dikembalikan, dicatat `persona.tampered`, pemilik diberi tahu; aturan tolak `Edit(...)` di semua fase dan di `.claude/settings.json`; Bash ditolak bawaan; persona tanpa git ditolak. | Uji nyata bahwa Claude Code menolak `Edit`/`Write` ke berkas aturan. Persona dengan pola Bash hanya dilindungi penjaga persona. |
| I2 | Dikurangi, bukan ditutup | `private_data` per misi (kosong + profil sensitif = pribadi) mematikan `WebFetch`/`WebSearch`; `--allowed-origins` untuk profil sensitif; `allowed_domains` di skema profil; ADR-15 mencabut klaim ADR-11. | Redirect server tidak diperiksa Playwright MCP; navigasi GET di domain stasiun tetap tanpa approval; obrolan tanpa misi tidak dianggap pribadi. |
| I3 | Diperbaiki, belum diuji dengan Claude asli | Aturan tolak `Read(...)` untuk konfigurasi, rahasia, database, log, cadangan, akun, sesi WhatsApp, profil browser, persona lain, wawancara; blokir baca/tulis di luar folder kerja; pagar yang sama untuk sesi wawancara; doctor `pagar-sesi`, `pagar-folder`, `izin-berkas`. | Uji nyata; Claude Code < 2.1.314 mengabaikan blokir folder kerja (doctor memperingatkan). |
| I4 | Diperbaiki | Daftar putih per tool dari `tools/list` versi 0.0.87; tes gagal bila ada tool tak tergolong; `browser_run_code_unsafe` selalu ditutup; `browser_network_request` digerbang. | Cocokkan fixture dengan `tools/list` di Mac mini saat versi dinaikkan. |
| I5 | Diperbaiki | Layar privasi satu sumber (`core/privacy.ts`): gerbang sekali-tampil di web, langkah di asisten penyiapan Mac, Pengaturan → Keamanan, README. Tanda Arsip "Jangan kirim ke AI" (folder `knowledge/pribadi/`, tidak diindeks, ditolak file tool). | Belum ada tanda "data pribadi" per misi di layar; nilainya otomatis dari profil sensitif. |
| I6 | Diperbaiki sebagian | `claudia backup --sandi` (AES-256-GCM, scrypt, sandi tidak disimpan), `--ke` lokasi kedua, `restore --sandi`; folder data dan `whatsapp-auth` `0700`. | Cadangan harian otomatis (database saja) tetap tidak terkunci karena sandi tidak disimpan; sesi WhatsApp tetap berkas, bukan Keychain; rotasi token codex-multi-auth. |

### J. Biaya dan kuota

| # | Masalah konkret (bukti) | Dampak bagi pemilik | Prio | Usulan singkat |
| --- | --- | --- | --- | --- |
| J1 | "Energi" adalah tebakan: 1 − token 24 jam ÷ anggaran (`core/galaxy.ts:88-100`) dengan anggaran bawaan 3.000.000 token (`config.ts:16`) yang tidak terkait paket langganan, dan token baca-cache ikut dihitung penuh (`claude.ts:277-280`). Bar ini hanya tampilan; tidak ada yang menghentikan misi saat energi habis (`repo.ts:147-177`). | Bar bisa penuh saat kuota asli habis, atau kosong saat masih longgar. Pemilik tidak bisa merencanakan. | P1 | Kalibrasi dari kejadian limit nyata (`resetsAt` sudah diurai); tulis "perkiraan" sampai terkalibrasi; misi berprioritas rendah menunggu saat energi tipis. |
| J2 | Tidak ada perkiraan biaya per misi sebelum diaktifkan, tidak ada rekap bulanan, dan syarat langganan Claude Pro/Max baru muncul di tengah pemasangan (`install.sh:242`). | Pemilik baru tahu misi harian menghabiskan jatah setelah chat-nya sendiri tertunda. | P1 | Tampilkan "misi ini memakai kira-kira X% energi harian" dari median run sebelumnya; sebut syarat langganan di halaman pertama. |
| J3 | Dokumen sendiri mencatat "Unknown: kebijakan Anthropic terkait rotasi otomatis antar langganan" (`docs/10-akun-claude.md:385`). Analisa ini tidak memeriksa ketentuan langganan untuk otomasi tanpa pengawasan 24 jam. | Risiko akun dibatasi, tepat pada fitur yang dijual. | P1 | Baca ketentuan resmi dan tulis hasilnya sebagai ADR sebelum menawarkan fitur pindah akun ke orang lain. |

### K. Bahasa dan aksesibilitas

| # | Masalah konkret (bukti) | Dampak bagi pemilik | Prio | Usulan singkat |
| --- | --- | --- | --- | --- |
| K1 | Layar Rasi sudah berbahasa Indonesia dan dipindai (`docs/bukti/e2e-akhir.md:102-104`), tetapi kanal chat dan pesan gagal tidak (E5, H1), dan panduan pemasangan Claude menaut ke halaman Inggris (`SetupAssistant.swift:202`). | Bahasa rapi di tempat yang jarang dilihat, kasar di tempat yang dilihat tiap hari. | P1 | Satu sumber teks untuk web, chat, dan notifikasi; pindai juga teks chat dalam tes. |
| K2 | Bukti aksesibilitas berupa skor Lighthouse dan uji keyboard (`docs/08-pengujian.md:115-131`). Tidak ada catatan uji dengan VoiceOver atau TalkBack oleh manusia. Metafora (planet, komet, stasiun, antena) menambah kosakata yang harus dipelajari; tampilan daftar ada tetapi bukan bawaan. | Pengguna pembaca layar dan pemilik yang tidak akrab dengan game belum terbukti terlayani. | P2 | Satu sesi uji dengan pengguna nyata per peran target; tawarkan tampilan daftar saat pertama masuk. |

### L. Pembaruan, pencopotan, aplikasi Mac

| # | Masalah konkret (bukti) | Dampak bagi pemilik | Prio | Usulan singkat |
| --- | --- | --- | --- | --- |
| L1 | "Pembaruan satu klik" hanya berlaku untuk pemasangan dari git: `update.ts` menolak bila folder aplikasi bukan repo (`core/update.ts:165`). Pemasangan `.dmg` menunggu Sparkle yang belum dipasang (`docs/06-mac-app.md:142-144`; `docs/laporan-fase-d.md:104`). Sumber privat juga butuh `gh auth` (`README.md:41-42`). | Pengguna `.dmg`, yaitu orang awam, tidak mendapat perbaikan bug kecuali mengunduh ulang. | P1 | Sampai Sparkle ada, menu "Periksa pembaruan" harus jujur dan menaut ke unduhan baru. |
| L2 | Copot bersih tidak bisa mencabut layanan milik Claudia.app; langkahnya manual lewat Item Masuk (`README.md:126-128`). | Tiga langkah di Pengaturan Sistem untuk orang yang ingin berhenti. | P2 | Tombol "Copot Claudia" di aplikasi yang menonaktifkan layanan lalu menjalankan copot bersih. |
| L3 | Aplikasi Mac belum diuji sebagai produk: menu dan aksi notifikasi belum diuji lewat GUI (`docs/laporan-fase-d.md:95`), pendaftaran layanan dari `/Applications` belum diuji (`docs/06-mac-app.md:153`), tanpa Developer ID dan notarisasi (`:150-151`). Langkah 6–9 asisten hanya menampilkan perintah atau membuka halaman web (`docs/06-mac-app.md:88-91`). | "Asisten penyiapan 10 langkah" (`README.md:22`) sebagian besar berupa petunjuk, bukan penyiapan. | P1 | Uji dari `.dmg` di akun macOS baru; jadikan tiap langkah punya satu tombol yang benar-benar mengerjakan. |

### M. Integrasi dunia nyata untuk peran target

Add-on yang ada hanya dua, keduanya untuk menimbang keputusan (`addons/dewan-keputusan`, `addons/second-opinion`). Semua kerja
dengan sistem luar mengandalkan Playwright umum, yang terhalang C3. Tidak ada satu pun integrasi berikut di kode.

| # | Yang belum ada | Dibutuhkan oleh | Prio | Usulan singkat |
| --- | --- | --- | --- | --- |
| M1 | API penjual marketplace (pesanan, stok, chat) untuk Shopee, Tokopedia, TikTok Shop, Lazada | Penjual marketplace | P0 untuk peran itu | Mulai dari impor ekspor pesanan (CSV/Excel) yang diunggah; API resmi menyusul per marketplace. |
| M2 | WhatsApp Business resmi sebagai kotak masuk pelanggan (lihat E7) | CS, UMKM | P0 untuk peran CS | Add-on kotak masuk dengan draf dan izin. |
| M3 | Google Workspace: Gmail, Sheets, Drive, Calendar, Classroom; email umum | Dosen, UMKM, semua | P1 | Gmail sudah masuk rencana Fase L. Yang belum direncanakan: Sheets, lebih dulu karena menjadi sumber data kedua peran. |
| M4 | Portal kampus (SIAKAD, Moodle dan sejenisnya): tidak ada peta halaman atau resep per sistem | Dosen | P1 | Satu resep nyata yang diuji di kampus pemilik pertama, lalu dijadikan templat. |
| M5 | Baca dan tulis spreadsheet lokal (lihat F1, C5) | Dosen, UMKM | P1 | Tool tabel di MCP Claudia. |
| M6 | GitHub hanya lewat pemicu webhook masuk; membalas ke sumber "hanya lewat add-on" (`docs/09-keputusan.md:63-64`) yang belum ada | Developer | P2 | Add-on GitHub (komentar, label) dengan izin. |

### N. Dijanjikan di dokumen, belum ada di kode

| Janji (sumber) | Kenyataan saat analisa (bukti) | Status 2026-12-12 |
| --- | --- | --- |
| "Semua fitur selesai" (`docs/11-rencana-produk.md:3`); Fase G termasuk "layar Rasi" selesai (`:24`) | Roadmap masih menulis "G3 — Layar Pembaruan di Rasi (belum)" (`docs/07-roadmap-tiket.md:201`). Salah satu dokumen usang. | **Beres** (`9cd2e89`, `1076ee1`): layar G3 memang ada, roadmap diperbaiki; "semua fitur selesai" dicabut. |
| Fase I "Selesai (uji computer use nyata di Mac mini)" (`docs/11-rencana-produk.md:26`) | I5 "Belum; wajib pemilik" (`docs/07-roadmap-tiket.md:216`); checklist belum dicentang (`docs/08-pengujian.md:238-246`); dokumen 12 menyatakan tidak membuka sesi Claude sungguhan. | **Beres** (`1076ee1`): status Fase I jadi "Belum diuji nyata". |
| Asisten penyiapan langkah 4: "pasang bila belum (`curl … install.sh`)" (`docs/06-mac-app.md:86`) | Hanya tombol login dan tautan panduan (`SetupAssistant.swift:196-203`). | **Beres, dokumen** (`9cd2e89`): langkah 4 di dokumen 06 sekarang sesuai aplikasi. Pemasangan otomatis tetap belum ada (A2). |
| QR WhatsApp di web (`docs/07-roadmap-tiket.md:38-40`; `docs/06-mac-app.md:90`) | Tidak ada endpoint maupun tampilan (E6). | **Beres, dokumen dan teks** (`9cd2e89`, `3fc33bf`): tidak lagi dijanjikan. Fitur QR kemudian dibuat (A6): tampil di Pengaturan, belum diuji dengan HP asli. |
| "interview --update dari halaman Persona" (`daemon/server.ts:314`) | Tidak ada (B5). | **Beres** (`66ee93a`, `3e76448`, J2): "Ajari lagi" ada di halaman persona Ruang mesin dan di CLI (`--ajari`); belum ada di planet Rasi. |
| "Add-on Transkripsi" (`telegram.ts:50`) | Tidak ada (E1; Fase J). | **Beres** (`ddcd556`, J1): pesan suara ditranskripsi lokal; teks lama sudah tidak ada. |
| `knowledge/sites/` (`role-packs/_templates/CLAUDE.md.hbs:40`) | Tidak ada yang membuatnya (C7). | **Beres** (`c577649`): kalimatnya dihapus dari templat (ada tes). |
| "42 tes" (`CLAUDE.md`, `docs/00-index.md:22`) | Angka usang; laporan terbaru menyebut 129 core + 60 daemon (`docs/12-sesi-interaktif.md:34-36`). | **Beres** (`9cd2e89`): angka tetap diganti "semua tes harus lulus". |
| Teks antarmuka mengikuti glosarium (`docs/03-desain-rasi.md:113-129`, invarian 10) | Chat dan notifikasi memakai "run", "job", "approval" (E5). | **Beres untuk chat dan notifikasi** (`3fc33bf`, ada tes). Perintah `/run` dan `/approve` tetap; bagian E5 lain (tombol menu, judul misi) belum. **Beres seluruhnya, Fase U (U1)**: perintah Indonesia, menu Telegram, judul misi dan nama peran; tes memindai "persona" dan "run #" juga. |

## 3. Tiga hal yang paling meningkatkan nilai dalam 1 minggu

**1. Buktikan janji inti di Mac sungguhan (Fase A), termasuk pagar keamanannya.**
Satu persona nyata, Claude asli, satu stasiun asli, Telegram asli: pasang, wawancara, login, satu misi baca, satu misi dengan
izin sampai `executed`. Dalam sesi yang sama uji I1, I3, I4, dan C3, lalu tutup I1 (perubahannya kecil).
Alasan: semua bukti sekarang berasal dari Claude palsu, jadi setiap hari tanpa uji ini menambah fitur di atas dasar yang belum
diketahui kuat atau tidak. Hasil uji juga akan mengubah urutan prioritas di dokumen ini, terutama C3: bila klik memang wajib di
situs nyata, sebagian besar misi untuk dosen dan penjual tidak bisa berjalan dengan rancangan sekarang.

**2. Nilai pertama dari berkas, dengan kontrak misi.**
Akhiri wizard dengan satu hasil nyata yang tidak butuh login situs: pemilik mengunggah rekap nilai atau ekspor pesanan, Claudia
membaca Excel/CSV (F1), menghitung dengan tool tabel (C5), dan mengirim ringkasan beserta berkas hasil ke layar dan Telegram
(C4). Bersamaan, wajibkan kontrak misi di skema (C1) dan jadikan misi bawaan role pack mati sampai dipilih (C2).
Alasan: ini satu-satunya jalan menuju "berguna dalam 10 menit" yang tidak bergantung pada login situs, klik di portal, atau
integrasi yang belum ada. Kontrak misi juga menjadi wadah hasil wawancara v2; tanpa itu wawancara yang lebih dalam tetap
berujung pada prompt satu kalimat.

**3. Putaran harian di HP lewat Telegram.**
Bahasa awam di semua pesan (E5), kartu izin yang tidak bisa disetujui bila pratinjaunya terpotong (E4), pengingat sebelum izin
hangus (D3), kabar saat kuota habis dan saat Claudia hidup lagi (D2, H3), terima foto (E2), dan ringkasan pagi (H2).
Alasan: setelah hari pertama, pemilik hampir tidak membuka Rasi; hubungan sehari-hari terjadi di chat. Semua perubahan ini kecil,
berada di tiga berkas (`telegram.ts`, `commands.ts`, `execute.ts`), dan langsung menaikkan rasa percaya, yang menentukan apakah
pemilik berani menyalakan misi dengan izin.

Sengaja tidak masuk tiga besar: integrasi marketplace dan WhatsApp Business (M1, M2). Nilainya paling besar untuk penjual dan
CS, tetapi tidak selesai dalam seminggu dan bergantung pada hasil nomor 1.

## 4. Risiko yang belum terverifikasi (butuh Mac mini sungguhan)

Gabungan dari `docs/08-pengujian.md:234-281`, `docs/bukti/e2e-akhir.md:192-194`, `docs/06-mac-app.md:146-155`,
`docs/10-akun-claude.md:258-259` dan `:370-385`, `docs/11-rencana-produk.md:43-48`, `docs/12-sesi-interaktif.md`,
`docs/laporan-fase-d.md:95-104`, ditambah temuan analisa ini (bertanda ★).

**Claude Code asli**
- Format `stream-json` cocok dengan pengurai (`session_id`, `result`, `usage`); versi minimum (`MIN_CLAUDE`); deteksi login.
- `--allowedTools` tingkat server dan `--disallowedTools` per tool benar-benar memblokir; `--strict-mcp-config` mengabaikan `.mcp.json`.
- Id plugin dan marketplace (`claude-mem@thedotmack`, superpowers, caveman); `enabledPlugins` per persona dihormati.
- Event kuota (`rate_limit_event`, `error: rate_limit`, 429) benar muncul dan `resetsAt` sesuai.
- ★ Agent bisa atau tidak menulis `persona.yaml` dan `.claude/settings.json` (I1) serta membaca `~/claudia/config.json` dan persona lain (I3). Setelah Fase S pagar ini ada; buktinya dengan Claude asli ada di `docs/08-pengujian.md`, bagian "Pagar keamanan (Fase S)".
- ★ Mutu wawancara dan ekstraksi dengan Claude asli: belum pernah ada satu persona pun yang lahir dari Claude asli.

**Browser dan situs**
- Playwright MCP 0.0.87 dengan `--user-data-dir` memakai cookie dari login manual; `checkSession` membaca profil yang sama.
- ★ Inventaris tool Playwright MCP nyata dibanding daftar hitam (I4); navigasi GET dan `WebFetch` sebagai jalan keluar data (I2).
- ★ Dua run bersamaan pada profil Chrome yang sama (D1).
- ★ Situs nyata peran target (SIAKAD, Seller Center): seberapa sering sesi habis, CAPTCHA/OTP, deteksi bot, dan apakah bisa dibaca tanpa klik (C3). Belum ada satu situs nyata pun yang diuji.

**Layanan dan mesin**
- launchd: daemon dan web hidup lagi setelah reboot dan `kill -9`; Keychain terbaca dari LaunchAgent.
- ★ Listrik padam dengan FileVault menyala dan tanpa login otomatis (A6).
- Cadangan harian muncul dan `restore` bekerja.

**Kanal dan akses jauh**
- Telegram: allowlist, perintah, tombol izin, alur izin penuh hanya dari HP.
- WhatsApp (Baileys): QR, pesan, "setuju 12"; risiko nomor diblokir.
- `tailscale serve` terbuka dari HP; `tailscale funnel` hanya untuk `/hooks/`; kiriman HMAC dari internet, duplikat, dan pemberitahuan hasil.
- Screen Sharing lewat Tailscale untuk login situs dan sesi interaktif.

**Multi-akun Claude**
- `claude auth login` dengan `CLAUDE_CONFIG_DIR` per akun menulis `oauthAccount` dan item Keychain bersufiks; `logout` mencabutnya.
- Daemon dari LaunchAgent membaca login Keychain pada folder akun non-bawaan.
- Kebijakan Anthropic atas rotasi otomatis antar langganan dan otomasi tanpa pengawasan (J3) — perlu dibaca, bukan diuji.

**Pasang, perbarui, copot**
- `install.sh` dua kali berturut-turut di akun macOS baru, di bawah 30 menit, doctor tanpa "gagal".
- Copot bersih menghasilkan `diff` kosong (biasa dan `CLAUDIA_COBA=1`); format nyata `pmset -g custom`, `fnm list`, `claude plugin list`, `tailscale serve status --json`; `brew uninstall` beberapa formula sekaligus.
- `claudia update`: `corepack pnpm` tersedia, `launchctl kickstart -k` memulai ulang dari `app/` baru, proses terlepas tidak ikut mati, `next start` tetap jalan setelah folder diganti nama, rollback otomatis saat gagal, progres di UI melewati restart, notifikasi sekali per versi.
- Pembaruan dengan remote git nyata (yang diuji hanya remote lokal dan keadaan tanpa sumber).

**Claudia.app**
- Memasang dari `.dmg` di `/Applications` pada akun baru: Gatekeeper untuk tanda tangan ad-hoc (★ A5), pendaftaran dan ketahanan SMAppService, pindah dari pemasangan CLI.
- ★ Misi browser dari pemasangan `.dmg` tanpa Homebrew (tidak ada `npx`, A2).
- Menu bar, aksi notifikasi Setujui/Tolak, izin Accessibility dan Screen Recording.
- Developer ID, notarisasi, staple, dan Sparkle (menunggu akun Apple Developer).

**Sesi interaktif dan computer use**
- Sembilan butir Fase I di `docs/08-pengujian.md:238-246`: akun dan cwd sesi, pengaktifan `computer-use` lewat `/mcp`, nama tool, izin Terminal/Orca, daftar aplikasi per persona, blokir pada semua fase headless, fallback Orca, berkas `.command` sementara.

**Add-on**
- Pendapat kedua: `codex exec` dan `gemini -p` dengan akun Pro.

**UI di perangkat nyata**
- Peta 30 fps di iPhone kelas menengah; Lighthouse ulang pada build akhir; menjalankan misi dan webhook dari tampilan HP.
- ★ Uji pembaca layar oleh manusia (K2).

**Urusan pemilik yang masih terbuka**
- Rotasi token lokal codex-multi-auth (`docs/11-rencana-produk.md:48`).
