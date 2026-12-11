# Progress

## Completed
- **1.1 Foundation** (2026-12-03): shell, hash routing, themes, PWA, subpath build, CI/CD, tests.
- **Hosting** (2026-12-03): https://github.com/GoldLakeRobotics/golden-workshop, live at https://goldlakerobotics.github.io/golden-workshop/. Pushing `main` deploys.
- **1.2 Robots** (2026-12-03): mass and length units, money, Dexie database (schema 1) with migrations, robot management, weight classes, Overview and Notes.
- **1.3 Backup** (2026-12-05): database schema 2, `.gworkshop` export and restore, safety copies, backup reminder, storage status, cover images.
- **1.4 Neon proof of concept** (2026-12-05): spec 3.1; throwaway code in `poc/`; development project only. App unchanged.
- **1.5 Database foundation** (2026-12-09): migrations, schema, restricted role, RLS, quotas, rate limits, API skeleton on the development branch; GitHub Pages retired. Spec 3.4 section 29.
- **1.6 Accounts** (2026-12-09, approved): sign-in forwarder, registration gate, approval, account page and status, per-account device data, deletion with the queue and its scheduled job; production verified (2026-12-09): `api.goldlakerobotics.com` live, owner account registered and approved, password reset, session persistence, and a real account deletion through the queue; registration closed. Spec 3.5 section 30.
- **1.4b Hosting and sign-in gate** (2026-12-09): `workshop.goldlakerobotics.com` on Cloudflare (static, deployed by Actions); sign-in, emails, isolation, headers, offline and data move verified on the real domain. Real iPhone/Safari deferred. Record: [docs/HOSTING-SETUP.md](docs/HOSTING-SETUP.md).
- **1.7 Cloud workspace and robots** (2026-12-09): robots and settings saved in Neon with automatic saving, version checks, save and connection indicators, workspace switcher, copy from device / backup file, cloud backup download, sign-in-again dialog; migration 0003 on dev and production. Spec 3.7 section 31.
- **1.8 Cover images** (2026-12-09, approved): private Neon Object Storage bucket on dev and production, migration 0004, upload / replace / remove with preview, WebP up to 500 KB and 1600 px, 50 MB per workspace, no orphaned files, pictures in cloud backups and copies. Spec 3.8 section 32.
- **1.9 BOM with weight and cost totals** (2026-12-11): migration 0005 (`bom_items`, depth, cycle, 2,000-line and Trash rules), BOM API, `src/domain/bom.ts` roll-up rules, `src/cloud/bom.ts` store with save protections and undo, BOM tab (in-place editing, details dialog, toolbar, keyboard, phone), weight/limit and cost/budget totals on the BOM tab and Overview, backup format version 2 with BOM lines, robot duplicate, add-from-file and permanent deletion. Spec 3.10 section 33. Dev and production migrated and deployed; production registration closed.

## Next
- **1.10 Weight & Cost tab** (advanced weight and cost breakdowns, reserves, measured robot weight; not started, awaiting approval), then the calculators: drivetrain, rotary mechanism and lifter, battery and electrical, material weight, manufacturing cost. Reprioritised 2026-12-11 (spec 3.9, O19).
- **Deferred, to revisit after the calculators:** component library (milestone 1.11; plan kept in [docs/PLAN-1.9.md](docs/PLAN-1.9.md)), purchasing and inventory, advanced revision management.
- **Owner:** delete the Cloudflare Worker `golden-workshop-test` and the `test-api` DNS record (open since 1.5). Production registration is closed; to let a beta tester in, follow docs/HOSTING-SETUP.md.
- Before public launch: real iPhone/Safari test; email sender (O13); renew the Cloudflare token before 2027-12-06.

## Decisions
- Schema changes: append to `MIGRATIONS` in `src/data/db.ts`, add a fixture (`tests/fixtures-v*.ts`); never edit released ones. A safety copy is taken inside every upgrade.
- A new table or field must also be added to the backup schema (`src/domain/backup.ts`, bump `BACKUP_VERSION` and convert older files), to export/restore (`src/data/backup.ts`), and to safety copies, including converting old copies in `snapshotToBackup`.
- Images are immutable, referenced by ID, shared by duplicates, and removed only when no robot or safety copy refers to them.
- Editors with delayed saves register in `src/data/pendingSaves.ts` so updates, backups and restores do not lose input.
- Confirmations use the app's `Dialog` component; no shadcn/ui so far.
- Units and quantity types are added to `src/domain/units.ts` as features need them.
- TypeScript is held at 6.0: typescript-eslint does not yet support 7.
- Theme preference is in localStorage (read before first paint) and included in backups; everything else is in IndexedDB.
- Subpath is set only in `vite.config.ts` (`BASE_PATH`).
- CI installs Chromium without `--with-deps` (apt stalled the first run); add it back only if a library is missing.

## Outstanding
- BOM: lines are in cloud backups only (not in This device safety copies); a robot's lines are loaded when its page opens and refreshed when the tab is shown again, not live. If adding a backup file fails part way through the lines, the robots must be deleted and the file added again. The 500-line speed check runs against a pretend service; no real iPhone/Safari test yet.
- Cloud workspace: the server checks a picture's header, size and dimensions but does not decode it. The workspace is read-only when disconnected (by design); only the personal workspace is shown, and shared workspaces have no screens.
- Real Safari/iPhone check of the cloud save flow and of the Safari WebP encoder is still outstanding (the encoder is tested in Chromium with WebP encoding turned off).
- Backups are manual and unencrypted; the app cannot confirm a download was kept.
- Restore replaces everything on This device; for the cloud workspace a backup file can only be added.
- Part weight and dimension unit preferences have no screen that uses them until parts exist.
- Manual exchange rates: conversion logic only, no screen (later milestone).
- The deletion job's real success path is verified on production (disposable account); its failure and retry path is tested only against a pretend Neon API.
- Development sign-in does not require email verification; production does. Only the owner's account exists on production.
- Changing password and email from inside the app is not built yet (forgot-password covers it).
- Own weight classes can be added and removed, not renamed.
- Not checked: real device install (Android, iOS), Firefox, Safari (including its JPEG fallback for cover images).
- Logo and icons are provisional.
- `npm audit`: 4 moderate advisories in build-only tooling (`workbox-build` → `glob`/`minimatch`); the offered fix is a downgrade.
- Spec open items O3–O7 (section 19).
