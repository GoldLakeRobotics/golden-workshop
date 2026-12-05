# Golden Workshop: Specification

Version 2.1, 2026-12-03. **This is the single source of truth for development.** Change it before changing behaviour. Progress is tracked in [PROGRESS.md](../PROGRESS.md).

Contents: 1 Product · 2 Architecture · 3 Interface · 4 Data rules · 5 Data model · 6 BOM · 7 Weight · 8 Cost · 9 Library · 10 Calculators · 11 Robot projects · 12 Inventory · 13 Files and import · 14 Durability, offline, privacy · 15 Roadmap · 16 Acceptance criteria and testing · 17 Resolved conflicts · 18 Licensing · 19 Decisions

---

## 1. Product

Golden Workshop is a free, open-source combat robot engineering and management app developed under Gold Lake Robotics. It connects robot designs, BOMs, component specifications, weight budgets, costs and engineering calculations. It is comprehensive in function and simple in daily use, for beginners and experienced builders.

It **replaces Golden Calculator**, reusing calculation logic and tests where they hold up, not its interface or architecture.

**Always true:** free and open source; hosted entirely on GitHub Pages; fully client-side; works offline after first load; no account, backend, external service, API key or telemetry.

**Priority order:** 1. data safety, 2. BOM, weight and cost, 3. calculators, 4. inventory and purchasing, 5. everything else.

**Not planned:** cloud sync, real-time collaboration, CAD integration (links only), live prices, stock or exchange rates, CAD file attachments, localisation.

**Later, with no placeholder UI or tables now:** detailed revision comparison, competitions, maintenance logs, fight records, repair history, event packing lists, spare planning, build checklists, design notebooks. Versioned migrations are the extension mechanism.

## 2. Architecture

| Area | Choice |
|---|---|
| UI | React, TypeScript, Vite, Tailwind, Lucide. Native elements first; shadcn/ui only where they fall short |
| Routing | React Router with hash routing (`/#/robots/:id`) so refresh and deep links work on Pages |
| Data | IndexedDB through Dexie; Zod at every boundary (import, bundled library, migration output) |
| Tables | TanStack Table for BOM and Parts (tree, sorting, column visibility) |
| CSV | Papa Parse |
| Charts | Recharts, added in Phase 2 or when first needed, loaded lazily. Weight distribution in Phase 1 uses simple bars |
| Offline | Vite PWA, prompt-to-update, never a silent reload |
| Tests | Vitest, Playwright |
| State | Dexie live queries and component state; no global state library |

**Layers**
- `domain/`: pure functions (units, roll-ups, cost, calculators). Imports neither React nor Dexie.
- `data/`: Dexie schema, migrations, repositories, import/export.
- `features/`: pages.
- `library/`: bundled component, preset and material JSON.

**Hosting**
- GitHub Pages under the Gold Lake Robotics organisation, repository `golden-workshop`. No custom domain.
- One build-time base path feeds Vite `base`, the PWA manifest (`start_url`, `scope`) and the service worker.
- All Pages sites of one account share an origin, so storage and quota are shared with them. Use a uniquely named database.
- Changing account name or domain later leaves users' data at the old address. Treat the URL as permanent after first release.

**CI/CD (GitHub Actions).** Pull requests: type-check, lint, unit tests, library validation, build, Playwright against the built app under the subpath. `main`: the same, then deploy. A failure blocks deployment.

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
| `/parts`, `/parts/:id` | Parts | One library, official and own, search, filters, detail, "used in" | 1 |
| `/calculators/...` | Calculators | Drivetrain, Mechanism, Battery, Material weight, Manufacturing cost | 2 |
| `/inventory` | Inventory | Stock and shopping lists | 3 |
| `/settings` | Settings | Units, currency, theme, presets, storage, backup/restore, privacy, licences, version | 1 |

There is no separate Dashboard: the Robots page does that job. Unfinished pages do not appear in navigation.

## 4. Data rules

