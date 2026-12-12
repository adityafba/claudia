# Bukti Fase G — pembaruan dan rollback (uji ujung-ke-ujung)

Dijalankan 2026-12-12 di Mac pengembangan dengan `CLAUDIA_HOME` sementara, remote git lokal (bare), daemon di port 47912, dan `claude` palsu
(`packages/core/test/fake-claude.mjs`). Tidak menyentuh `~/claudia`. Layanan dimulai ulang lewat skrip `CLAUDIA_SERVICE_CMD` (pengganti launchd).
Skenario: v0.1.0 terpasang → rilis v0.1.1 → `update --cek` → `update --ya` (build asli: `corepack pnpm install` + `build` di `app.next`,
uji migrasi pada salinan DB, doctor, dry-run job `dosen`, tukar, health) → v0.1.2 dengan build rusak (update gagal, versi lama tetap) → `rollback`.

```

### 1. remote lokal + rilis v0.1.0
v0.1.0
  "version": "0.1.0",

### 2. pasang v0.1.0 ke $CLAUDIA_HOME/app dan bangun
✔ Claudia disiapkan di $T/home
{"ok":true,"version":"0.1.0","commit":"4897191","uptimeSec":1,"db":true,"paused":false,"channels":[]}

### 3. rilis v0.1.1 di remote

### 4. claudia update --cek
Sumber: $T/remote.git
Sekarang : v0.1.0 (4897191)
Terbaru  : v0.1.1 (33175d7), kanal stable
! Pembaruan tersedia. Perubahan:
  - Rapikan pesan galat pembaruan
  - Perbaiki rekap tugas mingguan

### 5. GET /api/update (hasil periksa tersimpan)
{
 "state": "idle",
 "current": "0.1.0",
 "available": true,
 "latest": {
  "version": "0.1.1",
  "commit": "33175d78a394f0052400991d2d428042721fe573",
  "ref": "v0.1.1"
 },
 "notes": [
  "Rapikan pesan galat pembaruan",
  "Perbaiki rekap tugas mingguan"
 ],
 "canRollback": false
}

### 6. claudia update --ya (swap)
Sumber: $T/remote.git
Sekarang : v0.1.0 (4897191)
Terbaru  : v0.1.1 (33175d7), kanal stable
! Pembaruan tersedia. Perubahan:
  - Rapikan pesan galat pembaruan
  - Perbaiki rekap tugas mingguan
→ Memeriksa pembaruan…
→ Memperbarui 0.1.0 → v0.1.1
→ Database dicadangkan.
→ Mengunduh versi baru…
→ Memasang dependensi…
→ Membangun versi baru…
→ Menguji versi baru pada salinan data…
→ Menukar ke versi baru…
→ Memulai ulang layanan…
→ Menunggu versi baru siap…
✔ Diperbarui ke v0.1.1 (33175d7). Layanan baru berjalan baik.
  Versi sebelumnya disimpan; kembali dengan: claudia rollback
--- health setelah update:
{"ok":true,"version":"0.1.1","commit":"33175d7","uptimeSec":2,"db":true,"paused":false,"channels":[]}
--- folder:
$T/home/app
$T/home/app.prev
  "version": "0.1.1",
--- app.prev:
  "version": "0.1.0",
--- .previous-version:
{
  "version": "0.1.0",
  "commit": "4897191fcbfce4f06dcedca77510412d240055b7",
  "toVersion": "0.1.1",
  "toCommit": "33175d78a394f0052400991d2d428042721fe573",
  "dbBackup": "$T/home/backups/pre-update-2026-12-12T03-17-13-816Z.db",
  "schemaBefore": 3,
  "schemaAfter": 3,
  "at": "2026-12-12T03:18:53.468Z"
}
--- state:
{"state":{"state":"done","message":"Claudia diperbarui ke v0.1.1.","action":"update","from":"0.1.0","to":"v0.1.1","at":"2026-12-12T03:18:58.558Z"},"canRollback":true,"available":false}

### 7. update gagal: rilis v0.1.2 dengan build rusak -> versi lama tetap
Sumber: $T/remote.git
Sekarang : v0.1.1 (33175d7)
Terbaru  : v0.1.2 (3072751), kanal stable
! Pembaruan tersedia. Perubahan:
  - Rilis dengan build rusak
→ Memeriksa pembaruan…
→ Memperbarui 0.1.1 → v0.1.2
→ Database dicadangkan.
→ Mengunduh versi baru…
→ Memasang dependensi…
→ Membangun versi baru…
✖ Membangun versi baru gagal. > claudia@0.1.2 build $T/home/app.next
> echo BUILD-RUSAK >&2; exit 1 && pnpm run build:core && pnpm --filter @claudia/web run build

BUILD-RUSAK
 ELIFECYCLE  Command failed with exit code 1.
exit=1
--- versi tetap:
  "version": "0.1.1",
$T/home/app
$T/home/app.prev
{"ok":true,"version":"0.1.1","commit":"33175d7","uptimeSec":23,"db":true,"paused":false,"channels":[]}
--- update.log (akhir):
 ELIFECYCLE  Command failed with exit code 1.
2026-12-12T03:19:19.433Z GAGAL: Membangun versi baru gagal. > claudia@0.1.2 build $T/home/app.next
> echo BUILD-RUSAK >&2; exit 1 && pnpm run build:core && pnpm --filter @claudia/web run build

BUILD-RUSAK
 ELIFECYCLE  Command failed with exit code 1.

### 8. claudia rollback --ya
→ Kembali ke 0.1.0…
✔ Kembali ke v0.1.0 (4897191).
  Database dibiarkan apa adanya.
--- health setelah rollback:
{"ok":true,"version":"0.1.0","commit":"4897191","uptimeSec":9,"db":true,"paused":false,"channels":[]}
$T/home/app
  "version": "0.1.0",
✖ Tidak ada versi sebelumnya untuk dikembalikan. (Hanya satu versi sebelumnya yang disimpan, dan hanya setelah claudia update.)
exit=1 (tidak ada versi sebelumnya)

SELESAI
e2e exit 0
```

Catatan uji coba dari `logs/update.log`: `uji coba: migrasi 3→3, doctor gagal=0, dry-run=ok dosen/…`.
Cek tambahan: hasil `next build` tetap berjalan (`next start` HTTP 200 di /login) setelah folder aplikasi disalin ke path lain, jadi penggantian nama `app.next` → `app` aman.
