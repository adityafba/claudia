# Bukti E2E akhir — produk terpadu di `main`

Tanggal: 2026-12-12. Mac ini (Apple Silicon, Node 22.17, Chrome terpasang). Branch `adityafba/e2e-akhir`, direbase di atas `main` (1a90aaa).
Semua dijalankan di **rumah uji sementara** (`CLAUDIA_HOME=$(mktemp -d)/claudia`, `CLAUDIA_SECRETS=file`, `CLAUDIA_APP_ROOT=$PWD`),
dengan Claude palsu. Tidak menyentuh `~/claudia`, `~/.claude`, launchd, atau Keychain (lihat catatan doctor di bawah).
Tangkapan layar lengkap (107 berkas, desktop `-d` 1440×900 dan HP `-m` 390×844):
`/private/tmp/claude-502/s/242483329565/scratchpad/screens/e2e-*.png`. Contoh terpilih disalin ke `docs/bukti/e2e-akhir/`.

Claude palsu: `packages/core/test/fake-claude.mjs`, dibungkus skrip QA di luar repo (`qa-claude.mjs`) yang mendelegasikan semuanya ke
fake-claude, tetapi menambahkan (a) jawaban wawancara dengan penanda `[[BABAK_SELESAI:n]]` + JSON ekstraksi persona, (b) misi lambat
`[[QA_SLOW]]` (4 langkah, 2,5 dtk/langkah), (c) `[[QA_APPROVAL]]` yang memanggil `POST /internal/approvals` persis seperti server MCP
(token dibaca dari file `--mcp-config` run). Alasan: fake-claude bawaan tidak pernah menutup babak wawancara (lihat "Terbuka" no. 1).

## Ringkasan

| # | Langkah | Hasil |
| --- | --- | --- |
| 1 | `pnpm install --frozen-lockfile`, `build`, `init`, claude palsu, `set-pin 2468`, daemon (3738) + web produksi (3737) | **LULUS** (port bebas; lockfile tidak berubah) |
| 2 | `claudia doctor` | **LULUS** — 14 baik, 8 peringatan (semua soal lingkungan), 0 gagal |
| 3 | Impor `hermes` + `claude-agents`; persona baru lewat Rasi (kelas Dosen) | **LULUS** setelah 1 perbaikan (B1) |
| 4 | Jalan di browser desktop + HP (judul → peta → planet semua tab → misi + uji coba → laporan live → approval → kru → arsip → log → pengaturan → pembaruan → Ruang mesin → keluar) | **LULUS** setelah 4 perbaikan (B1–B4) |
| 5 | Footer, logo, tanpa teks Inggris, tanpa galat konsol, tanpa token di browser, `/api/d/*` tanpa sesi = 401 | **LULUS** |
| 6 | Uji keamanan: trik path `/hooks/`, `/internal/*` lewat proxy, rahasia di log/audit/DB | **LULUS** |
| 7 | Perbaikan bug (tes + commit) | 4 bug diperbaiki, 0 bug besar ditunda; 7 catatan terbuka |
| — | Gerbang: `build:core`, `test` (core 112 + daemon 51), `typecheck`, web test (189) + `build` | **HIJAU** |

## Langkah 1 — Build dan layanan

```
npx -y pnpm@10.28.0 install --frozen-lockfile   # Done in 2.9s; pnpm-lock.yaml tidak berubah (git status bersih)
npx -y pnpm@10.28.0 build                       # core, mcp, daemon, cli (tsc) + next build: sukses
node apps/cli/dist/main.js init                 # ✔ Claudia disiapkan di <tmp>/claudia
# set claudeBin di config.json -> fake-claude (via skrip node kecil); apiToken tidak dicetak
node apps/cli/dist/main.js set-pin 2468         # ✔ PIN disimpan
CLAUDIA_LOG_STDOUT=1 node apps/daemon/dist/main.js            # "Claudia daemon aktif" port 3738
(cd apps/web && node node_modules/next/dist/bin/next start -p 3737 -H 127.0.0.1)   # Ready
```
Pemeriksaan port: `lsof -iTCP:3737 -iTCP:3738 -sTCP:LISTEN` kosong sebelum mulai; kosong lagi setelah layanan dihentikan.
Catatan: `next start` mencetak peringatan `"next start" does not work with "output: standalone"` (tetap jalan; lihat Terbuka no. 2).