1. **Units.** Store SI base values (kg, m, m³, kg/m³, N·m, rad/s, V, A, A·h, s). Users choose a display unit **per quantity type** (robot mass in lb, part mass in g, wheels in in, shafts in mm), and may override it on a field. Changing units never changes stored values.
2. **Missing is `null`, never 0.** Incomplete totals are lower bounds with a count: "1.21 kg + 3 items without weight".
3. **Money** is an integer count of minor units plus an ISO 4217 code; entered amounts and pack prices are stored this way. Derived unit costs (pack price ÷ units) are not stored and are rounded only for display and on final totals.
4. **Currencies** are totalled separately. Users may enter optional manual exchange rates to the base currency; converted totals are labelled with the rate date. Unconverted amounts are never silently dropped. Default currency comes from the browser locale and is editable.
5. **Snapshots.** A BOM line copies the component's name, part number, mass, price and specs. Library changes never alter a robot until the user chooses "Update from library" and reviews a diff. User edits and measurements are kept.
6. **IDs.** Official: permanent readable IDs (`gl:motor/<manufacturer>-<part>`). User records: UUIDs. Never reused.
7. **Deletion.** Robots and user components go to Trash. BOM edits and deletions have undo. Permanent deletion needs confirmation.
8. **Derived values** (totals, shortfalls, calculator results) are computed, not stored. Revisions are the exception: they freeze their data.
9. **Per unit or batch total.** Every stored mass or cost is one or the other, and its name says which. *Per-unit* values (`estimatedMassKg`, `measuredMassKg`, unit cost) describe one instance of a line and are multiplied by quantity exactly once, in the roll-up. *Batch totals* (`amountPaid`, `linePaidTotal`, manufacturing batch total, reserves, measured robot weight) are never multiplied. A pack price is converted to a unit cost before any roll-up. Fields never store a unit value already multiplied by quantity.
10. **Incomplete totals.** A total is `{known sum, number of counted lines missing a value, complete?}`. Zero is a known value. Incomplete totals read "at least X (N missing)"; a remainder derived from one reads "at most X". A known sum over a limit or budget is reported as over; an incomplete one is never reported as within. A converted total with an unconverted currency is incomplete. Excluded optional and unselected alternative lines, and children covered by an assembly override, never count as missing.

## 5. Data model

All records have `id`, `createdAt`, `updatedAt`.

| Table | Key fields | Phase |
|---|---|---|
| `robots` | name, description, coverImageId, weightClassId, weightLimitKg, budget, status (concept, design, building, ready, retired), cadUrl, notes, measuredMassKg, measuredOn, reserves[], archivedAt, deletedAt | 1 |
| `bomItems` | see below; indexed by robotId, parentId, componentRef.id | 1 |
| `components` | user components only; shared shape (section 9), derivedFrom, deletedAt | 1 |
| `purchases` | robotId?, componentRef?, supplier, packsBought, unitsPerPack, amountPaid, shipping, tax, currency, date, notes, allocations[] {bomItemId, units} | 1 |
| `revisions` | robotId, label, note, schemaVersion, frozen data (see 11) | 1 |
| `images` | resized cover image blob | 1 |
| `settings` | unit preferences, base currency, manual rates, theme, own weight class presets, lastBackupAt | 1 |
| `snapshots` | automatic pre-import, pre-restore and pre-migration copies; keep the last 5 (see 14) | 1 |
| `calculations` | robotId?, type, name, inputs (value or link), calcVersion | 2 |
| `presets` | kind (printer, machine, supplier, material price), name, values | 2 |
| `inventory` | see section 12 | 3 |

Official components, weight class presets and materials are bundled read-only JSON, not database rows.

**`bomItems` fields**

| Group | Fields |
|---|---|
| Tree | robotId, parentId, sortOrder, kind (assembly, cots, custom) |
| Identity | name, partNumber, category, componentRef {source, id}, snapshot |
| Quantity | quantity, spareQuantity, optional, included, altGroupId, selected |
| Mass (per unit) | estimatedMassKg, measuredMassKg |
| Cost | estimatedUnitCost or {packPrice, unitsPerPack}, linePaidTotal, supplier, productUrl |
| Manufacturing | materialRef, method, costBreakdown (from calculator) |
| Status | status, alreadyOwnedQty (units on hand that are not from a purchase record) |
| References | cadUrl, drawingUrl, notes, attributes[] {name, type, value, unit} |

