#!/bin/sh
# Uji koneksi add-on: kirim pertanyaan singkat ke model kedua.
# Nilai isian tersedia sebagai env CLAUDIA_ADDON_<KEY>.
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="${CLAUDIA_APP_ROOT:-$HERE/../..}"
SO_PROVIDER="$CLAUDIA_ADDON_PROVIDER" \
SO_AUTH="$CLAUDIA_ADDON_AUTH" \
SO_MODEL="$CLAUDIA_ADDON_MODEL" \
SO_API_KEY="$CLAUDIA_ADDON_API_KEY" \
exec node "$ROOT/packages/mcp/dist/addons/second-opinion.js" --test
