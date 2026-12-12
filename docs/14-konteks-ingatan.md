# 14 — Konteks & ingatan (Fase K)

Status: selesai (K1–K4 + ADR-13 di `09-keputusan.md` dan tiket Fase K di `07-roadmap-tiket.md`).

## 1. Fakta

| # | Klaim | Tag | Bukti |
|---|---|---|---|
| 1 | Konteks persona = `CLAUDE.md` (impor `@shared/profile.md`) + `rules/aturan.md` (hanya dirujuk, dibaca lewat Read) + `.claude/settings.json` (`enabledPlugins` termasuk `claude-mem@thedotmack`) + agents/skills | Confirmed | `gen/generate.ts`, `role-packs/_templates/*.hbs` |
| 2 | Ukuran konteks persona dosen: CLAUDE.md 1797 chr (≈449 tok), rules 835 (≈209), profile 152 (≈38), prompt sistem run ≈858 (≈215), agents 1297 (≈324). Selalu dimuat ≈911 tok | Confirmed | skrip ukur di rumah uji (chars/4) |
| 3 | Run headless: `claude -p --append-system-prompt <aturan approval + waktu> --mcp-config <per run> --strict-mcp-config --allowedTools …` | Confirmed | `runner/claude.ts` `buildArgs`, `runner/execute.ts` |
| 4 | `--strict-mcp-config` mengabaikan semua MCP lain (termasuk server MCP plugin claude-mem); `mcp__plugin_claude-mem_*` juga tidak ada di `--allowedTools` sehingga ditolak di `-p` | Confirmed (help) / Likely (plugin MCP termasuk "other MCP configurations") | `claude --help` 2.1.346, `policy.ts` BASE_ALLOWED |
| 5 | Hooks tetap berjalan di `-p`; hanya `--bare` yang melewati hooks plugin | Likely | `claude --help` (`--bare: skip hooks …`) |
| 6 | `--system-prompt-snapshot` bawaan on: prompt sistem direkam di permintaan pertama dan dipakai apa adanya saat `--resume` → ringkasan ingatan baru di prompt sistem TIDAK sampai ke sesi lanjutan | Confirmed | `claude --help` |
| 7 | Run approval melanjutkan sesi; instruksinya ada di prompt (bukan prompt sistem) → aman dari #6 | Confirmed | `approvals.ts` |
| 8 | Chat: satu `session_id` per (kanal, pengirim) dilanjutkan tanpa batas waktu sampai `/baru` atau ganti persona (sebelum K) | Confirmed | `gateway/commands.ts`, `execute.ts` settle |
| 9 | Knowledge = FTS5 `knowledge_fts` persona+shared; MCP `search_knowledge` | Confirmed | `knowledge.ts`, `packages/mcp/src/main.ts` |
| 10 | Ringkasan babak interview di `interviews.summaries_json`, bisa diedit pemilik | Confirmed | `gen/interview.ts` |
| 11 | Sesi interaktif tidak memuat server MCP `claudia` (`.mcp.json` hanya Playwright); menaruh token API di file persona melanggar invarian 5 | Confirmed | `generate.ts`, CLAUDE.md invarian |
| 12 | claude-mem 17.3.5 hooks: Setup, SessionStart (`start`; `context` hanya `startup|clear|compact`, bukan `resume`), UserPromptSubmit, PreToolUse(file-context), PostToolUse(+Failure) observation, Stop summarize, SubagentStop, SessionEnd | Confirmed | `~/.claude/plugins/cache/thedotmack/claude-mem/17.3.5/hooks/hooks.json` |
| 13 | Proyek claude-mem = basename akar git (atau folder berpenanda `.claude-mem-project`, atau cwd). Folder persona adalah repo git → proyek = id persona ("dosen"); bisa bentrok dengan repo lain bernama sama | Confirmed | `hook-service.cjs` (fungsi proyek, `CLAUDE_MEM_PROJECT_NAME_SOURCE` bawaan `path`) |
| 14 | Data di `~/.claude-mem/` (SQLite `claude-mem.db` ±637 MB di mesin ini + chroma); bisa dialihkan `CLAUDE_MEM_DATA_DIR` | Confirmed | `ls ~/.claude-mem`, kunci settings |
| 15 | Worker HTTP 127.0.0.1, port bawaan 37700+hash (di sini 37777); `/api/health` menjawab `status: ok`; ada `/api/memory/save` (otentikasi belum diverifikasi) | Confirmed / Unknown (auth) | `worker-service.cjs`, `curl /api/health` |
| 16 | Tool MCP claude-mem: search, timeline, get_observations, save_memory, smart_search, work_state_* dll. | Confirmed | `mcp-server.cjs` |
| 17 | Privasi: blok `<private>…</private>` dibuang sebelum disimpan; redaksi `CLAUDE_MEM_REDACT_ENABLED` bawaan false; `CLAUDE_MEM_EXCLUDED_PROJECTS` ada | Confirmed | `worker-service.cjs`, default settings |
| 18 | Biaya: observer meringkas tiap tool use memakai LLM (provider bawaan `claude` via Agent SDK, model bawaan haiku; mesin ini diset ke model sonnet) → memakai kuota langganan pemilik, juga untuk job terjadwal | Confirmed (default) / Likely (akun mana: config dir sesi) | default settings di `hook-service.cjs` |
| 19 | Akun terkelola (Fase E, `CLAUDE_CONFIG_DIR` sendiri) tidak punya `plugins/` → claude-mem/superpowers/caveman tidak aktif; provisioning §6.3 belum diimplementasi sebelum K | Confirmed (kode) | `accounts.ts`, `docs/10` §6.3 |