## 6. Bill of materials (the central feature)

**Editing:** hierarchical tree with nested assemblies; inline editing; add from library, add custom, quick-add by name only; reorder and re-parent by drag and by keyboard; copy or duplicate a subtree within or between robots (copies are independent); "save to library" from any line.

**Quantities** for a line *n* with parent *p*:
- Installed `I(n) = quantity(n) × I(p)`; root parent = 1.
- Spares `S(n) = spareQuantity(n) + quantity(n) × S(p)`. A spare assembly therefore includes its children.
- Required = `I + S`.

**Optional** lines have an `included` switch (default off). Excluded lines and their children count toward nothing. A view toggle shows totals "with all optional items".

**Alternatives:** sibling lines can form an alternative group with exactly one selected. Unselected ones and their children count toward nothing. A compare popover shows the mass and cost difference.

**Status** (one field): `to source`, `to make`, `ordered`, `in progress`, `received / made`, `installed`. Overview progress is the share of installed units at each status. Multi-step process tracking is Phase 3.

**Other rules:** moving a line under its own descendant is rejected. Custom parts need only a name. URLs accept `http(s)` only.

**CSV:** column mapping and preview before writing; `level` column for hierarchy; explicit units and currency; columns for spares, optional, alternative group, status, URLs, material, method, notes, and `attr:<name>` for custom attributes. Errors are listed by row. Import creates new lines under a chosen parent and never overwrites. Export neutralises cells beginning `= + - @`. CSV is lossy and is not a backup.

## 7. Weight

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

One library used by BOMs and calculators, with two sources shown together: **official** (bundled, read-only, contributed by pull request) and **mine** (editable, exportable). "Copy and modify" turns an official entry into one of mine.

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

**Seed library:** small and checked. A few motors, ESCs, batteries, wheels, bearings, common fasteners, receivers and common materials (aluminium alloys, steels, titanium, UHMW, polycarbonate, PLA, PETG, TPU, nylon) that the maintainer can verify. Quality over count.

**Library updates** change only bundled data. Removed entries are marked discontinued, not deleted. Copies of mine and BOM snapshots are untouched.

## 10. Calculators (Phase 2)

### 10.1 Common behaviour

- **Standalone or linked.** Linked calculations belong to a robot.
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
| Overview | Read-only headlines with links: best weight against limit, spend against budget, outstanding parts, status progress, missing-data warnings | Edit, or show breakdowns |
| BOM | The only place lines are edited; per-line values and a totals footer | Charts or robot-level settings |
| Weight & Cost | Robot-level inputs (limit, reserves, measured weight, budget, purchases and allocations) and breakdowns; selecting a line opens it in the BOM | Edit BOM lines |

Name, description, image and status are edited from the workspace header. All tabs use the same roll-up code.

- **Duplicate:** a fully independent copy with new IDs. Purchases are not copied; owned quantities and measured weights are reset, with an option to keep measurements.
- **Basic revisions (Phase 1):** a named, read-only record, self-contained: robot fields, BOM lines with their component snapshots, calculations with input values, sources, calculation version and results, and copies of any component specs, materials and presets they use. It does not include other revisions, safety snapshots, purchases or the cover image.
  - Viewing a revision uses only its frozen data, never the current library. Schema migrations may reshape it but never refresh its values.
  - Restore as a new robot, or in place after an automatic safety revision. In place keeps line IDs, so purchase allocations survive; allocations to lines that no longer exist are released. Purchases are never altered otherwise.
  - Comparison is Phase 3.

## 12. Inventory and purchasing (Phase 3)

- Stock records per component and location with quantities by state: available, allocated (to a robot), installed (on a robot), damaged, spare (held for a robot), on order.
- Shopping list: outstanding BOM units across chosen robots, minus available stock, pooled by component, rounded to packs, grouped by supplier, exportable as CSV.
- Phase 1 already provides per-robot outstanding parts from BOM and purchase data. The Phase 3 migration must convert `alreadyOwnedQty` and allocations without double counting.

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

