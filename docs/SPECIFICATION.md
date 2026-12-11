# Golden Workshop: Specification

Version 3.10, 2026-12-11. Milestones 1.5 (database foundation), 1.6 (accounts, section 30), 1.7 (cloud workspace, section 31), 1.8 (cover images, section 32) and 1.9 (BOM, section 33) done. **Simplified by the owner on 2026-12-09: signed-in users work cloud-first, with Neon as the only copy of their projects; no offline editing or synchronization of cloud projects (decision O18, sections 2, 23, 24 and the roadmap).** **Reprioritised by the owner on 2026-12-11 (decision O19): the BOM with weight and cost totals comes first, then the calculators; the component library, purchasing, inventory and advanced revision management are deferred (sections 5, 6, 8, 9, 15, 21).** The GitHub Pages site is retired; `https://workshop.goldlakerobotics.com` is the permanent address.

Contents: 1 Product · 2 Architecture · 3 Interface · 4 Data rules · 5 Data model · 6 BOM · 7 Weight · 8 Cost · 9 Library · 10 Calculators · 11 Robot projects · 12 Inventory · 13 Files and import · 14 Durability, offline, privacy · 15 Roadmap · 16 Acceptance criteria and testing · 17 Resolved conflicts · 18 Licensing · 19 Decisions · 20 Cloud platform · 21 Cloud data model · 22 Accounts and authorization · 23 Cloud workspaces: saving and connection · 24 Copying device projects to the cloud · 25 Object storage · 26 Security and testing · 27 Cost and usage limits · 28 Neon setup · 29 Database foundation as built · 30 Accounts as built · 31 Cloud workspace as built · 32 Cover images as built · 33 BOM as built

---

## 1. Product

Golden Workshop is a free, open-source combat robot engineering and management app developed under Gold Lake Robotics. It connects robot designs, BOMs, component specifications, weight budgets, costs and engineering calculations. It is comprehensive in function and simple in daily use, for beginners and experienced builders.

It **replaces Golden Calculator**, reusing calculation logic and tests where they hold up, not its interface or architecture.

**Always true:** free and open source; the frontend is static files on Cloudflare; the app is fully usable without an account, with data on the device; an account adds a cloud workspace you can open on any device and, later, sharing; projects are private by default; the device workspace keeps working offline, while cloud workspaces need a connection; `.gworkshop` export is always available; no telemetry; no secret ever reaches the browser. The only backend provider is Neon (section 20).


**Priority order:** 1. data safety, 2. BOM, weight and cost, 3. calculators, 4. inventory and purchasing, 5. everything else.

**Not planned:** live co-editing (shared workspaces are saved to Neon, not streamed; no cursors or keystrokes), CAD integration (links only), live prices, stock or exchange rates, CAD file attachments, localisation, payments.


**Deferred by the owner (2026-12-09), not planned for the first release:** offline editing of cloud projects, background or two-way synchronization, persistent offline queues, conflict-resolution screens, offline caching of the component library, real-time collaborative editing. The device workspace keeps its existing offline behaviour; no further offline work is done.

**Later, with no placeholder UI or tables now:** detailed revision comparison, competitions, maintenance logs, fight records, repair history, event packing lists, spare planning, build checklists, design notebooks. Versioned migrations are the extension mechanism.

## 2. Architecture

| Area | Choice |
|---|---|
| UI | React, TypeScript, Vite, Tailwind, Lucide. Native elements first; shadcn/ui only where they fall short |
| Routing | React Router with hash routing (`/#/robots/:id`) so refresh and deep links work on static hosting |
| Device data | IndexedDB through Dexie for the **device workspace** (no account). Works offline; never uploaded unless the user copies it |
| Cloud data | Neon Lakebase Postgres. **The only copy** of a signed-in user's cloud workspace, and the official library. Held in memory by the app while open, never stored on the device |
| Accounts | Neon Managed Better Auth |
| Database access | **Only through our Neon Functions.** The browser never reaches the database or the Data API; row-level security applies behind the function (20.3) |
| Server code | One Neon Function `api`: sign-in forwarding, data, images, administration, account deletion |
| Files | Neon Object Storage, one private bucket: cover images from 1.8, attachments later (section 25) |
| Validation | Zod at every boundary: import, server responses, library data, migration output. Database constraints repeat the essential rules |
| Tables, CSV, charts | The BOM is a plain table. TanStack Table when a table needs sorting or filtering (the library), Papa Parse for CSV (1.12), Recharts when first needed, loaded lazily |
| App shell | Vite PWA: the app loads offline and the device workspace works; prompt-to-update, never a silent reload. Cloud workspaces need a connection |
| Tests | Vitest, Playwright, database policy tests |
| State | Dexie live queries (device workspace), a small cloud store of fetched records with save status (cloud workspace), component state; no global state library |

```
Browser (static app from Cloudflare)
  UI ── workspace store ─┬─ This device: Dexie (no account, offline)
                         └─ Cloud: HTTPS + session cookie
                           │
   ┌───────────────────────┼─────────────────────────┐  Neon project, one region
   │  Function ── Auth (sessions)                    │
   │     ├────── Postgres (restricted role, RLS)     │
   │     └────── Object Storage                      │
   └─────────────────────────────────────────────────┘
```

**Layers**
- `domain/`: pure functions (units, roll-ups, cost, calculators). Imports neither React, Dexie nor Neon.
- `data/`: Dexie schema, migrations, device repositories, import/export.
- `cloud/`: API client, authentication, the cloud workspace store (fetch, save, status), uploads. The only code that talks to Neon.
- **One workspace store interface** (list, get, create, change with version, delete, settings) with two implementations, device and cloud, so screens do not care where a workspace lives. There is no other abstraction layer.
- `features/`, `pages/`: screens.
- `db/` (repository root): SQL migrations, policies, library seed files.
- `functions/` (repository root): the Neon Function.
- `poc/`: throwaway code from milestone 1.4; not part of the app or its build.

**Hosting**
- Source, tests and deployment stay on GitHub (`golden-workshop`, Gold Lake Robotics). **Decided and running:** the frontend is on Cloudflare, as **static files only** (a Worker with assets and no script; no Pages Functions, Workers code or bindings), deployed by GitHub Actions with `wrangler deploy`, so failing tests block it. It lives at `https://workshop.goldlakerobotics.com`. The root domain is reserved for a future Gold Lake Robotics website. The GitHub Pages site and its moving notice were retired on 2026-12-09 (the owner was its only user). The app is served from the root path, so there is no base-path setting.
- Sites on one registrable domain must not share a session: the app has its own subdomain, with the API on a sibling subdomain (O9, O16).
- Moving to another address leaves device-only data at the old one. Any later move happens before accounts launch, with an export prompt and the backup steps of section 14.

**CI/CD (GitHub Actions).** Pull requests: type-check, lint, unit tests, validation, build, Playwright; secret scan of the build; database, policy and API tests on a Postgres 18 service container (no secrets, so forks can run them). `main`: the same, then the Cloudflare deploy in the `cloudflare-production` environment. Until 1.6 the owner applies production migrations and deploys the function from their computer (`db/migrate.ts`, `functions/deploy.ts`); automating them needs a Neon key in GitHub and is decided then. Any failure stops the later steps. Migrations are backward compatible with the previous app version, because cached apps keep running.


## 3. Interface

**Style:** plain, professional, engineering-focused. Muted gold accent; light and dark themes (follow system by default); compact editable tables; consistent spacing; clear type with tabular numbers; minimal animation. No decorative cards or oversized headings.

**Behaviour**
- Common fields visible; advanced ones in expandable sections.
- Sensible defaults, always visible and editable.
- Missing or invalid information is flagged next to the value, with text or an icon, not colour alone.
- Desktop: sidebar and full tables. Mobile: drawer, condensed BOM rows with an edit sheet.
- WCAG AA contrast and full keyboard use of tables and forms. Gold is mainly for fills, borders and focus; gold text needs a darker shade on light backgrounds.

**Pages**

| Route | Page | Contents | Phase |
|---|---|---|---|
| `/` | Robots (home) | List with weight status, create, duplicate, archive, import, Trash, backup reminder | 1 |
| `/robots/:id` | Workspace | Tabs: Overview, BOM, Weight & Cost, Calculations (2), Notes, Revisions (see 11) | 1 |
| `/parts`, `/parts/:id` | Parts | One library, official and own, search, filters, detail, "used in" | Deferred (milestone 1.11) |
| `/calculators/...` | Calculators | Drivetrain, Mechanism, Battery, Material weight, Manufacturing cost | 2 |
| `/inventory` | Inventory | Stock and shopping lists | 3 |
| `/account` | Account | Register, sign in and out, connection status, copy device projects to the cloud, delete account | 1 |
| `/settings` | Settings | Units, currency, theme, presets, storage, backup/restore, privacy, licences, version | 1 |

There is no separate Dashboard: the Robots page does that job. Unfinished pages do not appear in navigation.

## 4. Data rules

1. **Units.** Store SI base values (kg, m, m³, kg/m³, N·m, rad/s, V, A, A·h, s). Users choose a display unit **per quantity type** (robot mass in lb, part mass in g, wheels in in, shafts in mm), and may override it on a field. Changing units never changes stored values.
2. **Missing is `null`, never 0.** Incomplete totals are lower bounds with a count: "1.21 kg + 3 items without weight".
3. **Money** is an integer count of minor units plus an ISO 4217 code; entered amounts and pack prices are stored this way. Derived unit costs (pack price ÷ units) are not stored and are rounded only for display and on final totals.
4. **Currencies** are totalled separately. Users may enter optional manual exchange rates to the base currency; converted totals are labelled with the rate date. Unconverted amounts are never silently dropped. Default currency comes from the browser locale and is editable.
5. **Snapshots.** A BOM line copies the component's name, part number, mass, price and specs. Library changes never alter a robot until the user chooses "Update from library" and reviews a diff. User edits and measurements are kept.
6. **IDs.** Official: permanent readable IDs (`gl:motor/<manufacturer>-<part>`). User records: UUIDs created on the device. Never reused. In the cloud a record is identified by workspace and ID together.
7. **Deletion.** Robots and user components go to Trash. BOM edits and deletions have undo. Permanent deletion needs confirmation.
8. **Derived values** (totals, shortfalls, calculator results) are computed, not stored. Revisions are the exception: they freeze their data.
9. **Per unit or batch total.** Every stored mass or cost is one or the other, and its name says which. *Per-unit* values (`estimatedMassKg`, `measuredMassKg`, unit cost) describe one instance of a line and are multiplied by quantity exactly once, in the roll-up. *Batch totals* (`amountPaid`, `linePaidTotal`, manufacturing batch total, reserves, measured robot weight) are never multiplied. A pack price is converted to a unit cost before any roll-up. Fields never store a unit value already multiplied by quantity.
10. **Incomplete totals.** A total is `{known sum, number of counted lines missing a value, complete?}`. Zero is a known value. Incomplete totals read "at least X (N missing)"; a remainder derived from one reads "at most X". A known sum over a limit or budget is reported as over; an incomplete one is never reported as within. A converted total with an unconverted currency is incomplete. Excluded optional and unselected alternative lines, and children covered by an assembly override, never count as missing.

## 5. Data model

All records have `id`, `createdAt`, `updatedAt`.