## Langkah 2 — `claudia doctor`

14 baik, 8 peringatan, 0 gagal. Peringatan (semuanya lingkungan, bukan cacat produk):
1. Ruang disk ≥ 20 GB — hanya 15 GB kosong.
2. Plugin claude-mem belum terpasang.
3. Plugin superpowers belum terpasang.
4. Plugin caveman belum terpasang.
5. Mac tidak tidur — Mac bisa tidur (`pmset`).
6. Layanan `dev.claudia.daemon` tidak terdaftar (launchd, memang tidak dipasang di uji).
7. Layanan `dev.claudia.web` tidak terdaftar.
8. Persona — belum ada persona (saat doctor dijalankan; persona diimpor sesudahnya).

Catatan: cek "Login akun Claude — kredensial ditemukan" dibaca dari mesin asli (`~/.claude/.credentials.json` ada / `security find-generic-password -s "Claude Code-credentials"` tanpa `-w`).
Hanya memeriksa keberadaan, tidak membaca isi, tetapi ini satu-satunya titik di mana alur normal menyentuh Keychain asli walau rumah uji dipakai.
"Claude Code 2.1.90" berasal dari Claude palsu, bukan dari CLI asli.

## Langkah 3 — Impor dan persona baru

```
persona impor --daftar
  ✔ hermes  Hermes Agent  gaya, 52 skill · ~/.hermes
  – openclaw  tidak ditemukan
  ✔ claude-agents  Agent Claude Code  4 agent · ~/.claude/agents
persona impor hermes --id hermes --nama "Hermes" --ya          # ✔ aturan gaya (5), arsip knowledge/impor-hermes.md (rahasia tersunting), skill/model/kanban/.env tidak diimpor
persona impor claude-agents --id desain --nama "Desain" --ya   # ✔ 4 agent
persona list  → desain (4 agent), hermes
```
`grep -rniE "(sk-…|api_key|bearer|token|password|secret)"` pada folder persona hasil impor: hanya kalimat aturan "Jangan menyimpan atau menampilkan password" dan contoh hook git. Tidak ada rahasia.

Persona baru lewat browser: `/persona-baru` → kelas **Dosen** → nama "Dosen Informatika" → dialog 5 babak (tiap babak ada kartu "Benar begini?" + "Benar, lanjutkan") → "Lahirkan planet" → daftar misi usulan → "Luncurkan" → `/peta`.
Hasil: persona `dosen-informatika` (2 agent, 3 job), 2 uji coba (dry) berstatus `succeeded`. Ditemukan **B1** di tengah alur ini.

## Langkah 4 — Penelusuran browser (Playwright, `--channel chrome`, login PIN)

Skrip: `walk.mjs d|m` (semua layar, tangkapan layar, pemindaian teks/konsol/kebocoran token) + skrip interaksi per fitur. Hasil per layar:

