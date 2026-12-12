#!/usr/bin/env bash
# Gerbang uji penuh, dijalankan serentak: build:core dulu, lalu semua langkah lain paralel.
# Pakai: scripts/gerbang.sh [--tanpa-swift] [--tanpa-web-build]
# Log per langkah di $GERBANG_LOG (bawaan: folder sementara). Keluar 0 hanya bila semua langkah lulus.
set -uo pipefail
cd "$(dirname "$0")/.."
PNPM=(npx -y pnpm@10.28.0)
LOG=${GERBANG_LOG:-$(mktemp -d "${TMPDIR:-/tmp}/gerbang.XXXXXX")}
SWIFT=1; WEBBUILD=1
for a in "$@"; do case $a in --tanpa-swift) SWIFT=0;; --tanpa-web-build) WEBBUILD=0;; esac; done

t0=$(date +%s)
if ! "${PNPM[@]}" build:core >"$LOG/build-core.log" 2>&1; then
  echo "GAGAL build:core — lihat $LOG/build-core.log"; tail -20 "$LOG/build-core.log"; exit 1
fi
echo "build:core lulus ($(( $(date +%s) - t0 ))s)"

names=(); pids=(); starts=()
run() { # run <nama> <perintah...>
  local name=$1; shift
  ( s=$(date +%s); "$@" >"$LOG/$name.log" 2>&1; c=$?; echo "$c $(( $(date +%s) - s ))" >"$LOG/$name.exit"; exit $c ) &
  names+=("$name"); pids+=($!)
}
run core-test "${PNPM[@]}" --filter @claudia/core run test
run daemon-test "${PNPM[@]}" --filter @claudia/daemon run test
run web-test "${PNPM[@]}" --filter @claudia/web run test
# next build menulis ulang .next/types yang dibaca typecheck web, jadi keduanya berurutan dalam satu jalur.
if [ $WEBBUILD = 1 ]; then
  run typecheck-web-build bash -c '"$@" typecheck && "$@" --filter @claudia/web run build' _ "${PNPM[@]}"
else
  run typecheck "${PNPM[@]}" typecheck
fi
[ $SWIFT = 1 ] && run swift bash -c "cd apps/mac && swift build && swift test"

fail=0
for i in "${!pids[@]}"; do
  wait "${pids[$i]}"
  read -r code secs <"$LOG/${names[$i]}.exit"
  tests=$(grep -hoE "Tests +[0-9]+ passed[^)]*\)?|[0-9]+ tests passed" "$LOG/${names[$i]}.log" | tail -1)
  if [ "$code" = 0 ]; then echo "lulus ${names[$i]} (${secs}s) ${tests}"; else echo "GAGAL ${names[$i]} (${secs}s, kode $code) — $LOG/${names[$i]}.log"; fail=1; fi
done
echo "total $(( $(date +%s) - t0 ))s, log: $LOG"
exit $fail
