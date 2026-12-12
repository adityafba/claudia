# 10 — Multi-akun Claude (riset Orca → desain Claudia)

Tanggal: 2026-12-12. Read-only. Tidak ada nilai token, refresh token, key, atau email yang disalin ke laporan ini.

## Sumber dan metode

- **Source code**: `github.com/stablyai/orca`, shallow clone HEAD `7cf2e422e371fa3f8c1412b830e5d01924c372f5` (11 Des 2026), di
  `/private/tmp/claude-502/s/242483329565/scratchpad/orca-research/src`. Permalink:
  `https://github.com/stablyai/orca/blob/7cf2e422e371fa3f8c1412b830e5d01924c372f5/<path>`. Semua path `src/...` di bawah relatif ke repo itu.
- **Build terpasang**: `/Applications/Orca.app` versi 1.4.306 (`Resources/orca-local-build.json`). `app.asar` diekstrak ke
  `scratchpad/orca-research/asar-extract`. String kunci dari source juga ada di `out/` build yang terpasang: `Claude Code-credentials`,
  `ORCA_CLAUDE_INJECTED_CONFIG_DIR`, `--claudeai`, `env -u CLAUDE_CODE_OAUTH_TOKEN`, `claude-profiles`, `--device-auth`,
  `all available accounts have exhausted`, `automaticAccountSwitching:!1`, `XDG_DATA_HOME`. Artinya mekanisme di HEAD sama dengan
  build 1.4.306. Detail kecil bisa saja berbeda karena HEAD lebih baru.
- **Mesin ini**: struktur `~/Library/Application Support/orca` (hanya nama, mode file, dan path kunci JSON), `orca account --help`,
  `lsof`/`ps` untuk port, dan `security dump-keychain` yang difilter ke atribut `svce` saja (tanpa `-d`/`-w`).

Label: **Confirmed** = ada bukti langsung (path source atau output perintah). **Likely** = disimpulkan dari bukti. **Unknown** = belum diverifikasi.

---

## Ringkasan arsitektur

Orca **tidak menyimpan token** Claude atau Codex di penyimpanan miliknya sendiri. Untuk setiap akun, Orca membuat **folder konfigurasi
CLI tersendiri** (`CLAUDE_CONFIG_DIR` atau `CODEX_HOME`) dan menjalankan perintah login resmi CLI di folder itu. Agent dijalankan dengan
env yang menunjuk ke folder akun terpilih. Penyimpanan kredensial, refresh, dan rotasi token tetap ditangani CLI masing-masing
(Keychain macOS untuk Claude, `auth.json` untuk Codex). Orca hanya **membaca** kredensial itu untuk menampilkan kuota, dan sengaja
**tidak pernah me-refresh** token.

Pengecualian: Antigravity (agy). Untuk agy, Orca menyimpan salinan kredensial terenkripsi (Electron `safeStorage`) lalu menukarnya
ke store asli agy, termasuk Keychain `gemini`, saat pindah akun.

---

## 1. Claude Code

### 1.1 Penyimpanan multi-akun ("claude-profiles")

- **Confirmed.** Satu folder per akun: `<userData>/claude-profiles/<accountId>/home`. `userData` adalah
  `~/Library/Application Support/orca`. `accountId` berupa UUID (`randomUUID()`) dan divalidasi dengan `^[a-zA-Z0-9_-]+$`.
  Folder `home` itu menjadi `CLAUDE_CONFIG_DIR` untuk akun tersebut.
  - `src/main/claude-accounts/profiles/claude-profile-paths.ts` (`describeClaudeProfile`)
  - `src/main/claude-accounts/runtime-auth-service.ts` (`dataRoot = getPath('userData')`)
- **Confirmed.** Folder dibuat dengan `mkdir` mode `0o700`. Marker kepemilikan `profile.json` (mode `0o600`) ditulis paling akhir,
  setelah setup berhasil. Orca menolak path yang berisi symlink dan path yang tumpang-tindih dengan `~/.claude`,
  `~/.config/claude`, atau `CLAUDE_CONFIG_DIR` milik user (`assertOutsideDefaultClaudeHomes`). Sumber: `claude-profile-paths.ts`.
- **Confirmed.** Metadata akun ada di settings Orca, kunci `claudeManagedAccounts[]`. Isinya: `id`, `email`, `organizationUuid`,
  `organizationName`, `managedAuthPath`, `authMethod: 'subscription-oauth'`, `createdAt`, `updatedAt`, `lastAuthenticatedAt`,
  `signedOutAt?`. Pilihan aktif ada di `activeClaudeManagedAccountId` / `activeClaudeManagedAccountIdsByRuntime`. Settings itu
  **tidak berisi token**.
  - `src/shared/agent-accounts/managed-account-types.ts`
  - Settings disimpan di `profiles/local-default/profile-state.db`, tabel `profile_state_documents`, domain `settings`.
