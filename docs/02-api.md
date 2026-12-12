# 02 — Kontrak API daemon

Basis: `http://127.0.0.1:3738`. Semua rute kecuali `/api/health` dan webhook `/hooks/*` yang terdaftar wajib `Authorization: Bearer <apiToken>` (dari `config.json`).
Browser memanggil lewat proxy web `/api/d/<path>` (tanpa awalan `/api`), yang menambahkan token. Error: `{ "error": "pesan" }`

## Kotak masuk pelanggan dan pesanan (Fase T)

| Metode | Path | Isi/hasil |
| --- | --- | --- |
| GET | `/api/inbox/:persona` | `connections` tanpa rahasia, `conversations` dengan tujuan hash/masker |
| PUT | `/api/inbox/:persona/connection` | `{enabled,phoneNumberId?,token?,appSecret?,verifyToken?}`; rahasia simpan-saja, hasil `{id,enabled,channel,ready,webhookPath}` |
| GET | `/api/inbox/:persona/conversations/:id` | Pesan masuk/keluar, draf, status izin; menolak persona yang tidak cocok |
| PATCH | `/api/inbox/drafts/:approvalId` | `{text}`; hanya pending dan belum kedaluwarsa, memperbarui preview persis |
| GET | `/hooks/customer/:connectionId/messages` | Handshake `hub.mode=subscribe`, `hub.verify_token`, `hub.challenge`; tidak perlu token API lokal |
| POST | `/hooks/customer/:connectionId/messages` | Body mentah Meta, HMAC `X-Hub-Signature-256` wajib, batas 1 MB; `{accepted,duplicates}` |
| POST | `/internal/inbox/draft` | `{runId,text}`; hanya run pelanggan running/normal, membuat draf dan Keputusan |
| POST | `/internal/inbox/reply` | `{runId,approvalId,draftId,text}`; only approved, induk/persona/preview/masa berlaku cocok, kirim sekali |
| POST | `/api/orders/:persona/import` | `{name,base64,marketplace?}`; CSV/XLSX ≤10 MB, `{imported,marketplace}`; aktifkan alat baca pesanan untuk persona |
| GET | `/api/orders/:persona` | `{summary}` menurut hari, tanpa data identitas pelanggan |
| POST | `/internal/orders/query` | `{runId,groupBy:'day'|'product'|'status',from?,to?}`; persona dari run pemilik, menolak run pelanggan |

`POST /api/approvals/:id/decide` menerima tambahan `expectedPreview?: string|null`; persetujuan ditolak 409 jika preview
telah berubah sejak kartu dibuka. Jalur internal tetap tertutup dari proxy browser. Menonaktifkan sambungan tidak
mengubah allowlist kanal pemilik. Model trust dan batas WhatsApp 24 jam: ADR-17; panduan Funnel: dokumen 08.
dengan status 400/401/403/404/409; pesan berbahasa Indonesia dan boleh ditampilkan apa adanya.

## Endpoint yang sudah ada

### Kesehatan & ringkasan
| Metode | Path | Keterangan |
| --- | --- | --- |
| GET | `/api/health` | `{ok, version, commit (7 karakter; dipakai verifikasi pembaruan), uptimeSec, db, paused, channels[]}` — tanpa token |
| GET | `/api/overview` | `owner, paused, quotaLimitedAt, counts{status:n}, usage24h{runs,tokensIn,tokensOut}, pendingApprovals[], recentRuns[], upcoming[{personaId,jobId,at}], personas[{id,name,rolePack,jobs,ok,error?}], channels[], active` |

### Persona
| Metode | Path | Body / hasil |
| --- | --- | --- |
| GET | `/api/personas` | `[{id,name,rolePack,summary,jobs,agents,ok,error?}]` |
| GET | `/api/personas/:id` | `{id, spec, error, files{"persona.yaml","CLAUDE.md","rules/aturan.md"}, history[{hash,date,message}], knowledge[]}` |
| PUT | `/api/personas/:id/yaml` | `{yaml}` → validasi penuh lalu tulis ulang semua file |
| POST | `/api/personas/:id/regenerate` | tulis ulang file turunan dari persona.yaml |
| POST | `/api/personas/:id/restore` | `{hash}` → kembali ke commit (commit baru) |
| POST | `/api/personas/:id/dry-run` | `{runIds[]}` |
| POST | `/api/personas/:id/session` | `{via: "terminal" \| "orca"}` → `{via,message}`; 404 persona tidak ada. Buka sesi interaktif di Mac mini, bukan run terjadwal; fallback Terminal bila akun Orca tidak sesuai. |
| GET | `/api/remote/status` | `{orcaAvailable,computerUseEnabled,checks[{id,title,status,detail,fix?}]}`; pemeriksaan read-only Screen Sharing, Tailscale/serve, versi Claude dan petunjuk izin. Memerlukan token lokal seperti API lain. |
| GET | `/api/personas/:id/export` | `application/gzip` |

