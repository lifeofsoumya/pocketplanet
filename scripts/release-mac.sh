#!/usr/bin/env bash
# One-shot mac release build: clean, typecheck, build a universal binary,
# sign, notarize, verify. Mirrors RELEASING.md steps 3-5. Run from anywhere.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

log() { printf '\n\033[1;34m==> %s\033[0m\n' "$1"; }
fail() { printf '\033[1;31mERROR: %s\033[0m\n' "$1" >&2; exit 1; }

log "Checking for a Developer ID Application signing identity"
IDENTITY="$(security find-identity -v -p codesigning 2>/dev/null | grep -o '"Developer ID Application[^"]*"' | head -1 | tr -d '"' || true)"
[ -n "$IDENTITY" ] || fail "No 'Developer ID Application' certificate found in your keychain. Install one via Xcode > Settings > Accounts > Manage Certificates."

[ -f .env ] || fail ".env not found in $ROOT_DIR — create it with APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD, APPLE_TEAM_ID (see RELEASING.md)."

set -a
# shellcheck disable=SC1091
source .env
set +a

for var in APPLE_ID APPLE_APP_SPECIFIC_PASSWORD APPLE_TEAM_ID; do
  [ -n "${!var:-}" ] || fail "$var is not set (check .env)."
done

# Tauri reads these names for signing and notarization.
export APPLE_SIGNING_IDENTITY="$IDENTITY"
export APPLE_PASSWORD="$APPLE_APP_SPECIFIC_PASSWORD"

log "Making sure both Rust targets are installed (universal = arm64 + x86_64)"
rustup target add aarch64-apple-darwin x86_64-apple-darwin >/dev/null

TARGET=universal-apple-darwin
BUNDLE="src-tauri/target/$TARGET/release/bundle"

log "Cleaning previous build output"
rm -rf out "$BUNDLE"

log "Typechecking"
npm run typecheck

log "Building, signing, and notarizing (several minutes)"
npx tauri build --target "$TARGET"

APP="$BUNDLE/macos/PocketPlanet.app"
log "Verifying signature and Gatekeeper acceptance"
[ -d "$APP" ] || fail "missing: $APP"
codesign --verify --deep --strict "$APP" || fail "codesign verification FAILED for $APP"
ASSESSMENT="$(spctl -a -vvv -t install "$APP" 2>&1)"
echo "$ASSESSMENT"
grep -q "source=Notarized Developer ID" <<<"$ASSESSMENT" \
  || fail "spctl did NOT report a notarized Developer ID assessment. Do not distribute this build."

log "All checks passed"
ls -lh "$BUNDLE"/dmg/*.dmg
echo
echo "Ready to ship:"
echo "  $ROOT_DIR/$(ls "$BUNDLE"/dmg/*.dmg)"