- **Confirmed (mesin ini).** `claudeManagedAccounts` dan `codexManagedAccounts` keduanya **kosong**. `providerAccountOrder` = `{}`.
  Folder `claude-profiles/` tidak ada, jadi file pointer `selected-host` juga tidak ada. Akibatnya semua Claude di Orca berjalan
  sebagai "System default" (`~/.claude`).
- **Confirmed.** Kredensial disimpan oleh **Claude Code sendiri** di Keychain macOS. Orca hanya meniru skema penamaannya untuk membaca
  (`src/main/claude-accounts/runtime-auth/keychain.ts`):
  - Default, tanpa `CLAUDE_CONFIG_DIR`: service `Claude Code-credentials`.
  - Dengan `CLAUDE_CONFIG_DIR=X`: service `Claude Code-credentials-<8 hex pertama sha256(X.normalize('NFC'))>`. Orca juga mencoba alias
    `realpath(X)`.
  - Account Keychain = `$USER`. Jika `$USER` tidak cocok dengan `^[a-zA-Z0-9._-]+$`, account menjadi `claude-code-user`.
  - Keychain mesin ini hanya punya `Claude Code-credentials` dan `Claude Code-write-check`. Belum ada item ber-suffix, sesuai
    dengan nol profil.
- **Confirmed.** Jebakan penting: **men-set `CLAUDE_CONFIG_DIR` ke `~/.claude` secara eksplisit tetap mengubah identitas Keychain**,
  karena nama service ikut di-hash. Orca hanya mem-pin direktori yang bukan default. Komentar source: "Pin only nondefault homes:
  even an explicit default changes the CLI's Keychain identity." Sumber:
  `src/main/claude/structured/launch/claude-config-dir-pin.ts`.
- **Confirmed.** Ada fallback file `<configDir>/.credentials.json` dengan kunci `claudeAiOauth.{accessToken, refreshToken, expiresAt,
  refreshTokenExpiresAt, subscriptionType, rateLimitTier}`. Orca membaca Keychain dulu, lalu file, dan memilih yang `expiresAt`-nya
  lebih baru. Sumber: `src/main/rate-limits/providers/claude/claude-oauth-credentials.ts`.
- **Confirmed (mesin ini).** `~/.claude/.credentials.json` ada (mode `-rw-------`, kunci `claudeAiOauth.{accessToken,refreshToken,expiresAt}`).
  **Likely**: file ini fallback atau sisa tulisan Claude Code atau tool lain. Penulisnya tidak diverifikasi.
- **Confirmed.** Orca **tidak menyalin** `.credentials.json` antar profil. Provisioning profil
  (`src/main/claude-accounts/profiles/setup/claude-profile-provisioning.ts`) bekerja begini:
  - **Direktori** di `~/.claude` (skills, plugins, commands, dll.) di-symlink ke profil.
  - **File** disalin, kecuali file tersembunyi (awalan `.`, termasuk `.credentials.json`), state runtime (`projects`, `sessions`,
    `todos`, `statsig`, `telemetry`, ...), dan salinan backup (`*.bak`, `*.tmp`, ...).
  - `CLAUDE.md` diganti satu baris impor `@~/.claude/CLAUDE.md`.
  - `settings.json` disinkronkan lewat digest. Nilainya tidak disimpan dua kali.
  - `.claude.json` hanya menyalin kunci dari allowlist `SHARED_CONFIG_KEYS` (tema, editorMode, env, dll.). `oauthAccount` tidak
    termasuk (`claude-profile-state.ts`).
- **Confirmed.** Ada mode lama "copy-based switching" (menyalin login ke System default). Mode ini sudah ditinggalkan dan hanya
  dideteksi lewat marker `<userData>/claude-runtime-auth/system-default-auth.json` (`claude-profile-homes.ts`).

### 1.2 Pemilihan profil per agent

- **Confirmed.** Orca memakai **file pointer** `<userData>/claude-profiles/selected-host`. Isinya path absolut `home` profil terpilih,
  atau string kosong untuk System default. File ditulis atomik dengan mode `0o600`, dan dihapus jika tidak ada akun terkelola.
  Sumber: `src/main/claude-accounts/profiles/routing/claude-profile-router.ts` (`writePointer`).
- **Confirmed.** Setiap terminal Orca mendapat env `ORCA_CLAUDE_PROFILE_POINTER=<path pointer>`. Jika user punya
  `CLAUDE_CONFIG_DIR` sendiri, nilainya disimpan ke `ORCA_CLAUDE_USER_CONFIG_DIR`. Shell function `claude` yang di-inject Orca
  **membaca ulang pointer setiap kali `claude` dijalankan**, jadi pindah akun langsung berlaku di terminal yang sudah terbuka
  (`src/shared/shell/launch/agents/claude-shell-function.ts`). Jika pointer berisi path profil, perintah akhirnya:
  ```sh
  exec env -u CLAUDE_CODE_OAUTH_TOKEN CLAUDE_CONFIG_DIR="$home" ORCA_CLAUDE_INJECTED_CONFIG_DIR="$home" claude "$@"
  ```
  - `CLAUDE_CODE_OAUTH_TOKEN` warisan dibuang supaya tidak menimpa akun terpilih.
  - `ORCA_CLAUDE_INJECTED_CONFIG_DIR` menandai nilai buatan Orca, agar tidak disangka pilihan user.
  - Pointer yang bukan path absolut ditolak (`return 1`). Lebih baik gagal daripada jalan di akun yang salah.
  - Jika pane men-set `CLAUDE_CONFIG_DIR` sendiri secara manual, nilai pane itu yang menang.
