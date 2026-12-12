#!/bin/bash
set -euo pipefail
MAC_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
REPO_ROOT="$(cd "$MAC_ROOT/../.." && pwd)"
WITH_RUNTIME=0
if [[ "${1:-}" == "--with-runtime" ]]; then WITH_RUNTIME=1; shift; fi
if [[ $# -ne 0 ]]; then echo "Pemakaian: $0 [--with-runtime]" >&2; exit 2; fi

cd "$MAC_ROOT"
swift build -c release
BIN_DIR="$(swift build -c release --show-bin-path)"
APP="$MAC_ROOT/build/Claudia.app"
mkdir -p "$MAC_ROOT/build"
STAGE="$(mktemp -d "$MAC_ROOT/build/.bundle.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT
CONTENTS="$STAGE/Claudia.app/Contents"
mkdir -p "$CONTENTS/MacOS" "$CONTENTS/Resources" "$CONTENTS/Library/LaunchAgents"
cp "$BIN_DIR/Claudia" "$CONTENTS/MacOS/Claudia"
cp "$MAC_ROOT/Resources/Info.plist" "$CONTENTS/Info.plist"
cp "$MAC_ROOT/Resources/LaunchAgents/"*.plist "$CONTENTS/Library/LaunchAgents/"
ICON_SOURCE="$REPO_ROOT/apps/web/app/icon.svg"
if [[ -f "$ICON_SOURCE" ]]; then
  qlmanage -t -s 1024 -o "$STAGE" "$ICON_SOURCE" >/dev/null 2>&1
  ICON_PNG="$STAGE/icon.svg.png"
  ICON_SET="$STAGE/AppIcon.iconset"
  mkdir -p "$ICON_SET"
  for size in 16 32 128 256 512; do
    sips -z "$size" "$size" "$ICON_PNG" --out "$ICON_SET/icon_${size}x${size}.png" >/dev/null
    retina=$((size * 2))
    sips -z "$retina" "$retina" "$ICON_PNG" --out "$ICON_SET/icon_${size}x${size}@2x.png" >/dev/null
  done
  iconutil -c icns "$ICON_SET" -o "$CONTENTS/Resources/AppIcon.icns"
fi

if [[ "$WITH_RUNTIME" == 1 ]]; then
  cd "$REPO_ROOT"
  NODE_BIN="$(command -v node)"
  "$NODE_BIN" -e 'if (process.platform !== "darwin" || process.arch !== "arm64" || Number(process.versions.node.split(".")[0]) < 22) { console.error("Runtime memerlukan Node 22+ arm64 di macOS."); process.exit(1); }'
  for required in apps/daemon/dist/main.js apps/cli/dist/main.js packages/core/dist/index.js packages/mcp/dist/main.js apps/web/.next/standalone/apps/web/server.js; do
    [[ -f "$required" ]] || { echo "Hasil build belum ada: $required. Jalankan build:core dan build web dengan pnpm 10.28.0." >&2; exit 1; }
  done
  mkdir -p "$CONTENTS/Resources/runtime"
  "$NODE_BIN" "$MAC_ROOT/scripts/copy-node-tools.mjs" "$NODE_BIN" "$CONTENTS/Resources/runtime"
  PATH="$CONTENTS/Resources/runtime:/usr/bin:/bin" "$CONTENTS/Resources/runtime/npx" --help >/dev/null
  "$CONTENTS/Resources/runtime/node" --version
  RUNTIME_APP="$CONTENTS/Resources/app"
  ditto apps/web/.next/standalone "$RUNTIME_APP"
  "$NODE_BIN" "$MAC_ROOT/scripts/copy-runtime.mjs" "$REPO_ROOT" "$RUNTIME_APP"
  ditto apps/web/.next/static "$RUNTIME_APP/apps/web/.next/static"
  if [[ -d apps/web/public ]]; then ditto apps/web/public "$RUNTIME_APP/apps/web/public"; fi
  cp package.json "$RUNTIME_APP/package.json"
  ditto role-packs "$RUNTIME_APP/role-packs"
  ditto addons "$RUNTIME_APP/addons"
  cp "$MAC_ROOT/Resources/launch-agent.mjs" "$RUNTIME_APP/launch-agent.mjs"
  codesign --force --sign - "$CONTENTS/Resources/runtime/node"
fi

plutil -lint "$CONTENTS/Info.plist" "$CONTENTS/Library/LaunchAgents/"*.plist
codesign --force --deep --sign - "$STAGE/Claudia.app"
codesign --verify --deep --strict "$STAGE/Claudia.app"
rm -rf "$APP"
mv "$STAGE/Claudia.app" "$APP"
echo "Bundle siap: $APP"
