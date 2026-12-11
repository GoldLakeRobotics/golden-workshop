# Changelog

## Unreleased

- Bill of materials in your account (milestone 1.9): a BOM tab on each cloud robot with a compact table you edit in place. Add a part by typing its name and pressing Enter; nest parts in assemblies up to 10 levels; set quantity, spares, estimated and measured weight (a unit can be typed, such as 12 oz), price (also per pack) and amount paid; open a part's details for manufacturer, supplier, links, material, method, specifications and notes. Move, indent, duplicate and delete lines by buttons or keyboard, and undo the last 30 changes. Weight and cost are added up for assemblies and the robot: measured weights win over estimates, spares count toward cost but not weight, optional parts count only when included, and unknown values are never treated as zero. The robot's weight against its limit and its cost against its budget are shown on the BOM tab and the Overview. BOM lines are part of cloud backups (backup format version 2; older files still open), are copied when you duplicate a robot or add a backup file, and are removed with the robot.
- Cover images in your account: add, replace or remove one picture per robot, with a preview before saving. Pictures are shrunk to WebP (at most 500 KB and 1600 × 1600), are private to your workspace, and come with cloud backups, copies from this device and duplicates. 50 MB of pictures per workspace. On This device, new covers are also saved as WebP.
- Cloud workspace (approved accounts): your robots and notes are saved in your account as you work and are available on any device you sign in on. A switcher in the sidebar chooses between My workshop and This device, which works exactly as before. The top of the page shows Saving…, Saved, Save failed, Disconnected or Sign in again. Nothing you typed is lost if a save fails, the connection drops or your session ends; if the same robot was changed on another device you choose between using the latest or saving yours over it. Copy robots from this device, or add them from a backup file, whenever you like; nothing is copied automatically.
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