- **Confirmed (mesin ini).** Env shell ini berisi `ORCA_CLAUDE_PROFILE_POINTER=.../orca/claude-profiles/selected-host` dan
  `ORCA_CLAUDE_CONFIG_DIR=/Users/adityafba/.claude`, tetapi **tidak ada** `CLAUDE_CONFIG_DIR`, karena pointer tidak ada (System default).
- **Confirmed.** Untuk sesi "structured" (chat native, Claude dijalankan sebagai child stream-json, bukan TUI):
  - `prepareClaudeLaunchAccount()` memanggil `router.prepareLaunch()`, lalu `applyClaudeEnvPatch(env, {CLAUDE_CONFIG_DIR,
    ORCA_CLAUDE_INJECTED_CONFIG_DIR, ORCA_CLAUDE_PROFILE_POINTER})`.
  - Akun yang dipakai dicatat di "receipt" sesi (`route: 'managed', accountId, home`), sehingga resume memakai akun yang sama.
  - Sumber: `src/main/claude/structured/launch/claude-launch-account.ts`.
- **Confirmed.** Daftar env yang dianggap auth: `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `CLAUDE_CODE_OAUTH_TOKEN`,
  `AWS_BEARER_TOKEN_BEDROCK`, plus `ANTHROPIC_CUSTOM_HEADERS` yang berisi `authorization|x-api-key|bearer`. Env ini dibuang
  (`stripAuthEnv`) untuk child probe dan proses pembantu (`runtime-auth/environment.ts`, `claude-child-process-environment.ts`).
  `ANTHROPIC_BASE_URL`, `CLAUDE_CODE_USE_BEDROCK`, dan `CLAUDE_CODE_USE_VERTEX` dianggap "non-subscription" dan **mematikan**
  auto-switch (`claude-structured-acquisition-message.ts`).
- **Confirmed.** Pindah akun manual memberi pilihan untuk sesi yang sedang berjalan: `claudeAccountSwitchRunningSessions`
  `'ask' | 'restart' | 'keep'` (default `'ask'`). `restart` menjalankan ulang sesi di akun baru dan melanjutkan percakapan
  (`claude-account-switch-settings.ts`, `managed-account-types.ts`).

### 1.3 Alur login

- **Confirmed.** Orca **tidak punya OAuth sendiri**. Ia menjalankan `claude auth login --claudeai` dengan env
  `CLAUDE_CONFIG_DIR=<folder akun>`, ditambah `BROWSER=<helper>` jika diperlukan (`src/main/claude-accounts/sign-in/claude-login-session.ts`,
  `claude-command-process.ts`). Timeout 10 menit, dan stdin dibiarkan terbuka.
  - Mode "copy link" atau host tanpa layar: Orca menulis script helper `<configDir>/.orca-sign-in-browser` (mode 0700) sebagai
    `BROWSER`. Script ini menangkap URL authorize (`claude.ai`/`claude.com` dengan `redirect_uri` localhost) ke file `.link` tanpa
    membuka browser, lalu menampilkannya ke user (`claude-sign-in-browser.ts`).
  - Mode "pasted code" (remote/HP): Orca mem-parse URL `/oauth/authorize` dari stdout, meneruskannya ke user, lalu menulis kode
    yang di-paste user ke stdin `claude` (`claude-pasted-code-login.ts`).
  - CLI: `orca account add --agent claude` menjalankan `env CLAUDE_CONFIG_DIR=<dir> claude auth login` di terminal saat itu
    (`src/cli/accounts/account.ts`). Teks bantuannya menyarankan jendela browser private/incognito untuk akun kedua.
- **Confirmed.** Akun baru **dipublikasikan setelah login selesai**. Orca membaca `oauthAccount.emailAddress` dan `organizationUuid`
  dari `.claude.json` di folder akun. Jika gagal, folder dihapus. Duplikat (email dan org sama) ditolak
  (`claude-account-registration.ts`, `claude-account-folder.ts`).
- **Confirmed.** `claude setup-token` / `CLAUDE_CODE_OAUTH_TOKEN` **tidak dipakai** untuk akun terkelola. Variabel itu justru di-unset.
  `setup-token` hanya muncul di grammar parser argumen CLI.

### 1.4 Refresh token

- **Confirmed.** Orca **tidak pernah me-refresh** token Claude. Komentarnya: "Usage observes the account; only a user-started Claude
  process may refresh its login." (`claude-active-usage-fetch.ts`). Untuk membaca kuota, Orca memanggil
  `GET https://api.anthropic.com/api/oauth/usage` dengan header `Authorization: Bearer <accessToken>` dan
  `anthropic-beta: oauth-2025-04-20` (`claude-oauth-usage-request.ts`). Jika access token sudah kedaluwarsa, Orca menunggu run Claude
  berikutnya yang me-refresh.
