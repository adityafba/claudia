#!/bin/bash
set -euo pipefail
MAC_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# --adhoc: buat .dmg tanpa Developer ID/notarisasi (bundle tetap ditandatangani ad-hoc oleh bundle.sh).
# Pengguna membukanya pertama kali dengan klik kanan → Buka.
ADHOC=0
if [[ "${1:-}" == "--adhoc" ]]; then ADHOC=1; shift; fi
if [[ $# -gt 1 ]]; then echo "Pemakaian: $0 [--adhoc] [Claudia.app]" >&2; exit 2; fi

if [[ "$ADHOC" == "1" ]]; then
  SOURCE_APP="${1:-$MAC_ROOT/build/Claudia.app}"
  [[ -x "$SOURCE_APP/Contents/Resources/runtime/node" ]] || {
    echo "Bundle runtime belum ada. Jalankan apps/mac/scripts/bundle.sh --with-runtime sebelum membuat rilis." >&2; exit 2;
  }
  codesign --verify --deep --strict "$SOURCE_APP" || { echo "Bundle belum ditandatangani ad-hoc dengan benar." >&2; exit 2; }
  RELEASE_DIR="$MAC_ROOT/build/release"
  mkdir -p "$RELEASE_DIR"
  STAGE="$(mktemp -d "$RELEASE_DIR/.release.XXXXXX")"
  trap 'rm -rf "$STAGE"' EXIT
  mkdir -p "$STAGE/disk"
  ditto "$SOURCE_APP" "$STAGE/disk/Claudia.app"
  ln -s /Applications "$STAGE/disk/Applications"
  DMG="$RELEASE_DIR/Claudia.dmg"
  hdiutil create -volname Claudia -srcfolder "$STAGE/disk" -ov -format UDZO "$DMG" >/dev/null
  hdiutil verify "$DMG" >/dev/null
  echo "Rilis ad-hoc siap (tanpa notarisasi; buka dengan klik kanan → Buka): $DMG"
  exit 0
fi

IDENTITIES="$(security find-identity -v -p codesigning)"
IDENTITY="${CLAUDIA_SIGN_IDENTITY:-$(printf '%s\n' "$IDENTITIES" | awk -F '"' '/Developer ID Application:/ { print $2; exit }')}"
if [[ -z "$IDENTITY" ]] || ! printf '%s\n' "$IDENTITIES" | /usr/bin/grep -F -- "$IDENTITY" | /usr/bin/grep -q 'Developer ID Application:'; then
  echo "Rilis dihentikan: sertifikat Developer ID Application tidak ditemukan di Keychain. Pasang sertifikat Apple Developer terlebih dahulu; bundle ad-hoc tetap bisa dibuat dengan scripts/bundle.sh." >&2
  exit 2
fi

SOURCE_APP="${1:-$MAC_ROOT/build/Claudia.app}"
[[ -x "$SOURCE_APP/Contents/Resources/runtime/node" ]] || {
  echo "Bundle runtime belum ada. Jalankan apps/mac/scripts/bundle.sh --with-runtime sebelum membuat rilis." >&2; exit 2;
}
RELEASE_DIR="$MAC_ROOT/build/release"
mkdir -p "$RELEASE_DIR"
STAGE="$(mktemp -d "$RELEASE_DIR/.release.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT
APP="$STAGE/Claudia.app"
ditto "$SOURCE_APP" "$APP"

# Sign every Mach-O (Node, native .node add-ons, helper executables and Swift),
# before signing the outer app. Do not rely on --deep to sign nested code.
while IFS= read -r -d '' binary; do
  if /usr/bin/file -b "$binary" | /usr/bin/grep -q 'Mach-O'; then
    codesign --force --timestamp --options runtime --entitlements "$MAC_ROOT/Claudia.entitlements" --sign "$IDENTITY" "$binary"
  fi
done < <(find "$APP/Contents" -type f -print0)
codesign --force --timestamp --options runtime --entitlements "$MAC_ROOT/Claudia.entitlements" --sign "$IDENTITY" "$APP"
codesign --verify --deep --strict --verbose=2 "$APP"

# Notarize and staple the app before putting it in a signed, notarized disk image.
ditto -c -k --keepParent "$APP" "$STAGE/Claudia.zip"
xcrun notarytool submit "$STAGE/Claudia.zip" --keychain-profile claudia --wait
xcrun stapler staple "$APP"
mkdir -p "$STAGE/disk"
mv "$APP" "$STAGE/disk/Claudia.app"
ln -s /Applications "$STAGE/disk/Applications"
DMG="$RELEASE_DIR/Claudia.dmg"
hdiutil create -volname Claudia -srcfolder "$STAGE/disk" -ov -format UDZO "$DMG"
codesign --force --timestamp --sign "$IDENTITY" "$DMG"
xcrun notarytool submit "$DMG" --keychain-profile claudia --wait
xcrun stapler staple "$DMG"
xcrun stapler validate "$DMG"
echo "Rilis siap: $DMG"
