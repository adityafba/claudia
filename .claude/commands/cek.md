---
description: Periksa kesehatan repo (build, tes, typecheck) dan ringkas masalahnya
---

Jalankan berurutan dan laporkan ringkas (lulus/gagal + penyebab utama):

1. `pnpm install --frozen-lockfile`
2. `pnpm build:core`
3. `pnpm test`
4. `pnpm typecheck`
5. `pnpm --filter @claudia/web run build`
6. `bash -n install.sh`

Bila ada yang gagal, usulkan perbaikan terkecil tanpa mengubah invarian di CLAUDE.md.
