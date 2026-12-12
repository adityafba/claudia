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
