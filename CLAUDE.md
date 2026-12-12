# CLAUDE.md — panduan kerja di repo Claudia

Claudia adalah framework sekali-install yang mengubah Mac mini menjadi asisten kerja pribadi berbasis Claude Code.
Satu instalasi = satu orang; **persona** = peran-peran orang itu (Dosen, Bisnis, …).
Baca `docs/00-index.md` untuk peta dokumen. Kerjakan tiket dari `docs/07-roadmap-tiket.md` satu per satu.

## Perintah

```bash
pnpm install
pnpm build:core          # core, mcp, daemon, cli (tsc)
pnpm build               # + web (next build)
pnpm test                # tes core + daemon, memakai claude palsu (butuh build:core dulu)
pnpm typecheck
```

Mode pengembangan tanpa akun Claude:

```bash
export CLAUDIA_HOME=/tmp/claudia-dev CLAUDIA_SECRETS=file CLAUDIA_APP_ROOT=$PWD
node apps/cli/dist/main.js init
# set "claudeBin" di $CLAUDIA_HOME/config.json ke $PWD/packages/core/test/fake-claude.mjs
CLAUDIA_LOG_STDOUT=1 node apps/daemon/dist/main.js      # API 127.0.0.1:3738
(cd apps/web && CLAUDIA_HOME=/tmp/claudia-dev pnpm dev) # UI 127.0.0.1:3737
```

Claude palsu otomatis mengenali wawancara: satu pertanyaan lalu satu jawaban pemilik per babak,
hingga ekstraksi persona valid dan uji coba. Tidak perlu flag tambahan; ini data latihan, bukan hasil Claude asli.

Web produksi (setelah build, dari akar repo):
`PORT=3737 HOSTNAME=127.0.0.1 node apps/web/.next/standalone/apps/web/server.js`.
Build web menyalin aset `.next/static` dan `public` ke sebelah server standalone, juga untuk bundel Mac.
Layanan CLI memakai server ini jika ada, atau `next start -p 3737 -H 127.0.0.1` sebagai cadangan.

Peringatan konsol `THREE.Clock deprecated` berasal dari `@react-three/fiber/dist/events-*.js`
(`clock: new THREE.Clock()`), bukan scene Claudia. Dipertahankan sampai dependensi mendukung Timer;
jangan mengganti clock internal atau menaikkan dependensi hanya untuk menyembunyikan peringatan ini.

## Peta kode

| Lokasi | Isi |
| --- | --- |
| `packages/core/src/` | Semua logika. `runner/execute.ts` (satu run), `worker.ts`, `scheduler.ts`, `approvals.ts`, `policy.ts` (izin tool + aturan tolak path), `persona/guard.ts` (penjaga berkas aturan), `gen/` (role pack, generator persona, interview), `privacy.ts`, `backup.ts`, `doctor.ts`, `update.ts` (pembaruan bertahap + rollback) |
| `packages/core/test/` | `unit.test.ts`, `flow.test.ts` (alur end-to-end), `fake-claude.mjs` |
| `packages/mcp/src/` | Server MCP `claudia` (tool untuk agent) + `addons/second-opinion.ts` |
| `apps/daemon/src/` | `server.ts` (API Fastify), `gateway/` (Telegram, WhatsApp, perintah chat), `main.ts` |
| `apps/cli/src/main.ts` | Perintah `claudia` |
| `apps/web/` | Next.js 15 App Router. `lib/server.ts` (token, sesi), `app/api/d/[...path]` (proxy), `app/(app)/*` halaman |
| `role-packs/` | `pack.yaml` per profesi + `_templates/*.hbs` |
| `addons/` | Add-on bawaan (`addon.yaml`) |
| `docs/` | Dokumen teknis dan desain |

## Invarian — JANGAN dilanggar