| Table | Key fields | Phase |
|---|---|---|
| `robots` | name, description, coverImageId, weightClassId, weightLimitKg, budget, status (concept, design, building, ready, retired), cadUrl, notes, measuredMassKg, measuredOn, reserves[], archivedAt, deletedAt | 1 |
| `bomItems` | see below; indexed by robotId, parentId | 1 (milestone 1.9; cloud workspace only) |
| `components` | user components only; shared shape (section 9), derivedFrom, deletedAt | Deferred (library, 1.11) |
| `purchases` | robotId?, componentRef?, supplier, packsBought, unitsPerPack, amountPaid, shipping, tax, currency, date, notes, allocations[] {bomItemId, units} | Deferred (Phase 3, with inventory) |
| `revisions` | robotId, label, note, schemaVersion, frozen data (see 11) | 1 |
| `images` | resized cover image blob | 1 |
| `settings` | unit preferences, base currency, manual rates, theme, own weight class presets, lastBackupAt | 1 |
| `snapshots` | automatic pre-import, pre-restore and pre-migration copies; keep the last 5 (see 14) | 1 |
| `calculations` | robotId?, type, name, inputs (value or link), calcVersion | 2 |
| `presets` | kind (printer, machine, supplier, material price), name, values | 2 |
| `inventory` | see section 12 | 3 |

This table describes the records. Section 21 gives their cloud form. From milestone 1.9 the BOM (and later revisions and calculations) exists only in the cloud workspace; the device workspace is unchanged. Weight class presets stay bundled. Official components, when the library is built, are held in Neon and fetched when needed (section 9); they are not cached on the device.

**`bomItems` fields (milestone 1.9).** Only `name` is required; every other field is optional.

| Group | Fields |
|---|---|
| Tree | robotId, parentId, position, kind (assembly, cots, custom) |
| Identity | name, partNumber, manufacturer, category (free text, with suggestions), componentRef |
| Quantity | quantity, spareQuantity, optional, included |
| Mass (per unit) | estimatedMassKg, measuredMassKg |
| Cost | price {minor, currency} with unitsPerPack (unit cost = price ÷ units), paid {minor, currency} (a batch total) |
| Sourcing | supplier, productUrl |
| Manufacturing | material, method (text, with suggestions) |
| References | cadUrl, notes, attributes[] {name, type, value, unit} |

Every field a library part would supply (name, part number, manufacturer, mass, price, links, attributes) is stored on the line itself, so a later library link is a copy of values plus `componentRef {source, id}` (rule 4.5). `componentRef` stays empty until the library exists (milestone 1.11) and is in the record now so that the library needs no change of file format. Nothing requires it. **Deferred with the features that need them:** status, alternative groups, `alreadyOwnedQty`, drawing URL, material references and cost breakdowns (the manufacturing calculator).

## 6. Bill of materials (the central feature)

**Editing (1.9):** a hierarchical tree of lines and nested assemblies in the BOM tab of a cloud robot, nested at most 10 levels. Every value is typed by hand and edited in place. A line needs only a name: typing a name in the add row and pressing Enter creates it and leaves the row ready for the next. Sub-lines are added from a line; lines move up, down, in and out by buttons and keyboard; a line or subtree is duplicated (independent copy, new ids) or deleted, and a deletion or edit can be undone (the last 30 changes in this session; deleting a line that has sub-lines asks first). Masses accept a unit as typed ("12 oz"). On a phone, rows are condensed and open an edit sheet. **Saving** follows section 23: each edit is saved when committed with the line's version, requests for one line go in order, a clash offers Use the latest or Save mine over it, unsaved input stays on screen and the row is marked until it is saved, and editing is disabled while disconnected. **Later:** add from the component library and "save to library" (1.11), copying between robots, drag and drop.

**Quantities** for a line *n* with parent *p*:
- Installed `I(n) = quantity(n) × I(p)`; root parent = 1.
- Spares `S(n) = spareQuantity(n) + quantity(n) × S(p)`. A spare assembly therefore includes its children.
- Required = `I + S`.

**Optional** lines have an `included` switch (default off). Excluded lines and their children count toward nothing. A view toggle shows totals "with all optional items".

**Alternatives** (deferred until after the calculators): sibling lines can form an alternative group with exactly one selected. Unselected ones and their children count toward nothing. A compare popover shows the mass and cost difference.

**Status** (deferred with purchasing, Phase 3): one field: `to source`, `to make`, `ordered`, `in progress`, `received / made`, `installed`. Overview progress is the share of installed units at each status. Multi-step process tracking is Phase 3.

**Other rules:** moving a line under its own descendant is rejected. Every line needs only a name. URLs accept `http(s)` only.

**CSV** (milestone 1.12): column mapping and preview before writing; `level` column for hierarchy; explicit units and currency; columns for spares, optional, alternative group, status, URLs, material, method, notes, and `attr:<name>` for custom attributes. Errors are listed by row. Import creates new lines under a chosen parent and never overwrites. Export neutralises cells beginning `= + - @`. CSV is lossy and is not a backup.

## 7. Weight

**Milestones.** 1.9 shows, in the BOM footer and on the Overview: estimated robot weight, current best weight, the limit, the remaining allowance and the lines without a mass. Reserves, the measured robot weight, unaccounted weight and the breakdowns arrive in 1.10; until then budgeted weight equals current best weight.

**Per line:** effective unit mass = measured if present, else estimated, else the snapshot value. Both measured and estimated are kept.

**Assemblies.** Child quantities are per one parent instance. The per-unit mass of an assembly is, in order: its measured mass; else, if it has counted children, Σ child quantity × child per-unit mass; else its own estimate. The robot total is Σ quantity × per-unit mass over top-level lines.