- **Confirmed.** Alasannya dijelaskan di `claude-login-renewal-due.ts`: refresh token Claude **sekali pakai (rotating)**. Run
  pembantu (misalnya generate commit message) yang dimulai menjelang kedaluwarsa bisa me-refresh lalu keluar sebelum menyimpan
  refresh token baru, sehingga login rusak. Orca menunda run pembantu jika `expiresAt - 10 menit <= now`. Claude sendiri me-refresh
  saat sisa waktunya 5 menit.

---

## 2. Codex

### 2.1 Mekanisme Orca

- **Confirmed.** Satu `CODEX_HOME` per akun: `<userData>/codex-accounts/<accountId>/home`, dengan marker `.orca-managed-home` yang
  berisi id akun. Kredensial disimpan di `<home>/auth.json` milik Codex
  (`src/main/codex-accounts/managed-homes/codex-managed-home-path.ts`).
- **Confirmed.** Login: `codex login` atau `codex login --device-auth` dengan env `CODEX_HOME=<home akun>`
  (`src/main/codex-accounts/login/codex-login-session.ts`). `orca account add --agent codex` memakai device auth (`src/cli/accounts/account.ts`).
- **Confirmed.** Saat launch, akun terpilih di-route lewat env `CODEX_HOME`. Itu salah satu dari empat env "akun" yang diizinkan:
  `CLAUDE_CONFIG_DIR`, `ORCA_CLAUDE_INJECTED_CONFIG_DIR`, `ORCA_CLAUDE_PROFILE_POINTER`, `CODEX_HOME`
  (`src/shared/agent-launch/startup/agent-launch-account-env.ts`). Untuk mode System default, `CODEX_HOME` tidak di-inject
  (`runtime-home-service-launch.ts`).
- **Confirmed.** Ada juga "runtime home" lama `<userData>/codex-runtime-home/home` (cermin `auth.json` dengan pelacakan provenance).
  Orca menyinkronkan `config.toml` dan resource dari `~/.codex` ke home terkelola (`codex-config-mirror.ts`,
  `runtime-home-service-auth-sync.ts`). Riwayat bisa dibagi antar akun (`codexShareHistoryAcrossAccounts`, default `true`).
- **Confirmed.** Pemakaian kuota dibaca dari `auth.json` (`tokens.access_token`, `account_id`) dan probe `codex app-server` dengan
  `CODEX_HOME` akun itu. Orca juga meniru aturan refresh proaktif Codex, ditambah margin 1 menit, **supaya probe tidak merotasi token**
  (`src/main/rate-limits/providers/codex/codex-backend-auth.ts`, `codex-app-server-spawn.ts`).
- **Confirmed (mesin ini).** `codex-accounts/` kosong. `codex-runtime-home/home` dan `migration-v1.json` ada.
  `codex-pane-accounts.json` (mode 0600) memetakan pane ke `{selectionKey, accountId, homeRoute}`.

### 2.2 Proxy 127.0.0.1:51203: milik codex-multi-auth, bukan Orca

- **Confirmed.** Port 51203 dipakai PID 795:
  `node .../node_modules/codex-multi-auth/scripts/codex-app-router.js --port 51203 --status ~/.codex/multi-auth/app-bind/runtime-rotation-app-bind-status.json ...`.
  PPID-nya 1 (launchd), dari `~/Library/LaunchAgents/com.ndycode.codex-multi-auth.runtime-router.plist`.
- **Confirmed.** Codex diarahkan ke proxy itu lewat **`~/.codex/config.toml`**, bukan env:
  - `model_provider = "codex-multi-auth-runtime-proxy"`
  - `[model_providers.codex-multi-auth-runtime-proxy]` dengan `base_url = "http://127.0.0.1:51203"`, `requires_openai_auth = false`,
    `wire_api = "responses"`, dan `experimental_bearer_token` (bearer lokal untuk proxy; nilainya tidak dicantumkan di sini).
  - `cli_auth_credentials_store = "file"`.
- **Confirmed.** Struktur `~/.codex/multi-auth/openai-codex-accounts.json` (mode 0600): `accounts[].{accessToken, refreshToken,
  expiresAt, accountId, email, workspaces[], lastSwitchReason, lastUsed}`, `activeIndex`, dan `activeIndexByFamily.{codex, gpt-5.1, ...}`.
  Rotasi, cooldown, dan pinning dikerjakan oleh codex-multi-auth (`quota-cache.json`, `refresh-leases/`).
