# 03 — Desain "Rasi": pengalaman bergaya game

## Inti

Pemilik hanya butuh empat hal: **tahu Claudia bekerja**, **menyuruh/bertanya**, **memutuskan saat dimintai izin**,
dan **sesekali mengajari** (dokumen, login). Semua layar melayani empat hal itu; sisanya disembunyikan di "Ruang mesin".

Struktur seperti game strategi: markas (persona), kru (agent), misi (job), keputusan (approval), energi (kuota).
**Tampilan seperti game, taruhan tetap nyata**: momen keputusan selalu paling jelas, tanpa poin atau hadiah palsu.

Nuansa: Interstellar yang tenang. Latar biru gelap pekat, bintang tipis, gerak lambat, emas hangat hanya untuk hal yang
butuh perhatian. Bukan neon arcade.

## Pemetaan fungsi → elemen game

| Fungsi | Elemen | Catatan |
| --- | --- | --- |
| Buka aplikasi | Layar judul | Bisa dilewati: tekan apa pun / sentuh |
| Interview | Pembuatan karakter | Pilih kelas → dialog visual novel dengan Claudia |
| Persona | Planet | Ukuran ∝ jumlah job aktif; warna dari kelas |
| Pemilik | Bintang pusat | Nama pemilik di bawahnya |
| Agent | Kru (bulan kecil di planet) | Potret abstrak, bukan wajah manusia |
| Skill | Kemampuan kru | Ditampilkan di kartu kru |
| Job terjadwal | Satelit di orbit | Sudut = kemajuan menuju jadwal berikutnya |
| Job manual | Satelit diam di "dermaga" | Klik → jalankan |
| Run berjalan | Komet planet → stasiun | Jejak = langkah agent |
| Run selesai / gagal | Kilatan / debu merah | Debu bisa diklik → laporan |
| Situs berlogin | Stasiun di tepi | Kabut = belum login; merah redup = kedaluwarsa |
| Approval | Cahaya emas menuju pusat | Satu-satunya elemen berdenyut |
| Knowledge | Arsip | Seret file ke planet untuk menambah |
| Kuota | Bar energi | Bukan angka token mentah |
| Versi persona | Slot simpan | "Muat" = kembalikan |
| Aktivitas | Log misi + penggeser waktu | |
| Pengaturan, doctor, YAML | Menu jeda → Ruang mesin | Untuk pengguna teknis |
| Pesan Claude ke pemilik | Transmisi masuk | Muncul dari sisi layar, hilang sendiri |

## Layar

### L1 — Layar judul
- Latar ruang bintang bergerak sangat lambat (parallax 2 lapis).
- Logo **CLAUDIA** + baris kecil "asisten kerjamu sedang berjaga" (atau status nyata: "2 misi berjalan · 1 menunggu keputusanmu").
- Menu vertikal: **Lanjutkan** · **Persona baru** · **Kru** · **Arsip** · **Pengaturan**.
- Navigasi keyboard (↑ ↓ Enter), sentuh, dan klik. Fokus terlihat jelas.
- Bila ada approval tertunda, menu pertama berubah menjadi **"Keputusan menunggu (1)"** berwarna emas.
- Pertama kali dibuka (belum ada persona): hanya **Mulai** → L5.

### L2 — Peta galaksi (layar utama)
- Bintang pusat = pemilik. Planet mengorbit dengan jarak tetap (bukan simulasi fisika); maksimal 6 planet tampil, sisanya di
  "sabuk" yang bisa dibuka.
- Hover/sentuh planet → label + ringkasan satu baris. Klik → **zoom ke planet** (L3).
- Stasiun berada di lingkar luar, terhubung tipis ke planet pemakainya.
- **HUD**
  - Kiri atas: nama pemilik, persona aktif untuk chat.
  - Kanan atas: bar **Energi** (lihat 05), ikon koneksi (daemon, Telegram/WA), tombol jeda (Esc).
  - Bawah tengah: **Konsol** — "Perintahkan atau tanya Claudia…". Awalan `@dosen` mengarahkan ke persona.
  - Kanan: tumpukan **Transmisi** (maks 3, hilang setelah 8 detik, bisa disematkan).
  - Kiri bawah: **Log misi** ringkas (3 baris terakhir) + tombol buka penuh.
- Penggeser waktu (tombol jam di kiri bawah): geser ke belakang hingga 7 hari; peta menampilkan komet/debu masa itu.