| Layar / aksi | Desktop 1440×900 | HP 390×844 |
| --- | --- | --- |
| Login PIN 2468; PIN salah → "PIN salah." | lulus | lulus |
| Judul `/` (logo + menu + footer) | lulus | lulus |
| Peta: 3 planet (Desain, Dosen Informatika, Hermes); tampilan daftar | lulus | lulus setelah **B4** |
| Planet ×3, tab Misi/Kru/Arsip/Stasiun/Aturan | lulus (15/15) | lulus (15/15) |
| Jalankan misi (konfirmasi "Ya, lanjutkan" → run #3 `normal`) dan Uji coba (run #4 `dry`) | lulus | — (tidak diulang di HP) |
| Laporan misi live: konsol peta `[[QA_SLOW]]` → langkah muncul satu per satu di HUD → `/log/5` (6 langkah, 10 dtk) | lulus (teks langkah sistem diperbaiki, **B3**) | tampil lulus |
| Approval: `/internal/approvals` (seperti MCP) → transmisi "Keputusan baru" → `/keputusan/1` (tabel pratinjau) → **Setujui** → run `approved` #7 selesai, approval `executed` | lulus | **Tolak** lulus (approval #2 `rejected`, run `rejected`) |
| Kru (6 kru, 3 persona; filter) | lulus | lulus |
| Arsip: unggah `rubrik-qa.md` ke rak Bersama, cari "zebrafish" (ketemu, cuplikan), cari kata tak ada (pesan ramah) | lulus | tampil lulus |
| Log + penggeser waktu (Semua/24 jam/1 jam), filter persona/status, detail laporan | lulus | tampil lulus |
| Pengaturan (9 bagian): preset energi **Hemat** → `config.json energyBudget24h = 1500000` ✔; sakelar **Kurangi gerakan** tersimpan di `localStorage claudia.prefs`; Suara, Tampilan daftar, Ganti PIN (formulir) | lulus | tampil lulus |
| Pemicu: tambah job `trigger: event` lewat `PUT /api/personas/:id/yaml` (seperti editor Ruang mesin), buat pemicu di Pengaturan (rahasia tampil sekali), putar rahasia, kirim webhook bertanda tangan HMAC dengan curl | lulus | — |
| Antena + transmisi: saat `/peta` terbuka, webhook bertanda tangan → 202 `{"runId":9}`, transmisi "Kejadian masuk: Tugas baru masuk" lalu "Misi selesai — … Tugas baru masuk", ikon antena di planet | lulus | — |
| Webhook: duplikat (`X-Claudia-Delivery` sama) → 200 `{"duplicate":true}` tanpa run baru; tanda tangan salah / tanpa auth / Bearer salah → 401 | lulus | — |
| Pembaruan "Periksa sekarang": tombol nonaktif + pesan ramah "Sumber pembaruan belum diatur. Jalankan di Terminal Mac mini: claudia update --sumber <url-git>"; CLI `update --cek` juga ramah | lulus (keadaan "tanpa sumber") | tampil lulus |
| Ruang mesin: indeks, persona, approval, otomasi, knowledge, pemicu, impor, interview, add-on, akses, aktivitas, pengaturan, setup | lulus (13/13) | lulus (13/13) |
| Persona baru (halaman) | lulus | lulus |
| Menu jeda (Esc) → Keluar → `/login`; `/peta` tanpa sesi → `/login`; `/api/d/personas` → 401 | lulus | — |

## Langkah 5 — Pemeriksaan lintas layar

- **Footer "Claudia by a.f.b.a"**: ada di semua 40+ halaman yang dikunjungi, desktop dan HP (skrip gagal bila teks tak ada). Sebelum B2, halaman 404 tidak punya footer.
- **Logo**: SVG logo ada di judul, login, header Persona baru, 404.
- **Teks Inggris**: dipindai (`Settings|Loading|Error|Submit|Cancel|Save|Delete|Close|Back|Home|Search|Upload|Download|Retry|Failed|Success|Warning|Password|Logout|Next|Previous|Confirm|Enable|Disable|Running|Queue|Not found|could not be found|undefined|NaN|[object`) pada teks yang dirender semua layar.
  Satu temuan sebenarnya: halaman 404 Next.js "This page could not be found." dan langkah sistem `start` / `end: success` di laporan misi (**B2, B3**, diperbaiki).
  Sisa yang cocok pola tapi bukan cacat: "System Settings" (nama panel macOS, Ruang mesin → setup), kata serapan "Login". Nama/deskripsi agent hasil impor tetap berbahasa aslinya (isi pengguna).
- **Galat konsol (produksi)**: 0 `pageerror`; 0 `console.error` selain satu 404 yang sengaja dipicu (`/keputusan`). Satu peringatan (bukan galat): `THREE.Clock: This module has been deprecated` dari dependensi three.js (Terbuka no. 3).
- **Token API tidak sampai browser**: `grep -rF <apiToken> apps/web/.next/static` = 0; seluruh isi respons teks/JSON/JS yang diterima browser selama dua penelusuran penuh (desktop + HP) dipindai terhadap nilai token: 0 kebocoran.
- **`/api/d/*` tanpa sesi → 401**: `galaxy, personas, settings, approvals, runs, hooks` (GET) dan `POST runs` semuanya 401; juga `/api/d/internal/*` tanpa sesi → 401.

## Langkah 6 — Keamanan

Dengan sesi valid lewat proxy `/api/d/`:

| Permintaan | Hasil |
| --- | --- |
| `internal/approvals/1`, `internal/notify`, `%69nternal/...`, `./internal/...`, `INTERNAL/...` | 404 (rute `/api/internal/*` tidak ada) |
| `..%2finternal/...`, `internal%2fapprovals%2f1` | 400 "Path tidak valid." |
| `POST internal/approvals` dengan sesi + Bearer | 404 — tidak bisa memalsukan approval lewat UI |
| `hooks/<persona>/<job>` lewat proxy | 404 |

Langsung ke daemon (3738) tanpa token:

| Permintaan | Hasil |
| --- | --- |
| `GET /hooks/../api/personas`, `/hooks/%2e%2e/api/personas`, `/hooks/x/y/../../../api/personas`, `/hooks//../api/personas`, `/hooks/..%2fapi%2fpersonas`, `/hooks/<p>/%2e%2e/%2e%2e/api/personas`, `/HOOKS/../api/personas`, `/hooks/%2e%2e%2fapi/personas` (curl `--path-as-is`) | semua **401** "Token tidak valid." |
| `POST /hooks/../api/runs`, `/hooks/%2e%2e/api/runs`, `/hooks/<p>/<j>/../../../internal/notify` | semua **401** |
| `GET /api/personas`, `/internal/approvals/1` | 401 |
| `GET /api/health` | 200 (sengaja terbuka; hanya versi/commit/uptime) |

Rahasia hook (dibaca dari file privat, tidak pernah dicetak): satu-satunya berkas yang memuatnya adalah `.secrets.json` (0600; di Mac asli = Keychain).
Tidak ada di `claudia.db` (`.dump`: 0), `audit_log`, `logs/*.log`, log stdout daemon/web, folder `runs/`, folder persona. Token API hanya di `config.json` (0600).
`hook_deliveries` hanya menyimpan id persona/job, kunci dedup, status, run id (tanpa isi body/tanda tangan). Audit mencatat `hook.received {runId}`.

## Bug ditemukan dan diperbaiki

| ID | Gejala | Akar masalah | Perbaikan | Tes |
| --- | --- | --- | --- | --- |
| B1 | Muat ulang `/persona-baru?i=<wawancara selesai>` kembali ke dialog dengan tombol "Lahirkan planet" (menekannya membuat ulang persona dan menimpa suntingan); daftar misi/Luncurkan hilang | Efek pemulihan bergantung pada `detail?.interview.id`; `setDetail` di dalam `restore` membatalkan efeknya sendiri sebelum `setStep("birth")` | `PersonaCreateWizard.tsx`: penjaga id lewat ref, hapus dependensi `detail` | Diverifikasi di browser produksi (kini tampil "siap meluncur" + Luncurkan; dry-run #1/#2 sukses). Tidak ada harness tes komponen React di repo |
| B2 | URL tak dikenal (mis. `/keputusan`) menampilkan 404 Next bawaan berbahasa Inggris tanpa footer/logo/jalan kembali; galat runtime juga bawaan Inggris | Tidak ada `not-found.tsx` / `error.tsx` | `app/not-found.tsx` + `app/error.tsx` (Indonesia, logo, footer, "Kembali ke peta"/"Coba lagi") | `app/not-found.test.tsx` (+ konfigurasi vitest untuk `.tsx` & alias `@`) |
| B3 | Linimasa laporan misi menampilkan `start` dan `end: success` mentah | Teks langkah sistem runner ditampilkan apa adanya | `formatStepText()` di `game/log/helpers.ts` dipakai `MissionReportScreen` ("Misi dimulai", "Misi berakhir: berhasil") | `helpers.test.ts` (+2) |
| B4 | HP 390 px: pemilih persona di kiri atas tertimpa chip Energi/koneksi/jeda | `.topLeft` dan `.topRight` sama-sama `top:12px` | `hud.module.css` @640px: `.topLeft` turun 48 px | Tangkapan layar sebelum/sesudah (`e2e-02-peta-m.png`) |

Commit (atas `main`): lihat `git log` — `Perbaiki: muat ulang wawancara selesai…`, `…langkah sistem…`, `…halaman 404 dan galat…`, `…pemilih persona di HP…`.

## Terbuka — tindak lanjut polesan QA (2026-12-12)

Enam cacat diperbaiki; satu peringatan dependensi diperiksa dan sengaja dipertahankan sesuai lingkup tugas. Masing-masing punya tes dan commit `Perbaiki: …` sendiri.

| # | Hasil | Perubahan dan tes |
| --- | --- | --- |
| 1 | **Diperbaiki** | `fake-claude.mjs` otomatis mengenali folder wawancara, bertanya lalu menutup setiap babak setelah dua giliran, dan menghasilkan JSON persona valid saat ekstraksi. Tanpa env/skrip pembungkus tambahan. `flow.test.ts` menjalankan proses fake asli untuk semua babak → generate → persona tersimpan + run dry diantrekan. |
| 2 | **Diperbaiki** | `output: standalone` tetap. Layanan CLI memakai `apps/web/.next/standalone/apps/web/server.js` jika ada (`PORT=3737 HOSTNAME=127.0.0.1`), dengan `next start` sebagai cadangan. Build web menyalin static/public lewat skrip Node lintas platform. Tes pemilihan server dan salinan aset; README/CLAUDE diperbarui. Curl standalone: login, CSS, icon semuanya 200; bundel Mac dengan runtime lulus. |
| 3 | **Diperiksa; dipertahankan** | Sumber tepat: `@react-three/fiber/dist/events-*.js`, `clock: new THREE.Clock()` (versi terpasang 9.8.2). Tidak ada konstruksi Clock di scene Claudia. Tes `lib/three-clock.test.ts` memastikan asal ini. Tidak menaikkan dependensi atau mengganti clock internal library; catatan ada di CLAUDE. |
| 4 | **Diperbaiki** | `PUT /api/update/source {url}` memakai `setUpdateSource` yang sama dengan CLI; hanya HTTPS, SSH, atau path lokal absolut; galat Indonesia; 401 tanpa token/409 saat pembaruan berjalan. Cache sumber lama dibuang. Kolom bersama di Pengaturan → Pembaruan dan UpdateCard Ruang mesin; simpan memperbarui status dan mengaktifkan Periksa sekarang. Tes route dan helper masukan. |
| 5 | **Diperbaiki** | API daftar/detail run, galaxy aktif, dan event `run.started` menyediakan `title`. Fase approved atau sumber approval memakai `Lanjutan setelah izin: <aksi>` dari approval induk yang disetujui/sedang dieksekusi/sudah selesai; fallback tanpa aksi tersedia. HUD, log, laporan, transmisi, dan label notifikasi lanjutan memakai judul ini. Tes multiaksi (termasuk penolakan), status setelah eksekusi, API/event/galaxy, dan helper/reducer web; kontrak docs/02 diperbarui. |
| 6 | **Diperbaiki** | `/api/jobs` menambah `persona_name` dan `title` dari YAML terbaru, dibaca sekali per persona per permintaan. Kedua pemilih serta daftar pemicu memakai `Nama persona · Judul misi`; id tetap sebagai teks pendamping/cadangan. Tes metadata API yang mengikuti suntingan YAML dan helper label. |
| 7 | **Diperbaiki** | Derivasi pemulihan wawancara menjaga Bab 5 sebagai ringkasan yang perlu diperiksa bila babak selesai tetapi persona belum dibuat. Status done tetap memulihkan langkah lahir dan daftar misinya. Tiga tes unit mencakup selesai-belum-generate, done, serta bab aktif/ringkasan kosong/pack kosong. |

### Bukti polesan

Branch `adityafba/polish-qa` direbase di atas `main` (`e0985a8`) sebelum commit terakhir.
Semua perintah paket memakai `npx -y pnpm@10.28.0`; tidak menambah dependensi atau memasukkan perubahan lockfile.
Workspace sejak awal membawa perubahan `pnpm-lock.yaml`; isinya dipertahankan byte demi byte dan tidak di-commit.

Chrome melalui Playwright, **mode dev** (`CLAUDIA_WEB_DIST=.next-dev`), rumah uji sementara dengan `CLAUDIA_SECRETS=file`,
fake Claude bawaan, dan PIN uji. Repo aplikasi untuk menguji perubahan sumber adalah clone sementara; origin repo kerja tidak disentuh.
Tidak memakai launchd, Keychain, akun Claude asli, bot, atau remote git jaringan.

- Persona **Dosen Polesan** (`iv-dosen-polesan-35e4e1`): lima bab selesai, reload saat Bab 5 menampilkan **Benar begini?** sebelum generasi; generate → reload done → Luncurkan → tiga dry-run #1–3 sukses.
- Sumber: URL HTTP ditolak dengan pesan Indonesia; path repo lokal tersimpan; Periksa sekarang menjadi aktif dan berhasil memeriksa rilis dari repo lokal; UpdateCard menampilkan sumber yang sama. Cek tambahan di standalone juga menyimpan/mengganti sumber dari UpdateCard.
- Pemicu: **Dosen Polesan · Tugas baru masuk** terlihat pada kedua pemilih dan daftar setelah pemicu dibuat; rahasia ditutup sebelum screenshot.
- Approval #1 disetujui lewat halaman keputusan; run lanjutan #5 sukses. Judul **Lanjutan setelah izin: Kirim laporan perkuliahan** terlihat di transmisi, HUD setelah reload, /log, dan heading /log/5. Data API menyajikan judul yang sama.
- Kedua penelusuran dev: 0 `pageerror`.

Screenshot di `/private/tmp/claude-502/s/242483329565/scratchpad/screens/polish-*.png`:
`01-persona-siap`, `01-planet-diluncurkan`, `07-bab5-setelah-reload`,
`04-sumber-pengaturan`, `04-sumber-mesin`,
`06-pilihan-pemicu`, `06-pilihan-mesin`, `06-daftar-pengaturan`, `06-daftar-mesin`,
`05-transmisi-lanjutan`, `05-hud-lanjutan`, `05-log-lanjutan`, `05-laporan-lanjutan`.
Tambahan HP 390×844 di standalone: `04-sumber-hp`, `06-daftar-hp` (0 pageerror).

Standalone dijalankan di **127.0.0.1:3737** dengan hasil build yang sama:
`PORT=3737 HOSTNAME=127.0.0.1 node apps/web/.next/standalone/apps/web/server.js`.
`curl /login` → **200 text/html**, `curl /_next/static/css/64e870f1fed043b0.css` → **200 text/css**,
`curl /icon.svg` → **200 image/svg+xml**. Tidak ada peringatan `next start`.

Gate akhir polesan: **build:core lulus; test core 113 + daemon 54 lulus; typecheck kelima paket lulus;
web 199 tes Vitest + 1 tes skrip Node lulus; build web lulus; swift build dan swift test (10 tes) lulus**.
`apps/mac/scripts/bundle.sh --with-runtime` juga lulus: 156 paket runtime disalin, plist valid, codesign dan verifikasi bundle sukses.
Ini memeriksa pembuatan bundle; membuka aplikasi/layanan Mac sungguhan tetap di luar uji ini.
Daemon dan kedua server web QA sudah dihentikan; port 3737/3738 kembali bebas.

## Tidak diuji (butuh Mac mini sungguhan / akun)

Claude asli (login, `--allowedTools`, plugin), `install.sh` dan `.dmg`/`Claudia.app`, launchd (restart/`kill -9`), Keychain untuk rahasia, Telegram/WhatsApp, `tailscale serve/funnel`, pembaruan dengan remote git nyata (hanya keadaan tanpa sumber), Lighthouse ulang, mulai/jalankan misi dan webhook di viewport HP. Lihat checklist di `docs/08-pengujian.md`.

## Gerbang akhir (setelah semua perbaikan)

```
build:core   → sukses (mcp, core, daemon, cli)
test         → core 7 file / 112 tes; daemon 7 file / 51 tes; semua lulus
typecheck    → 5 paket lulus
web test     → 16 file / 189 tes lulus
build (web)  → Compiled successfully
```
Daemon dan web yang dijalankan QA sudah dihentikan; port 3737/3738 bebas.
