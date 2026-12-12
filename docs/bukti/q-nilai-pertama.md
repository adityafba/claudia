# Fase Q — Nilai pertama dalam 10 menit

Batas pengujian: Claude palsu (`packages/core/test/fake-claude.mjs`), kanal chat palsu, home sementara, port 4737/4738.
Tidak ada Claude asli, situs nyata, atau login. Tombol "Login ke stasiun" tidak diklik di browser (akan membuka Chrome ke
situs contoh). Telegram `sendDocument` dan WhatsApp `document` hanya diuji lewat kanal palsu.

## Yang dilihat pemilik baru, menit demi menit

Angka "terukur" berasal dari Playwright + Chrome dengan Claude palsu. Angka dengan Claude asli adalah perkiraan dan wajib
diukur di Mac mini (tiket Q6, `docs/08-pengujian.md` bagian "Nilai pertama dari berkas").

| Menit | Layar | Yang terjadi |
| --- | --- | --- |
| 0–6 | Pilih kelas, nama, wawancara | Tidak berubah di fase ini. Wawancara memilih `first_mission`: misi yang paling cocok dicoba dengan berkas. |
| ~6 | "Planet … siap meluncur" ([q1](q-nilai-pertama/q1-luncurkan-login-stasiun-d.png)) | Misi bawaan role pack mati; misi pilihan wawancara aktif. Bila persona punya stasiun: bagian "Login ke stasiun (opsional)" dengan tombol Login dan Periksa. Boleh dilewati. |
| ~6 | "Coba dengan berkasmu" ([q2](q-nilai-pertama/q2-coba-dengan-berkasmu-d.png)) | Setelah Luncurkan: tidak ada lagi uji kering. Satu tombol "Pilih berkas Excel atau CSV", contoh berkas role pack, dan kalimat jujur bahwa isi berkas dikirim ke Claude (Anthropic). |
| ~7 | Ringkasan langsung ([q3](q-nilai-pertama/q3-ringkasan-langsung-d.png)) | Terukur 0,3–0,8 detik setelah memilih berkas: jumlah baris, total/rata-rata/terkecil/terbesar per kolom angka, rekap per kelompok (mis. per Kelas), sel yang perlu dicek, dan `…-ringkasan.xlsx` siap diunduh. Dihitung di kode, tidak menunggu Claude. |
| ~7–10 | Ringkasan dari persona ([q4](q-nilai-pertama/q4-hasil-selesai-d.png), HP: [q7](q-nilai-pertama/q7-hasil-contoh-m.png)) | Misi pertama berjalan atas berkas itu dengan kontrak misinya, tanpa stasiun dan tanpa web. Terukur 2,8 detik dengan Claude palsu; dengan Claude asli diperkirakan 1–3 menit. Hasil: ringkasan ≤ 10 baris + berkas dari `table_write`. Bila Telegram/WhatsApp tersambung, ringkasan dan berkas juga dikirim ke sana. |
| sesudahnya | Planet → Hasil ([q5](q-nilai-pertama/q5-planet-hasil-m.png)) | Semua berkas hasil misi, terbaru di atas, bisa diunduh. |
| kapan saja | Planet → Misi ([q6](q-nilai-pertama/q6-misi-menunggu-login-m.png)) | Misi yang butuh stasiun belum login berstatus "Stasiun terkunci" dengan kalimat "Misi ini menunggu kamu login ke SIAKAD Kampus" dan tombol "Login ke stasiun". Setelah Periksa menyatakan aktif, misi berjalan lagi sendiri. |

Jalur tanpa berkas: "Pakai contoh" (satu contoh per role pack di `role-packs/*/contoh/`) memberi alur yang sama.

## Bukti otomatis

- Core `test/nilai-pertama.test.ts` 18 tes; daemon `test/nilai-pertama.test.ts` 6 tes (termasuk server MCP lewat stdio dan
  e2e worker → Claude palsu → `/internal/table/*` → kanal palsu); web `first-result.test.ts` 5 tes + 2 tes baru di
  `planet/helpers.test.ts`.
- Fixture `.xlsx` dibuat openpyxl (penulis pihak lain) untuk membuktikan pembaca, bukan hanya baca-tulis buatan sendiri.
- Browser: tidak ada galat konsol; unduhan `hasil-latihan.xlsx` lewat proxy web → 200,
  `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`, `attachment`.
- `pnpm audit --prod`: temuan yang ada (postcss lewat next, zod di daemon) sudah ada sebelum fase ini; tidak ada temuan dari
  `read-excel-file`/`fflate`.

## Batas yang diketahui

- Ringkasan otomatis bersifat umum. Nilai akhir berbobot, huruf mutu, atau rekap khusus misi dikerjakan agent lewat
  `table_query`; mutunya dengan Claude asli belum diukur.
- `.xls` lama tidak dibaca (pesan: simpan sebagai .xlsx). PDF pindaian dan PowerPoint (sisa F1) di luar fase ini.
- Berkas hasil dikaitkan ke run lewat catatan tool tabel + waktu ubah berkas di `hasil/`; dua misi persona yang sama yang
  berjalan bersamaan bisa saling melihat berkas yang ditulis lewat `Write` biasa.
- Kanal chat nyata (Telegram dokumen, WhatsApp dokumen) belum dicoba; batas ukuran Telegram 50 MB, Claudia membatasi 20 MB.