- **Likely.** Karena Orca menyinkronkan `config.toml` dari `~/.codex` ke home terkelola, Codex yang dijalankan Orca juga melewati
  proxy 51203. Ini tidak diuji. Mode `requires_openai_auth = false` membuat `auth.json` akun Orca tidak berpengaruh pada request model.
- Lain-lain (bukan Orca, **Confirmed**): port 20128 = `next-server` (9router); port 8787 = Python `headroom.cli` proxy.
  `~/.claude/settings.json` `env` tidak berisi kunci `ANTHROPIC_*`, dan shell ini tidak punya env `ANTHROPIC_*`.

---

## 3. OpenCode, Devin, Gemini, Antigravity (agy)

- **OpenCode/Devin (Confirmed).** "Managed data accounts" di `<userData>/managed-data-accounts/<provider>/<id>/{data,state}`
  (mkdir 0700) dengan `accounts.json`. Pemilihan akun dilakukan dengan meng-override `XDG_DATA_HOME` dan `XDG_STATE_HOME` (opencode
  menyimpan `auth.json` di `$XDG_DATA_HOME/opencode/`). Untuk opencode, `OPENCODE_AUTH_CONTENT=''` di-set agar tidak mem-bypass
  profil. Login: `opencode auth login --standalone` atau `devin auth login --force-manual-token-flow`. Kredensial bisa "di-capture"
  dari store asli dengan `writeSecureFile`. Sumber: `src/main/managed-data-accounts/{service,launch-environment,credential-capture}.ts`
  dan `orca account add --help`.
- **Gemini CLI (Confirmed).** Tidak ada akun terkelola. Orca hanya membaca `~/.gemini/oauth_creds.json` untuk kuota
  (`cloudcode-pa.googleapis.com ... loadCodeAssist`). Orca **bisa me-refresh** token Google lewat `oauth2.googleapis.com/token`, lalu
  menulis kembali ke file Gemini (`src/main/rate-limits/providers/gemini/gemini-oauth-sources.ts`).
- **Antigravity/agy (Confirmed).** Polanya **berbeda**. Akun disimpan dari login `agy` yang sedang aktif ("Settings > AI Provider
  Accounts"). Kredensial disimpan Orca sendiri secara terenkripsi (`createEncryptedAntigravityAccountStore`, `getSecretStore()` dengan
  format Electron `safeStorage`; kuncinya ada di item Keychain `orca Safe Storage`) di `<userData>/antigravity-accounts`. Saat pindah
  akun, Orca menulis kredensial ke store asli agy: di macOS lewat `security add-generic-password -U -s gemini ...`
  (`src/main/antigravity/native-macos-credentials.ts`, `native-account-store.ts`, `native-account-host.ts`). Ada lock, staging, dan
  recovery file (`native-file-credential-*.ts`) untuk menghindari race.

---

## 4. Deteksi rate-limit / kuota dan pindah akun otomatis

- **Confirmed.** Ada fitur auto-switch untuk `claude`, `codex`, dan `antigravity`. Fitur ini **default mati**:
  `automaticAccountSwitching: false` (`src/shared/settings/host-owned-settings.ts`). Cooldown default `DEFAULT_ACCOUNT_COOLDOWN_MS`
  = 5 jam.
- **Confirmed.** Deteksi di Claude dilakukan dengan mem-parse output stream-json (`src/main/claude/structured/journal/claude-usage-limits.ts`,
  `claude-limit-line.ts`):
  - Event `{"type":"rate_limit_event","rate_limit_info":{status, rateLimitType, resetsAt(epoch detik), overageStatus,
    isUsingOverage}}`. Kondisi `status === 'rejected'` tanpa overage berarti limit tercapai. `rateLimitType` dipetakan:
    `five_hour` ke session, `seven_day` ke weekly, `seven_day_opus` dan `seven_day_sonnet` ke weeklyModel, `overage` ke credits.
  - Pesan `assistant` dengan `error: 'rate_limit'` atau `api_error: 'usage_limit_reached'`, plus
    `api_error_params.rate_limit_info`. `error: 'authentication_failed'` dibedakan sebagai penyebab lain.
  - Pesan `result` dengan `api_error_status` 429 dan `terminal_reason` `api_error` atau `blocking_limit`.
  - Teks fallback: `Claude AI usage limit reached|<epoch>` (format lama), `You've hit your <x> limit · resets 3pm (Zone)`, dan teks
    proxy pool `all available accounts have exhausted a shared session or weekly usage limit ... earliest reset at <ISO>`.
