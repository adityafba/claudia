# 12 — Sesi interaktif, computer use, dan akses jauh

## Fakta (diperiksa 12 Desember 2026)

| Status | Fakta | Bukti |
| --- | --- | --- |
| Confirmed | Computer use CLI adalah MCP bawaan bernama `computer-use`, mati bawaan; pemilik mengaktifkannya lewat `/mcp` → Enable → Turn on. | [Dokumentasi resmi](https://code.claude.com/docs/en/computer-use#enable-computer-use). |
| Confirmed | Memerlukan macOS ≥14, login claude.ai dan sesi interaktif; `-p` tidak didukung. Kini tersedia di Pro/Max/Ultra; Team/Enterprise beta memerlukan ≥2.1.336 dan izin organisasi. | [Prasyarat](https://code.claude.com/docs/en/computer-use#troubleshooting). |
| Confirmed | CLI lokal 2.1.346; `claude --help` menyatakan sesi interaktif bawaan, `--disallowedTools` dan `--settings` tersedia, tanpa flag khusus computer use. `claude mcp --help` tidak menyediakan pengaktifan bawaan noninteraktif. | Perintah read-only di mesin ini. Tidak ada login atau perubahan `~/.claude`. |
| Confirmed | `computer-use` merupakan nama server dicadangkan; tidak boleh ditambahkan sebagai stdio server dalam `.mcp.json`. | [Konfigurasi MCP](https://code.claude.com/docs/en/mcp). |
| Confirmed | `/mcp` menyimpan opt-in `enabledMcpServers` per proyek di `~/.claude.json`; `disabledMcpServers` tidak mematikan built-in yang default-off. Ini bukan key settings proyek. | [Disable a server](https://code.claude.com/docs/en/mcp#disable-a-server-without-removing-it). Claudia tidak menulis berkas itu. |
| Confirmed | Pola izin server `mcp__<server>__*` atau `mcp__<server>` berlaku. Binary lokal memuat string `mcp__computer-use__*`, `request_access`, `computer_batch`, `screenshot`, `zoom`. | [Izin MCP](https://code.claude.com/docs/en/permissions#mcp), inspeksi string binary 2.1.346 read-only. Daftar blokir terpusat di `computer-use.ts`. |
| Unknown | Inventaris lengkap tool computer use dan kestabilan namanya pada versi mendatang. | Tidak membuka sesi Claude sungguhan; doctor menyatakan verifikasi `/mcp` masih diperlukan. Jangan mengarang nama tool individual. |
| Confirmed | Pemilik menyetujui aplikasi satu per satu untuk sesi itu. CLI ≥2.1.339 memakai daftar Denied apps Claude Desktop. Accessibility + Screen Recording diperlukan bagi aplikasi terminal yang menjalankan Claude. | [Persetujuan aplikasi](https://code.claude.com/docs/en/computer-use#approve-apps-per-session), [perbedaan Desktop](https://code.claude.com/docs/en/computer-use#differences-from-the-desktop-app). |
| Unknown | Allowlist aplikasi per persona yang dapat ditegakkan melalui settings CLI. | Tidak ada key resmi yang ditemukan. `policy.computer_use.apps` membatasi instruksi; pemilik harus menolak aplikasi lain pada dialog Claude. Ini bukan sandbox OS. |
| Confirmed | `orca repo add --path <folder> --kind folder --json` mendaftarkan folder; `orca agent launch --agent claude --worktree path:<folder> --surface terminal --json` membuka CLI. | Help Orca lokal. Tidak menjalankan launch sungguhan. |
| Confirmed | Help `orca agent launch` tidak punya flag env/config-dir; `orca account list --agent claude --json` menampilkan pilihan akun host. Env klien CLI tidak diteruskan ke agent oleh host Orca. | Help lokal dan riset akun di [dokumen 10](10-akun-claude.md); keputusan koordinator. |
| Unknown | Mekanisme env per sesi Orca untuk akun terkelola Claudia. | Gunakan Terminal untuk akun terkelola; jangan mengubah akun/config Orca pemilik. Jalur Orca hanya untuk akun sistem, setelah status akun Orca dipastikan memakai sistem. |
| Likely | Screen Sharing dapat dikenali lewat `launchctl print-disabled system` (nilai `false`/`enabled`) atau port TCP 5900 yang mendengarkan. | Pemeriksaan tanpa sudo, bukan bukti koneksi jauh berhasil. Uji manual Mac mini tetap wajib. |
| Unknown | Hak Accessibility/Screen Recording milik Terminal/Orca/Claudia.app dapat dipastikan dari daemon CLI tanpa prompt. | Doctor memberi tautan System Settings; tidak membaca database TCC, meminta izin, atau mengubah pengaturan. |

Dokumentasi dibaca langsung dari URL resmi `.md` setelah Firecrawl CLI tidak tersedia dan percobaan npx meminta login. Tidak melakukan login Firecrawl atau Claude.

## Desain

- `policy.computer_use: { enabled: false, apps: [] }` adalah sumber kebenaran di `persona.yaml`; aktif wajib punya daftar aplikasi. Generator menulis aturan singkat dan metadata interaktif di `.claude/settings.json`. Saat mati, `permissions.deny` memblokir pola server; saat aktif, `permissions.ask` tetap meminta persetujuan. Pengaktifan server tetap manual lewat `/mcp`, tanpa menulis `~/.claude`.
- Semua run headless (`normal`, `dry`, `approved`, termasuk approval none) selalu menolak pola computer use melalui `--disallowedTools`. Jadwal dan interview tidak boleh bergantung pada desktop; browser memakai Playwright.
- `openInteractiveSession()` memuat persona, memilih akun sesuai `accounts.autoSwitch`, menyegarkan file turunan lewat `writePersona()` agar aturan juga berlaku pada persona lama, membangun `claudeEnv()` bersih, dan hanya membawa nama/path yang diperlukan ke peluncur. Tidak membaca token. Akun terkelola yang tidak layak tidak boleh diam-diam jatuh ke akun sistem.
- Terminal Mac memakai `.command` sementara mode 0700 dengan `cd` dan `exec env -i … claude`, tanpa nilai auth/rahasia. Script menghapus dirinya sesaat sebelum `exec`; cleanup cadangan menghapus file bila tidak pernah dibuka. Tidak menghapus file segera setelah `open`, karena Terminal membacanya secara asinkron.
- Orca mendaftarkan folder sekali, lalu membuka CLI di folder itu. Akun terkelola Claudia, akun Orca non-sistem, atau status akun yang tidak dapat dibaca dialihkan ke Terminal dengan alasan. Kegagalan balasan peluncuran Orca tidak diulang otomatis karena mungkin sudah membuka sesi.
- API sesi dilindungi token/proxy yang sama; audit `session.opened` hanya persona, jalur, dan id akun. UI menjelaskan bahwa sesi dan login situs berlangsung di Mac mini; akses jauh memakai Screen Sharing melalui Tailscale.
- Status remote hanya membaca Screen Sharing, Tailscale Running + serve ke 127.0.0.1:3737, versi Claude, dan petunjuk izin. Tidak mengaktifkan layanan, mengubah `pmset`, Tailscale, atau membuka port jaringan.

## Bukti implementasi

Gate `build:core`, `test` (129 core + 60 daemon), `typecheck`, web test (203 + satu tes script), dan web build lulus.
Tes launcher memakai implementasi terinjeksi; satu tes mengeksekusi `.command` dengan binary palsu untuk membuktikan
env Terminal dibersihkan dan script terhapus. Tes terpisah memeriksa blokir semua fase, schema/referensi, settings
generator, fallback akun Orca, pendaftaran folder sekali, balasan launch ambigu, route, dan helper UI.
Swift tidak diubah. Bukti layar dan langkah uji Mac mini tercantum di [pengujian](08-pengujian.md#screenshot-ui).