1. **Approval ditegakkan lewat tool, bukan prompt.** Tool tulis untuk profil browser sensitif dan pola `policy.approval`
   harus ada di `--disallowedTools` pada fase `normal` dan `dry`. Hanya fase `approved` yang membukanya. Lihat `policy.ts`.
   Satu pengecualian sempit (ADR-16, jelajah sekali izin): run lanjutan fase `normal` yang kliknya disetujui pemilik
   membuka `BROWSER_BROWSE_TOOLS` saja, di stasiun yang disebut saja; tool ketik/isi form/unggah/skrip tetap ditolak.
   Izin browser diberikan per tool (daftar putih), tidak pernah per server; tool baru wajib digolongkan di `policy.ts`
   (tes `security.test.ts` gagal bila belum). Aturan tolak `fenceRules()` wajib ada di semua fase dan di sesi wawancara.
2. **Run fase `approved` tidak pernah di-retry otomatis.** Eksekusi yang terputus berstatus `uncertain` dan pemilik diberi tahu.
   Sama untuk run jelajah yang disetujui (`isOneShot()` di `runs/repo.ts`).
3. **Perpindahan status run hanya lewat `transition()`** (`runs/repo.ts`), yang memvalidasi state machine di `runs/state.ts`.
4. **File persona adalah sumber kebenaran.** Database hanya cerminan; perubahan persona selalu lewat `writePersona()`
   (validasi Zod + `validateReferences`) lalu commit git. Yang berlaku adalah versi yang di-commit `writePersona()`
   (`loadPersona()` membaca commit itu): berkas aturan yang berubah di luar itu dikembalikan `guardPersona()` dan
   tidak pernah dipakai untuk menghitung izin (ADR-15). Suntingan tangan diterapkan dengan `claudia persona terapkan <id>`.
5. **Rahasia tidak pernah ditulis ke folder persona atau log.** Pakai `secrets()` (Keychain di macOS).
6. **Token API tidak pernah sampai ke browser.** Semua panggilan UI lewat proxy `app/api/d/[...path]`; rute `/internal/*` tertutup.
7. **Password situs tidak pernah disimpan atau diketik oleh Claudia.** Login selalu manual (`openLoginWindow`).
8. **Semua yang mendengarkan jaringan hanya di `127.0.0.1`.** Akses jauh lewat `tailscale serve`.
9. **Migrasi database hanya ditambah, tidak pernah diubah** (`db.ts` `MIGRATIONS`).
10. **Teks antarmuka berbahasa Indonesia**, sederhana, tanpa istilah teknis di layar utama. Lihat `docs/03-desain-rasi.md` (Glosarium).
11. **Jangan menulis "semua data tetap di Mac".** Isi yang dibaca agent dikirim ke Anthropic. Teks privasi punya satu
    sumber: `packages/core/src/privacy.ts` (ringkasan Mac: `apps/mac/Sources/Claudia/Support/PrivacySummary.swift`). Lihat ADR-15.

## Konvensi

- TypeScript strict, ESM, `NodeNext`. Import lokal pakai akhiran `.js`.
- Validasi masukan API dengan Zod (`parse()` di `server.ts`); error ke pengguna dalam Bahasa Indonesia.
- Fungsi core tidak melempar untuk kegagalan proses Claude; kembalikan `Outcome` (lihat `runner/claude.ts`).
- Setiap fitur baru: tes di `packages/core/test` atau `apps/daemon/test`. Pakai `runClaudeImpl` untuk mengganti Claude.
- Perubahan pada UI: cek di browser (Playwright + Chrome) dan lampirkan screenshot di PR.
- Commit kecil; pesan commit Bahasa Indonesia, kalimat perintah ("Tambah endpoint galaksi").

## Hal yang belum terverifikasi di Mac sungguhan

Lihat `docs/08-pengujian.md` bagian "Checklist Mac mini". Ringkasnya: id marketplace plugin (terutama `claude-mem@thedotmack`),
kanal WhatsApp (Baileys), perintah `codex exec` / `gemini -p` untuk add-on pendapat kedua, dan seluruh `install.sh`.
