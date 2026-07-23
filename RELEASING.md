# Releasing a new PocketPlanet version

Manual, local release process (no CI/auto-update yet — see the "Later" section at the bottom for what to add once that changes).

## Fast path

Steps 3–5 below (clean, typecheck, build, sign, notarize, verify) are wrapped in one command:

```sh
cd electron
npm run release:mac
```

It fails loudly and stops at the first problem (missing cert, missing/incomplete `.env`, failed typecheck, failed codesign/spctl verification) rather than producing a build you might accidentally ship broken. Still do steps 1, 2, 6, and 7 by hand — version bump, manual functional pass, and shipping/cleanup aren't things a script should decide for you.

## 1. Before you start
- [ ] All changes committed (or at least intentionally left uncommitted — know what's going into this build)
- [ ] `npm run typecheck` passes
- [ ] `npm run build` passes
- [ ] Manually exercised the app via `npm run dev` — tray menu, Hide Notch toggle, Now Playing detection, Mirror/camera permission, Shelf drag-and-drop all still work
- [ ] Killed any running dev/packaged instances first (`pkill -f "electron/dist/Electron.app"`, `pkill -f mediaremote-adapter`) so the next launch isn't blocked by the single-instance lock

## 2. Bump the version
- [ ] Update `"version"` in `electron/package.json` (semver — this becomes the DMG filename and the in-app version)
- [ ] If you keep a changelog, add an entry

## 3. Confirm signing prerequisites are still in place
- [ ] `security find-identity -v -p codesigning | grep "Developer ID Application"` shows your cert (not expired)
- [ ] `electron/.env` still has valid `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` (app-specific passwords can be revoked — regenerate at appleid.apple.com if notarization suddenly fails auth)
- [ ] `electron/.env` is still gitignored — never let it get committed

## 4. Build, sign, notarize
```sh
cd electron
rm -rf dist
set -a; source .env; set +a
npm run dist
```
- [ ] Watch for `notarization successful` twice (once per architecture — arm64, then x64)
- [ ] This takes several minutes (each nested file inside the app bundle is signed individually with its own timestamp-server round trip) — let it run, don't kill it early

## 5. Verify the output before sharing it
```sh
cd electron
codesign --verify --deep --strict --verbose=2 dist/mac-arm64/PocketPlanet.app
spctl -a -vvv -t install dist/mac-arm64/PocketPlanet.app   # expect: accepted, source=Notarized Developer ID
codesign --verify --deep --strict --verbose=2 dist/mac/PocketPlanet.app
spctl -a -vvv -t install dist/mac/PocketPlanet.app          # expect: accepted, source=Notarized Developer ID
```
- [ ] Both pass
- [ ] Double-click one of the DMGs yourself, drag to Applications (or just open in place), launch it, confirm:
  - [ ] Tray icon renders correctly (not a black square — see the icon.icns/tray icon notes if it ever regresses)
  - [ ] Hide Notch toggle works both ways
  - [ ] Now Playing / media detection works (proves the vendored `MediaRemoteAdapter.framework` survived re-signing)
  - [ ] Mirror feature prompts for camera permission correctly

## 6. Ship it
- [ ] Rename/keep track of `electron/dist/PocketPlanet-<version>-arm64.dmg` and `electron/dist/PocketPlanet-<version>.dmg` (x64)
- [ ] Hand them to whoever needs them (no public release channel yet — see below)
- [ ] `git tag vX.Y.Z` (once git is working again) so the source for this exact build is easy to find later

## 7. Clean up
- [ ] `rm -rf electron/dist` once the DMGs are safely copied out, so a stale build never gets shipped by accident next time

---

## Later (once you're ready — not needed yet)
- **Public distribution**: push a GitHub Release and upload the DMGs as release assets, so there's a shareable download link instead of manual handoff.
- **Auto-update**: wire up `electron-updater` against that GitHub Releases feed (also requires the `zip` target alongside `dmg`, and a `publish` block in `electron-builder.yml`) so installed copies update themselves.
- **CI**: a GitHub Actions workflow that does steps 4–5 automatically on tag push, using `APPLE_ID`/`APPLE_APP_SPECIFIC_PASSWORD`/`APPLE_TEAM_ID`/a base64'd `.p12` as repo secrets instead of your local keychain — a Developer-ID-based workflow would need to be written for this Electron app (existing Xcode/"Apple Development"-cert-based examples aren't directly reusable).
