# 15 — Orca sebagai mesin di balik Claudia

Tanggal inspeksi: 12 Desember 2026. Target: Orca 1.4.306, CLI `/opt/homebrew/bin/orca` pada Mac ini. **Confirmed** berarti terlihat pada help/panduan CLI versi terpasang atau hasil baca yang disebutkan; bukan berarti sebuah login atau agent nyata sudah diuji. **Likely** adalah dugaan yang masih perlu uji integrasi. **Unknown** tidak boleh dianggap tersedia dalam produk.

Pemilik mengubah arah Fase L: semua pengalaman tetap di Claudia. Di Rasi dan Pengaturan istilahnya **Tim bantuan AI**, **Kru selalu siaga**, dan **Sambungan Gmail**. Nama Orca, bot ID, MCP, dan proposal SOUL hanya tampil di Ruang mesin. Claudia tetap berjalan tanpa Orca; tidak ada langkah yang menyuruh pemilik membuka aplikasi lain untuk membuat bot.

## Fakta dan bukti perintah

Semua inspeksi di bawah read-only. Tidak ada akun, konektor, bot, repo, atau worktree nyata yang diubah; tidak ada worker/agent nyata yang dimulai. Perintah mutasi hanya dibaca dengan `--help`. Nilai token tidak dibaca atau dicetak.