### Job & run
| Metode | Path | Body / hasil |
| --- | --- | --- |
| GET | `/api/jobs` | baris tabel `jobs` + `schedule_label` |
| POST | `/api/jobs/:persona/:job/run` | `{dry?: boolean}` → `{runId}` |
| POST | `/api/jobs/:persona/:job/toggle` | `{enabled}` (menulis persona.yaml) |
| GET | `/api/runs?persona&status&since&until&limit&offset` | baris `runs` + `status_label`; `since`/`until` = ISO (waktu run dibuat) |
| GET | `/api/runs/:id` | `{run, steps[{kind: teks|tool|hasil|error|sistem, text}], approvals[]}` |
| POST | `/api/runs` | `{persona, prompt}` → `{runId}` |
| POST | `/api/runs/:id/cancel` | batalkan queued/running/deferred/blocked |

### Approval
| Metode | Path | Body / hasil |
| --- | --- | --- |
| GET | `/api/approvals?status=pending` | baris `approvals` |
| POST | `/api/approvals/:id/decide` | `{decision: approved|rejected, note?, by?}` → `{approval, resumeRunId?}` |

### Pemicu kejadian (Fase F1–F2)

Endpoint pengelolaan berikut tetap wajib token API; UI menggunakan proxy sesi web seperti biasa.

| Metode | Path | Body / hasil |
| --- | --- | --- |
| GET | `/api/hooks` | `[{persona,job,persona_id,job_id,title,enabled,url,created_at,rotated_at,deliveries:[{id,received_at,status,run_id}]}]`; maksimal 10 pengiriman terbaru, tanpa rahasia |
| POST | `/api/hooks/:persona/:job` | kosong atau `{}` → `{secret,url}`; hanya job event; 409 bila sudah ada |
| POST | `/api/hooks/:persona/:job/rotate` | kosong atau `{}` → `{secret,url}`; rahasia lama langsung tidak berlaku |
| DELETE | `/api/hooks/:persona/:job` | `{ok:true}`; menghapus pemicu dan rahasia, riwayat dipertahankan |

Respons pembuatan/pemutaran memakai `Cache-Control: no-store`; rahasia tidak dapat dibaca kembali.
Job harus memiliki `trigger: event` dan `event: {source: webhook, max_per_hour?: 1..600}` (bawaan 30).
`event.filter.header` adalah pasangan nama header (tidak peka kapital) → nilai persis;
`event.filter.json_path_equals` memetakan path sederhana (`$.issue.state`, `items[0].id`, atau `action`)
ke string/angka/boolean yang dibandingkan dengan tipe yang sama. Semua syarat wajib cocok; JSON tidak valid tidak cocok.

`POST /hooks/:persona/:job` memakai autentikasi sendiri: `X-Hub-Signature-256: sha256=<HMAC-SHA256 hex byte body asli>`
atau `Authorization: Bearer <secret pemicu>`. Bila header HMAC diberikan, HMAC harus valid. Batas body 1 MB (413).
Kunci deduplikasi: `X-GitHub-Delivery`, lalu `X-Claudia-Delivery`, lalu hash SHA-256 body.

| Status | Hasil |
| --- | --- |
| 202 | `{runId}` bila diterima atau `{filtered:true}` bila tidak cocok penyaring |
| 200 | `{duplicate:true}`; tidak menambah run |
| 401 | `{error:"Verifikasi pemicu gagal."}` |
| 404 | persona/job/pemicu tidak ada, atau job bukan event |
| 409 | job dinonaktifkan |
| 429 | batas accepted dalam satu jam tercapai; pengirim boleh mencoba lagi nanti |

