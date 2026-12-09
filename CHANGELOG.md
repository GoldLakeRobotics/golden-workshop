# Changelog

## Unreleased

- Added the Neon backend plan, a throwaway proof of concept (`docs/POC-1.4.md`) and hosting setup steps (`docs/HOSTING-SETUP.md`).
- The page no longer contains an inline script (needed for a strict security policy); the theme still applies before first paint.
- The app now lives at https://workshop.goldlakerobotics.com, deployed automatically after the tests pass. The old GitHub Pages address has been switched off; use Restore on the new address to bring in a backup file.
- Groundwork for accounts and sync: database schema with access rules, limits, an API skeleton and a check that the built site contains no secrets.
- Accounts (private beta, new accounts are approved by hand): create an account with an emailed code, sign in and out, reset a forgotten password, set your name, and delete your account with your password. The sidebar shows whether you are using this device only, connected, offline, waiting for approval or signed out. Nothing is uploaded: your robots stay in this browser, and the app still works fully without an account.

## 0.3.0 (2026-12-05)

- Download your whole workspace as a backup file and restore it here or on another device.
- Restoring shows what the file contains and keeps a safety copy of what it replaces.
- Backup reminder, last backup date and browser storage status.
- Optional cover image for each robot.

## 0.2.0 (2026-12-03)

- Create, edit, duplicate, archive and delete robots, with Trash and restore.
- Weight classes and custom limits, budgets, status, CAD link and notes.
- Choose units for robot weight, part weight and dimensions, and a default currency.
- Data is saved in your browser. Backup is not available yet.

## 0.1.0 (2026-12-03)

- App shell with desktop sidebar and mobile menu.
- Light, dark and system themes.
- Installable, works offline after the first visit, and asks before updating.
