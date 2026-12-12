# Fixture pesanan sintetis

Empat CSV memakai nama kolom umum ekspor marketplace; nomor pesanan, produk, dan pelanggan seluruhnya sintetis.

`values.xlsx` adalah arsip OOXML minimal buatan sendiri (Python stdlib `zipfile`): satu sheet berisi header Shopee,
pesanan `XLSX-SYNTHETIC`, tanggal Excel numerik berformat 14 (2 Desember 2026), Teh uji, jumlah 3, dan harga 10.000.
`formula.xlsx` memiliki data sama, tetapi sel F2 memuat rumus `5000*2` dengan hasil cache 10.000. Impor harus
menolak rumus walaupun reader bisa mengembalikan nilai cache; tidak ada rumus yang dievaluasi.