Status riwayat: `accepted`, `duplicate`, `rejected`, `limited`, `filtered`. Hanya accepted menghitung batas per jam.
Muatan dan header autentikasi tidak masuk audit; audit `hook.received` hanya berisi job dan nomor run.
Pada `/api/galaxy`, job event selalu memiliki `trigger:"event"`, `cron:null`, `label:"Pemicu: webhook"`, `nextAt:null`, `prevAt:null`.

### Impor persona (Fase H) — `apps/daemon/src/routes/import.ts`
| Metode | Path | Body / hasil |
| --- | --- | --- |
| GET | `/api/import/sources` | `[{source,displayName,root,found,counts:{soul,profile,agents,jobs,skills}}]`; `source` ∈ `hermes`, `openclaw`, `claude-agents` |
| POST | `/api/import/preview` | `{source, personaId, personaName, rolePack?="umum"}` → `{persona{id,name,rolePack,summary}, rules[], agents[{id,name,description,chars}], jobs[{id,title,schedule,trigger,enabled:false}], archive{file,bytes}\|null, warnings[], skipped[{item,reason}], notes[], exists}`; tidak menulis apa pun |
| POST | `/api/import/apply` | body pratinjau + `overwrite?=false` → `{ok, personaId, dir, committed, overwritten}`; 409 bila id sudah ada dan `overwrite` tidak dicentang |

Sumber selalu dibaca ulang di server (draf dari browser tidak dipercaya). Semua teks sudah disunting `redactSecrets()`
sebelum keluar dari core, jadi respons, `persona.yaml`, Arsip, dan audit tidak memuat kunci. Kesalahan masukan
(id/kelas tidak valid) → 400 dengan pesan Bahasa Indonesia. Folder yang dipindai = `CLAUDIA_IMPORT_HOME` atau folder rumah.

### Wawancara (J2)

Logika di `packages/core/src/gen/interview.ts` dan `interview-state.ts`; rute di `apps/daemon/src/server.ts`.
"Babak" = bagian wawancara; "slot" = satu butir informasi yang harus digali dalam sebuah babak.

| Metode | Path | Body / hasil |
| --- | --- | --- |
| GET | `/api/rolepacks` | `[{id,name,description,stages[],automationIdeas[],roles[{id,title,summary,missions[],approvals[]}],limitations[]}]`; tiap babak memuat `slots[{id,question_hint,required}]` |
| GET | `/api/interviews` | baris tabel `interviews`, terbaru dulu |
| POST | `/api/interviews` | `{personaId, personaName?, rolePack?, update?}` → baris wawancara (`Baris` di bawah) |
| GET | `/api/interviews/:id` | `{interview: Baris, summaries{"1":teks}, messages[{role:"user"\|"assistant",content,stage,created_at}], stages: Babak[], state: Keadaan}`; 404 bila tidak ada |
| POST | `/api/interviews/:id/message[?stream=1]` | `{text, skip?, editLast?}` → `Giliran` |
| POST | `/api/interviews/:id/roles` | `{roles: Peran[1..3]}` → `Keadaan` |
| POST | `/api/interviews/:id/attachments` | `{name, dataBase64}` → `Keadaan` |
| PUT | `/api/interviews/:id/summary` | `{stage, text}` → `{ok:true}` |
| POST | `/api/interviews/:id/generate` | `{enableJobs?[], dryRun?, singleMission?}` → hasil di bawah |
| POST | `/api/personas/:id/missions` | formulir misi → `{id,title,enabled,schedule}` |

#### Bentuk data

```jsonc
// Baris
{ "id": "iv-dosen-a1b2c3", "persona_id": "dosen", "role_pack": "umum", "stage": 2, "session_id": "…",
  "status": "active",            // active | paused | generating | done | failed
  "summaries_json": "{…}", "state_json": "{…}", "created_at": "…", "updated_at": "…" }

// Babak
{ "n": 2, "title": "Rutinitas", "goal": "…", "questions": ["…"], "coverage": 75,   // persen slot terisi (yang dilewati tidak dihitung)
  "slots": [{ "id": "volume", "question_hint": "…", "required": true, "status": "terisi" }] }  // terisi | kurang | lewati

// Keadaan
{ "deep": true,                  // false = wawancara lama sebelum J2
  "update": false,               // true = "Ajari lagi"
  "stages": [/* Babak */],
  "roles": { "status": "menunggu", "proposed": [/* Peran */], "chosen": [] },  // belum | menunggu | dipilih
  "asking": "volume",            // slot yang sedang ditanyakan, atau null
  "canEditLast": true,
  "attachments": [{ "name": "rekap.csv", "bytes": 120, "at": "…" }] }

// Peran (dikirim balik boleh diubah atau dibuat sendiri; hanya "title" yang wajib)
{ "id": "manajer-marketplace", "title": "Manajer marketplace", "summary": "…",
  "missions": ["…"], "approvals": ["…"], "pack": "marketplace", "limits": ["…"] }

// Giliran
{ "reply": "teks Claudia tanpa penanda internal", "stage": 3, "finished": false, "state": {/* Keadaan */} }
```

