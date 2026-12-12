# Fase P — perlengkapan lengkap

Batas pengujian: tidak memasang alat, membuka login, atau mengubah `~/.claude` pemilik Mac ini.
Pemeriksaan pemasangan memakai probe/spawn/unduhan palsu dan HOME sementara.
Bundle dibangun sungguhan; `node --version` serta `npx --version`/`--help` bawaan dijalankan tanpa prefetch paket.
Pada putaran awal, doctor sempat menjalankan probe versi CLI AI pilihan; pemeriksaan ini diganti menjadi keberadaan berkas, dan tes regresi memastikan CLI pilihan tidak dijalankan.

## Matriks jalur pemasangan

“Siapkan” berarti diperiksa, dipasang bila belum tersedia setelah persetujuan pemilik, lalu diperiksa ulang.
Semua tambahan baru dicatat di manifest; alat yang sudah tersedia tidak diklaim.

| Perlengkapan | Sebelum: install.sh | Sebelum: aplikasi | Sesudah: install.sh | Sesudah: aplikasi |
| --- | --- | --- | --- | --- |
| Homebrew | bootstrap sendiri | tidak dipandu | bootstrap untuk Node; dicek daftar bersama | petunjuk dan tombol Terminal; kata sandi diisi pemilik |
| Node, npm, npx | fnm/Node | hanya node, npx hilang | bootstrap tetap; npx diperiksa | node + npm/npx dari satu distribusi dibundel dan diperiksa |
| Git | dipasang saat bootstrap | bergantung alat yang sudah ada | bootstrap dan pemeriksaan bersama | disiapkan lewat Homebrew |
| Claude Code | installer terpisah di shell | hanya cek PATH | installer resmi lewat siapkan | installer resmi lewat CLI bawaan |
| Login Claude | langkah manual | tombol login | manual, petunjuk Indonesia | manual, tombol Terminal dan periksa ulang |
| claude-mem | claudia plugins | tidak dipasang | siapkan, id/marketplace dari plugins.ts | siapkan lewat CLI bawaan |
| superpowers | claudia plugins | tidak dipasang | siapkan, hanya tambahan baru dicatat | sama |
| caveman | claudia plugins | tidak dipasang | siapkan, mode coba melewati plugin | sama |
| Chrome | cask dari shell | tidak dipasang | siapkan, mode coba melewati cask | siapkan, status dan tujuan di aplikasi |
| poppler / pdftotext | formula dari shell | tidak dipasang | siapkan, termasuk manifest dependensi baru | sama |
| whisper-cpp | tidak dipasang | tidak dipasang | disiapkan pada perlengkapan utama | sama |
| ffmpeg | tidak dipasang | tidak dipasang | disiapkan pada perlengkapan utama | sama |
| Model suara small | tidak ditawarkan installer | halaman Suara terpisah | pilihan: --id speech-model atau --opsional | tombol Pasang; model 470 MB dengan pemeriksaan unduhan yang sudah ada |
| Playwright MCP 0.0.87 | prefetch npx terpisah | gagal bila npx tidak tersedia | siapkan dengan cache npm khusus Claudia | sama, memakai npx bawaan |
| Codex | tidak dipandu | tidak dipandu | pilihan; petunjuk login sendiri dan uji Tim bantuan AI | sama |
| Gemini | tidak dipandu | tidak dipandu | pilihan; petunjuk login sendiri dan uji Tim bantuan AI | sama |

## Keputusan runtime dan keselamatan

npm/npx disalin dari distribusi Node aktif yang sama agar perintah browser tetap sama di kedua jalur.
Tidak menambahkan paket atau mengubah root lockfile; versi Playwright MCP tetap 0.0.87.
Pembuka npm/npx memakai lokasi relatif sehingga aplikasi dapat dipindahkan, termasuk ke folder dengan spasi.
`copy-runtime.mjs` juga menyertakan helper ESM `packages/shared` yang dipakai Tim bantuan AI.
Cache prefetch dan runtime browser sama: `$CLAUDIA_HOME/cache/npm`.

Pemasangan berurutan dengan kunci lintas proses, sehingga aplikasi dan web tidak menulis manifest bersamaan.
API menerima id yang ada dalam daftar, menolak perintah bebas, dan menjalankan proses tanpa shell kecuali dua installer resmi dengan URL tetap.
Keluaran installer tidak diteruskan ke UI/log; kemajuan hanya objek status Indonesia.
Homebrew/login memerlukan Terminal interaktif. Login situs/Claude dan kata sandi tetap diisi pemilik.
Homebrew dan kredensial login sistem tetap mengikuti petunjuk manual dari mekanisme copot bersih yang sudah ada.
Model/cache di folder data mengikuti konfirmasi penghapusan data terakhir.

Rebase terakhir memasukkan Fase S (`d0be31c`): `--no-webmcp`, `--allowed-origins`, diagnosis pagar folder, export privasi, dan langkah privasi Mac dipertahankan. Diagnosis pagar memakai probe versi yang sudah tersimpan di konteks perlengkapan, sehingga tidak meluncurkan probe Claude kedua.

## Bukti pengujian

- Gerbang tanpa filter `rtk proxy npx -y pnpm@10.28.0 build:core` dan `typecheck` lulus, termasuk perubahan inventaris terakhir.
- Tes fokus perlengkapan + installer/copot bersih: 19 tes lulus; HOME palsu dan spawn stub, termasuk CLI dry-run.
- Web sesudah rebase A6 + S: 241 tes lulus, ditambah tes penyalinan aset standalone; build produksi lulus.
- Swift sesudah rebase A6 + S: build lulus dan 13 tes lulus.
- Bundle `--with-runtime` lulus beserta verifikasi tanda tangan; node v22.17.0 dan npx 10.9.2; `npx --help` lulus tanpa unduhan.
- Tes skrip penyalinan runtime dengan distribusi palsu lulus.
- Putaran penuh awal: core 207 lulus dan 1 sengaja dilewati, tetapi Vitest melaporkan timeout RPC `onTaskUpdate` sehingga gerbang root keluar 1 sebelum daemon.
- Putaran daemon terpisah: 94 lulus; pemeriksaan doctor akun dan tes galaksi melewati batas 30 detik saat mesin sibuk, termasuk tes yang menjalankan probe sistem. Metrik galaksi tercatat 13,79 ms untuk build dan 6,41 ms untuk API, di dalam batas asertasi.
- Pengulangan penuh terakhir **lulus, exit 0**: core 242 lulus + 1 integrasi suara sengaja dilewati; daemon 119 lulus sesudah rebase A6 + S (main `d0be31c`), termasuk API perlengkapan dan kedua tes yang sebelumnya timeout. Perintah tanpa filter: `rtk proxy env VITEST_MAX_FORKS=1 VITEST_MIN_FORKS=1 VITEST_MAX_THREADS=1 VITEST_MIN_THREADS=1 npx -y pnpm@10.28.0 test`. Tidak menaikkan batas waktu tes atau mengubah kode performa untuk meloloskannya.
- Metrik galaksi pada putaran akhir: build median 5,50 ms, API median 5,62 ms, JSON 13.612 byte.
- Rebase ke `main` selesai sebelum commit akhir; `pnpm-lock.yaml` yang sudah berubah lokal tetap di luar commit.

Pemasangan dan login sungguhan, unduhan model sungguhan, pembukaan browser MCP sungguhan, dan tangkapan layar UI belum dilakukan karena batas tugas ini melarang perubahan alat dan akun pada Mac pemilik.
Checklist manual tersedia di `docs/08-pengujian.md`.
