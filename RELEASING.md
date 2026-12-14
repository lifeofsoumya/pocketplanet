# Releasing a new PocketPlanet version

Manual, local release process (no CI/auto-update yet — see the "Later" section at the bottom for what to add once that changes).

## Fast path

Steps 3–5 below (clean, typecheck, build, sign, notarize, verify) are wrapped in one command:

```sh
npm run release:mac
```

It fails loudly and stops at the first problem (missing cert, missing/incomplete `.env`, failed typecheck, failed codesign/spctl verification) rather than producing a build you might accidentally ship broken. Still do steps 1, 2, 6, and 7 by hand — version bump, manual functional pass, and shipping/cleanup aren't things a script should decide for you.

## 1. Before you start
- [ ] All changes committed (or at least intentionally left uncommitted — know what's going into this build)
- [ ] `npm run typecheck` passes
- [ ] `npm run build` passes
- [ ] Manually exercised the app via `npm run dev` — tray menu, Hide Notch toggle, Now Playing detection, Mirror/camera permission, Shelf drag-and-drop all still work
- [ ] Killed any running dev/packaged instances first (`npm run clear`)

## 2. Bump the version
- [ ] Update `"version"` in `src-tauri/tauri.conf.json` (semver — this becomes the DMG filename and the in-app version), and keep `package.json` and `src-tauri/Cargo.toml` in step
- [ ] If you keep a changelog, add an entry

## 3. Confirm signing prerequisites are still in place
- [ ] `security find-identity -v -p codesigning | grep "Developer ID Application"` shows your cert (not expired)
- [ ] .env still has valid `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` (app-specific passwords can be revoked — regenerate at appleid.apple.com if notarization suddenly fails auth)
- [ ] .env is still gitignored — never let it get committed

## 4. Build, sign, notarize
```sh
npm run release:mac
```
The script maps `.env` onto the variables Tauri reads (`APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID`) and builds one universal (arm64 + x86_64) app.
- [ ] This takes several minutes (two Rust targets, then notarization) — let it run, don't kill it early

## 5. Verify the output before sharing it
```sh
APP=src-tauri/target/universal-apple-darwin/release/bundle/macos/PocketPlanet.app
codesign --verify --deep --strict --verbose=2 "$APP"
spctl -a -vvv -t install "$APP"   # expect: accepted, source=Notarized Developer ID
```
- [ ] Both pass
- [ ] Double-click the DMG yourself, drag to Applications (or just open in place), launch it, confirm:
  - [ ] Tray icon renders correctly (not a black square — see the icon.icns/tray icon notes if it ever regresses)
  - [ ] Hide Notch toggle works both ways
  - [ ] Now Playing / media detection works (proves the vendored `MediaRemoteAdapter.framework` survived re-signing)
  - [ ] Mirror feature prompts for camera permission correctly

## 6. Ship it
- [ ] Keep track of `src-tauri/target/universal-apple-darwin/release/bundle/dmg/PocketPlanet_<version>_universal.dmg`
- [ ] Hand it to whoever needs them (no public release channel yet — see below)
- [ ] `git tag vX.Y.Z` (once git is working again) so the source for this exact build is easy to find later

## 7. Clean up
- [ ] `rm -rf src-tauri/target/universal-apple-darwin/release/bundle` once the DMG is safely copied out, so a stale build never gets shipped by accident next time

---

## Later (once you're ready — not needed yet)
- **Public distribution**: push a GitHub Release and upload the DMG as a release asset, so there's a shareable download link instead of manual handoff.
- **Auto-update**: add `tauri-plugin-updater` against that GitHub Releases feed so installed copies update themselves.
- **CI**: a GitHub Actions workflow that does steps 4–5 automatically on tag push, using `APPLE_ID`/`APPLE_APP_SPECIFIC_PASSWORD`/`APPLE_TEAM_ID`/a base64'd `.p12` as repo secrets instead of your local keychain — `tauri-apps/tauri-action` covers most of this.