#### Memulai dan "Ajari lagi"

- `personaId`: huruf kecil, angka, minus. Persona baru wajib `personaName`; id yang sudah dipakai → 400.
- Tanpa `rolePack` dipakai `umum`; peran Claudia (dan pack-nya) menjadi hasil babak pembuka.
- `update: true` ("Ajari lagi") untuk persona yang sudah ada (404 bila tidak ada). `rolePack` diabaikan, wawancara mulai
  dari babak 2, babak 1 diisi dari persona, dan peran dari wawancara sebelumnya langsung terpilih; bila tidak ada jejaknya,
  usulan peran cadangan berstatus `menunggu`. Dari CLI: `claudia interview --persona <id> --ajari`.

#### Satu giliran

`text` maksimal 20.000 karakter. Menunggu jawaban Claude (bisa 10–60 detik, batas 300 detik). Pesan baru tersimpan hanya
bila Claude menjawab; bila gagal, tidak ada yang berubah.

- `skip: true` — "Lewati pertanyaan ini": slot `asking` ditandai `lewati`. `text` boleh `""`.
- `editLast: true` — ganti jawaban terakhir: keadaan, ringkasan, dan pesan kembali ke sebelum giliran terakhir, lalu `text`
  dikirim sebagai jawaban baru. Hanya satu giliran ke belakang (`canEditLast`); tidak berlaku lagi setelah memilih peran.
  Lampiran dan suntingan ringkasan sesudahnya tetap ada. Tanpa giliran yang bisa diubah → 400.
- Babak hanya maju bila pewawancara menutup babak aktif, slot wajibnya `terisi`/`lewati`, dan ada ringkasan.
  Bila belum, server meminta pewawancara menjawab ulang sekali.

Gagal (400, pesan boleh ditampilkan): giliran sebelumnya masih dijawab, wawancara sudah selesai atau sedang dibuat
personanya, kuota Claude habis, atau login Claude perlu diperbarui.

#### Stream (`?stream=1`)

`Content-Type: text/event-stream`, body dan aturan sama. Wawancara tidak ada → 404 biasa (sebelum stream dibuka).
Giliran tetap diselesaikan dan disimpan walau sambungan terputus.

| event | data | Arti |
| --- | --- | --- |
| `start` | `{at}` | diterima, menunggu Claude |
| `delta` | `{text}` | potongan teks, sambungkan |
| `reset` | `{text}` | ganti seluruh teks yang sudah tampil (mis. jawaban diminta ulang) |
| `done` | `Giliran` | selesai; `reply` = teks akhir |
| `error` | `{error}` | giliran gagal, tidak ada yang tersimpan |

#### Peran

`roles` berisi 1–3 peran (dari `proposed`, hasil gabungan, atau tulisan sendiri). Peran pertama yang terkait role pack
lain memindahkan wawancara ke pack itu untuk babak berikutnya (tidak berlaku saat "Ajari lagi"). Pemilik juga boleh
memilih lewat teks di chat. Kosong atau lebih dari tiga → 400.

#### Lampiran

`name` + isi base64 (maks 10 MB). Jenis: teks, Markdown, CSV/TSV, JSON, PDF, gambar, Excel, Word. Nama dibersihkan; nama
sama menimpa. Claudia membacanya pada giliran berikutnya, dan saat persona dibuat berkasnya masuk Arsip persona.

#### Ringkasan dan pembuatan persona

`PUT …/summary` mengganti ringkasan satu babak sebelum persona dibuat.

`POST …/generate` (bisa beberapa menit):

- `enableJobs`: hanya misi ini yang aktif. Tanpa itu: misi dari wawancara aktif, misi bawaan role pack mati, misi lama tetap.
- `dryRun` (bawaan `true`): antrekan uji coba. `singleMission: true`: "cukup dulu", tepat satu misi.

