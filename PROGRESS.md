# Progress

## Completed
- **1.1 Foundation** (2026-12-03): shell, hash routing, themes, PWA, subpath build, CI/CD workflow, unit and browser tests.
- **Hosting** (2026-12-03): https://github.com/GoldLakeRobotics/golden-workshop, live at https://goldlakerobotics.github.io/golden-workshop/. Pushing `main` deploys.

## Next
- **1.2**: units and money domain code, Dexie database and migration framework, robot management. `/` becomes the Robots list, replacing the Home page.

## Decisions
- CI installs Chromium without `--with-deps` (apt stalled the first run); add it back only if a library is missing.
- TypeScript is held at 6.0: typescript-eslint does not yet support 7.
- shadcn/ui is added with the first component that needs it (likely dialogs and forms in 1.2), reusing the colour tokens in `src/styles/index.css`.
- Theme preference is in localStorage (read before first paint); project data goes in IndexedDB.
- Subpath is set only in `vite.config.ts` (`BASE_PATH`).

## Outstanding
- Not checked: real device install (Android, iOS), Firefox, Safari.
- Logo and icons are provisional.
- `npm audit`: 4 moderate advisories in build-only tooling (`workbox-build` → `glob`/`minimatch`); the offered fix is a downgrade.
- Update flow must save pending edits before reloading once there are edits (1.2).
- Spec open items O3–O7 (section 19).
