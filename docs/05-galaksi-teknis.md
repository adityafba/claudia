# 05 — Teknis peta galaksi

## Stack

- **React Three Fiber** (`@react-three/fiber`) + `@react-three/drei` (Text, Html, OrbitControls terbatas) di `apps/web`.
- Post-processing ringan: hanya `Bloom` dari `@react-three/postprocessing`, dimatikan di HP dan mode hemat.
- State UI: `zustand` (satu store `useGalaxy`), diisi dari `GET /api/galaxy` lalu diperbarui oleh `GET /api/events` (SSE).
- Komponen 3D hanya dimuat di klien: `dynamic(() => import("./Galaxy"), { ssr: false })`.

Struktur folder yang disarankan:

```
apps/web/
├── app/(game)/                 # route group baru; (app) lama menjadi "Ruang mesin"
│   ├── layout.tsx              # cek sesi, muat token, provider SSE
│   ├── page.tsx                # layar judul
│   ├── peta/page.tsx           # galaksi + HUD
│   ├── planet/[id]/page.tsx
│   ├── keputusan/[id]/page.tsx
│   ├── persona-baru/…          # pembuatan karakter
│   ├── kru/page.tsx · arsip/page.tsx · log/page.tsx
├── game/
│   ├── store.ts                # zustand: galaxy, events, preferensi (reducedMotion, sound)
│   ├── sse.ts                  # EventSource + reconnect + heartbeat
│   ├── layout.ts               # fungsi murni: data → posisi (DIUJI UNIT)
│   ├── scene/{Galaxy,Star,Planet,Orbit,Satellite,Station,Comet,Dust,Starfield,Beacon}.tsx
│   └── hud/{Hud,Energy,Console,Transmissions,MissionLog,TimeScrubber,ListView}.tsx
└── styles/tokens.css           # dihasilkan dari docs/design-tokens.json
```

## Pemetaan data → visual (`game/layout.ts`, fungsi murni)

| Data | Visual | Rumus |
| --- | --- | --- |
| Persona ke-i dari n | Sudut planet | `θᵢ = 2π·i/n + offset(id)`; `offset` = hash id → [0, 2π/n) agar stabil |
| Jarak planet | Radius orbit planet | tetap `R = 14`; di HP `R = 9` |
| Jumlah job aktif | Ukuran planet | `r = 0.9 + 0.12·min(jobs, 8)` |
| `role_pack` | Warna | `color.class[rolePack]` |
| Job terjadwal | Satelit | sudut `φ = 2π·clamp((now − prevAt)/(nextAt − prevAt), 0, 1)` di orbit planet `r + 1.2 + 0.35·k` |
| Job manual | Satelit di dermaga | sudut tetap −π/2, tidak bergerak |
| `lastStatus = failed` | Satelit berpendar merah | |
| Stasiun | Titik di lingkar luar | `R_out = 24`; sudut = rata-rata sudut planet pemakai |
| `session = expired` | Stasiun merah redup + gembok | |
| `session = unknown` | Stasiun dalam kabut | |
| Run aktif | Komet | bezier dari planet ke stasiun (atau ke luar bila tanpa stasiun); kemajuan = waktu berjalan / median durasi job (maks 0.95) |
| Approval tertunda | Beacon emas | bergerak dari planet menuju pusat dalam `approvalPulseMs` lalu berdenyut di dekat pusat |
| Energi | Bar HUD | lihat di bawah |

Orbit bergerak sangat lambat (maks 1 putaran / 90 detik) **hanya sebagai hiasan**. Posisi satelit selalu dihitung dari
`now`, jadi aman bila tab ditutup lama.

## Energi (kuota)

Claude tidak memberi angka sisa kuota langganan. Energi adalah **perkiraan**, ditandai demikian di UI:

```
level = 1 − min(1, tokens24h / anggaran24h)        // anggaran24h diatur di Pengaturan (default 3.000.000)
bila limitedAt < 5 jam lalu → level = min(level, 0.1) dan label "energi habis, pulih ±<jam>"
```

Teks HUD: "Energi ±72%". Klik → penjelasan singkat bahwa ini perkiraan dari pemakaian 24 jam.

## Performa (anggaran wajib)

| Ukuran | Desktop | HP |
| --- | --- | --- |
| Draw call | ≤ 60 | ≤ 30 |
| Bintang latar | 4.000 (Points, 1 draw call) | 1.200 |
| FPS target | 60 | 30 (frameloop "demand" saat diam) |
| Bundle JS halaman peta | ≤ 450 KB gz | sama |

- `frameloop="demand"` saat tidak ada komet/beacon; `invalidate()` dipanggil oleh event SSE.
- Hentikan render saat `document.visibilityState === "hidden"`.
- Teks label memakai `Html` dari drei (DOM) agar tajam dan bisa dibaca pembaca layar; batasi ≤ 30 label sekaligus.
- Instancing untuk satelit dan debu.
- Mac mini sebagai server tidak menjalankan render bila tidak ada tab terbuka — pastikan tidak ada render di sisi server.

## Mode "kurangi gerakan" dan tampilan daftar

- Aktif otomatis bila `prefers-reduced-motion`; sakelar di HUD dan Pengaturan (disimpan di `localStorage`, dibungkus try/catch).
- Kurangi gerakan: orbit diam, tanpa parallax, komet berupa garis putus-putus statis, beacon tidak berdenyut (ikon tetap emas).
- **Tampilan daftar** (`hud/ListView.tsx`) menampilkan data yang sama sebagai daftar terstruktur — wajib setara fungsinya.

## SSE: ketahanan

- `EventSource` dengan reconnect eksponensial (1s → 30s).
- Bila tidak ada `heartbeat` 45 detik: tandai koneksi putus di HUD, muat ulang `/api/galaxy` saat tersambung.
- Proxy web: rute `app/api/d/events/route.ts` khusus, `export const dynamic = "force-dynamic"`, meneruskan `ReadableStream`
  tanpa buffer; header `Cache-Control: no-transform`.

## Pengujian

- `game/layout.ts` diuji unit (posisi stabil untuk id yang sama, sudut satelit benar di batas jadwal).
- Screenshot Playwright untuk: peta dengan 0/1/3/7 persona, beacon aktif, mode kurangi gerakan, viewport 390×844.
- Uji performa sederhana: `renderer.info.render.calls` ≤ anggaran pada data 7 persona × 6 job.