```jsonc
{ "personaId": "toko", "jobs": [{ "id": "…", "title": "…", "enabled": true, "schedule": "setiap hari 08:00" }],
  "dryRunIds": [41],
  "quality": { "weak": [{ "id": "…", "issues": ["…"] }],   // lemah pada ekstraksi pertama
               "fixed": ["…"],                             // diperbaiki Claude satu putaran
               "remaining": [{ "id": "…", "issues": ["…"] }],
               "dropped": ["…"] } }                        // dibuang karena tetap tanpa kontrak misi
```

Gagal → 400 dan `status` = `failed`; boleh dicoba lagi.

#### Formulir misi (tanpa wawancara)

`POST /api/personas/:id/missions` — `{what (≥5), source (≥3), needsApproval, when?, title?}`. Tidak memanggil Claude;
selalu menghasilkan kontrak misi lengkap. `when` kosong = manual; contoh `"setiap hari 08:00"`, `"Senin 07:00"`.
Jadwal tidak dikenali → 400; persona tidak ada → 404.

### Knowledge, login, add-on
| Metode | Path | Body / hasil |
| --- | --- | --- |
| GET | `/api/knowledge/:persona` | `persona` boleh `shared` |
| GET | `/api/knowledge/:persona/search?q&limit` | `{results[{title,path,snippet}]}` — teks penuh persona + Bersama |
| POST | `/api/knowledge/:persona` | `{name, base64, note?}` → `{path, indexed}` (maks 50 MB) |
| DELETE | `/api/knowledge/:persona/:name` | |
| GET | `/api/profiles` | baris `browser_profiles` |
| POST | `/api/profiles/:id/login` | buka Chrome terlihat → `{pid, message}` |
| POST | `/api/profiles/:id/check` | `{status: active|expired|error|unknown}`; `active` mengantre ulang misi yang tertahan stasiun ini |
| GET | `/api/addons` | manifest + `enabled, personaIds, settings, lastTestOk, fields[]` |
| POST | `/api/addons/:id/configure` | `{values{}, personaIds[]}` → `{ok, test{ok,output}}` |
| POST | `/api/addons/:id/test` | `{ok, output}` |
| POST | `/api/addons/:id/disable` | `{purge?}` |
| POST | `/api/addons/:id/login-command` | `{values}` → `{command}` |

### Hasil pertama dan berkas hasil (Fase Q) — `apps/daemon/src/routes/results.ts`
| Metode | Path | Body / hasil |
| --- | --- | --- |
| GET | `/api/personas/:id/first-mission` | `{mission{id,title,output}|null, samples[{id,label,description}], stations[{id,label,status}]}` |
| POST | `/api/personas/:id/first-mission` | `{name, base64}` (.xlsx/.csv/.tsv, maks 15 MB) atau `{sample}` → `{runId, file, mission, summary, outputs[], profile{rows,sheet,columns,issues,numbers,group}}`. Berkas masuk Arsip, ringkasan pasti dan `hasil/<nama>-ringkasan.xlsx` ditulis sebelum Claude bekerja; run sumber `file` diantre (prioritas 80). 400 berbahasa Indonesia untuk .xls, jenis lain, tabel kosong |
| GET | `/api/personas/:id/results` | `{files[{name,size,modified}]}` — isi `hasil/`, terbaru di atas |
| GET | `/api/personas/:id/results/:name` | unduh (`content-disposition: attachment`); nama di luar `hasil/` → 404 |

`GET /api/runs/:id` kini juga mengembalikan `outputs[]`: berkas hasil yang dicatat tool tabel untuk run itu plus berkas di
`hasil/` yang berubah selama run berjalan.