| Status | Permukaan | Bukti | Temuan dan batas |
| --- | --- | --- | --- |
| Confirmed | Kontrak eksternal | `orca --help`, `orca skills get orca-cli`, `orca skills get orchestration` | CLI mendukung `--json` dengan envelope `ok/result` atau `ok/error`. Gunakan executable + array argumen, tanpa shell atau file DB internal. Panduan berasal dari binary yang menjalankan perintah berikutnya. |
| Confirmed | Run dan worker | `orca orchestration --help`, `run-create --help`, `worker-start --help` | Ada `run-create`, `run-use/list/show/current`, `worker-start/show/read/stop/abandon/release/list`. `--spec-file -` menerima stdin, `--run` memilih Run, `--agent` dan `--model` memilih agent/model. `--worktree current` tidak membuat checkout. |
| Confirmed | Mail dan tugas | `orca orchestration --help`, `send --help`, `check --help`, `gate-create --help` | Ada `send/check/reply/inbox`, `task-create/list/update`, `gate-create/list/resolve`. `worker_done` perlu outcome dan dispatch tepat. `check` biasa mengonsumsi mail; pemantau harus `--peek`, bukan mengambil inbox agent lain. Gate Orca bukan approval Claudia. |
| Confirmed | Membaca hasil | `orca orchestration worker-read --help` | `--dispatch`, `--source auto/transcript`, cursor dan limit; tidak perlu membaca terminal worker. Hasil tetap tersedia sesudah terminal dilepas. |
| Confirmed | Agent | `orca agent --help`, `orca agent launch --help`, `orca agent installed --json` | Ada launch/list/show/read/send/wait. Host ini melaporkan claude, codex, gemini, antigravity, opencode/opencode2 dan beberapa agent lain. Daftar installed bukan bukti akun sudah login atau model tersedia. |
| Confirmed | Pemilihan model | `orca orchestration worker-start --help` | Dukungan `--model` berbeda per agent; OpenCode membutuhkan workspace yang sudah ada, CLI host terverifikasi dan model tersedia. GLM/9router belum dibuktikan di sini. |
| Confirmed | Bot persisten | `orca bot --help`, `orca bot list --json` | Ada list/create/set/chats/reply/tools/connectors/google-setup/composio. Pembacaan saat inspeksi mengembalikan `bots: []`, `unreachable: []`; bukan bot uji. Bot memiliki SOUL dan MCP sendiri serta bisa mewarisi tool host. |
| Confirmed | Pembuatan bot | `orca bot create --help` | Hanya `create --offer` dari chat bot; pemilik menerima kartu **Create bot**. `--purpose` menjadi baris pertama SOUL. Tidak ada jalur create tanpa penerimaan yang terbukti. Tidak ada deep link create yang terbukti. |
| Confirmed | Set dan impor | `orca bot set --help`, `orca bot import plan --help`, `orca bot import done --help` | `set` hanya mengatur model/effort bot yang sudah ada. Import plan/done menggambar kartu di chat; plan melarang menulis sebelum jawaban pemilik. Ini bukan API create headless. |
| Confirmed | Tool dan login bot | `orca bot tools --help`, `orca bot tools connect --help` | MCP dapat dimiliki bot. `tools connect --bot` mencetak halaman login dan `--finish` menerima alamat akhir di komputer lain, tetapi bot dan tool harus sudah ada. Bukan cara membuat bot atau login Slack generik. |
| Confirmed | Batas konteks | `orca bot connectors --json` | Dari terminal worker ini ditolak `invalid_argument`: “Run this from a bot's chat.” Jangan memalsukan variabel identitas bot agar lolos. |
| Confirmed | Gmail baca | `orca gmail search --help`, `orca gmail read --help` | Search query Gmail, limit/page/account; read thread/message dan offset. Berjalan memakai akun Google host, pada bot perlu izin owner. Add-on Claudia hanya mengekspos pencarian/baca, tanpa download/send. |
| Confirmed | Login Google dari luar | `orca google connect --help` | Owner-only, bukan chat bot; `--services gmail`. Browser lokal bila tersedia, atau URL login dan tempel callback dalam 5 menit. Kredensial tetap pada host. Alur dapat dibungkus Claudia tanpa UI Orca. |
| Unknown | Format login runtime nyata | Help `google connect` tidak menyertakan schema event JSON/callback interaktif | Implementasi menguji URL + stdin callback dengan fake CLI dan hanya mengklaim berhasil pada `ok/result.connected: true`. Bentuk lain gagal tertutup. Perlu uji pemilik; tidak ada akun nyata yang disambungkan pada Fase L ini. |
| Confirmed | Slack | `orca slack --help`, `slack read/post/check --help`, panduan bots | `find/check/read/post/react` tersedia; read/post/check berjalan dari chat bot atau automation bot, sebagai app Slack bot itu. `check --join` adalah mutasi. Tidak ada flag `--bot` pada read/post yang bisa dipakai daemon biasa. |
| Confirmed | Kejadian/trigger | `orca skills get orca-cli --reference references/bots.md`, `references/composio.md` | Automation bisa berjalan karena jadwal/event, termasuk GitHub/Linear/Slack dan `webhook.call`. Composio memakai automation “Composio events” bersama lalu memfilter trigger/user ke bot tujuan. `trigger-options --bot` adalah sumber daftar event yang tersedia, bukan asumsi statis. |
| Confirmed | Bangunkan bot | `orca orchestration send --help`, panduan orchestration | `--to bot:<id/nama> --type question/handoff` membangunkan bot; status tidak membangunkan. Chat baru dan item dapat ditargetkan. Reply ke message id membangunkan penanya; jangan kirim ulang saat hasil mutation belum pasti. |
| Confirmed | Composio | Panduan `references/composio.md`, `bot composio setup --help` | Setup/events menggambar kartu dari state Orca, memerlukan jawaban owner di chat. Tidak boleh membuat kartu/URL penerimaan sendiri. Belum dapat disembunyikan sepenuhnya oleh Claudia. |
| Confirmed | Environment/pairing | Help worker-start/send/serve | `--environment local` mem-pin host lokal, tidak mengikuti `ORCA_ENVIRONMENT` warisan. `--on` memilih worker server; pairing dan handle dimiliki host terkait. Claudia tidak membuka pairing/mobile/desktop control. |
| Confirmed | Runtime tanpa jendela | `orca serve --help` | `serve --supervise --bind 127.0.0.1 --refuse-public --no-pairing`. `ORCA_SERVE_RUNTIME=orcad` memberi runtime Node tanpa login GUI. `--supervise` ditujukan service manager; menunggu saat runtime profil sudah ada. Exit 3 berarti runtime lain masih aktif/tidak terbukti berhenti. |
| Confirmed | Status runtime lokal | `orca status --json` | Saat inspeksi: `app.running=true`, `runtime.state=ready`, `runtime.reachable=true`, `runtime.appVersion=1.4.306`. Implementasi hanya memublikasikan versi/kesiapan, bukan seluruh capabilities/identitas runtime. |
| Likely | Pengelolaan runtime Claudia | Kontrak help serve/status; tes child palsu | Daemon bisa memakai runtime yang sudah ada atau mengelola child headless sendiri. Tidak ada `--force`, reclaim-lock, atau penghentian desktop. Unknown transport tidak dianggap bukti runtime mati. Restart daemon tidak mengulang delegasi yang hasilnya belum pasti. |
| Unknown | Seluruh operasi eksternal di headless | Belum menjalankan runtime baru/agent/konektor nyata | Agent readiness, auth Keychain LaunchAgent, workspace eksternal, schema mail/receipt dan login perlu uji pemilik. Jangan mengklaim semua fitur desktop Orca tersedia pada orcad. |

## Akun agent dan rahasia