### L3 — Planet (persona)
- Planet di tengah, kru mengelilingi, satelit misi di orbit dengan label jadwal.
- Panel samping (bukan modal): tab **Misi**, **Kru**, **Arsip**, **Stasiun**, **Aturan** (teks dari rules, bahasa awam).
- Aksi di panel: Jalankan misi, Uji coba (dry-run), Aktif/nonaktif, Login ke stasiun, Tambah dokumen.

### L4 — Momen keputusan (approval)
- Dibuka dari cahaya emas, transmisi, menu judul, notifikasi, atau chat.
- Latar diredupkan dan **gerak dihentikan**. Teks besar, kontras tinggi.
- Isi: aksi (judul), persona + kru yang meminta, ringkasan, **pratinjau data penuh** (tabel bisa digulir), pendapat
  add-on (pendapat kedua / dewan) bila ada, waktu kedaluwarsa.
- Pilihan seperti roda dialog: **Setujui** · **Setujui dengan catatan** · **Tolak**. Tidak ada pilihan bawaan; tombol tidak
  aktif selama 1 detik pertama agar tidak tersentuh tidak sengaja.
- Setelah memutuskan: kartu menutup dengan animasi singkat; komet fase "approved" berangkat bila disetujui.

### L5 — Persona baru (pembuatan karakter)
1. **Pilih kelas**: kartu besar per role pack (Dosen, Bisnis/UMKM, Developer, Umum). Setiap kartu menampilkan "keahlian awal"
   (contoh otomasi) — dari `automation_ideas`.
2. **Nama** peran.
3. **Dialog** bergaya visual novel: Claudia di kiri (avatar abstrak bercahaya), teks muncul bertahap (bisa dilewati),
   jawaban pemilik di kolom bawah. Babak = "Bab 1–5" dengan judul dari role pack.
4. Setiap akhir bab: **kartu ringkasan** yang bisa diedit ("Benar begini?").
5. **Kelahiran planet**: animasi debu berkumpul → planet; setiap bab menambah satu cincin. Lalu daftar misi usulan dengan
   sakelar aktif/nonaktif → **Luncurkan**.
6. Uji kering berjalan sebagai komet transparan; hasil muncul sebagai transmisi.

### L6 — Kru
Galeri kartu agent semua persona: nama, peran, persona asal, stasiun yang boleh dipakai, misi yang memakainya.

### L7 — Arsip
Rak dokumen per persona + "Bersama". Seret & lepas untuk unggah. Pencarian teks penuh.

### L8 — Log misi
Daftar run dengan status, durasi, energi terpakai; klik → **laporan misi**: perintah, langkah kru (linimasa), hasil, approval terkait.

### L9 — Menu jeda & Ruang mesin
- Menu jeda (Esc): Lanjutkan · Pengaturan · Kanal chat · Add-on · Simpan & muat (versi persona) · Ruang mesin · Keluar.
- Ruang mesin: doctor, editor `persona.yaml`, log mentah, backup/restore, jeda otomasi. Gaya lebih sederhana (terminal-like).

### L10 — Versi HP
- Peta galaksi disederhanakan (2D, tanpa parallax), planet tersusun melingkar.
- Konsol jadi bar bawah; transmisi jadi toast atas.
- Momen keputusan = layar penuh.
- Approval juga bisa langsung dari notifikasi/Telegram tanpa membuka peta.

## Suara (opsional, mati bawaan)
Dengung latar rendah; nada lembut untuk transmisi; nada naik dua not untuk approval. Tidak ada suara untuk kegagalan rutin.

## Aksesibilitas
- `prefers-reduced-motion` dan sakelar "Kurangi gerakan": tanpa orbit berjalan, tanpa parallax, transisi pudar saja.
- **Tampilan daftar** setara untuk setiap layar peta (tombol di HUD) — juga dipakai pembaca layar.
- Kontras teks minimal 4.5:1; teks penting tidak pernah hanya berupa label 3D.
- Semua aksi bisa dengan keyboard; fokus terlihat.

## Glosarium teks antarmuka

| Teknis | Di layar |
| --- | --- |
| persona | Persona / planet |
| agent | Kru |
| job | Misi |
| run | Misi berjalan / laporan misi |
| approval | Keputusan |
| knowledge | Arsip |
| browser profile | Stasiun |
| quota / rate limit | Energi / "energi menipis" |
| dry-run | Uji coba |
| doctor | Pemeriksaan sistem |
| retry | Coba lagi |
| failed | Gagal |
| blocked (login) | Stasiun terkunci |

Gaya kalimat: pendek, aktif, menyebut hasil. "Rekap tugas selesai — 3 kelas, 12 belum mengumpulkan." bukan "Run #41 succeeded".