### Pengaturan & pemeliharaan
| Metode | Path | Body / hasil |
| --- | --- | --- |
| GET/PUT | `/api/settings` | lihat `server.ts`; PUT menerima ownerName, defaultPersona, timezone, concurrency, energyBudget24h, defaultTimeoutSec, approvalTtlHours, telegram/whatsapp enabled + allowlist, `accounts: {autoSwitch}`; GET memuat `energyBudget24h` dan `accounts: {autoSwitch}` |
| — | `/api/settings` → `daily` | Fase U: `{reminderHours 0–48, morningBrief {enabled, time "HH:MM"}, photos "tanya"\|"arsip"\|"mati", webUrl ""\|https://…}`; PUT menerima sebagian |
| POST | `/api/settings/telegram-token` | `{token}` → Keychain |
| GET | `/api/channels/whatsapp/qr` | `{status: "mati"\|"menunggu-scan"\|"tersambung"\|"galat", message, paired, qrDataUrl?, expiresAt?}`. QR berupa PNG data URL, `cache-control: no-store`, tidak pernah dicatat ke log |
| POST | `/api/channels/whatsapp/connect` | `{}` → mengaktifkan kanal dan memulai sambungan baru (kode QR baru); balasan seperti GET |
| POST | `/api/channels/whatsapp/logout` | `{}` → `{ok, unlinked}`: lepas perangkat di HP, nonaktifkan kanal, hapus `whatsapp-auth/`. `unlinked: false` bila HP tidak bisa dihubungi |
| POST | `/api/auth/set-pin` | `{pin, oldPin?}` (hanya dari server web, bukan proxy) |
| POST | `/api/auth/verify-pin` | `{pin}` → `{ok, sessionSecret?}` |
| POST | `/api/auth/local-session` (server **web**, bukan daemon) | `{token}` atau form `token=` → cookie sesi. Token sekali pakai dari `$CLAUDIA_HOME/.local-session` (0600, umur ≤ 30 detik, dihapus saat dibaca) yang ditulis Claudia.app |
| GET | `/api/doctor` | `{checks[{id,title,status,detail,fix,canFix}], summary}` |
| POST | `/api/doctor/fix` | `{results[]}` |
| POST | `/api/worker/pause` · `/api/worker/resume` | `{reason?}` |
| POST | `/api/backup` | `{includeBrowserProfiles?}` → `{file}` |
| POST | `/api/resync` | muat ulang persona dari disk |

### Akun Claude (Fase E, ADR-10) — `apps/daemon/src/routes/accounts.ts`
Hanya metadata. Token tidak pernah ada di Claudia; email selalu disamarkan; path folder akun tidak dikirim.
Menambah dan login akun hanya lewat CLI di Mac mini (`claudia akun tambah|login`), karena login butuh browser pemilik.

| Metode | Path | Body / hasil |
| --- | --- | --- |
| GET | `/api/accounts` | `{autoSwitch, activeId, accounts[{id, label, email ("a***@gmail.com"), order, active, running, paused, cooldown_until, signed_out_at, last_ok_at}]}` (urut menurut `order`) |
| POST | `/api/accounts/:id/pause` · `/api/accounts/:id/resume` | → `{ok}`; 404 bila akun tidak ada |
| PUT | `/api/accounts/order` | `{ids: string[]}` (semua akun tepat sekali) → `{ok}`; 400 bila tidak lengkap |

Tanpa akun terdaftar, `accounts` kosong dan run memakai login Claude bawaan (`~/.claude`), perilaku lama.

### Pembaruan (Fase G) — `apps/daemon/src/routes/update.ts`, logika di `packages/core/src/update.ts`
Pembaruan satu klik yang aman. Sumber = remote `origin` repo aplikasi (`~/claudia/app`); kanal `stable` = tag `v*` (semver, tanpa prarilis) terbaru,
`main` = HEAD cabang `main`. Tanpa `origin`: `source.configured = false` dan `source.hint` berisi cara mengaturnya (`claudia update --sumber <url-git>`).
Tidak ada rahasia; URL sumber yang memuat kredensial disamarkan (`https://***@host/…`). Layar Rasi Pengaturan cukup memakai endpoint ini.

| Metode | Path | Body / hasil |
| --- | --- | --- |
| GET | `/api/update` | Status dari hasil periksa TERAKHIR (tanpa jaringan). Bentuk di bawah. |
| PUT | `/api/update/source` | `{url: string}` → status. HTTPS, SSH (`ssh://` atau `git@host:repo`), atau path lokal absolut; memakai `setUpdateSource` seperti CLI. 400 untuk alamat salah, 409 saat memperbarui/bukan repo git. Menghapus hasil pemeriksaan sumber lama. Tersedia di Pengaturan → Pembaruan dan Ruang mesin. |
| POST | `/api/update/check` | Periksa sekarang (`git fetch --tags`, batas 60 dtk) → status yang sama + `error: string \| null` (mis. tanpa internet, sumber belum diatur; HTTP tetap 200). 409 bila sedang memperbarui |
| POST | `/api/update/apply` | `{skipDryRun?: boolean}` → **202** `{state: "applying", message}`. Menjalankan `claudia update --ya` sebagai proses TERLEPAS (`detached`, tahan restart daemon). 409 bila sudah berjalan atau sumber belum diatur |
| POST | `/api/update/rollback` | `{restoreDb?: "auto"\|"yes"\|"no"}` → **202**. Menjalankan `claudia rollback --ya`. 409 bila tidak ada versi sebelumnya |
| PUT | `/api/update/settings` | `{channel?: "stable"\|"main", autoCheck?: boolean, autoInstall?: boolean}` → status. Ganti kanal menghapus hasil periksa kanal lama |