- **Confirmed.** Pemilihan akun berikutnya (`src/main/providers/accounts/next-account-resolution.ts`, `automatic-account-switch.ts`):
  - Urutan kandidat mengikuti `providerAccountOrder` dan berputar mulai dari setelah akun aktif.
  - Akun di-skip jika `paused`, sedang cooldown, signed-out (`signedOutAt`), history-nya tidak bisa dipindah, atau hasil observasi
    kuota terbaru menunjukkan habis.
  - Akun dengan kuota "unknown" tetap dianggap layak.
  - Cooldown akun sumber dicatat sampai `resetsAt`. "Cut" yang sudah ditangani dicatat (maksimal 64) supaya tidak diproses dua kali.
  - Sesi yang kena limit dijalankan ulang di akun baru dan melanjutkan percakapannya.
- **Confirmed.** Auto-switch Claude tidak berjalan jika env launch atau `settings.json` profil memuat `ANTHROPIC_BASE_URL`,
  `ANTHROPIC_API_KEY`, Bedrock, atau Vertex, karena itu bukan auth langganan.

---

## 5. Postur keamanan

- **Confirmed.** Token Claude dan Codex tidak pernah dimasukkan Orca ke env child. Yang di-inject hanya **path**
  (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`, pointer). Env auth warisan dibuang untuk profil terkelola (`env -u CLAUDE_CODE_OAUTH_TOKEN`) dan
  untuk proses pembantu (`stripAuthEnv`). Env akun divalidasi dengan Zod: path harus absolut, tanpa `..`, `\0`, atau newline, dan
  `ORCA_CLAUDE_INJECTED_CONFIG_DIR` harus sama dengan `CLAUDE_CONFIG_DIR`.
- **Confirmed.** Mode file: folder profil 0700, pointer/marker/state 0600, helper browser 0700. Di mesin ini:
  `codex-pane-accounts.json`, `claude-observed-config-dirs.json`, dan `agent-session-authority.key` bermode 0600.
  `orca-profile-index.json` bermode 0644 (hanya metadata profil UI). Folder `codex-accounts/` bermode 0755 (kosong).
- **Confirmed.** Pemakaian Keychain:
  - Claude: item milik Claude Code, dibaca Orca dengan `security find-generic-password -w` untuk kuota.
  - agy: Orca menulis item `gemini`.
  - Rahasia Orca sendiri dienkripsi dengan Electron `safeStorage` (`orca Safe Storage`).
- **Confirmed.** Ada hash, bukan nilai: Orca menyimpan SHA-256 refresh token (`refreshTokenHash`) untuk mendeteksi login yang
  tersalin tanpa menyimpan rahasia mentah.
- **Confirmed (mesin ini).** Env yang terlihat oleh child terminal Orca mencakup `ORCA_AGENT_HOOK_TOKEN`, `ORCA_PANE_KEY`, dan
  `ORCA_AGENT_HOOK_PORT=60404` (Orca listen di 127.0.0.1:60404). Ini token transport hook lokal, bukan kredensial provider, tetapi
  setiap proses di pane bisa membacanya. Codex sengaja meneruskan hanya identitas non-rahasia
  (`CODEX_COMMAND_IDENTITY_ENV_KEYS`) lewat `-c shell_environment_policy.set...`. Komentarnya: "never send tokens through locally
  readable argv".
- **Unknown.** Apakah Claude Code di `launchd`/LaunchAgent tanpa sesi GUI bisa membaca login Keychain. Ini relevan untuk Mac mini
  headless dan perlu diuji.

---

## 6. Pola yang bisa ditiru untuk Claudia

Konteks Claudia saat ini (Confirmed, repo lokal):
- `packages/core/src/runner/claude.ts` men-spawn `claude -p ... --output-format stream-json --verbose` dengan
  `env: { ...process.env, ...inv.env }`.
- Rate-limit diklasifikasi dengan regex teks kasar (`RATE_LIMIT_RE` juga cocok dengan `quota`, `overloaded`, dan `529`).
- `execute.ts` menunda run `rate_limited` (status `deferred`, lalu `queued` dengan `not_before`).
- `secrets.ts` memakai Keychain lewat `security`.

### 6.1 Prinsip (diambil dari Orca)

1. **Satu `CLAUDE_CONFIG_DIR` per akun. Claudia tidak memegang token.** Biarkan Claude Code yang menyimpan kredensial (Keychain
   `Claude Code-credentials-<hash8>`) dan me-refresh token. Ini memenuhi invarian 5: rahasia tidak masuk folder persona, log, atau DB.
2. **Login selalu manual oleh pemilik**, lewat perintah resmi `claude auth login --claudeai` dengan `CLAUDE_CONFIG_DIR` akun itu.
   Claudia tidak mengetik password dan tidak menjalankan OAuth sendiri. Ini sejalan dengan invarian 7.
3. **Hanya path yang di-inject, tidak pernah token.** Buang env auth warisan sebelum spawn.
4. **Jangan me-refresh dari luar, dan jangan membunuh run saat refresh sedang terjadi.** Refresh token berotasi dan sekali pakai.
5. **Deteksi limit dari event bertipe di stream-json**, bukan regex prosa.

### 6.2 Tata letak

```
$CLAUDIA_HOME/accounts/claude/<accountId>/        (0700, dibuat Claudia)
  home/                                           (= CLAUDE_CONFIG_DIR; ditulis oleh Claude Code)
  profile.json                                    (0600: {version, accountId}; ditulis setelah login sukses)
```

Tabel DB baru (migrasi **ditambah**, sesuai invarian 9), `claude_accounts`, tanpa kolom rahasia:

| kolom | isi |
| --- | --- |
| `id` | UUID, `^[a-zA-Z0-9_-]+$` |
| `label` | nama pilihan pemilik |
| `email`, `org_uuid` | identitas yang dibaca dari `home/.claude.json` `oauthAccount` |
| `home` | path folder akun |
| `order_idx` | urutan rotasi |
| `paused` | 0/1 |
| `cooldown_until` | ISO, terisi saat kena limit |
| `signed_out_at` | terisi saat `auth_required` |
| `last_ok_at` | run sukses terakhir |

Pilihan akun aktif disimpan di `kv` (`claude.active_account`). Tidak perlu file pointer, karena Claudia mengontrol spawn secara langsung.

### 6.3 Alur login (manual oleh pemilik)

- Perintah CLI `claudia akun tambah [--label X]`:
  1. Buat `accounts/claude/<uuid>/home` dengan mode 0700.
  2. Jalankan `claude auth login --claudeai` dengan `stdio: 'inherit'` dan env yang sudah dibersihkan, ditambah
     `CLAUDE_CONFIG_DIR=<home>`. Pemilik login di browser. Untuk akun kedua, tampilkan pesan agar memakai jendela private.
  3. Setelah exit 0, baca `home/.claude.json` lalu `oauthAccount.emailAddress` dan `organizationUuid`. Jika tidak ada, hapus folder
     dan beri pesan gagal. Jika email dan org sama dengan akun lain, tolak sebagai duplikat.
  4. Tulis `profile.json` (0600) lalu insert row. Audit hanya `akun.ditambah` dengan id dan label, tanpa email di log.
- Mac mini headless lewat SSH: pola "pasted code" Orca bisa ditiru. Set `BROWSER` ke script helper yang hanya menulis URL ke file,
  tampilkan URL ke pemilik (Telegram/UI), lalu tulis kode yang di-paste pemilik ke stdin `claude`. Untuk v1, cukup `stdio: inherit`
  dari sesi SSH. Claude akan mencetak URL dan meminta kode.
- Opsional: provisioning dari `~/.claude`. Symlink direktori (skills, plugins, commands, agents) dan salin `settings.json`. **Jangan**
  menyalin file tersembunyi (`.credentials.json`, `.claude.json`) maupun state runtime (`projects`, `sessions`, `todos`, `statsig`).
  Karena Claudia membuat `--mcp-config` per run dan `--strict-mcp-config`, bagian yang perlu dibagi kecil.

### 6.4 Seleksi dan spawn

Di `runner/claude.ts`, buat env bersih lalu tambahkan path akun:

```ts
const AUTH_ENV = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN",
  "AWS_BEARER_TOKEN_BEDROCK", "ANTHROPIC_BASE_URL", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX"];
function claudeEnv(account: { home: string } | null): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const k of AUTH_ENV) delete env[k];
  if (env.ANTHROPIC_CUSTOM_HEADERS && /authorization|x-api-key|bearer/i.test(env.ANTHROPIC_CUSTOM_HEADERS))
    delete env.ANTHROPIC_CUSTOM_HEADERS;
  delete env.CLAUDE_CONFIG_DIR;                 // akun hanya dipilih oleh Claudia
  if (account) env.CLAUDE_CONFIG_DIR = account.home;  // jangan set ke ~/.claude: hash Keychain berubah
  return env;
}
```

- `account === null` berarti "akun sistem" (`~/.claude`, perilaku sekarang). Ini menjaga kompatibilitas.
- Simpan `account_id` di row run, seperti receipt Orca. `--resume <session_id>` **wajib** memakai akun yang sama, karena transcript
  ada di `home/projects/` milik akun itu. Jika harus pindah akun, mulai sesi baru dengan konteks ringkas, atau share direktori
  `projects` (Orca punya jalur khusus untuk history).
- Seleksi akun: akun aktif dipakai jika `!paused && !signed_out && cooldown_until < now`. Jika tidak memenuhi, ambil akun berikutnya
  menurut `order_idx`, berputar (`accountsAfterInOrder`).

### 6.5 Pindah akun saat `rate_limited`

1. Ganti `classifyFailure` berbasis regex dengan parser event stream-json, mengikuti `claude-usage-limits.ts` Orca:
   - `type === "rate_limit_event"` dengan `rate_limit_info.status === "rejected"` dan tanpa overage berarti limit, dengan reset di
     `rate_limit_info.resetsAt * 1000` dan jenis di `rateLimitType`.
   - `assistant` dengan `error === "rate_limit"` atau `api_error === "usage_limit_reached"` juga limit.
     `error === "authentication_failed"` berarti `auth_required`.
   - `result` dengan `is_error` dan `api_error_status === 429` juga limit. Fallback teks: `You've hit your ... limit · resets ...`.
   - **Jangan** menganggap `overloaded`/529 sebagai kuota habis. Itu error sementara di sisi server, sehingga retry biasa sudah cukup.
