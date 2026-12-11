# Milestone 1.9 plan: BOM with weight and cost totals

Draft for approval, 2026-12-11. The specification (3.9) already describes it: sections 5, 6, 7, 8, 15 and 21. Nothing is built.

**Goal:** open a robot in your account, type its parts in a tree, and see at once what it weighs and costs against its limit and budget.

## Dependencies, simplified

| Before | Now |
|---|---|
| 1.9 library → 1.10 BOM ("add from library") → 1.11 weight, cost, purchases | **1.9 BOM with totals → 1.10 Weight & Cost tab → calculators.** The library (1.11) comes later and plugs in |
| Cost needed purchase records and allocations | One `paid` amount per line; purchases wait for inventory |
| Overview needed line status | Status waits for purchasing |
| Calculators needed library links | Calculators take typed values |

A line holds all its own values (name, part number, manufacturer, mass, price, links, attributes). A future library link is a copy of those values plus a reference. The reference field exists in the record from the start, stays empty, and nothing requires it.

## Decisions to confirm

1. **The BOM lives in My workshop (your account) only.** This device is unchanged. This is what the roadmap already said; a device version would double the work.
2. **Cost is a price and an amount paid per line.** Totals: estimated, spent, and **expected total** (paid where known, otherwise estimated), checked against the budget. Pack prices work (100 screws at $5 = $0.05 each). Purchase records come with inventory.
3. **Lines move by buttons and keyboard, not drag and drop.** Undo is included.
4. **No new dependency:** a plain table.

## What you get

- BOM tab on each cloud robot: nested assemblies (10 levels), COTS and custom parts, inline editing, quantities and spares, estimated and measured mass, price and paid, manufacturer, supplier, product and CAD links, material, method, category, optional parts, custom attributes, notes.
- Only a name is required. Type a name in the add row and press Enter; the next row is ready.
- Duplicate or delete a line or whole assembly; Undo the last 30 changes in the session. Deleting an assembly with contents asks first.
- Masses accept a unit as typed ("12 oz"); displayed in your chosen units.
- Footer and Overview: estimated and best weight against the limit, remaining allowance, expected cost against budget, and how many lines are missing a mass or price. Totals are per currency.
- Phone: condensed rows and an edit sheet.
- BOM lines are included in cloud backups, in "Add from a backup file" and in "Duplicate" for cloud robots.

Not in 1.9: reserves, measured robot weight, breakdowns and exchange rates (1.10); status, alternatives, purchases, CSV, `.grobot`, revisions, library, calculators.

```
BOM    [ Add line…  (Enter) ]   ☐ Count optional lines
  Name                    Qty  Spare  Mass ea  Measured  Cost ea  Paid   Line mass  Line cost
▾ Drivetrain               1    0       —        —        —       —      1.84 kg    $212.00
    Gearbox                2    1     410 g    395 g    $60.00   $120    0.79 kg    $120.00
    Wheel                  4    2      90 g      —      $12.00     —     0.36 kg     $48.00
▸ Weapon
  + Add line
──────────────────────────────────────────────────────────────────────────────
Weight 4.21 kg of 5.00 kg · 0.79 kg left · 3 lines without mass
Cost   $312.40 of $400.00 budget · 2 lines without price
```

(Illustration only.)

## How it is built

**Database** (`0005_bom.sql`): table `bom_items` with the section 5 fields, `position` for order, and a composite key tying every line to its robot and workspace. Row-level security as for robots (members read; owners and editors write; delete allowed). Triggers: version and sequence stamp, 2,000 lines per robot, depth 10, parent in the same robot, no cycles, no changes while the robot is in Trash. Deleting a line deletes its sub-lines; deleting a robot deletes its lines. Limits repeat the browser's rules.

**API** (`functions/api/bom.ts`): `GET` a robot's lines; `POST` a batch of up to 500 (client ids, repeat-safe, parents first); `PATCH` one line with its version, or a batch of up to 100 in one transaction; `DELETE` a line and its sub-lines; a paged workspace-wide `GET` for backups. Strict bodies, version conflicts as for robots, the same origin, token and rate rules.

**Domain** (`src/domain/bom.ts`, pure): line schema shared by browser and server, and the roll-up of sections 6 to 8 (installed and spare quantities, optional lines, assembly override, per-line and total mass and cost, missing counts). Tested against hand-worked fixtures.

**Store** (`src/cloud/bom.ts`): loads a robot's lines when it opens; edits show at once and are saved per line with its version, in order; a failed or conflicting line stays marked with your input until retried; undo stack in memory; nothing written to the device. Reuses the connection and sign-in handling of the robot store.

**Screens** (`src/features/bom/`): BOM tab, add row, row menu (sub-line, duplicate, move, delete), details panel for the less common fields, footer, phone sheet; Overview headlines. Keyboard: Enter commits, Tab moves, Alt+Shift+arrows move or indent a line, Ctrl+Z undoes.

**Backups and copies:** file format version 2 adds the lines (older files still open); the cloud backup includes them; adding a backup file adds the lines of the robots it adds; restoring on This device says how many lines it cannot hold.

## Tests and security

- **Database:** outsider, viewer, pending and blocked users; cycle, depth and quota limits; Trash; cascade on robot and account deletion.
- **API:** strict bodies, repeat-safe batches, conflicts, other workspaces answer "not found".
- **Domain:** fixtures for B3 to B6, B12, B13, B16 (nesting, spares, optional lines, override, two currencies, missing values, packs).
- **Browser:** build a BOM by keyboard, check totals, duplicate, delete and undo, a failed save keeps input, disconnected, phone width, accessibility in both themes, backup round trip.
- Text shown as text; links `http(s)` only and opened without referrer; no secrets in the repository; registration stays closed (probed after each deploy).

## Order of work

1. Migration, database tests. 2. Domain and fixtures. 3. API and tests. 4. Store and screens, Overview. 5. Backups, copies, duplicate. 6. Browser tests, deploy to development, live and real-browser checks. 7. Production deploy, documentation, `npm run check`, commit, push, verify the live site.

**Done when:** all of the above pass, a 500-line BOM edits within 200 ms (B11), and I have used it in a real browser against the deployed API.
