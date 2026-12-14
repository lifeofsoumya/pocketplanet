# PocketPlanet

A notch companion for macOS, built with Rust and [Tauri](https://tauri.app). PocketPlanet turns the notch area at the top of your screen into a small panel with tabs for the stuff you check most often.

<p align="center">
  <img src="assets/demo-pocketplanet.gif" alt="PocketPlanet demo">
</p>

## Features

- **Music** - shows what's currently playing system-wide (Spotify, Apple Music, or anything using the Web MediaSession API) with playback controls and a live audio visualizer.
- **Notes** - a quick scratchpad you can open without switching apps.
- **Shelf** - drag files onto the notch to hold them for a bit, then drag them back out wherever you need them.
- **App Launcher** - pin your most used apps for one click launching.
- **Timer** - drag a dial to pick the minutes; the countdown stays in the closed notch and a card with a chime drops down when it's done.
- **Mirror** - a quick camera preview so you can check yourself before a call.
- **Volume & brightness** - the media keys show their level in the notch instead of the Mac's own popup (needs Accessibility).
- **Live activities** - charging and low battery, AirPods/headphones/mice/keyboards connecting (with battery levels), and wired headphones, shown briefly in the closed notch.
- **Calendar** - a tab with what's next, the upcoming meeting counting down in the closed notch, and a reminder with a Join button for Zoom, Meet, Teams, Webex and Slack links.
- **Settings** - configure the app from its own window.

The panel stays collapsed to a small pill near the notch until you hover or click it, then expands with a shape that curves to match the notch.

## Prerequisites

- macOS
- macOS 13 (Ventura) or later
- [Node.js](https://nodejs.org/) 18+
- [Rust](https://rustup.rs/) (stable) and the Xcode command line tools
- A local checkout of `mediaremote-adapter` sitting next to this repo (so `../mediaremote-adapter` relative to this project's root). The media service shells out to it for Now Playing data. It's not bundled into this repo yet, see [src-tauri/tauri.conf.json](src-tauri/tauri.conf.json) for where it's expected.

## Getting started

```sh
npm install
npm run dev
```

That compiles the Rust side and starts the app with hot reload for the UI. The first build takes a few minutes; later ones are incremental.

## Other scripts

- `npm run typecheck` - type check the UI
- `npm run build` - production build of the `.app` and `.dmg` (in `src-tauri/target/release/bundle`)
- `npm run install:mac` - build for this Mac and install to `/Applications/PocketPlanet.app`, then launch it (`-- --no-open` to skip launching)
- `npm run release:mac` - signed, notarized universal `.dmg` (full process in [RELEASING.md](RELEASING.md))
- `npm run clear` - kill any running dev or packaged instances

## Project structure

- `src-tauri/src/lib.rs` - notch state, hover tracking, tray, shortcut, and the commands the UI calls
- `src-tauri/src/macos.rs` - AppKit glue: the non-activating notch panel, mouse monitors, file icons, drag-out, login item
- `src-tauri/src/media.rs` - Now Playing via the `mediaremote-adapter` Perl helper
- `src-tauri/src/store.rs` - settings, notes, pinned apps, and the shelf
- `src/renderer` - the React UI rendered inside the notch panel (`src/api.ts` is the bridge to Rust)
- `src/shared` - types and layout constants shared with the UI

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Apache License 2.0, see [LICENSE](LICENSE).