`GET /api/update`:
```json
{
  "state": { "state": "idle|checking|applying|failed|done", "message": "Membangun versi baru…", "at": "…", "action": "update|rollback", "from": "0.1.0", "to": "v0.1.1" },
  "current": { "version": "0.1.0", "commit": "<sha penuh>" },
  "channel": "stable", "autoCheck": true, "autoInstall": false,
  "source": { "configured": true, "url": "https://github.com/pemilik/claudia.git" },
  "lastCheckedAt": "…", "available": true,
  "latest": { "version": "0.1.1", "commit": "<sha>", "ref": "v0.1.1" },
  "notes": ["Perbaiki rekap tugas", "…(maks 20 subjek commit)"],
  "checkError": null,
  "busy": { "running": 0, "waitingApproval": 0 },
  "canRollback": false, "previous": { "version": "0.1.0", "commit": "…" }
}
```

**Memantau kemajuan (melewati restart).** `state` disimpan di kv `update.state` (JSON) oleh proses pembaruan, bukan oleh daemon, sehingga UI cukup
polling `GET /api/update` tiap 1–2 detik. Saat layanan dimulai ulang, panggilan bisa gagal beberapa detik (web 503 / daemon tidak menjawab):
anggap wajar dan lanjutkan polling. Selesai bila `state.state` ∈ `done` (berhasil, atau "sudah terbaru") atau `failed` (`message` = alasan; versi lama tetap dipakai).
`applying` dari proses yang sudah mati dibaca sebagai `failed` supaya UI tidak macet. `busy` dipakai untuk peringatan konfirmasi: pembaruan memutus run yang berjalan.

**Urutan pembaruan** (`applyUpdate`): cek → cadangan DB (`backups/pre-update-*.db`, 3 terakhir) → klon baru ke `app.next` pada commit target →
`corepack pnpm install --frozen-lockfile` + `build` di sana (bukan `pnpm` global; cadangan `npx -y pnpm@<packageManager>`) → uji coba kode baru pada
SALINAN data (migrasi pada salinan DB, doctor cepat, dry-run satu job bila Claude sudah login; dilewati dengan peringatan bila belum) →
tukar `app`→`app.prev`, `app.next`→`app` → mulai ulang layanan (launchctl) → tunggu `/api/health` melaporkan `commit` baru (maks 60 dtk);
gagal → tukar balik otomatis dan mulai ulang. Tepat satu versi sebelumnya (`app.prev`) disimpan untuk rollback. Log: `~/claudia/logs/update.log`.

**Pemeriksaan harian.** Scheduler memeriksa sekali sehari setelah 03:30 waktu lokal bila `autoCheck`; pemilik diberi tahu SEKALI per versi lewat kanal chat
("Pembaruan Claudia tersedia: v0.2.1 — 3 perbaikan. Buka Pengaturan → Pembaruan."). Bila `autoInstall`, memasang antara 03:30–06:00 hanya bila tidak ada
run berjalan/menunggu izin, satu percobaan per versi.

### Internal (hanya untuk server MCP selama run)
`POST /internal/approvals`, `GET /internal/approvals/:id`, `POST /internal/approvals/:id/executing|executed`,
`POST /internal/notify`, `POST /internal/knowledge/search`, `POST /internal/table/read|query|write` (tool `table_*`; persona
selalu dari run, berkas hanya dari Arsip persona, `hasil/`, dan Arsip Bersama; tulis hanya `hasil/*.csv|xlsx`; dry-run → 403).
Ditolak 409 bila run tidak `running`.

---

## Endpoint BARU untuk Rasi (Fase B)

### `GET /api/galaxy`
Satu panggilan berisi semua yang dibutuhkan untuk menggambar peta. Ringan (< 20 KB untuk 10 persona).