## 2. Desain (ADR-13 ringkas)

- **Sumber kebenaran ingatan = tabel `memories` + `memories_fts`** (migrasi 4), bukan spesifikasi persona (invarian 4 tetap untuk persona).
  Kolom: scope owner|persona, kind fakta|preferensi|keputusan|jejak, source, status aktif|usulan, pinned, job_id, run_id, forgotten_at.
- **Ingatan pemilik** (semua persona) dan **ingatan persona**: yang *disematkan* dirender ke `personas/<id>/ingatan.md` (dimuat `@ingatan.md`
  di CLAUDE.md → juga sesi interaktif, tanpa impor eksternal) dan `shared/INGATAN.md`. File **tidak di-git** (masuk `.gitignore`)
  supaya "lupakan" benar-benar hilang; menyimpang dari usulan "git-versioned" demi kendali hapus.
- **Jejak misi**: setelah run selesai/gagal/ditolak dicatat ringkas (hasil + keputusan approval + catatan pemilik), 20 terakhir per job.
- **Kontrak per jenis run**: sesi baru (job/chat/manual) → ringkasan ≤ `memory.digestChars` (2000 chr) di prompt sistem: keputusan/preferensi →
  3 jejak job yang sama → fakta; yang disematkan tidak diulang. Sesi lanjutan chat → hanya ingatan baru disisipkan di awal pesan (fakta #6).
  Fase approved → tidak ada tambahan. Agent mencari/menambah lewat `memory_search` / `memory_add` (dry: `memory_add` diblokir di tool).
- **Usulan**: `memory_add` cakupan pemilik dari agent = usulan sampai pemilik menyematkan (cegah injeksi prompt meracuni semua persona).
- **Rahasia**: masukan berisi password/PIN/OTP/token ditolak; jejak otomatis disunting (`redactSecrets` + pola kredensial). Audit tanpa isi.
- **Chat**: lanjutkan sesi yang sama bila jeda < `memory.chatResumeHours` (6 jam), lewat itu sesi baru + ringkasan. Alasan: kontinuitas obrolan
  tanpa sesi tumbuh tanpa batas (biaya konteks), jembatan lewat jejak obrolan.
- **claude-mem**: tetap pelengkap pasif (hooks SessionStart/PostToolUse di run headless dan interaktif); Claudia tidak bergantung padanya.
  Akun terkelola mendapat symlink `~/.claude/plugins` (`linkSystemPlugins`). MCP claude-mem tidak dibuka di headless (strict + allowlist).

## 3. Implementasi vs ditunda

Selesai (K2–K4): `memory.ts`, migrasi 4, config `memory.*`, digest + jejak di `execute.ts`, jejak penolakan di `approvals.ts`,
benih interview (babak 1 → usulan pemilik), `ingatan.md` + impor CLAUDE.md, MCP `memory_search`/`memory_add`, `/internal/memory/*`,
`GET/POST/PATCH/DELETE /api/memories` (+ `/forget` dengan `dryRun`, `/export`, `/stats`, `includeForgotten`), proxy web PATCH, chat `ingat:` / `ingat semua:` / `lupakan:`,
jendela sesi chat, doctor (`memory`, `plugin-akun-*`, `claude-mem-worker`), UI K4 (Planet → tab Ingatan, Pengaturan → Ingatan pemilik, Ruang mesin `/mesin/ingatan`), ADR-13 di `09-keputusan.md`, tiket Fase K di `07-roadmap-tiket.md`, serta tes core, daemon, dan web.

Ditunda: cermin ke claude-mem via `/api/memory/save` (auth Unknown, menulis DB nyata pemilik); MCP `claudia` di sesi interaktif (butuh token berlingkup);
nama proyek claude-mem unik per persona (`claudia-<id>`) via `CLAUDE_MEM_PROJECT_ENVIRONMENTS`.