[10-akun-claude.md](10-akun-claude.md) adalah hasil riset akun yang sudah ada: Claude/Codex memakai folder konfigurasi per akun, kredensial dikelola CLI provider, dan refresh Claude bukan tanggung jawab Claudia. Antigravity memiliki perlakuan kredensial berbeda. Fase L tidak membaca atau menyalin token, tidak mengubah akun aktif Orca, dan tidak mewariskan `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, API key, token daemon, atau identitas dispatch dari proses Claudia.

`orcaEnv()` menggunakan allowlist lingkungan sistem. Tugas tidak otomatis mendapat isi persona, knowledge, SOUL, file MCP, config, atau Keychain. Teks yang memuat pola rahasia atau token API Claudia ditolak. Ini mengurangi pengiriman rahasia; pembaca pola bukan bukti bahwa teks bebas semua rahasia semantik. Akun provider tetap perlu login resmi oleh pemilik.

## Desain L1 — delegasi yang dapat ditegakkan

Desain awal adalah `mcp__claudia__orca_delegate({agent,model?,task,timeoutMin})` → worker-start → daemon `check --peek`/worker-read → hasil misi. Inspeksi menemukan bahwa **worker-start tidak memiliki opsi read-only atau deny-tools**. Spec yang melarang menulis bukan pagar keamanan ADR-03. Jalur itu tidak dipakai untuk delegasi produksi dalam irisan ini, bahkan untuk ringkasan teks: belum ada bukti semua alat worker dapat dimatikan.

Keputusan koordinator: gunakan CLI agent langsung dengan pagar yang diverifikasi dan pakai ulang pemanggil CLI Pendapat kedua. `packages/shared/subprocess.mjs` dipakai oleh Pendapat kedua dan delegasi; tanpa dependensi baru. Nama MCP tetap `orca_delegate` untuk kompatibilitas rancangan, tetapi transport aktual dicatat sebagai CLI terisolasi di log misi.

| Agent | Bukti read-only | Keputusan implementasi |
| --- | --- | --- |
| Codex | `codex exec --help`: `--sandbox read-only`, `--ignore-user-config`, `--ignore-rules`, `--ephemeral`; `codex --help`: `--no-daemon`, `--ask-for-approval never`; `codex features list`: shell/unified_exec/code_mode/apps/plugins/hooks/browser/computer/multi_agent dapat dimatikan | Diizinkan hanya bila pemeriksaan help/feature pada binary terpilih lolos. Sandbox read-only, tanpa daemon bersama, config/rules user diabaikan, sesi ephemeral; shell, code execution, MCP/apps/plugins/hooks/browser/computer use dan delegasi lanjutan dimatikan. Bukan sekadar sandbox read-only yang masih boleh membaca seluruh home. |
| Gemini | `gemini --help`: `--approval-mode plan` dideskripsikan read-only dan `--sandbox` ada | Ditolak sementara: help belum membuktikan isolasi semua MCP/extension/file-read host. Tidak memakai yolo atau meneruskan config host. |
| OpenCode/GLM | `opencode run --help` menunjukkan model/agent/auto, tidak ada sandbox read-only eksplisit | Ditolak; routing GLM melalui 9router tetap Unknown. |
| Antigravity | Tidak ada kontrak tool-deny terverifikasi melalui Orca worker-start | Ditolak. |

Setiap proses menerima hanya teks tugas melalui stdin, cwd sementara 0700 kosong, env allowlist, timeout 1–30 menit, output maksimal 256 KB, dan tanpa shell. Direktori sementara dibersihkan sesudah selesai. Help/feature tidak cocok → gagal tertutup. Tugas tidak pernah memulai worker Orca, membuat worktree, atau mengubah bot.

Batas harian `orca.dailyCap` (bawaan 5) dapat ditimpa `personaCaps[persona]`; 0 menolak permintaan baru. Reservasi pemakaian atomik di transaksi SQLite, tanggal menurut timezone Claudia, percobaan yang gagal tetap dihitung. Log JSONL dan SSE misi memuat agent/model, pemakaian/batas, biaya mengikuti akun provider, dan status hasil. Batas ini jumlah permintaan, bukan estimasi dolar atau token provider.

Daemon memantau Promise proses, bukan agent yang tidur atau polling sendiri. Hasil dibungkus data tidak tepercaya. Timeout/shutdown/crash tidak mengulang start; status `uncertain`, child diberi SIGTERM, dan restart tidak mengeksekusi tugas lama lagi. Batas output/waktu bukan jaminan semua turunan proses sudah berhenti; tidak ada klaim proses mati hanya karena timeout.

## Desain L2 — kru selalu siaga tanpa ketergantungan bot mesin

Pengalaman pemilik: persona + jadwal + pemicu Fase F sudah menjadi kru selalu siaga. Planet → Kru menampilkan jumlah misi terjadwal/pemicu serta tautan ke pengaturan Claudia. Tidak ada tombol create bot yang berpura-pura bekerja dan tidak ada langkah membuka Orca.

Ruang mesin `/mesin/orca` menyediakan paket teknis per persona: nama, purpose dari baris pertama SOUL bila tersedia (fallback summary), watches/does/reports, saran agent/model, requiredConnectors, path webhook, templat SOUL tanpa kunci. Ini hanya proposal. Native bot creation tetap tidak didukung tanpa kartu owner, sehingga Claudia tidak menulis `~/.orca/bots`, DB internal, atau memalsukan penerimaan.

Tautan persona ↔ bot yang sudah tersedia dapat dicatat setelah konfirmasi pemilik, diverifikasi ulang dengan `bot list --json`; ID yang tidak ditemukan ditolak. Metadata/audit lokal saja. Templat SOUL meminta konteks dan approval melalui webhook bertanda tangan Fase F, melarang aksi tulis mandiri, dan menjelaskan bahwa kejadian yang berhasil diterima **bukan** persetujuan aksi.

## Desain L3 — alat sambungan dan approval

Add-on `addons/orca-konektor/addon.yaml`, server `packages/mcp/src/addons/orca.ts`:

- `gmail_search`, `gmail_read`, `slack_read`: baca saja; tidak mengekspos download, join, atau command bebas.
- `slack_post`: selalu ada pada `--disallowedTools` fase normal/dry, termasuk `approval:none`. Hanya fase approved dapat menggunakannya. Nama write mendatang (`slack_react`, `gmail_send`, `bot_send`) sudah dicadangkan pada daftar gated; belum diekspos sebagai tool.
- Daemon memeriksa run masih running, persona mengaktifkan add-on, approval milik parent run/persona yang tepat, belum kedaluwarsa, dan preview JSON `{tool:"slack_post",ref,text}` sama persis. Sebelum CLI dipanggil status menjadi uncertain, sesudah sukses executed. Duplikat/hasil kirim tak pasti tidak bisa diulang.
- MCP hanya meneruskan API lokal. Hanya daemon menjalankan CLI dengan argumen tetap, `--json --environment local`, stdin untuk pesan, batas waktu/output, dan error bahasa Indonesia tanpa stdout/stderr mentah. API token hanya pada env MCP per-run 0600, bukan env child Orca/agent.

Pengaturan → Tim bantuan AI menyediakan pemilih persona untuk memberi atau mencabut akses sambungan. Keputusan ini memperbarui add-on persona dan izin registry melalui alur Claudia. Daemon memeriksa izin terbaru pada setiap panggilan; pencabutan juga menutup panggilan dari misi yang masih berjalan. Menu sesi interaktif biasa menampilkan Terminal; pilihan teknis Orca tetap berada di API/CLI dan Ruang mesin.

Gmail dapat memakai akun Google host yang sudah tersambung. UI **Sambungkan Gmail** memulai `google connect --services gmail` hanya ketika pemilik menekan tombol, menampilkan URL HTTPS `accounts.google.com`, lalu menerima callback localhost yang origin/path/state-nya cocok dengan sesi yang baru dimulai. Sesi maksimal 5 menit, callback sekali pakai, tidak disimpan/log. Kontrak URL/stdin dikonfirmasi pada fake CLI; format nyata masih gerbang uji. Bukan login otomatis/password entry.

Slack tetap terbatas: CLI menuntut konteks bot dan daemon biasa tidak memilikinya. Implementasi gagal tertutup dengan pesan Indonesia, tanpa menyamar sebagai bot. Tidak ada tombol login Slack/Composio palsu. Jalur konektor langsung non-Orca atau API headless resmi yang baru menjadi tiket lanjutan.

## Desain L4 — jembatan dan audit

Bot → Claudia: gunakan `POST /hooks/:persona/:job` Fase F, HMAC `X-Hub-Signature-256`, rahasia per pemicu di Keychain, delivery unik, filter/rate-limit yang sudah ada. Templat hanya menyebut path dan cara tanda tangan; tidak mengekspor rahasia. Belum ada bot nyata atau automation Orca yang dipasang.

Claudia → bot: help mendukung `orchestration send --to bot:<id> --type question/handoff` dan chat/item. Karena bot dapat bertindak di sistem luar, jalur ini harus menjadi tool approval-gated plus binding payload/audit yang sama seperti Slack. **Belum diimplementasikan**; tidak ada endpoint send generik yang dapat melewati approval.

## Runtime opsional, diagnosis, dan pengujian

`orca.enabled=false` bawaan. Sakelar hanya dapat diaktifkan bila CLI orkestrasi terdeteksi. Daemon menggunakan `status --environment local --json`; saat `app.running=true` ia memakai runtime yang sudah ada. Hanya hasil eksplisit `app.running=false`, tanpa restarting, yang mengizinkan child `serve` lokal. Error/JSON tak dikenal tidak menyalakan instance kedua. Child memakai `ORCA_SERVE_RUNTIME=orcad`, supervise, localhost, refuse-public, no-pairing; stdout/stderr startup tidak dipublikasikan. Daemon hanya menghentikan process group child miliknya. Tidak ada force/reclaim lock atau perubahan layanan Orca desktop.

Doctor memeriksa CLI dengan help secara read-only. Ruang mesin menampilkan status runtime dan bot terjangkau; UI awam tidak menampilkan merek mesin. Belum ada autostart launchd terpisah: child mengikuti daemon Claudia. Kondisi status tidak terbaca perlu diagnosis, bukan peluncuran buta.

Pengujian menggunakan executable Node palsu yang diinjeksi untuk Orca **dan** agent. Memeriksa flag read-only/tool-disable, cwd kosong, env bersih, cap atomik, timeout/restart tanpa retry, read tools, normal/dry/approved di argv runner, payload approval tepat dan sekali pakai, webhook template tanpa kunci, runtime bind lokal tanpa pairing, login URL/state/callback, API auth, dan salinan UI awam. Tidak ada uji yang meminta provider membuat jawaban nyata.

Yang sudah konkret: MCP + daemon + policy + caps/log + UI + paket proposal + child runtime opsional + alur Gmail dapat direview dan diuji dengan fake executable. Yang belum terbukti di runtime nyata: headless service readiness/Keychain, seluruh schema JSON login, model/account readiness dan penyelesaian delegasi provider. Pemilik hanya perlu login Google lewat Claudia dan meninjau approval aksi yang memang diperlukan saat gerbang runtime nyata dijalankan; tidak ada kewajiban membuka Orca atau menerima bot agar Claudia bekerja.

## Hasil akhir dan gerbang

Verifikasi pada 12 Desember 2026, sesudah rebase ke main `d743319`. Semua pemanggilan pnpm memakai `rtk proxy npx -y pnpm@10.28.0`; tidak ada dependensi baru atau perubahan lockfile dalam commit.

| Gerbang | Hasil |
| --- | --- |
| `--filter @claudia/core exec vitest run --maxWorkers=1` | 163 lulus, 1 integrasi suara dilewati; termasuk 12 tes Fase L |
| `--filter @claudia/daemon exec vitest run --maxWorkers=1` | 79 lulus, termasuk 8 tes Fase L |
| `--filter @claudia/mcp run test` | 4 lulus |
| `--filter @claudia/web run test` | 214 lulus dan 1 tes postbuild lulus; termasuk 4 tes UI Fase L |
| `run build` dan `run typecheck` | Seluruh workspace lulus, termasuk produksi Next.js dan aset standalone |
| `bash -n install.sh`, `git diff --check` | Lulus |

Run core paralel awal mengalami timeout RPC internal Vitest meski seluruh tes lulus. Pengulangan satu worker selesai bersih tanpa error; tidak ada pengubahan tes pembaruan untuk menutupi kegagalan.

**Dapat dipakai pada irisan ini:** pengaturan tim opsional dan cap persona, delegasi analisis teks Codex yang gagal tertutup bila CLI tidak cocok, log hasil, pengaturan akses add-on persona, approval Slack yang terikat payload, diagnosis runtime, paket proposal dan tautan bot yang sudah ada, serta UI kru persisten melalui jadwal/pemicu native. Kontrak subprocess/konektor/login dibuktikan dengan executable palsu, bukan akun provider nyata.

**Masih memerlukan pemilik atau kontrak platform:** verifikasi login Google melalui Claudia pada host nyata, pemeriksaan akun/model Codex dan runtime orcad/Keychain, serta pemeriksaan sambungan baca Gmail yang benar-benar tersedia. Slack/Composio dari daemon biasa, delegasi worker Orca multi-agent, pembuatan bot tanpa kartu penerimaan, dan pengiriman Claudia→bot tetap tertunda; tidak ada klaim fitur tersebut sudah bekerja. Bot Orca tambahan tidak diperlukan agar persona, jadwal, dan webhook Claudia tetap berjalan.
