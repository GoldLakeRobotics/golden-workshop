# Progress

## Completed
- **1.1 Foundation** (2026-12-03): shell, hash routing, themes, PWA, subpath build, CI/CD, tests.
- **Hosting** (2026-12-03): https://github.com/GoldLakeRobotics/golden-workshop, live at https://goldlakerobotics.github.io/golden-workshop/. Pushing `main` deploys.
- **1.2 Robots** (2026-12-03): mass and length units, money, Dexie database (schema 1) with migrations, robot management, weight classes, Overview and Notes.

## Next
- **1.3** (needs approval): workspace backup and restore, safety snapshots (including before migrations), cover images, backup reminder. The backup must include the theme, which lives in localStorage.

## Decisions
- Schema changes: append to `MIGRATIONS` in `src/data/db.ts`, add a fixture like `tests/fixtures-v1.ts`; never edit released ones.
- Editors with delayed saves register in `src/data/pendingSaves.ts` so updates do not lose input.
- Native `<dialog>` and form controls; no shadcn/ui so far.
- Units and quantity types are added to `src/domain/units.ts` as features need them.
- TypeScript is held at 6.0: typescript-eslint does not yet support 7.
- Theme preference is in localStorage (read before first paint); project data is in IndexedDB.
- Subpath is set only in `vite.config.ts` (`BASE_PATH`).
- CI installs Chromium without `--with-deps` (apt stalled the first run); add it back only if a library is missing.

## Outstanding
- No backup until 1.3.
- Part weight and dimension unit preferences have no screen that uses them until parts exist.
- Manual exchange rates: conversion logic only, no screen (1.6).
- Own weight classes can be added and removed, not renamed.
- Not checked: real device install (Android, iOS), Firefox, Safari.
- Logo and icons are provisional.
- `npm audit`: 4 moderate advisories in build-only tooling (`workbox-build` → `glob`/`minimatch`); the offered fix is a downgrade.
- Spec open items O3–O7 (section 19).