```jsonc
{
  "now": "2026-12-11T06:00:00.000Z",
  "owner": { "name": "Aditya" },
  "energy": { "runs24h": 18, "tokens24h": 412000, "limitedAt": null, "level": 0.72 },  // level 0..1, lihat 05-galaksi-teknis
  "paused": null,
  "personas": [
    {
      "id": "dosen", "name": "Dosen", "rolePack": "dosen", "ok": true,
      "agents": [{ "id": "asisten-nilai", "name": "Asisten nilai" }],
      "jobs": [
        { "id": "rekap-tugas-mingguan", "title": "Rekap tugas mingguan", "enabled": true,
          "trigger": "schedule", "cron": "0 7 * * 1", "label": "Senin pukul 07:00",
          "nextAt": "2026-12-14T00:00:00.000Z", "prevAt": "2026-12-07T00:00:00.000Z",
          "lastStatus": "succeeded", "medianDurationMs": 184000 }
      ],
      "stations": [{ "id": "siakad", "label": "SIAKAD", "session": "active" }],
      "knowledgeCount": 12
    }
  ],
  "activeRuns": [{ "id": 41, "personaId": "dosen", "jobId": "input-nilai", "agent": "asisten-nilai",
                   "stationIds": ["siakad"], "startedAt": "…", "phase": "normal", "title": "Input nilai kelas A" }],
  "pendingApprovals": [{ "id": 7, "personaId": "dosen", "action": "Input nilai kelas A", "expiresAt": "…", "createdAt": "…" }]
}
```

`medianDurationMs` = median durasi (`finished_at − started_at`) dari maks 10 run `succeeded` terakhir job itu; `null` bila belum ada
(dipakai untuk kemajuan komet). `energy.level` mengikuti rumus di `05-galaksi-teknis.md`; anggarannya `energyBudget24h`
(`GET/PUT /api/settings`, default 3.000.000 token).

`prevAt` dihitung dari jadwal (bukan riwayat) agar orbit bisa digambar: posisi = `(now - prevAt) / (nextAt - prevAt)`.

### `GET /api/events` (Server-Sent Events)
Mengganti polling. Proxy web harus meneruskan stream tanpa buffering.

| event | data | Dipakai untuk |
| --- | --- | --- |
| `run.started` | `{id, personaId, jobId, stationIds[], source, phase, title}` | Komet berangkat (`source:"event"` menyalakan antena bot) |
| `run.step` | `{id, kind, text}` (dibatasi 1/detik/run) | Jejak komet, log misi langsung |
| `run.finished` | `{id, status, personaId}` | Kilatan / debu merah |
| `approval.created` | `{id, personaId, action, expiresAt}` | Cahaya emas, transmisi |
| `approval.decided` | `{id, status}` | Kartu hilang |
| `profile.session` | `{id, status}` | Stasiun menyala/redup |
| `worker.paused` / `worker.resumed` | `{reason?}` | Banner HUD |
| `channel.whatsapp` | `{status}` (tanpa isi QR) | Panel Sambungkan WhatsApp memuat ulang `/api/channels/whatsapp/qr` |
| `heartbeat` | `{now}` setiap 15 detik | Deteksi putus |

Implementasi: `EventEmitter` di core (`events.ts`), dipancarkan dari `transition()`, `requestApproval()`, `decideApproval()`,
`checkSession()`, `Worker.pause/resume`; rute Fastify menulis `text/event-stream`.

### Judul run

`GET /api/runs`, `GET /api/runs/:id` (`run.title`), `galaxy.activeRuns`, dan `run.started` menyediakan `title`.
Untuk `phase:"approved"` atau `source:"approval"`, judul adalah **Lanjutan setelah izin: <aksi>**:
aksi approval dari `parent_run_id`, urutan id, hanya status `approved`, `uncertain`, atau `executed` (dipisah `; ` bila lebih dari satu).
Tanpa aksi tertaut: **Lanjutan setelah izin**. Judul tetap sama setelah aksi selesai; prompt internal tetap tersedia sebagai detail perintah,
tetapi tidak dipakai sebagai judul/cuplikannya. HUD, log, laporan, transmisi, dan notifikasi lanjutan memakai judul ini.

### `GET /api/runs/:id/stream`

SSE khusus satu run (langkah-langkah agent) untuk layar "Misi aktif".