2. Di `execute.ts`, kasus `rate_limited`:
   - Isi `cooldown_until = resetsAt ?? now + 5 jam` untuk akun yang dipakai run itu.
   - Pilih akun berikutnya yang layak. Jika ada, ubah `transition(... "queued")` tanpa `not_before` dan tanpa menghabiskan attempt.
     Run berikutnya otomatis memakai akun baru. Kirim notifikasi singkat ke pemilik ("Kuota akun A habis, pindah ke akun B").
   - Jika tidak ada akun lain, jalankan perilaku sekarang (`deferred` lalu `queued` dengan `not_before = min(cooldown_until)`).
   - **Invarian 2 tetap berlaku**: run fase `approved` yang kena limit **tidak** di-retry otomatis, juga tidak di akun lain. Statusnya
     menjadi `uncertain` dan pemilik diberi tahu, karena tool tulis mungkin sudah sempat dieksekusi.
3. Kasus `auth_required`: isi `signed_out_at` untuk akun itu, lalu coba akun lain. Worker baru di-pause (perilaku sekarang) jika semua
   akun signed-out. Pesan ke pemilik: `claudia akun login <label>`.
4. Jadikan fitur ini opsi config `accounts.autoSwitch`. **Diputuskan (ADR-10): bawaan mati**, sama dengan Orca. Implementasi
   (Fase E): bila mati, hanya akun aktif yang dipakai (akun lain cadangan, dipilih dengan `claudia akun aktif`); kuota habis →
   run menunggu sampai akun aktif pulih; login keluar → otomasi dijeda. Bila menyala, akun layak berikutnya dipakai (juga untuk
   run paralel, tetap 1 run per akun).

