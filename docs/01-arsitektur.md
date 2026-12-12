# 01 — Arsitektur

## Komponen

```
            ┌──────────── Pemilik ────────────┐
            │  HP / laptop (Tailscale)  │  Mac mini  │
            └─────┬───────────┬──────────┬──────────┘
                  │           │          │
           Web UI (Next.js)  Telegram/WA  Claudia.app (fase D)
           127.0.0.1:3737    long-poll    menu bar + pembuka
                  │ proxy     │             │
                  ▼           ▼             ▼
           ┌──────────────────────────────────────────┐
           │ claudiad (apps/daemon)  127.0.0.1:3738    │
           │  API Fastify · Worker · Scheduler ·      │
           │  Gateway chat · Pemeliharaan harian      │
           │  SQLite ~/claudia/claudia.db (WAL)       │
           └───────────────┬──────────────────────────┘
                           │ spawn per run
                           ▼
           claude -p … --output-format stream-json
             cwd = ~/claudia/personas/<id>/
             --allowedTools / --disallowedTools  (policy.ts)
             --mcp-config runs/<id>.mcp.json --strict-mcp-config
             --resume <session>  (chat & lanjutan approval)
                           │
       ┌───────────────────┼───────────────────────────┐
       ▼                   ▼                           ▼
  MCP claudia        Playwright MCP per profil     MCP add-on
  (approval, notify, (--user-data-dir              (rahasia via env,
   knowledge)         browser-profiles/<id>)        dari Keychain)
```

## Alur satu run

1. Sumber membuat run `queued` lewat `enqueueRun()`: jadwal (`Scheduler.tick`), chat (`gateway/commands.ts`),
   web (`POST /api/runs`, `/api/jobs/.../run`), lanjutan approval (`decideApproval`).
2. `Worker.pump()` mengambil run secara atomik (`claimNextRun`, menghormati `concurrency`) → `running`.
3. `executeRun()`:
   - Memuat persona; bila job butuh profil login yang `expired` → `blocked` + pemberitahuan.
   - Menghitung izin tool (`computeToolPolicy`) sesuai fase `normal | approved | dry`.
   - Menulis konfigurasi MCP per-run (0600), menjalankan `claude -p`, lalu menghapus file itu.
   - `settle()` memetakan `Outcome` ke status (tabel di bawah).
4. Hasil dikirim ke chat asal (`chat_ref`) atau ke pemilik (job terjadwal).

| Outcome Claude | Status run | Tindakan |
| --- | --- | --- |
| success, tanpa approval tertunda | `succeeded` | Balas/beri tahu |
| success, ada approval `pending` | `waiting_approval` | Kartu approval ke semua kanal |
| rate_limited | `deferred` → `queued` (+30 menit) | Tidak memakan jatah retry; gagal setelah 24 jam |
| auth_required | `failed` | Worker dijeda (`kv worker.paused_reason`) |
| timeout / error | `timeout`/`interrupted` → `queued` | Retry dengan jeda `[60, 300]` detik; lalu `failed` |
| spawn_failed | `failed` | Beri tahu pemilik |
| aborted | `canceled` | — |

State machine lengkap: `packages/core/src/runs/state.ts` (diagram ada di PRD).

## Approval

```
run A (fase normal)                       pemilik                      run B (fase approved)
──────────────────                        ───────                      ─────────────────────
agent siapkan data
mcp__claudia__request_approval ─────────► kartu: Setujui / Tolak
run A selesai → waiting_approval                │
                                                ▼
                          semua approval run A diputuskan
                          A → succeeded | rejected | expired
                          bila ada yang disetujui → enqueue B:
                            resume_session_id = session A
                            phase = approved, max_retries = 0
                                                                     tool tulis dibuka
                                                                     mark_executing(id) → uncertain
                                                                     … aksi …
                                                                     mark_executed(id) → executed
```

- API internal menolak `executing/executed` kecuali dari run fase `approved` yang `parent_run_id`-nya run pemilik approval.
- Bila run B gagal setelah `mark_executing`, status tetap `uncertain`; Claudia tidak mengulang.
- Approval kedaluwarsa setelah `runs.approvalTtlHours` (default 24) oleh `expireApprovals()` di tiap tick scheduler.

## Scheduler

- Tick tiap 20 detik; mencari jadwal jatuh tempo di jendela `(tick terakhir, sekarang]`, dibatasi `catchUpHours` (24).
- Jadwal yang terlewat saat Mac mati menjadi run `catchup` (sekali per job), kecuali `skip_if_missed`.
- Job dengan `respect_working_hours` diundur (`not_before`) ke awal jam kerja persona.
- Tick pertama setelah instalasi tidak mengejar jadwal lama.

## Pemicu kejadian

Job `trigger: event` memiliki `event: {source: webhook, max_per_hour: 30, filter?: ...}` dalam persona.yaml.
Pemilik membuat pemicu lewat CLI atau Ruang mesin; generator hanya mengusulkan job, tanpa membuat pemicu atau rahasia.
`POST /hooks/:persona/:job` memverifikasi byte body asli (maksimal 1 MB) dengan HMAC SHA-256 GitHub atau Bearer
rahasia per pemicu. Rahasia 32 byte acak disimpan melalui `secrets()` sebagai `hook.<persona>.<job>` dan hanya
ditampilkan pada pembuatan/pemutaran; tabel `hooks` tidak menyimpan rahasia.

