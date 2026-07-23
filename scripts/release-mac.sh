#!/usr/bin/env bash
# One-shot mac release build: clean, typecheck, build, sign, notarize, verify.
# Mirrors electron/RELEASING.md steps 3-5. Run from anywhere; paths are
# resolved relative to this script's location (electron/scripts/).
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

log() { printf '\n\033[1;34m==> %s\033[0m\n' "$1"; }
fail() { printf '\033[1;31mERROR: %s\033[0m\n' "$1" >&2; exit 1; }

log "Checking for a Developer ID Application signing identity"
if ! security find-identity -v -p codesigning 2>/dev/null | grep -q "Developer ID Application"; then
  fail "No 'Developer ID Application' certificate found in your keychain. Install one via Xcode > Settings > Accounts > Manage Certificates."
fi

[ -f .env ] || fail ".env not found in $ROOT_DIR — create it with APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD, APPLE_TEAM_ID (see RELEASING.md)."

set -a
# shellcheck disable=SC1091
source .env
set +a

for var in APPLE_ID APPLE_APP_SPECIFIC_PASSWORD APPLE_TEAM_ID; do
  [ -n "${!var:-}" ] || fail "$var is not set (check .env)."
done

log "Cleaning previous build output"
rm -rf dist out

log "Typechecking"
npm run typecheck

log "Building, signing, and notarizing (this takes several minutes — each bundled file gets its own timestamp-server round trip)"
npm run dist

log "Verifying signatures and Gatekeeper acceptance"
FAILED=0
for app in dist/mac-arm64/PocketPlanet.app dist/mac/PocketPlanet.app; do
  [ -d "$app" ] || { echo "missing: $app"; FAILED=1; continue; }

  echo "--- $app ---"
  if ! codesign --verify --deep --strict "$app" 2>&1; then
    echo "codesign verification FAILED for $app"
    FAILED=1
  fi

  ASSESSMENT="$(spctl -a -vvv -t install "$app" 2>&1)"
  echo "$ASSESSMENT"
  if ! grep -q "source=Notarized Developer ID" <<<"$ASSESSMENT"; then
    echo "spctl did NOT report a notarized Developer ID assessment for $app"
    FAILED=1
  fi
done

[ "$FAILED" -eq 0 ] || fail "One or more verification checks failed — see output above. Do not distribute these builds."

log "All checks passed"
ls -lh dist/*.dmg
echo
echo "Ready to ship:"
echo "  $ROOT_DIR/dist/$(basename "$(ls dist/*-arm64.dmg)")"
echo "  $ROOT_DIR/dist/$(basename "$(ls dist/*.dmg | grep -v arm64)")"