**Restore** replaces the whole workspace (data, settings, theme and images), after offering a download and taking a snapshot. Safety copies can be restored or downloaded from Settings. Merging uses `.grobot` and `.gparts`. Validate content rather than relying on the file picker's extension filter (iOS may block unknown extensions).

## 14. Durability, offline and privacy

- Autosave on field commit; visible error if a write fails, including quota.
- **Bounded copies:** safety snapshots hold the live tables and revisions, never other snapshots; images are referenced, not copied, and kept while referenced. Only the last 5 snapshots are kept. Backups exclude the snapshots table. Revisions never contain revisions. If a safety snapshot cannot be written, stop and ask the user to download a backup first; only after that download may they restore without one.
- Request persistent storage and show the result.
- Show backup age and a gentle reminder (never backed up, or changes and a week since the last download). Browsers can evict site data (notably Safari for rarely used, uninstalled sites), and clearing browsing data removes everything.
- Versioned Dexie migrations, tested from a fixture of every released version. Released versions are never edited.
- Handle a second open tab during upgrade, and an older cached app meeting a newer database (ask to update; never reset).
- Service worker precaches all app assets, fonts, icons and library data. No CDN. Product, CAD and supplier links are ordinary links that need a connection.
- Update notice; the user chooses when to reload, and pending edits are saved first.
- "Where is my data?" page: stored in this browser only; export to back up or move. GitHub receives ordinary hosting logs; the app sends no user data.

## 15. Roadmap

### Phase 1: core application (first public release)

Large, so built as milestones that each run and deploy:

| # | Milestone |
|---|---|
| 1.1 | Repository, licence, CI, Pages deploy, shell, routing, themes, PWA skeleton |
| 1.2 | Units and money domain code; database, migration framework; robot management, weight classes, workspace with Overview and Notes |
| 1.3 | Workspace backup and restore (early, so real data is safe from here), safety snapshots, cover images |
| 1.4 | Component library: schema, validation, seed data, own components, `.gparts` |
| 1.5 | Hierarchical BOM: tree, quantities, optional, alternatives, snapshots, undo |
| 1.6 | Weight (measured weight, reserves), then cost, purchases and manual exchange rates, overview |
| 1.7 | `.grobot`, CSV, basic revisions |
| 1.8 | Offline and update hardening, mobile pass, privacy page, release |

Later milestones extend the file formats with a `formatVersion` migration.

### Phase 2: engineering tools
Calculation framework and linking → drivetrain → battery and electrical → rotary mechanism → material weight → manufacturing cost.

### Phase 3: workshop management
Revision comparison, configuration comparison, inventory, shopping lists across robots, fuller manufacturing tracking.

### Phase 4: evaluate
Competition, maintenance and the other items in section 1, only if they prove useful. Extra mechanism calculators (4-bar, weapon energy and similar) are considered after Phase 2.

## 16. Acceptance criteria and testing

### Platform and data (Phase 1, every release)
- A1. Production build passes in CI and deploys from `main`; a failing test blocks deployment.
- A2. Built app served under `/<repo>/` has no 404s or console errors.
- A3. Opening or refreshing any route directly shows that page.
- A4. After one online load, offline use of every page and editing work; no requests to other hosts.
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
| Phase 1 is very large | Milestones 1.1–1.8, backup early |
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
| Team use vs local-only | Exchange `.grobot` files; no concurrent merge |
| JVN current figure ignores efficiency | Apply efficiency consistently and document it |

## 18. Licensing

- Application code: MIT, copyright **Golden Workshop contributors**. The name is one constant that feeds the About section; `LICENSE` must match it.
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
| O3 | Seed library contents | Section 9 list, verified entries only | 1.4 |
| O4 | Is there Golden Calculator data to carry over? | No importer | 1.8 |
| O5 | Rotary current: efficiency-corrected or spreadsheet-matching | Corrected | Phase 2 |
| O6 | Include the matched-wheel "Alex Drive" tool | No; consider later as an advanced drivetrain section | Phase 2 |
| O7 | Underlying JVN formulas | Use 10.2; revise if the spreadsheet file is supplied | Phase 2 |

The separate "original feature specification" mentioned earlier is superseded: this document, built from the supplied requirements, is authoritative.
