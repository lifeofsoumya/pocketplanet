# Contributing to PocketPlanet

Thanks for checking out PocketPlanet. It's a small project that's still moving fast, but issues and PRs are welcome.

## Development setup

1. Fork and clone the repo.
2. Check out `mediaremote-adapter` as a sibling directory (see the Prerequisites section in the [README](README.md)). The Music tab needs it, though the rest of the app runs fine without it.
3. Install dependencies and start the dev build:

   ```sh
   npm install
   npm run dev
   ```

## Before opening a PR

- Run `npm run typecheck` and make sure it passes.
- Run `npm run build` and make sure it passes.
- Actually click through the tab you changed with `npm run dev`. Test coverage is thin right now, so this is the main way bugs get caught.
- Keep PRs focused. A few small ones are easier to review than one giant one.

## Commit messages

Loosely following [Conventional Commits](https://www.conventionalcommits.org/): `feat:`, `fix:`, `chore:`, `docs:`, `refactor:`. For example, `feat: add repeat toggle to music view`.

## Reporting bugs

Open an issue with steps to reproduce, what you expected, and what actually happened. Your macOS version and whether you're running from source or a packaged build both help.

## Code style

- TypeScript everywhere, strict mode.
- Comments should explain why something is done a certain way, not just describe what the code does.
- Don't add abstractions or flexibility you don't need yet. Keep changes scoped to the feature or fix at hand.
