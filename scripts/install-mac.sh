#!/usr/bin/env bash
# Build PocketPlanet for this Mac and install it to /Applications.
# Local build only: ad-hoc signed, not notarized (for that, use release-mac.sh).
#   npm run install:mac              build, install, launch
#   npm run install:mac -- --no-open build and install without launching
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

log() { printf '\n\033[1;34m==> %s\033[0m\n' "$1"; }
fail() { printf '\033[1;31mERROR: %s\033[0m\n' "$1" >&2; exit 1; }

OPEN_AFTER=1
for arg in "$@"; do
  case "$arg" in
    --no-open) OPEN_AFTER=0 ;;
    *) fail "unknown option: $arg" ;;
  esac
done

[ "$(uname)" = "Darwin" ] || fail "PocketPlanet only runs on macOS."
command -v cargo >/dev/null || fail "Rust is not installed. Get it from https://rustup.rs"
[ -d ../mediaremote-adapter ] || fail "missing ../mediaremote-adapter next to this repo (the build bundles it)."

if [ ! -d node_modules ]; then
  log "Installing npm dependencies"
  npm install
fi

# Ad-hoc signature; drop any notarization credentials so tauri does not try to notarize.
export APPLE_SIGNING_IDENTITY=-
unset APPLE_ID APPLE_PASSWORD APPLE_TEAM_ID APPLE_API_KEY APPLE_API_ISSUER APPLE_API_KEY_PATH

log "Building PocketPlanet.app (the first build takes a few minutes)"
npx tauri build --bundles app

APP="src-tauri/target/release/bundle/macos/PocketPlanet.app"
DEST="/Applications/PocketPlanet.app"
[ -d "$APP" ] || fail "build finished but $APP is missing."

log "Closing any running PocketPlanet"
bash scripts/kill.sh

log "Installing to $DEST"
rm -rf "$DEST"
ditto "$APP" "$DEST"

if [ "$OPEN_AFTER" -eq 1 ]; then
  log "Launching"
  open "$DEST"
fi

log "Installed $DEST"