`hook_deliveries` mencatat status tanpa muatan atau tanda tangan. Pemeriksaan pengiriman ganda, batas accepted per jam,
penyaring, dan `enqueueRun(source: event)` berada dalam satu transaksi. ID pengiriman disimpan sebagai hash;
percobaan ganda/ditolak/dibatasi tidak mengambil kunci deduplikasi baru. Muatan di prompt dipotong 20 000 karakter,
dipagari batas acak yang tidak terdapat dalam data, dan ditandai sebagai data dari luar. Approval tetap ditegakkan
melalui izin tool. Setelah run selesai/gagal, pemilik menerima pemberitahuan singkat dengan nomor laporan, tanpa muatan.

Daemon tetap di `127.0.0.1`. Pengirim internet memerlukan Funnel yang dinyalakan pemilik sendiri, hanya untuk `/hooks/`:
`tailscale funnel --bg --set-path=/hooks/ http://127.0.0.1:3738/hooks/` (sesuaikan port).
Periksa `tailscale funnel status`: jangan sisakan pemetaan `/` atau `/api/`, dan jangan teruskan seluruh port dengan TCP.

## Impor persona

Untuk pemilik yang sudah memakai aplikasi agent lain (`packages/core/src/importers/`). Tiga pembaca, semuanya hanya membaca:

| Sumber | Yang dibaca | Yang TIDAK dibaca |
| --- | --- | --- |
| `hermes` (`~/.hermes`) | `SOUL.md`, `config.yaml` (hanya `model.default`, `agent.personalities`), `memories/USER.md`+`MEMORY.md`, `cron/jobs.json`, daftar `skills/` | `.env`, `auth*`, `state.db`, `kanban.db`, `cron/executions.db`, `sessions/`, `logs/` |
| `openclaw` (`~/.openclaw`) | `workspace/{SOUL,AGENTS,IDENTITY,USER,MEMORY,HEARTBEAT}.md`, `workspace-<id>/` (agent lain), `cron/jobs.json`, daftar skill | `openclaw.json`, `agents/*/sessions`, `memory/` harian, kredensial |
| `claude-agents` (`~/.claude/agents`) | `*.md` (frontmatter `name`, `description`; isi = instruksi) | daftar `tools`/`model` (dibuang) |

Alur: pembaca → `ImportBundle` netral (setiap teks lewat `redactSecrets()` lalu dibatasi: SOUL/agent ≤ 20 KB, ≤ 30 jadwal)
→ `planImport()` → draf `PersonaSpec` digabung role pack (`mergeWithPack` + Zod + `validateReferences`):
SOUL/profil menjadi butir aturan "Gaya kerja: …"/"Tentang pemilik: …" secara deterministik (tanpa LLM; kalimat identitas
aplikasi lama dibuang), teks lengkapnya disimpan ke Arsip `knowledge/impor-<sumber>.md`; agent → `agents` (id di-slug);
jadwal → `jobs` dengan `enabled: false` (cron dan interval menit/jam dipetakan, sisanya manual); skill hanya dicatat.
→ `applyImport()` → `writePersona()` dengan commit "Impor persona dari <sumber>". Id yang sudah ada ditolak kecuali
`--timpa`/`overwrite`; penimpaan menjadi commit baru sehingga versi lama bisa dikembalikan (`gitRestore`).
Antarmuka: `claudia persona impor`, `/api/import/*`, dan halaman Ruang mesin `/mesin/impor`.

## Data di disk

```
~/claudia/
├── config.json            0600; token API, PIN (scrypt), pengaturan
├── claudia.db             SQLite WAL
├── shared/profile.md      profil pemilik, diimpor semua CLAUDE.md persona
├── shared/knowledge/
├── personas/<id>/         repo git
│   ├── persona.yaml       SUMBER KEBENARAN (skema: persona/schema.ts)
│   ├── CLAUDE.md          dihasilkan
│   ├── rules/aturan.md    dihasilkan
│   ├── policy.yaml        dihasilkan
│   ├── .claude/{agents,skills,settings.json}   dihasilkan (penanda claudia-generated)
│   ├── .mcp.json          untuk sesi interaktif saja
│   └── knowledge/
├── browser-profiles/<id>/ user-data-dir Chrome (cookie login)
├── interviews/<id>/       CLAUDE.md pewawancara, transkrip
├── runs/<id>.jsonl        stream-json lengkap; dihapus setelah logRetentionDays
├── addons/                add-on buatan pemilik
├── backups/               harian (7) + manual
└── logs/                  pino JSON harian
```

## Tabel database (migrasi 1)

`personas`, `jobs` (PK persona_id+id), `runs`, `approvals` (idem_key unik), `chats` (channel+sender → persona, session),
`browser_profiles`, `addons`, `interviews`, `interview_messages`, `knowledge_fts` (FTS5), `audit_log`, `kv`, `schema_migrations`.

## Persona generator

`interview` (5 babak, penanda `<ringkasan>` dan `[[BABAK_SELESAI:n]]`) → `generateFromInterview`:
ekstraksi JSON oleh Claude → `mergeWithPack` (bawaan role pack + Zod + `validateReferences`, retry sekali dengan umpan balik)
→ `writePersona` (templat Handlebars, salin skill add-on, `.claude/settings.json` enabledPlugins, git commit)
→ `enqueueDryRuns`.
