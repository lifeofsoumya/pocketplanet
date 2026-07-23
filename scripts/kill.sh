#!/usr/bin/env bash
# Kills every running PocketPlanet process: dev (electron-vite/Electron from
# node_modules), the installed build (/Applications/PocketPlanet.app), and the
# mediaremote-adapter helper either one spawns.
set -uo pipefail

PATTERNS=(
  "node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"
  "electron-vite dev"
  "electron-builder --mac"
  "/Applications/PocketPlanet.app"
  "mediaremote-adapter.pl"
)

killed=0
for pattern in "${PATTERNS[@]}"; do
  pids="$(pgrep -f "$pattern" || true)"
  [ -z "$pids" ] && continue
  echo "Killing ($pattern): $pids"
  kill -9 $pids 2>/dev/null || true
  killed=1
done

if [ "$killed" -eq 0 ]; then
  echo "No PocketPlanet processes running."
else
  echo "Done."
fi