A measured assembly mass **replaces** its descendants: they add nothing to any weight total or distribution, are marked "included in assembly", and the assembly's mass appears under the assembly's own category. The two are never added. The estimate-only roll-up ignores all measurements, using estimates (or the assembly's own estimate only when it has no counted children).

| Figure | Definition |
|---|---|
| Estimated robot weight | Roll-up using estimates only |
| Current best weight | Roll-up using measured values where present |
| Reserves | Named allowances on the robot (hardware, wiring, consumables), each a mass or a percentage of the limit |
| Budgeted weight | Current best + reserves |
| Remaining allowance | Limit − budgeted weight (negative is clearly flagged) |
| Measured robot weight | User's scale reading, with date |
| Measured margin | Limit − measured robot weight |
| Unaccounted weight | Measured robot weight − current best. Only shown when a measurement exists; positive means weight the BOM does not explain, including what reserves were covering |
| Missing | Count and list of counted lines with no mass |

Reserves cover items **not** listed in the BOM; the UI says so to prevent double counting. Spares never add to robot weight. Distribution is shown by assembly and by category, including reserves and unknowns.

**Weight classes:** bundled editable-by-copy presets (starting from Golden Calculator's list, from 150 g to 340 lb), always with "check your event rulebook". Any custom limit is allowed. A robot stores its own limit, so preset changes do not affect it.

## 8. Cost

**Milestone 1.9: no purchase records.** A line has a price and, once bought, the amount paid.

| Figure | Definition |
|---|---|
| Unit cost | price ÷ unitsPerPack (unitsPerPack defaults to 1); unknown if there is no price |
| Estimated cost | Σ unit cost × required units (installed + spare) of counted lines; installed value and spare value are the same sum over installed and over spare units |
| Spent | Σ `paid` of counted lines (a batch total, never multiplied) |
| Expected total | per counted line, the amount paid if known, otherwise the estimate: the best figure for what the robot costs, as current best weight is for mass |
| Budget remaining | budget − expected total |

- **Assembly rule, separately for each figure.** A price or paid amount entered on an assembly replaces everything below it for that figure; otherwise the figure is the sum over its children. For the expected total a node uses its own paid amount, else its own estimate if it has a price, else the sum of its children's expected totals. Replaced lines are marked "included in assembly".
- **Bulk packs:** 100 screws at $5 give a unit cost of $0.05; 4 screws carry $0.20 of installed value; entering $5 as paid records what was spent.
- **Missing values:** a counted line with no price is missing from the estimate; a line with neither price nor paid is missing from the expected total. Totals are incomplete by rule 4.10 and say how many lines are missing. Totals are kept per currency (rule 4.4) and rounded only at the end; manual exchange rates, breakdowns by category and assembly, and the manufacturing share arrive in 1.10.

**Purchasing (deferred to Phase 3, with inventory).** When purchase records are built, actual expenditure is the sum of the purchase records plus `paid` on lines with no allocation, and the figures below apply, replacing the expected total for lines with allocations.

| Figure | Definition |
|---|---|
| Installed value | Σ unit cost × installed units |
| Spare value | Σ unit cost × spare units |
| Manufacturing cost | The part of the two figures above from custom parts (a breakdown, not an addition) |
| Actual expenditure | Σ purchase records for this robot (amount paid + shipping + tax) plus `linePaidTotal` (a batch total, not multiplied) on lines with no allocation |
| Estimated remaining | For outstanding units = max(0, required − acquired): packs = ceil(outstanding ÷ unitsPerPack), × pack price |
| Budget remaining | Budget − (actual expenditure + estimated remaining) |

- **Bulk packs:** unit cost = pack price ÷ units per pack. A robot using 4 screws from a pack of 100 carries 4% in installed value. Buying the pack records the full price in actual expenditure, which is what was spent.
- **Assembly cost** follows the weight rule: a cost entered on an assembly (bought as a unit) replaces its descendants' cost; otherwise it is the sum of its children. Never both.
- **Allocation:** purchased units belong to lines only through `allocations`. The sum of a purchase's allocations cannot exceed packs × units per pack, so a unit is never counted for two lines. This is checked inside the write transaction and on import. Allocations may only target lines of the purchase's robot; deleting a line releases them.
- A line's `acquired` = `alreadyOwnedQty` + units allocated to it.
- For remaining cost, outstanding units are pooled by component within a robot, unallocated purchased units of that component are subtracted once from the pool, then the result is rounded up to packs.
- A purchase with no robot is general workshop spending, counts against no robot and is not allocatable until Phase 3.
- Unknown prices are listed and totals marked incomplete (rule 4.10). Prices show their date.

## 9. Component library

**Deferred by the owner on 2026-12-11; now milestone 1.11 (it was 1.9).** Until then BOM lines and calculators use values typed by hand, and no library tables, routes or pages exist. The design is kept in [PLAN-1.9.md](PLAN-1.9.md). Nothing may depend on it: a BOM line holds all of its own values (section 5) and may later point at a library part.

One library used by BOMs and calculators, with two sources shown together: **official** (held in Neon, publicly readable, writable only by administrators, fetched when needed) and **mine** (private to the workspace, editable, exportable). "Copy and modify" turns an official entry into one of mine.

**Shared fields:** id, schemaVersion, category, manufacturer, name, partNumber, massKg?, price? {amount, currency, unitsPerPack, asOf}, productUrl?, source {url or description, retrievedOn}, revision {number, date, note}, status (active, discontinued), specs, attributes[].

**Categories** (typed specs are all optional):

| Category | Main specs |
|---|---|
| Motor | KV, rated voltage, free speed, stall torque and current, free current, max current, integrated ratio, whether figures are at motor or output, shaft |
| Gearbox | ratio or stages, efficiency, torque and speed limits, shaft |
| ESC | voltage range, continuous and peak current, channels, BEC |
| Battery | chemistry, series, parallel, capacity, C rating, connector |
| Wheel | diameter, width, bore, friction coefficient (user estimate), material |
| Gear / Pulley | teeth, module or pitch, bore, width, profile |
| Belt | profile, pitch, length or teeth, width |
| Bearing | bore, outer diameter, width, type |
| Fastener | thread, length, head, drive, material, grade |
| Receiver | protocol, channels, voltage range |
| Electronics | voltage range, current |
| Raw material | density, form, stock dimensions, price per mass or stock unit |
| Custom part | material, method, free attributes |
| Miscellaneous | free attributes |

Any component may have custom attributes, so nothing is forced into a category. Adding a category must not require a database migration.

**Official entry rules:** a cited source is required; unknown values are omitted, never estimated or invented; user friction estimates are not official data. CI validates schema, unique IDs, units, URLs and source.

**Maintenance:** until an administration screen exists, entries are reviewed seed files in the repository (`db/seed/library/`) that CI validates and applies to Neon. Community submissions and approval are later work and get no tables now.

**Loading:** the official library is fetched from the API when the Parts page or a picker opens, with its version number so the browser can reuse an unchanged copy for the session. There is no offline library cache. If it cannot be fetched the page says so; own components in the cloud workspace are unaffected.

**Seed library:** small and checked. A few motors, ESCs, batteries, wheels, bearings, common fasteners, receivers and common materials (aluminium alloys, steels, titanium, UHMW, polycarbonate, PLA, PETG, TPU, nylon) that the maintainer can verify. Quality over count.

**Library updates** change only official data. Removed entries are marked discontinued, not deleted. Copies of mine and BOM snapshots are untouched.

## 10. Calculators (Phase 2)

### 10.1 Common behaviour

- **Standalone or linked.** Linked calculations belong to a robot.
- **Typed first (O19).** Initially every input is typed by hand; links to robot values, BOM lines and other calculations are added as each calculator needs them, and links to library components come with the library (1.11).
- Each input is either typed or **linked** to: a BOM line, a library component, a robot value (weight, limit) or another calculation (battery voltage and capacity). The source is shown beside the field, with one click to unlink.
- BOM and robot links follow their source, since only the user changes those. A direct library link takes a snapshot.
- If a link's source is deleted, keep the last value and warn.
- **No cycles.** Links between calculations form a directed acyclic graph. A link that would create a cycle is refused, and imports containing one are rejected. A result cannot be applied to a BOM field that feeds that calculation, directly or through another.
- Results are never written back without an explicit "Apply to BOM" showing old and new values.
- Every calculator shows formulas, assumptions and limitations, returns "needs X" for missing input (never NaN or Infinity), and has unit tests.
- Transmission stages (teeth, direct, manual ratio, integrated) are one shared control, with no separate page. An integrated reduction is never applied twice.
- Results are estimates, labelled as such.

### 10.2 Reference values from the JVN fork

The screenshots show inputs and outputs, **not formulas**. The relationships below are inferred: each was checked arithmetically against the screenshot values. They are our documented model and test fixtures, not a claim about the spreadsheet's internals.

Symbols: ω_f free speed, T_s stall torque, I_s stall current, I_0 free current, G total reduction, η efficiency, k speed loss constant, N total motors.

**Drivetrain fixture.** 115 RPM, 109.89 N·m, 80 A, 10 A, G = 10, 2 gearboxes × 1 motor, η = 90%, k = 81%, 30 lb, 100% on driven wheels, 4 in wheel, μ = 1.1, 18 Ah.

| Result | Relationship | Expected |
|---|---|---|
| Free speed | ω_f / G × π × wheel diameter | 0.20 ft/s |
| Adjusted speed | free speed × k | 0.16 ft/s |
| Output stall torque as shown | T_s × G (one motor, no η) | 1098.90 N·m |
| Pushing current per motor | I_0 + (I_s − I_0) × required motor torque / T_s, where required torque = μ × weight force on driven wheels × wheel radius / (N × G × η) | 10.26 A |
| Robot pushing current | per motor × N | 20.53 A |
| Max pushing duration | capacity / robot current | 52 min 37 s |

**Rotary fixture.** Same motor, 1 motor, G = 16, η = 90%, travel 90°, load 150 lb at 34 in.

| Result | Relationship | Expected |
|---|---|---|
| No-load speed | ω_f / G | 43.1 °/s |
| No-load travel time | travel / speed | 2.09 s |
| Load torque | load × arm length (horizontal, constant over travel) | 576.2 N·m |
| Load fraction x | load torque / (T_s × motors × G × η) | 0.364 |
| Loaded speed and time | no-load × (1 − x) | 27.4 °/s, 3.28 s |
| Stall load | T_s × G × η / arm length | 411.9 lb |
| Tip speed | arm length × angular speed (no load) | 2.13 ft/s |
| Current per motor, loaded | **see note** | 35.49 A |

**Deliberate difference:** the screenshot shows 32.94 A. That value equals the current computed **without** gearbox efficiency, although loaded speed and stall load include it. Golden Workshop applies efficiency consistently (35.49 A), which is higher and more cautious. A test records both.

**Not reproduced:** the "Power (W) 972" field. It is not used by any result above; Golden Workshop treats rated power as an optional, informational motor spec.

**Not carried over by default:** the "Custom Wheel Alex Drive" panel (matched front and rear wheel diameters and pulleys). See section 19, O6.

### 10.3 Drivetrain

- Inputs: motor, gearboxes and motors per gearbox, transmission stages, wheel diameter, robot weight, fraction on driven wheels, friction coefficient, battery voltage and capacity.
- Advanced: efficiency (default 90%), speed loss constant (default 81%), usable battery capacity (default 80%), voltage scaling.
- Outputs: ratio, free and adjusted speed, traction force, stall-limited force, which limits first, pushing current per motor and total, **continuous-push runtime** (a worst case, not match duration), warnings.
- If motors stall before wheels slip, say so and report stall current.
- The 52 min 37 s fixture uses 100% usable capacity.

### 10.4 Rotary mechanism and lifter

- Inputs: motor, motors per gearbox, stages, arm length, applied load, start and end angle (or travel), battery.
- Advanced: efficiency, arm mass and centre of mass, load distance if not at the tip, travel limits.
- Default model matches the JVN case: worst-case horizontal torque held constant. With angles entered, use the largest gravity torque within the travel.
- Outputs: no-load and loaded speed and time, output stall torque (with efficiency), stall load, loaded current per motor and total, tip speed, charge used per movement, torque margin.
- Load at or above stall: report "cannot lift", no time.

### 10.5 Battery and electrical

- Inputs: chemistry, series, parallel, cell capacity, C rating, usable fraction; demand from linked calculations or typed average and peak current.
- Outputs: nominal and fully charged voltage, capacity, energy, rated current, runtime.
- Compatibility checks, only where both specs exist: battery voltage against motor and ESC limits; peak and continuous current against ESC and battery ratings; receiver and electronics voltage range. A check with missing data reads "cannot check", never "OK".

### 10.6 Material weight

- Mass = volume × density × fill factor (default 1) × quantity.
- Volume from box or plate, cylinder, tube, or typed CAD volume. Density from a material or typed.
- Apply as a line's **estimated** mass; it never replaces a measured one.

### 10.7 Manufacturing cost

| Workflow | Per-batch total |
|---|---|
| 3D printing | material mass × (1 + waste) × price per mass + print hours × machine rate (optional) + extras |
| Machined | stock cost + machine hours × rate (optional) + setup + tooling + other expenses |
| Outsourced | quoted unit price × quantity + shipping + tax (amount or percentage) + extras |

Unit cost = batch total ÷ good parts in the batch; only the **unit** cost is applied to a line (rule 4.9). Reusable presets for printers, machines, materials and suppliers. Applying to a line stores the unit cost and its breakdown.

### 10.8 Reuse from Golden Calculator

Reuse after review against these definitions, porting the matching tests: unit conversion, number parsing, stage ratios, motor output with integrated-gearbox handling, battery pack figures, drivetrain traction and current, arm gravity torque and travel-limit warnings, ESC checks.

Known gaps to fix on porting: no runtime or loaded rotary estimate; free speed and torque are scaled with voltage but currents are not; models treat all motors as linear DC motors, which for brushless motors on an ESC ignores current limiting and sag.

Replaced rather than ported: weight budget (the BOM), motor RPM page (inside drivetrain), profiles (robots), LocalStorage store, comparison page (Phase 3).

## 11. Robot projects

- Workspace fields as in section 5. Cover image is optional, resized in the browser (long edge ≤ 1600 px, target ≤ 500 KB).
- **Each tab has one job:**

| Tab | Does | Does not |
|---|---|---|
| Overview | Read-only headlines with links: best weight against limit, expected cost against budget, missing-data warnings (1.9); outstanding parts and status progress arrive with purchasing | Edit, or show breakdowns |
| BOM | The only place lines are edited; per-line values and a totals footer | Charts or robot-level settings |
| Weight & Cost (1.10) | Robot-level inputs (limit, reserves, measured weight, budget; purchases and allocations later) and breakdowns; selecting a line opens it in the BOM | Edit BOM lines |

Name, description, image and status are edited from the workspace header. All tabs use the same roll-up code.

- **Duplicate:** a fully independent copy with new IDs. Purchases are not copied; owned quantities and measured weights are reset, with an option to keep measurements.
- **Basic revisions (Phase 1):** a named, read-only record, self-contained: robot fields, BOM lines with their component snapshots, calculations with input values, sources, calculation version and results, and copies of any component specs, materials and presets they use. It does not include other revisions, safety snapshots, purchases or the cover image.
  - Viewing a revision uses only its frozen data, never the current library. Schema migrations may reshape it but never refresh its values.
  - Restore as a new robot, or in place after an automatic safety revision. In place keeps line IDs, so purchase allocations survive; allocations to lines that no longer exist are released. Purchases are never altered otherwise.
  - Comparison is Phase 3.

## 12. Inventory and purchasing (Phase 3)

- Stock records per component and location with quantities by state: available, allocated (to a robot), installed (on a robot), damaged, spare (held for a robot), on order.
- Shopping list: outstanding BOM units across chosen robots, minus available stock, pooled by component, rounded to packs, grouped by supplier, exportable as CSV.
- Purchase records, allocations and `alreadyOwnedQty` are built here, with inventory (deferred 2026-12-11). Until then a line records only what was paid (section 8); the migration must convert those amounts without double counting.

## 13. Files, import and export

Envelope: `{ format, formatVersion, appVersion, exportedAt, data }`, UTF-8 JSON, one import pipeline.

| File | Contents |
|---|---|
| `.gworkshop` | All user tables (except safety snapshots), settings and images (base64) |
| `.grobot` | One robot: BOM, purchases, revisions, calculations, cover image, referenced components (official and mine) and presets |
| `.gparts` | Selected components of mine and their dependencies |
| `.csv` | BOM only |

**Pipeline:** size limit → parse → check format and version (reject newer) → migrate older → Zod validation → duplicate IDs, BOM and calculation cycles, allocation limits and references → preview → one transaction. Any failure writes nothing. Imported text is never rendered as HTML.

**Conflicts**
- Robot exists: **Keep both** (default, new IDs), Replace (safety snapshot first), Skip.
- Component of mine exists: identical = skip; different = the same three choices.
- Imported official data differing from bundled: the robot keeps its snapshot; the library is unchanged.
- Duplicate IDs inside a file: reject and name them.

**Backup files** are limited to 256 MB; images to 1.5 MB each. Unknown fields are rejected rather than silently dropped.

**Restore** replaces the whole workspace (data, settings, theme and images), after offering a download and taking a snapshot. This applies to the device workspace. A cloud workspace is never replaced by a restore: a backup is restored **into a new cloud workspace** (section 24), so one person cannot erase a shared one. Safety copies can be restored or downloaded from Settings. Merging uses `.grobot` and `.gparts`. Validate content rather than relying on the file picker's extension filter (iOS may block unknown extensions).

**BOM lines** (milestone 1.9) are in the file from format version 2, for cloud workspaces. Restoring such a file on This device restores the robots and says how many BOM lines it cannot hold; adding it to the cloud workspace adds the lines of the robots that are added (robots already there are skipped with their lines). Older files still open.

## 14. Durability, offline and privacy

- Autosave on field commit. Device workspace: to the device, with a visible error if a write fails, including quota. Cloud workspace: to Neon (section 23), with the state always visible (saving, saved, save failed, disconnected, session ended) and unsaved input never discarded by a failure.
- **Bounded copies:** safety snapshots hold the live tables and revisions, never other snapshots; images are referenced, not copied, and kept while referenced. Only the last 5 snapshots are kept. Backups exclude the snapshots table. Revisions never contain revisions. If a safety snapshot cannot be written, stop and ask the user to download a backup first; only after that download may they restore without one.
- Request persistent storage and show the result.
- Show backup age and a gentle reminder. Browsers can evict site data (notably Safari for rarely used, uninstalled sites), and clearing browsing data removes everything on the device. A cloud workspace removes that risk but is not a backup of mistakes, and autosave stores them: use Trash, and keep exporting.
- Versioned Dexie migrations, tested from a fixture of every released version. Released versions are never edited. The same applies to SQL migrations.
- Handle a second open tab during upgrade, and an older cached app meeting a newer database or server (ask to update; never reset, and never push with an outdated schema).
- Service worker precaches app assets only. It never caches API, auth or storage responses. No CDN.
- Update notice; the user chooses when to reload, and pending edits are saved first.
- **Moving address.** Data belongs to an address. A move uses backup and restore, and was verified record for record from the GitHub Pages address to `workshop.goldlakerobotics.com` (milestone 1.4b). There is no moving-notice feature.
- Production pages are served with a content security policy (script and connections only to the app and its API), `nosniff`, no referrer, no framing and HSTS, written by `scripts/headers.mjs`. The page therefore has no inline script.
- "Where is my data?" page: without an account, in this browser only. With one, also in Neon (region named). States what is stored (email, name, content, images), that GitHub and Neon keep ordinary service logs, how to export and delete, and that data on the device is not encrypted by the app.


## 15. Roadmap

Each milestone runs, deploys and needs approval before the next. 1.1–1.3 are complete and are kept.

### Phase 1: core application

| # | Milestone | Done when |
|---|---|---|
| 1.1–1.3 | Foundation, robots, backup and images (**done**) | |
| 1.4 | Neon proof of concept (**done**; [results](POC-1.4.md)) | Go, with a shared domain required |
| 1.4b | **Hosting and sign-in gate** ([record](HOSTING-SETUP.md)): done 2026-12-09 on `test-app`/`test-api` and `workshop`. Not covered: real iPhone and Safari (deferred by the owner), the production Neon project and `api.` | Passed |
| 1.5 | Database foundation: migrations, schema for workspaces, settings and robots, restricted role, policies, API skeleton, quotas, rate limits, CI branches (**done** 2026-12-09, section 29) | E1, E2, E11, E12 pass; no visible app change |
| 1.6 | Accounts: register, verify, sign in and out, password reset, approval gate, per-account device storage, account deletion (**done** 2026-12-09, section 30) | E1–E4 |
| 1.7 | **Cloud workspace and robots** (section 23): robots and settings stored in Neon with automatic saving, version checks, save and connection indicators, switching between This device and the cloud workspace, explicit copy of device projects (section 24), backup export and import for the cloud workspace | E5–E9 |
| 1.8 | Cover images in the cloud, in Neon Object Storage: WebP, at most 500 KB and 1600 × 1600, resized in the browser, 50 MB per workspace (section 25) | E10 |
| 1.9 | **BOM with weight and cost totals** (cloud workspace): hierarchical lines typed by hand, inline editing, quantities and spares, estimated and measured mass, price and amount paid, optional lines, duplicate, delete with undo, totals in the BOM footer and on the Overview, BOM in cloud backups, copies and robot duplicates (sections 5, 6, 7, 8) | B2, B3–B6, B10–B13, B16 for these features |
| 1.10 | **Weight & Cost tab**: reserves, measured robot weight and margin, unaccounted weight, breakdowns by assembly and category, manual exchange rates, missing-value lists | B3 and B16 complete |

Phase 2 (engineering tools) follows 1.10 directly. The remaining Phase 1 work (the library, files and revisions, hardening) is needed before a public launch, not before the calculators, and the owner chooses when to schedule it:

| # | Milestone | Done when |
|---|---|---|
| 1.11 | Component library (**deferred 2026-12-11**; plan in [PLAN-1.9.md](PLAN-1.9.md)): official parts from Neon, own parts, a picker and links from BOM lines and calculators | B1, B7 |
| 1.12 | `.grobot`, CSV, basic revisions (version history and restore, the main protection against autosaved mistakes) | |
| 1.13 | Hardening, mobile, privacy and terms pages, production email, release | All A, B, E |

New tables, their policies and policy tests ship with the milestone that introduces the feature. Nothing is created ahead of need. `.gparts` (library sharing files) is deferred with `.grobot`.

### Phase 2: engineering tools
In this order, each with typed inputs first (section 10.1): 2.1 drivetrain, with the calculation framework (saved per robot, formulas and assumptions shown); 2.2 rotary mechanism and lifter; 2.3 battery and electrical; 2.4 material weight; 2.5 manufacturing cost and presets.

### Phase 3: workshop management
Workspace sharing (invitations, roles), revision comparison, inventory, purchase records and allocations, line status, alternatives, shopping lists, fuller manufacturing tracking.

**Deferred on 2026-12-11, to be revisited after the calculators:** the component library (1.11), purchasing and inventory, advanced revision management.

### Phase 4: evaluate
Publishing designs, community component submissions with approval, attachments, competition and maintenance items, extra calculators. Only if they prove useful.


## 16. Acceptance criteria and testing

### Platform and data (Phase 1, every release)
- A1. Production build passes in CI and deploys from `main`; a failing test blocks deployment.
- A2. Built app served under `/<repo>/` has no 404s or console errors.
- A3. Opening or refreshing any route directly shows that page.
- A4. After one online load, every page of the app opens offline and the device workspace can be edited; a cloud workspace shows a disconnected warning and cannot be edited. Without an account the app makes no requests to other hosts, except fetching the public component library.
- A5. Data survives closing and relaunching the browser (Playwright persistent context).
- A6. Updating from the previous build shows a notice, reloads only on user action, and keeps all records.
- A7. Fixtures from each earlier schema version migrate without loss; a forced failure leaves old data intact.
- A8. Backup, wipe and restore give record-for-record equality, including images.
- A9. Truncated, non-JSON, wrong-format, newer-version, oversized and schema-invalid files are rejected with a clear message and no change.
- A10. Import never overwrites without an explicit Replace.
- A11. At 1280 px and 375 px there is no horizontal page scroll (tables may scroll inside themselves) and all actions are reachable.
- A12. Installs as a PWA on desktop and Android Chrome; iOS add-to-home-screen checked by hand.
- A13. Both themes pass AA contrast; the BOM is usable by keyboard.

### Library, BOM, weight, cost (Phase 1)
*Milestone map (2026-12-11).* **1.9:** B2 (for BOM lines in files), B3 (hierarchy, spares, optional lines, assembly override, two currencies, missing values), B4, B5, B6 (price per pack and amount paid), B10 (duplicating a robot copies its BOM), B11, B12, B13, B16. **1.10:** B3 and B16 with reserves and the measured robot weight. **1.11 (library):** B1, B7. **1.12:** B8, B9, B15, B17. **Purchasing (Phase 3):** B14.

- B1. CI rejects duplicate IDs, schema errors and missing sources.
- B2. Duplicate IDs in an imported file are rejected and listed.
- B3. A fixture tree with nesting, spare assemblies, optional and alternative branches, an override, reserves, two currencies and missing values gives hand-checked weight and cost totals.
- B4. Missing values show as unknown and flag totals; never treated as 0.
- B5. Measured mass takes precedence and the estimate is preserved.
- B6. 4 screws from a 100-pack give 4% of pack price as installed value and, once bought, the full price as expenditure.
- B7. A library update changes no component of mine and no BOM line.
- B8. `.grobot` and `.gparts` import into an empty workspace with every reference resolved.
- B9. CSV round trip keeps hierarchy, quantities, weights, costs and custom attributes; bad rows are reported before writing.
- B10. Duplicating or restoring a robot gives an independent copy.
- B11. A 500-line BOM stays responsive: an edit updates totals within 200 ms on a mid-range laptop.
- B12. Per-unit values are multiplied by quantity exactly once; batch totals are never multiplied.
- B13. A measured assembly mass excludes all its descendants from weight totals and distribution.
- B14. Allocations cannot exceed the units purchased, in the UI or by import.
- B15. Repeated backup, restore, import and revision cycles do not nest copies inside copies.
- B16. Incomplete totals follow rule 4.10, including remainders.
- B17. A revision is unchanged by later library, component or preset edits.

### Calculators (Phase 2)
- C1. Unit conversions round-trip within 1e-9 relative.
- C2. Both fixtures in 10.2 pass within the displayed precision.
- C3. Every calculator has documented formulas, assumptions and limitations, and tests for normal, boundary and missing inputs.
- C4. Missing input names what is needed; no NaN or Infinity.
- C5. Linked inputs follow BOM changes; library updates alone change nothing.
- C6. Nothing is written to the BOM without confirmation; applying an estimate never overwrites a measurement.
- C7. Links that would form a cycle are refused.

### Workshop (Phase 3)
- D1. A shopping list for two robots sharing a part matches a hand-checked fixture, grouped by supplier.
- D2. Inventory is in backup and restore, and migration does not double count acquired parts.

**Test levels:** Vitest for domain rules, migrations and import validation; Playwright for the subpath build, refresh, offline, persistence, update, backup and desktop/mobile layouts. The update test builds two versions and swaps them. A migration may not merge without a fixture test.

## 17. Resolved conflicts and simplifications

| Tension | Decision |
|---|---|
| Phase 1 is very large | Milestones 1.1–1.13, backup early |
| "Basic revisions" now, "improved revisions" later | Phase 1 snapshots and restore; Phase 3 comparison |
| Manufacturing status in the BOM now, "tracking" in Phase 3 | One status field now |
| "One universal library" and "official vs mine" | One view and API, two sources |
| "Reusable components and assemblies" | Library components are reused by reference with snapshot; assemblies are copied, not live-linked |
| "Measured preferred" vs "estimated weight" | Both totals are shown |
| Reserves vs listing hardware in the BOM | Reserves are for unlisted items only |
| Actual spending vs value used (bulk packs) | Separate purchase records and value roll-up |
| Multiple currencies vs one budget | Separate totals; optional manual rates |
| Linked calculators vs snapshot stability | Follow the BOM; snapshot direct library links |
| Cover images vs "no attachments" | One small resized image per robot only |
| Autosave persists mistakes | Undo, Trash, revisions, safety snapshots |
| Initial six-item navigation | Dashboard merged into Robots; later pages appear when built |
| Team use | Shared cloud workspaces (section 22); `.grobot` files for people without accounts |
| JVN current figure ignores efficiency | Apply efficiency consistently and document it |
| Was: no account or backend (2.x) | Account optional; the device workspace works as before |
| Was: no requests to other hosts | Holds without an account, except the public library |
| Was: library bundled, changed by pull request | Held in Neon; reviewed seed files until an admin screen exists; unavailable before the first download |
| Was: the app sends no user data | Cloud workspaces send content to Neon; privacy and terms pages required |
| Was: restore replaces everything | Device workspace only; a backup file added to the cloud workspace adds robots and never replaces |
| Was: one local database | Unchanged: one device workspace. Per-account device databases hold only a cached profile |
| Shared github.io origin | Own subdomain (O9) |
| Local-first vs authoritative cloud | Cloud-first for signed-in users (O18): Neon is the only copy, saved on every change; the device workspace stays local; no sync |
| Free, no running costs vs hosted service | Free plan with quotas; service can pause when allowances run out |
| Library before BOM vs a BOM that is useful at once | BOM and totals first. Lines carry their own values and may later reference the library (O19) |
| Purchases and allocations vs a simple cost total | One `paid` amount per line now; purchase records with inventory later (O19) |

## 18. Licensing

- Application code: MIT, copyright **Golden Workshop contributors**. The name is one constant that feeds the About section; `LICENSE` must match it.
- User content stays the user's. Publishing a design (later) needs an explicit licence choice.
- Original factual component data: CC0, only where redistribution rights permit. Contributors confirm this in the pull request template.
- No manufacturer images, logos or copied descriptions without permission.
- Third-party datasets (for example the Repeat Robotics blade data) need permission before bundling.
- JVN Design Calc: credit it; implement our own formulas and interface; copy no tables or text without checking its terms.
- Keep third-party licence notices in the app.

## 19. Decisions

**Resolved (2026-12-03):** GitHub organisation Gold Lake Robotics; repository `golden-workshop`; copyright holder Golden Workshop contributors; MIT licence.

**Open.** Defaults apply unless changed.

| # | Item | Default | Needed by |
|---|---|---|---|
| O3 | Seed library contents | Section 9 list, verified entries only | 1.11 |
| O4 | Is there Golden Calculator data to carry over? | No importer | 1.13 |
| O5 | Rotary current: efficiency-corrected or spreadsheet-matching | Corrected | Phase 2 |
| O6 | Include the matched-wheel "Alex Drive" tool | No; consider later as an advanced drivetrain section | Phase 2 |
| O7 | Underlying JVN formulas | Use 10.2; revise if the spreadsheet file is supplied | Phase 2 |

**Resolved (2026-12-09), O18:** signed-in users work cloud-first with Neon authoritative; no offline editing or synchronization of cloud projects in the first release; the device workspace and backups stay. Consequences: no outbox, cursors, tombstones, conflict store or offline library cache; Object Storage is retained for cover images from 1.8 and future attachments (owner, 2026-12-09), with no attachment feature built before it is scheduled; `.grobot`, CSV and revisions move behind the calculators.

**Resolved (2026-12-11), O19:** reprioritised. The BOM with weight and cost totals (1.9) and the Weight & Cost tab (1.10) come first; then the calculators in the order drivetrain, rotary mechanism and lifter, battery and electrical, material weight, manufacturing cost. The component library (now 1.11), purchasing, inventory and advanced revision management are revisited afterwards. Consequences: BOM lines are typed by hand and hold their own values (`componentRef` stays empty); calculators take typed specifications; the tables `official_components`, `components`, `library_meta`, `app_admins`, `purchases` and `allocations` are not created until their milestones; the BOM exists only in the cloud workspace.

**Resolved (2026-12-05):** Neon is the only backend provider, starting on the Free plan; Dexie stays for the device workspace; the frontend moved from GitHub Pages to Cloudflare static hosting on 2026-12-09.

**Decided 2026-12-05**, and still open:

| # | Item | State |
|---|---|---|
| O8 | Neon region | **Decided:** `aws-us-east-2` |
| O9 | Own origin | **Decided:** dedicated custom subdomain before public accounts |
| O10 | If managed auth cannot work across browsers | **Decided:** investigate self-hosted Better Auth on Functions (done in 1.4) |
| O11 | Data access | **Decided:** Neon Functions, with row-level security behind them |
| O12 | Early cloud users | **Decided:** administrator approval |
| O13 | Email sender | **Decided:** Neon's during development; review before release |
| O14 | Authentication | **Decided:** managed auth, forwarded by our function |
| O15 | Frontend host | **Decided:** Cloudflare, static files only; GitHub for source, tests and deployment |
| O16 | Domain | **Decided:** `goldlakerobotics.com` (Cloudflare Registrar). `workshop.` and `api.` for production, `test-app.` and `test-api.` for testing, root reserved |
| O17 | Neon API key for account deletion | **Decided:** the public function never holds it. A scheduled job works from a deletion queue (22) |

The separate "original feature specification" mentioned earlier is superseded: this document, built from the supplied requirements, is authoritative.

---

## 20. Cloud platform

### 20.1 Verified facts (Neon documentation, read 2026-12-05; recheck before each cloud milestone)

| Service | Facts that shape the design |
|---|---|
| Postgres (Free) | 100 projects, 10 branches each; per project per month 100 CU-hours, 1 GB storage, 5 GB egress; scale to zero after 5 minutes (fixed); 6-hour restore history; 1 manual snapshot; no protected branches, spending alerts or SLA |
| Managed Better Auth | 60,000 monthly active users free. Email and password, codes, OAuth; users in the `neon_auth` schema; branches with the database. HttpOnly `SameSite=None` session cookie on the Neon auth domain; JWT lasts 15 minutes. Anyone can sign up (restriction not yet offered); email verification is off by default; no MFA yet; Organization plugin is beta without Teams |
| Data API | Not used (O11) |
| Object Storage | 5 GB free; S3-compatible subset; private or public-read buckets; presigned URLs up to 7 days; no CDN; lifecycle rules are stored but not enforced; credentials are secrets; branches with the database |
| Functions | Node.js 24, 2 GiB; free 10 active and 400 waiting capacity-hours, 1 million calls; 100 concurrent calls per account; public URL, so the code must authenticate every request; **custom domains supported** |
| Regions | Storage and Functions: `aws-us-east-1`, `aws-us-east-2`, `aws-eu-central-1`, `aws-ap-southeast-1` only |
| Missing | No rate limiter, queue or key-value store |
| Paid (Launch) | $0.106 per CU-hour, $0.35 per GB-month database, $0.023 per GB-month objects; spending alerts, no hard stop |

Sources: neon.com/docs (introduction/plans, auth, data-api, storage, compute/functions).

### 20.2 Components
- **Projects:** `golden-workshop` (production) and `golden-workshop-dev` (development and CI branches). Two projects so tests can neither use up production allowances nor hold keys to production data. Production data and users are never copied to development.
- **Function `api`:** routes under `/auth` (forwarding to managed auth) and `/v1` (data, images, account, administration). Every `/v1` request is authenticated, rate limited, validated with Zod and size limited.
- **Public configuration** (not secret): the API URL. **Secrets** (restricted and owner database URLs, API key, storage credentials) exist only in the function environment and GitHub environment secrets.

### 20.3 Server-side data access
- The function connects with a role of its own (`app_api`) that does not own tables and cannot bypass RLS. Neon's owner connection bypasses RLS and is used only for migrations and named administration.
- For each request it verifies the caller, opens a transaction, sets `app.user_id` locally, and runs parameterised queries. RLS is enabled and forced on every table; a test fails if any table lacks it.
- RLS catches mistakes in queries. It cannot protect against a compromised function, which chooses the user ID: keep the function small and dependencies few.
- `SECURITY DEFINER` functions set `search_path`, check the caller, and have tests.

### 20.4 Sign-in across browsers (tested in 1.4)
With the app and Neon on unrelated sites, WebKit (Safari's engine) does not keep a cookie session, with managed or self-hosted auth. Chromium does. With the page on the same origin as the function, all methods work. Therefore:
- **Public accounts require the app and API on sibling subdomains** of one domain. The host of the static files does not change this.
- Recommended (O14): managed auth, forwarded by the function so its cookie belongs to the API's domain. The forwarder passes only the platform-observed client address.
- Fallback: self-hosted Better Auth in the function (works, but has no Neon email sender and must be maintained by us).
- Tokens in browser storage are not used while a shared domain is available.
- **Verified on the real domain (2026-12-09):** with the app on `test-app.goldlakerobotics.com` and the API on `test-api.goldlakerobotics.com`, sign-in survives a reload and a new tab in Chromium, WebKit and an iPhone profile, with third-party cookies blocked, and the cookie is first-party. Email verification codes and password reset (link back to the app) work with Neon's shared sender. The first request after idle takes about 1 s.
- Still to verify before public launch: real iPhone and Safari (deferred by the owner), browser restart and multi-day sessions, and whether managed rate limits count visitors separately behind the forwarder (the address is forwarded; tested from one network).
- Neon's shared sender says `golden-workshop-dev` and `auth@mail.myneon.app`; production needs its own application name, and a custom sender is still open (O13).

## 21. Cloud data model

```
neon_auth.user 1─1 profiles
      │ 1
      │ *
workspace_members * ─1 workspaces 1─1 workspace_settings
                              │ 1
          ┌────────┬──────────┼───────────┬───────────┐
          * robots │ * images │ * components (own)    │ * presets, calculations (Phase 2)
            │ 1 ◄── cover ────┘                       * stock (Phase 3)
            ├─* bom_items (self-referencing tree)
            ├─* purchases ─* allocations ─1 bom_items
            └─* revisions
Global: official_components, materials, library_meta, app_admins
```

**Common columns on cloud tables:** `workspace_id uuid`, `id` (primary key is both), `version int` (raised by a trigger on every change and **checked by every update**: the API sends the version it saw, and a mismatch changes nothing), `created_at`, `updated_at`, `updated_by text`. `seq` and `purged_at` exist from 1.5 but are unused: there is no pull synchronization, so deletion is a real `DELETE` (Trash is the `deleted_at` flag) and the API role gets `DELETE` on a table in the milestone that needs it, limited by policy to owners and editors.

| Table | Main columns | Rules | Milestone |
|---|---|---|---|
| `profiles` | user_id (PK, auth user), display_name, status (pending, active, blocked), preferences jsonb (units, theme) | Users edit own name and preferences, never status | 1.5 |
| `workspaces` | id, name, kind (personal, shared), owner_id, change_seq, created_at, deleted_at | Personal one created on approval | 1.5 |
| `workspace_members` | workspace_id, user_id, role (owner, editor, viewer) | At least one owner. No client writes until sharing | 1.5 |
| `workspace_settings` | currency, weight_classes jsonb, manual_rates jsonb, version, seq | | 1.5 |
| `robots` | columns matching the `robots` record; weight_limit_kg, budget_minor and budget_currency, cover_image_id, archived_at, deleted_at | Same limits as the Zod schema, as `CHECK`s | 1.5 |
| `images` | sha256, content_type, byte_size, width, height, object_key | Rows written only by the Function | 1.8 |
| `official_components` | id (`gl:` text), category, manufacturer, name, part_number, mass_kg, price, specs jsonb, source jsonb, revision, status | Public read; administrator write | Later (library, 1.11) |
| `materials`, `library_meta`, `app_admins` | library version; administrator user IDs | `app_admins` is changed only by SQL | Later (library, 1.11) |
| `components` | shared shape of section 9, derived_from, deleted_at | Workspace members only | Later (library, 1.11) |
| `bom_items` | fields of section 5; robot_id, parent_id, position, attributes jsonb | Parent in the same robot, no cycles, depth 10, 2,000 lines per robot (triggers); deleting a line deletes its sub-lines; deleting a robot deletes its lines | 1.9 |
| `purchases`, `allocations` | section 8 | Allocation limit enforced by trigger | Phase 3 |
| `revisions` | robot_id, label, note, schema_version, data jsonb | Insert and delete only; size capped | 1.12 |
| `calculations`, `presets` | section 5 | | Phase 2 |
| `stock`, `invitations` | section 12; email, role, token hash, expiry | | Phase 3 |
| `publications` | read-only copy of a chosen robot, licence | Private data is never made public in place | Phase 4 |

Foreign keys include `workspace_id`, so no row can point into another workspace. Units, money, snapshots and totals follow section 4 unchanged: numbers are SI, money is integer minor units, derived values are not stored. A BOM line holds its own values. When the library exists, adding a part copies its values into the line, and no database rule or trigger updates them from the library afterwards.

## 22. Accounts and authorization

**Accounts.** Email and password with an emailed verification code; password reset by an emailed link (the managed service sends a link, not a code). Social sign-in is deferred (production needs our own OAuth application). The app builds its own small forms rather than adding a UI kit. New profiles are `pending` until approved (O12). Only localhost-free trusted domains are allowed in production.

**Sessions.** An HttpOnly, Secure cookie on the API domain; nothing is stored in Dexie, backups or logs. State-changing requests must come from the app's origin. If the session ends, saving stops, unsaved input stays on screen, and a sign-in dialog opens over the page so nothing is lost; after signing in the save is retried. Signing in as a different person is refused until the unsaved input is discarded. Sign out removes that account's device databases and, if input is unsaved, warns first.

**Roles**

| Action | Viewer | Editor | Owner | Other signed-in user | Anonymous |
|---|---|---|---|---|---|
| Read workspace content | ✓ | ✓ | ✓ | | |
| Create, change, delete content | | ✓ | ✓ | | |
| Rename or delete workspace, manage members | | | ✓ | | |
| Read official library | ✓ | ✓ | ✓ | ✓ | ✓ |
| Write official library | administrators only | | | | |

**Policies.** `app.has_role(workspace_id, roles)` compares `app.uid()` (the verified user the function set for this transaction) with `workspace_members`; writes also require an `active` profile. It is `SECURITY DEFINER` to avoid recursive policies. Reads and each kind of write have policies. Column grants stop the server role writing `owner_id`, `status`, `version`, `seq`, `updated_by` or `workspace_id` after creation. The function checks permissions too; the browser's filtering is for convenience only.

Our own membership tables are used instead of the beta Organization plugin: policies need the data in the database, and token role claims stay stale for up to 15 minutes.

**Account deletion.** In the app, confirmed by re-entering the password and offering a backup first. The function verifies the password (by asking the sign-in service with the session cookie, then signing in again with the email, so a stolen token alone is not enough), then refuses while the user is the only owner of a shared workspace with other members (transfer or delete first); deletes solely owned workspaces, rows and objects; removes memberships and profile; deletes the auth user; the app clears device databases. Managed auth offers no self-service deletion; removing a sign-in needs a Neon API key. The narrowest key Neon offers is project-scoped with Editor rights, which can change or delete everything in that project, so it is the most sensitive secret. Decided (O17): the internet-facing function never holds it. Keys are created only in the Console, one per purpose, renewed yearly.

**Deletion queue.** Deleting data and queueing the sign-in removal happen in one database transaction, so neither can occur without the other.
- `app.deletion_queue(user_id pk, requested_at, state pending|done, attempts, next_attempt_at, last_error, completed_at)`. The profile is marked `deleted`: every later request, including with a token valid for up to 15 minutes, is refused, and the same email cannot register again until the sign-in is gone (the app says deletion is in progress).
- A scheduled GitHub Actions job (daily, and on demand) runs in an environment limited to `main` that holds the project-scoped Neon key and a database role that can read and update only the queue. It claims due rows (`FOR UPDATE SKIP LOCKED`), calls Neon's user-deletion API, treats "already gone" as success, confirms the user no longer exists, then marks the row `done`.
- **Retries:** a failure records the error text (never secrets), increases `attempts` and sets `next_attempt_at` with growing delay (1 h, 2 h, 4 h, up to 24 h). Rows are never abandoned.
- **Visibility:** the job fails, which emails the repository owner, if any row is older than 48 hours or has 5 or more failed attempts, and prints counts of pending, done and failed. While deletion is pending, `GET /v1/me` reports status `deleted` and the app says deletion is in progress; there is no separate route. Completed rows keep only the user ID and times, and are purged after 90 days.
- **Limits:** removal normally finishes within a day. GitHub pauses scheduled workflows after 60 days without repository activity, so the owner checks the job monthly. A test deletes a real test user through the queue, including a forced failure and retry, before 1.6 is accepted. Deleted data remains in Neon's restore history for up to 6 hours, and in any manual snapshot until that is replaced. `updated_by` in shared workspaces shows "deleted user".

Workspace deletion and removal of a single record's content work the same way for owners.

## 23. Cloud workspaces: saving and connection

Decided 2026-12-09 (O18): no offline editing and no synchronization of cloud projects.

**Two kinds of workspace**
- **This device:** the existing `golden-workshop` database. No account needed, works offline, never uploaded unless the user copies it (section 24). Everything works as in 1.3.
- **Cloud (My workshop):** stored only in Neon. The app keeps fetched records in memory while open and writes nothing of them to IndexedDB, local storage, caches or the service worker. A signed-in, approved account sees a workspace switcher in the sidebar (This device, My workshop); the choice is remembered per account and a newly approved account starts in the cloud workspace. Without an account the switcher does not exist.

**Reading.** Lists and records are fetched through the API on opening, when the tab regains focus (at most once a minute), after the person's own saves, and on Refresh. No timers, so the database can sleep. This is how a second device sees changes.

**Saving.** A change is sent when a field is committed (the same moments as autosave today) as `PATCH` with the `version` the person was looking at. The API applies it only if that is still the stored version (`UPDATE … WHERE id AND version`), returns the new record, and otherwise answers 409 with the current record and changes nothing. Requests for one record go one at a time, in order. A form (Edit robot) sends only the fields the person changed, so an untouched field never overwrites a change made elsewhere. A state indicator at the top of the page shows **Saving…**, **Saved** (with the time), **Save failed** (with the reason and Try again), **Disconnected** or **Sign in again**.

**Unsaved input is never lost.** Rules, each with a test:
- Typed text that autosaves (notes) lives in the cloud store, not in the page, so leaving the page and coming back shows it, marked "not saved", until it is saved or the person chooses Use the latest.
- Forms and dialogs keep their own input until the save succeeds; a failed save never clears, resets or reloads it, and a retry sends the same input.
- **Overlapping requests:** saves for one record go one at a time, in order. Input typed while a save is in flight stays pending and is sent after it with the version the first save returned; when a response arrives it never overwrites text that is still pending.
- **Own saves are not conflicts:** versions produced by this tab's own saves are recognised, so a form opened before a notes autosave does not conflict with it.
- **Navigation and closing:** the browser warns when input is unsaved or a save is in flight; hiding the page tries to send pending input.
- **Session ended or disconnected:** pending input stays; it is retried after the person signs in again, or when the connection returns or they press Try again.
- **Cloud creates carry an id chosen by the app** and the API treats a repeat of the same id as already done, so a retry after a lost response cannot create a second robot.
- A refresh never replaces a record with an older version and never removes one created after the refresh began.

**Conflict.** If the server answers 409 the person sees: "This robot was changed on another device or tab." with **Use the latest** (drops their unsaved edit and shows the stored record) or **Save mine over it**, which sends their edit again conditioned on the latest version, **checking that version again**: if the record changed once more the person is told and chooses again. There is never an unconditional overwrite. There is no merging and no field-by-field screen.

**Disconnected.** When a request fails to connect or the browser reports offline, a warning banner says: "You are disconnected. Cloud projects cannot be edited until the connection returns." All cloud edit controls are disabled and the loaded records stay readable. Unsaved input stays on screen. When the browser reports online, or the person presses Try again, the app refreshes; if that works the banner clears and Save is available again. Opening the app offline shows the cloud workspace as unavailable, and This device remains usable.

**Session ended.** A 401 opens the sign-in dialog described in section 22; nothing is lost.

**Deleting.** Trash and restore are an update of `deleted_at`. Delete forever is a real `DELETE` carrying the version and is allowed only for owners and editors.

**Backups** of the cloud workspace build a `.gworkshop` file from the loaded data (after a fresh fetch), in the existing format. A restore never replaces a cloud workspace: **Add from a backup file** adds the file's robots to My workshop, skips ids that already exist and says which (section 24). Replace-restore and safety copies are for This device only.

## 24. Copying device projects to the cloud

Nothing moves automatically, and signing in never uploads anything.

1. In the cloud workspace's robot list (and, for a backup file, on its Settings page), **Copy projects from this device** lists the device robots with checkboxes (all selected) and shows counts, the cloud workspace's remaining room (100 robots), and a note that cover images are not copied until 1.8. It offers a backup download first.
2. The person chooses **Copy**. One request (`POST /v1/workspaces/:id/import`, at most 100 robots) inserts them in one transaction keeping their ids; ids already present are skipped and reported. Over the quota, the whole copy is refused with a message and nothing is written.
3. The result says how many were copied and which were skipped. Running it again creates no duplicates. The device workspace is left untouched; the person may remove it later.
4. Optional, unchecked by default: **Also replace my cloud currency, weight classes and units with the ones from this device.**

The same endpoint serves **Add from a backup file**: the file is validated as today (section 13), then offered through the same preview. Device-database migrations are unaffected.

## 25. Object storage and images

**Cover images (milestone 1.8).** Confirmed by the owner 2026-12-09; design settled at the start of the milestone.

*The picture.* WebP only, at most 500 KB (512,000 bytes; the app aims for 100–500 KB) and at most 1600 × 1600 pixels, aspect ratio kept, one still image. The browser resizes and compresses before saving, lowering quality and then size until it fits, and shows a preview; nothing is stored until the person chooses **Save image**. Browsers that cannot write WebP themselves (Safari) load a small WebAssembly encoder when needed. Re-encoding drops photo metadata. One cover per robot, in both workspaces; older JPEG or PNG covers on a device keep working and are converted when copied to the cloud.

*Storage.* One **private** bucket, `workspace-files`, on each branch. Keys `w/<workspaceId>/img/<imageId>`, built by the server; no user-supplied names. A table `images` holds one row per object (workspace, robot, size in bytes, width, height). Storage credentials are the ones the platform gives the Function; they never leave it.

*Access.* The app never talks to storage. `GET /v1/workspaces/:id/images/:imageId` checks the token and workspace membership and returns the bytes with `Cache-Control: no-store`; the app keeps them in memory only. There are no presigned or public links, so nothing can be passed on. (This replaces the presigned links planned earlier.)

*Upload and replace.* `PUT …/robots/:rid/cover?version=&image=<new id>` with the WebP bytes. The Function checks origin, token, edit permission, the robot (not in Trash), the version, the size, the real file type and dimensions from the bytes, and the quota; only then: it records the row, writes the object, points the robot at it and removes the old row, in that order, so the old picture stays until the new one is in place. Repeating a request whose answer was lost succeeds without a second upload. `DELETE …/cover?version=` removes it.

*No orphans.* Every object has a row before it exists. Removing a row for any reason (replacement, removal, permanent deletion of the robot, deletion of the workspace or account, failure) puts its key in a deletion queue by trigger, in the same transaction. The Function empties the queue after the change that filled it, again when a robot list is loaded, and once a day (`POST /sweep`, called by the deletion workflow); a key stays queued until storage confirms. An upload that never finished leaves a row no robot points at; after an hour it is removed the same way. A queued key is never one a row still names.

*Quota.* 50 MB of cover images per workspace, enforced in the database under a lock; a replaced picture does not count against its successor.

Moving a robot to Trash keeps its picture. **Duplicate** copies it. Backups include covers (section 13), and **Copy projects from this device** and **Add from a backup file** upload them after the robots, converting where needed; running a copy again also adds pictures that failed the first time. Later attachments would use the same mechanism with their own limits; published images (Phase 4) are copied to a separate public bucket. A database restore does not restore objects; a missing picture is shown as a placeholder.

## 26. Security and testing

**Requirements**
- RLS and grants as in 20.3 and 22; ownership is enforced in the database, never only in the browser.
- No database URL, API key or storage secret in the repository, bundle or logs. CI scans the built output for them. The repository is public.
- A Content-Security-Policy allows scripts only from the app and connections only to the app and the Neon hosts.
- Text from the server or files is rendered as text, never HTML. Server data is validated before use.
- The function allows only the app's origin, verifies every session or token, limits body size, validates input with Zod, rate limits by user and address, and returns no internal errors.
- Production: localhost sign-in disabled, trusted domains exact, email verification on.
- GitHub: production secrets in a protected environment with required approval; no secrets for fork pull requests; branch protection on `main`.
- Backups of production: a manual snapshot before each migration, and a periodic `pg_dump` by the owner to private storage. **Never** into repository files or Actions artifacts.

**Policy and cloud tests** run on a temporary branch of the development project with synthetic users: owner, editor, viewer, outsider, pending user, anonymous.

- E1. A second user cannot read, insert, update or delete the first user's rows in any table, including by guessing IDs, changing `workspace_id`, filtering or calling any API route.
- E2. Anonymous and pending users can write nothing; anonymous can read only the library.
- E3. Account deletion leaves no rows or objects of a sole owner and the account cannot sign in.
- E4. Signing out and in as another user on one device shows none of the first user's data.
- E5. A save that fails (disconnected, server error, ended session) keeps the typed input on screen, shows Save failed, and succeeds when retried without creating a duplicate.
- E6. Two devices editing one record: the second save is refused with a visible message and nothing is overwritten silently; Use the latest and Save mine over it both work.
- E7. Deleting a robot on one device removes it from the other on its next refresh and it does not reappear.
- E8. Nothing is copied from the device without the explicit action; copying twice creates no duplicates; over-quota copies write nothing; the device workspace is unchanged.
- E9. An expired session opens the sign-in dialog, keeps the unsaved input, and the retry works; a different person cannot sign in over it.
- E9a. While disconnected the banner shows, cloud edit controls are disabled and the device workspace still works; reconnecting restores editing.
- E10. Users cannot upload to, list or fetch another workspace's images; oversized and wrong-type files are refused.
- E11. Quotas reject excess with a clear message and no partial write.
- E12. Table-coverage and built-output secret checks pass.

Existing A, B, C and D criteria and `.gworkshop` tests remain.

## 27. Cost and usage limits

**Target:** $0 on the Free plan. Free limits stop service rather than charge, so the risk is **unavailability**: exhausted compute or egress suspends the project until the next month; full storage blocks writes. The device workspace and exporting loaded data keep working; cloud editing stops.

**Limits enforced in the database or Function** (adjustable per workspace by an administrator):

| Item | Default |
|---|---|
| Workspaces owned per user | 3 |
| Robots per workspace | 100 |
| BOM lines per robot | 2,000 |
| BOM nesting depth | 10 levels |
| Own components per workspace (library, later) | 2,000 |
| Revisions per robot | 30, at most 1 MB each |
| Images per workspace | 50 MB, 500 KB each, WebP |
| Robots per copy or backup import | 100 (the workspace limit) |
| Requests per user / per address | 240 / 300 per minute |
| Sign-in requests per address | 30 per minute |
| Image uploads per user | 60 per minute |
| Rows per API response | 1,000 |

**Measures:** approval gate (O12); no polling (refresh on open, focus and save only); name needed columns; library fetched when needed and reused while its version is unchanged; images immutable, fetched only when near the screen and then kept in memory; compute capped at 0.5 CU; CI uses the development project and deletes its branches (with expiry as a fallback).

**Limits of these measures:** Neon has no rate limiter, so the function counts requests in Postgres. Refused requests still use some compute, and a distributed attack is not stopped. Approval, quotas and blocking an account are the other controls. The Free plan has no usage alerts: check the Console weekly. Move to Launch when storage passes 700 MB, or compute or egress passes 70% in a month, or others rely on the service (alerts, longer restore history).

## 28. Platform setup

Development (`golden-workshop-dev`) exists; see [POC-1.4.md](POC-1.4.md). The record of the domain, Cloudflare, API subdomain and real-domain setup, with the remaining production steps, is in [HOSTING-SETUP.md](HOSTING-SETUP.md). Never paste keys or connection strings into chat, issues or the repository.

**Production, before 1.6** (owner, Neon Console unless stated):
1. Two-factor authentication on the Neon account.
2. New project `golden-workshop`, region `aws-us-east-2`, IP Allow and Private Networking off. Compute 0.25–0.5 CU.
3. **Better Auth → Enable Auth.** Application name `Golden Workshop`; sign-up with email; verify at sign-up with codes; **Allow Localhost off**; Organization plugin off; no social sign-in. Do **not** enable the Data API.
4. **Auth → Configuration → Domains:** the app and API subdomains, `https://`, no trailing slash.
5. **Object storage → New bucket** `workspace-files`, **private** (cannot be changed later): `neon buckets create workspace-files --project-id <id> --branch <name>` (milestone 1.8).
6. **Settings → Functions → Custom domains:** the API subdomain, after the first deploy; add the CNAME at the DNS provider.
7. Organisation **Settings → API keys:** project-scoped keys, one for CI (GitHub environment `production`, restricted to `main`, required reviewer) and one for account deletion (function secret).
8. After registering, approve your own account and add it as administrator with the SQL provided by 1.6.
9. Before release: email sender decision (O13), Neon production checklist, snapshot.

Roles, tables, policies, functions and storage credentials are created by migrations and deploys, not by hand.

## 29. Database foundation as built (milestone 1.5)

- **Migrations:** `db/migrations/NNNN_name.sql`, applied once each in order by `db/migrate.ts` with the owner connection, each in its own transaction, recorded in `app.migrations`. Applied files are never edited. Migrations run from a person's computer or CI, never from the function.
- **Tables:** `profiles`, `workspaces`, `workspace_members`, `workspace_settings`, `robots` (section 21 columns, limits as `CHECK`s that match `src/domain/robot.ts`), and `rate_limits`. `user_id` is text with no foreign key into the managed `neon_auth` schema, so tests run on any Postgres. RLS is enabled and forced on all of them.
- **Writes the API role has:** change `display_name` and `preferences` of its own active profile; rename a workspace (owners); change settings (owners, editors); insert and update robots (owners, editors). It has no `DELETE` anywhere (deletion is a tombstone, later), no write to members, and never writes `owner_id`, `status`, `limits`, `version`, `seq`, `updated_by`, `created_at` or `workspace_id` after creation. A trigger sets `version`, `seq` (from the workspace's `change_seq`, under a row lock), `updated_at` and `updated_by`.
- **Creating workspaces:** only `app.create_workspace(owner, name, kind, currency)`, which makes the workspace, its owner membership and its settings together. It is not granted to the API role; account approval (1.6) calls it as the owner. A person has at most one personal workspace.
- **Quotas in the database** (by trigger, with row locks so concurrent requests cannot both take the last place; messages are written for people; error code 54000): 3 workspaces owned per person, 100 robots per workspace. Overrides go in `limits` on the profile or workspace and can be set only by an administrator with SQL. Other limits of section 27 arrive with the features they limit.
- **API skeleton** (`functions/api`, Hono, TypeScript): `GET /health`; under `/v1`, a bearer token verified against the managed auth keys, an origin check for anything but GET, 300 requests a minute per address (the address the platform appends, never one the caller claims) and 120 per user, a 1 MiB body limit, JSON errors that reveal nothing, and no cookies. Routes: `/v1/me`, `/v1/workspaces`, `/v1/workspaces/:id/robots` (read only; a workspace the caller cannot see answers 404 like one that does not exist). The sign-in forwarder, writes and sync arrive with 1.6 and 1.7.
- **Tests:** `tests/db` and `tests/api` run against a database made fresh per test file from the real migrations, connecting as the real restricted role. CI uses a Postgres 18 service container; developers point `TEST_DATABASE_URL` at a throwaway Neon branch. `npm run scan` fails the build if the built output holds secrets. E1, E2, E11 and E12 are covered; where a route does not exist yet, E1 and E2 are tested at the database. This replaces running CI against a Neon branch (section 26), which would need a Neon API key stored in GitHub; that is reconsidered with the deletion key in 1.6.
- **Environments:** `golden-workshop-dev` keeps its `main` branch as the 1.4 record. Work goes on branch `development`, whose `app` schema was rebuilt by the migration, with its own managed sign-in and function `api`. Production is created before 1.6 (section 28).

## 30. Accounts as built (milestone 1.6)

- **Registration is gated.** The function creates no accounts unless its setting `REGISTRATION_OPEN` is `true` (code `REGISTRATION_CLOSED`, 403). Development has it on; production is closed until beta. Every deploy states the setting (closed unless the env file says `true`) because Neon keeps settings a deploy leaves out; a deployment can take a minute or two to take effect, so check it before relying on it. Sign-in, verification, reset and deletion always work. Public cloud access stays restricted this way: an account that is not approved sees and changes nothing (section 22 policies).
- **Sign-in forwarder.** The app talks only to the API origin. `/managed/*` forwards a fixed list of calls to the managed sign-in service: `get-session`, `token`, `sign-up/email`, `sign-in/email`, `sign-out`, `email-otp/verify-email`, `email-otp/send-verification-otp`, `request-password-reset`, `reset-password`, `change-password`, `update-user`; everything else is 404. The cookie is therefore first-party on the API host. The forwarder requires the app's origin on POST, limits each address to 30 calls a minute, passes only content type, cookie and user agent, sends only the platform-appended address as `x-forwarded-for`, and returns the status, body and `set-cookie`. Short-lived tokens (15 minutes) for `/v1` come from `/managed/token` and live in memory only.
- **Account states in the database.** `profiles.status` is `pending`, `active`, `blocked` or `deleted`. `POST /v1/me` (`app.ensure_profile`) creates a `pending` profile on first contact. The owner approves or blocks with `db/admin.ts` (`pending`, `list`, `approve <email>`, `block <email>`), run from their computer with the owner connection; approval creates the personal workspace "My workshop" and restores a blocked account. `PATCH /v1/me` changes the display name for active accounts only. Pending members count for role checks but every write also needs an active profile, so a pending or blocked account reads and writes nothing.
- **Deletion.** `DELETE /v1/account {password}` (5 attempts a minute) runs `app.request_deletion()`: refused with a plain message while the person solely owns a workspace others belong to; otherwise it deletes workspaces nobody else uses, removes memberships, tombstones the profile (`deleted`) and queues the sign-in removal in one transaction. The scheduled job (`db/process-deletions.ts`, workflow `deletion-queue.yml`, daily at 05:17 UTC and on demand, GitHub environment `account-deletion` limited to `main`) uses the login `app_deleter`, which can run five queue functions and nothing else, and a project-scoped Neon key. It treats 404 as done, records failures with backoff, purges finished rows after 90 days, and fails the run if an entry is older than 48 hours or has 5 attempts. Until the owner creates the Neon key (Console only) the job is tested against a pretend Neon API; the first real deletion runs after the key exists.
- **Device data.** The device's own workspace (`golden-workshop`) is used with or without an account and is never uploaded automatically. Each signed-in account gets a small database `golden-workshop~<userId>` (a cached profile) and a pointer `{id, email, name}` in local storage; no tokens or passwords are stored. Signing out, a different person signing in, or deletion removes account databases and the pointer. Sign-out and a deleted account never touch the device workspace.
- **Interface.** Page `#/account`: tabs Sign in / Create account, code entry, forgot password, and, when signed in, status, connection, profile, sign out and delete (password and a backup link). `#/account/reset` receives the emailed link; the token arrives in the query string and is moved out of the address at once. The sidebar shows who the device is working as and one of: using this device only, checking, connected, waiting for approval, blocked, being deleted, offline, signed out. Messages never mention databases or tokens. Passwords are at least 10 characters. A build without `API_ORIGIN` (the dev server) shows no cloud features; production builds use `https://api.goldlakerobotics.com`.
- **Not in 1.6.** Moving local projects to the account, synchronization, shared workspaces and members, the component library.

## 31. Cloud workspace as built (milestone 1.7)

- **Database.** Migration `0003_cloud_robots.sql` gives the API role `DELETE` on `robots` with a policy that allows it only for owners and editors with an active account, and only for a robot already in Trash. Nothing else can be deleted by the API role.
- **API** (`functions/api/robots.ts`): `GET /v1/workspaces/:id/robots` (full records, newest first by creation, at most 1000); `POST` (client-chosen UUID; a repeat of the id returns the stored robot); `PATCH /robots/:rid {version, changes}`; `DELETE /robots/:rid?version=`; `GET`/`PATCH /v1/workspaces/:id/settings {version, changes}` (currency, weight classes); `POST /v1/workspaces/:id/import {robots ≤ 100, settings?}`; `/v1/me` now also returns and accepts unit `preferences` (`robotMassUnit`, `partMassUnit`, `lengthUnit`). Bodies are strict (unknown fields refused), validated by the same rules as `src/domain/robot.ts`, and a test fails if the two disagree. Updates are `UPDATE … WHERE version = $n`; on a mismatch the answer is `409 VERSION_CONFLICT` with the current record and nothing changes. A workspace the caller cannot see answers 404, the same as one that does not exist. Import is one transaction: over the quota nothing is written; ids already present are skipped and returned.
- **Store** (`src/cloud/workspace.ts`): in-memory records, nothing written to the device. Per-record request chain; pending edits kept in the store and laid over the stored record (`edit`, `flush`, `retryAll`, `takeLatest`, `saveMineOverIt`); versions produced by this tab are recognised; refreshes never go back to older versions or drop robots created after they began; page hide flushes, `beforeunload` warns while anything is unsaved; online/offline events and request failures set Disconnected, a session-ending answer sets Sign in again, and signing in again retries. Debounce 1.5 s, at most 10 s from the first keystroke. Unit tests in `tests/cloudWorkspace.test.ts` cover every rule of section 23.
- **Interface.** The sidebar switcher (My workshop / This device) appears for an approved account and is remembered per account (default: My workshop). `useWorkspace` gives the screens one interface for both workspaces. The top of a cloud page shows Saving…, Saved at, Save failed, a conflict, or Sign in again, with Try again and Refresh; the disconnected banner disables editing; the sign-in-again dialog has a fixed email and keeps unsaved input; signing out and signing in as someone else are guarded while input is unsaved. Cover images, the backup reminder, safety copies and replace-restore exist only on This device in 1.7.
- **Copying.** Robots list, cloud workspace: **Copy projects from this device…** and **Add from a backup file…** open the preview of section 24. Settings, cloud: **Download backup of My workshop** (a `.gworkshop` file built after a fresh fetch).
- **Environments.** Migration 0003 and the function are applied to development and production; production registration stays closed.

## 32. Cover images as built (milestone 1.8)

- **Database.** Migration `0004_cover_images.sql`: `images` (one row per object, tied to its robot and workspace) and `storage_deletions` (keys waiting to be removed), both with RLS enabled and forced. The API role can read, insert and delete `images` under the workspace policies, and has no access to the queue except through four functions: sweep unfinished uploads, queue an object no row names, list pending keys, mark one removed. A trigger enforces the 50 MB allowance under a workspace lock (override: `image_bytes_per_workspace` in the workspace's `limits`), and another queues the key of any removed row, so cascades from robot, workspace and account deletion need no extra code.
- **Function.** `functions/api/images.ts` holds the routes of section 25; `storage.ts` signs requests to the bucket's S3 interface (`aws4fetch`) with the credentials the platform injects. The bytes are checked by `webpSize` (`src/domain/image.ts`): a still RIFF/WebP whose stated length matches the file, within 1600 × 1600 and 512,000 bytes. The header is checked; the picture is not decoded on the server. A storage failure answers `502 STORAGE` and leaves the old picture. `POST /sweep` needs no sign-in (it can only finish queued removals) and is limited to 5 a minute per address.
- **App.** `src/features/images` prepares pictures (`prepare.ts`: canvas, or `@jsquash/webp` where the browser cannot write WebP, cached for offline use after first need) and shows them (`Picture.tsx`). The policy allows WebAssembly (`'wasm-unsafe-eval'`) and still no script evaluation. Cloud pictures are fetched through the API when near the screen and held in memory only.
- **Backups and copies.** The cloud backup includes the pictures; one that no longer exists is left out and reported. Copying from this device or a backup file uploads pictures after the robots, adds them to robots already copied that have none, and lists any that failed.
- **Environments.** Bucket `workspace-files` (private) and migration 0004 on development and production; production registration stays closed.

## 33. BOM as built (milestone 1.9)

- **Database.** Migration `0005_bom.sql`: `bom_items` (section 5), RLS enabled and forced, readable by every member and writable by owners and editors with an active account, with column-level grants (never `version`, `seq`, timestamps, author, workspace or robot). A line belongs to one robot and its parent to the same robot (composite foreign keys); deleting a line, or a robot, deletes everything below it. A trigger refuses, with a clear message: more than 2,000 lines on a robot (taken under a lock on the robot, override `bom_lines_per_robot` in the workspace's `limits`), a line inside itself or its own sub-lines, nesting deeper than 10 levels (also by moving a branch), and any change to the lines of a robot in Trash. `app.default_limit` knows the new quota.
- **API** (`functions/api/bom.ts`): `GET /v1/workspaces/:id/robots/:rid/bom` (a robot's lines in order); `POST` (≤ 500 lines, parents first, all or nothing, a repeat of an id returns the stored line); `PATCH …/bom/:lid {version, changes}` and `PATCH …/bom {items ≤ 100}` in one transaction; `DELETE …/bom/:lid?version=`; `GET /v1/workspaces/:id/bom?after=` (the workspace's lines, 1,000 a page, for backups). Bodies are strict and use the same schema as the app (`src/domain/bom.ts`). A stale version answers `409 VERSION_CONFLICT` with the current line; a rule (cycle, depth, Trash) answers `409 REFUSED`/`LIMIT`; a robot the caller cannot see answers `404`.
- **Rules** (`src/domain/bom.ts`, pure and tested by hand-worked cases): the line schema, the tree (depth, cycles, copies, positions) and `rollUp` for sections 7 and 8; `src/features/bom/totals.ts` words the headline figures (over, left, at least, at most).
- **Store** (`src/cloud/bom.ts`): joins the workspace store for the connection, session, unsaved count, retry and sign-out. A change shows at once and is sent in the background, one robot at a time and in order, with the version the person saw; edits typed while a save is in flight go next; several moves are sent in one transaction; a clash marks the line with Use the latest / Save mine instead; a refusal or failure keeps the line, says why and offers Try again; a failed deletion puts the lines back with a notice. Creates are repeat-safe. Undo is kept in memory per robot (last 30).
- **Screens** (`src/features/bom`): the BOM tab (`/robots/:id/bom`) with the compact table, the selected-line toolbar (add sub-line, duplicate, move, indent, outdent, delete, undo, collapse all, count all optional lines), the details dialog (also the phone edit sheet), the totals panel, and "From the BOM" headlines on the Overview. Cells commit on leaving or Enter; Enter and the up and down arrows move between rows; Escape restores; Alt+Shift+arrows move or indent; Ctrl+Z undoes (except while typing in a changed cell). On This device the tab explains that the BOM belongs to My workshop.
- **Backups and copies.** Backup format version 2 adds `bomItems`; version 1 files still open. The cloud backup pages through every line; device backups write an empty list. A file with lines that point at nothing, repeat, loop or nest too deep is refused with a message. Restoring on This device warns before, and says after, how many lines it cannot hold. Adding a file to the cloud adds the lines of the robots that were added; if the lines fail after the robots were copied, the person is told and must move those robots to Trash, delete them and add the file again. Duplicating a cloud robot copies its lines with new ids.
- **Deviations from the plan.** Row actions are a toolbar on the selected line, not a menu on each row. Only the line's own estimate is typed in the table; a price per pack and the amount paid per currency are typed with a currency code (`12.50 EUR`) or in the details. A line with sub-lines becomes an assembly when the first sub-line is added.
- **Environments.** Migration 0005 and the function are applied to development and production; production registration stays closed. The 500-line check runs in the browser tests (an edit shows within 200 ms).