### 6.6 Keamanan dan risiko yang perlu diuji di Mac mini

- **Unknown, harus diuji**: daemon Claudia via LaunchAgent (sesi GUI pemilik) harus bisa membaca login Keychain. Jangan memakai
  LaunchDaemon, karena root/sistem tidak bisa mengakses login keychain user. Uji dulu dengan `claude -p "hi"` dari proses launchd
  memakai `CLAUDE_CONFIG_DIR` akun.
- **Race refresh**: dua `claude -p` paralel di akun yang sama bisa sama-sama me-refresh token yang berotasi. Batasi konkurensi per
  akun menjadi 1 (atau serialisasi run pertama setelah `expiresAt` mendekat). Hindari `SIGKILL` saat timeout. Utamakan `SIGINT`,
  lalu tunggu sebelum kill.
- **Jangan me-refresh dari Claudia** dan jangan memanggil `/api/oauth/usage` dengan token akun. Jika butuh tampilan kuota, cukup
  catat `rate_limit_event` dari run yang sudah ada (status allowed/rejected dan resetsAt). Tidak perlu membaca Keychain sama sekali.
- **Alternatif yang tidak disarankan**: `claude setup-token` (token jangka panjang) disimpan di Keychain Claudia lalu di-inject
  sebagai `CLAUDE_CODE_OAUTH_TOKEN` per run. Cara ini lebih sederhana, tetapi token berada di env child (bisa dibaca proses turunan
  dan tool Bash agent) dan melanggar semangat invarian 5. Orca sengaja meng-unset variabel ini.
- Pastikan `mcp-config` per run, log, dan event tidak pernah mencetak env. Audit hanya id akun.
- Ketentuan layanan: banyak langganan milik satu orang untuk satu pemakai adalah keputusan pemilik. Claudia hanya menyediakan
  mekanismenya. **Unknown**: kebijakan Anthropic terkait rotasi otomatis antar langganan.

### 6.7 Tes (sesuai konvensi repo)

- `packages/core/test`: `fake-claude.mjs` diperluas agar memancarkan `rate_limit_event` rejected dan `assistant error: rate_limit`
  berdasarkan env `CLAUDE_CONFIG_DIR`. Uji:
  - (a) env child tidak mengandung `ANTHROPIC_API_KEY` dan `CLAUDE_CODE_OAUTH_TOKEN`, dan `CLAUDE_CONFIG_DIR` sama dengan home akun;
  - (b) limit di akun A menghasilkan cooldown A dan run berikutnya memakai B;
  - (c) semua akun limit menghasilkan `deferred` dengan `not_before` = reset paling awal;
  - (d) fase `approved` yang kena limit berakhir `uncertain`, bukan retry;
  - (e) `--resume` tetap memakai akun run asal.

---
