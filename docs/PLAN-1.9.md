# Component library plan (deferred)

> **Deferred by the owner on 2026-12-11.** Kept for reference and not to be built yet. It is now milestone **1.11** (it was 1.9); milestone 1.9 is the BOM with weight and cost totals ([PLAN-BOM.md](PLAN-BOM.md)). When the library is taken up, check it against what the BOM and calculators have become, in particular the BOM line fields (specification section 5) that a library part would fill.

Draft written 2026-12-10, never approved. Nothing is built. It follows specification sections 4, 9, 10, 21, 22 and 27; where it differs, section 9 below says so. After approval the changes go into the specification first, then the code.

**Scope:** one Parts page with Official parts and My parts, shared structure, category fields, search and filters, create / edit / copy / Trash, official data applied from reviewed files, backups of My parts.
**Not in 1.9:** BOM, part picker, calculators, "used in", an admin screen, part images or datasheet uploads, `.gparts`, community submissions.

## Decisions for you

| # | Question | Recommendation | Alternative |
|---|---|---|---|
| 1 | How are official parts maintained? | Reviewed files in the repository, applied by you with one command. The app can never write them. | An admin screen in the app. Roughly doubles the work and gives the public API write access to official data. |
| 2 | Where do My parts live? | In your account only. This device and signed-out visitors can browse official parts. | Also in This device (a device database change, second implementation, more tests). |
| 3 | What is in the official library at release? | Up to 10 generic entries (materials, bearings, fasteners), each with a cited public source, for you to check before they reach production. | Empty until you supply entries. |

## 1. Categories and technical fields

Every part has the same common fields. **Only the name is required.**

| Common | Notes |
|---|---|
| Name, category, manufacturer, part number | Category defaults to Miscellaneous |
| Mass | Per unit |
| Price | Pack price, currency, units per pack, date. Unit price is calculated, not stored |
| Links | Manufacturer link; supplier name and link |
| Notes, custom attributes | Attributes: name, type (text, number, yes/no), value, optional unit; at most 50 |

Category fields are all optional. "Key" fields show in the table and at the top of the form; the rest are under Advanced.

| Category | Key fields | Advanced fields |
|---|---|---|
| Motor | KV, rated voltage, free speed, stall torque | type (brushed, brushless), stall current, free current, max current, integrated ratio, figures at (motor or output), shaft diameter, shaft type |
| Gearbox | ratio, efficiency, max torque | stages, max input speed, input shaft, output shaft |
| ESC | min voltage, max voltage, continuous current | peak current, channels, BEC voltage, BEC current |
| Battery | chemistry, series, capacity, C rating | parallel, burst C rating, connector |
| Wheel | diameter, width, bore | material, friction coefficient (My parts only: it is an estimate) |
| Gear / pulley | kind, teeth, bore | tooth size (module or DP), belt pitch, profile, width |
| Belt | profile, pitch, teeth | length, width |
| Bearing | bore, outer diameter, width | type |
| Fastener | thread, length, head | drive, material, grade |
| Receiver | protocol, channels | min voltage, max voltage |
| Electronics | min voltage, max voltage | current, function |
| Raw material | density, form | alloy or grade, thickness, width, length; price per stock unit or per kg |
| Custom part (My parts only) | material, method | |
| Miscellaneous | | custom attributes only |

Stall torque, free speed and stall current are at the rated voltage.

**Units.** Values are stored in SI, with the unit you typed remembered per field. Tables use your preferred units so a column compares like with like; the detail view and the form show the unit as entered.

| Quantity | Units |
|---|---|
| Mass | g, kg, oz, lb |
| Length | mm, cm, m, in, ft |
| Torque | N·m, N·cm, kg·cm, oz·in, lb·in, lb·ft |
| Speed, KV | rpm, rad/s; rpm/V |
| Voltage, current | V; mA, A |
| Capacity | mAh, Ah |
| Density | g/cm³, kg/m³, lb/in³ |
| Tooth size | module (mm), DP |

A blank field is left out of the record. It shows as "—", never as 0. Custom attribute units are kept as typed and not converted.

Categories are defined once, in code (`src/domain/library/`). The form, table, server validation and later calculators all read that one definition. Adding a category or field needs no database migration.

## 2. Database schema

Migration `0005_components.sql`. Two tables with the same shared columns, so access rules stay simple.

| Shared column | Type |
|---|---|
| `category`, `manufacturer`, `name`, `part_number`, `notes` | text, length-checked |
| `mass_kg` | double, ≥ 0, nullable |
| `price` | jsonb: amountMinor, currency, unitsPerPack or perKg, asOf |
| `links` | jsonb: manufacturerUrl, supplier, supplierUrl |
| `specs` | jsonb: `{ "stallTorque": { "value": 1.2, "unit": "kg·cm" } }`, value in SI |
| `attributes`, `source` | jsonb |
| `schema_version` | int |

- **`official_components`**: `id` text (`gl:bearing/…`, permanent), shared columns, `source` required (link or description, plus date retrieved), `revision`, `revision_date`, `revision_note`, `discontinued`.
- **`components`** (My parts): primary key `(workspace_id, id uuid)`, shared columns, `derived_from` and `derived_revision`, `version`, `created_at`, `updated_at`, `updated_by`, `deleted_at`. Cascades with the workspace, so account deletion removes parts.
- **`library_meta`**: one row holding the library version.

Rules in the database: RLS enabled and forced on all three. The API role has **only `SELECT`** on `official_components` and `library_meta`. On `components` it follows the robot rules (members read, owners and editors write, delete only from Trash). A trigger limits a workspace to 2,000 parts; size checks cap each record.

**API**

| Route | Who |
|---|---|
| `GET /library?have=<version>` | anyone; rate limited; answers "unchanged" if the version matches |
| `GET /v1/workspaces/:id/components` (pages of 1,000) | members |
| `POST`, `PATCH`, `DELETE …/components` | owners and editors; client-chosen id, version checks, as for robots |
| `POST …/components/import` | for backup files, in batches of 100 |

## 3. Page layout

A **Parts** item joins the sidebar (`/parts`, `/parts/:id`).

```
Parts                                                          [+ Add part]
[All] [Official] [My parts]   [Search…        ] [Category ▾] [Manufacturer ▾]
──────────────────────────────────────────────────────────────────────────────
Name · part number          Category   Manufacturer    Mass    Price   Source
Example motor · EX-1        Motor      Example Co      32 g    $18.00  Official
Wedge bracket               Custom     —               210 g   —       Mine
──────────────────────────────────────────────────────────────────────────────
12 parts                                                            Trash (1)
```

(Rows are illustrations, not data.)

- Search covers name, part number and manufacturer. Search and filters run in the browser and are instant. Columns sort.
- Choosing a category replaces the Category column with its key fields (Motor: KV, voltage, free speed, stall torque).
- On a phone each row condenses to name, category, mass and price; no sideways page scroll.
- **Detail page:** name, source badge, actions; common fields; Specifications; Advanced (collapsed); Custom attributes; Links; then Source (official: link or description, date retrieved, revision and note) or "Copied from …".
- Signed out or on This device: official parts, plus a line saying My parts are kept in an account. Without a connection: a plain "Official parts need a connection" message. The library is held in memory only.

## 4. Add and edit workflows

- **Quick add:** Add part → Name, Category (preset from the filter), Mass, Price → Save. A name alone is enough.
- **More details** (collapsed in the same form): manufacturer, part number, links, category fields, Advanced, custom attributes, notes.
- **Edit:** same form from the detail page, explicit Save. Only changed fields are sent, with the version; a clash offers "Use the latest" or "Save mine over it"; a failed save keeps your input.
- **Change category:** values that do not belong to the new category become custom attributes, so nothing is lost.
- **Copy to My parts** (official): makes your own editable copy, records which part and revision it came from, and shows "Based on official part (rev N); your values may differ". The official entry is unchanged.
- **Duplicate** (My parts): independent copy.
- **Remove:** to Trash, restore, or delete forever after confirmation.

## 5. Official library administration

You are the only administrator: it takes the database owner connection, which exists only on your computer.

1. Edit `db/seed/library/<category>.json`, writing values in the units the source uses. Raise `revision` on any entry you change.
2. `npm run library:check` validates shape, unique ids, units, links and that every entry has a source. CI runs it on every push (B1).
3. `node --env-file=.env db/library.ts` shows what would change on development; add `--apply` to write it.
4. Review it in the app, then run the same with `.env.production`.

One transaction applies the change and raises the library version. Nothing is ever deleted: an entry removed from the files is marked discontinued. The script refuses a changed entry whose revision did not go up. Your copies and, later, BOM snapshots are never touched.

## 6. BOM and calculator integration (design now, build later)

- A BOM line (1.10) stores `componentRef {source: official | mine, id}` and a **snapshot** of the part. Library edits change no robot until you choose "Update from library" and review the differences.
- The picker (1.10) reuses the Parts table in a dialog.
- Spec keys (`motor.stallTorque`, `battery.capacity`, …) are a stable contract: never renamed without a schema version change. Calculators link inputs to them, with the SI value ready to use.

| Calculator | Reads |
|---|---|
| Drivetrain | motor electrical and speed fields, integrated ratio and "figures at"; gearbox ratio and efficiency; wheel diameter and friction; battery |
| Battery and electrical | battery fields; ESC, motor and receiver voltage and current limits |
| Material weight, manufacturing cost | material density and price |

## 7. Seed library structure

```
db/seed/library/
  material.json   bearing.json   fastener.json
  motor.json      esc.json       battery.json   wheel.json   receiver.json
```

Each file is a list. A file is added only when it has a real, checked entry. Entry shape:

```json
{
  "id": "gl:<category>/<manufacturer>-<part>",
  "category": "…", "name": "…", "manufacturer": "…", "partNumber": "…",
  "specs": { "<field>": { "value": 0, "unit": "…" } },
  "source": { "url": "…", "retrievedOn": "YYYY-MM-DD" },
  "revision": 1, "revisionDate": "YYYY-MM-DD"
}
```

Facts only: no manufacturer images, logos or copied descriptions, and unknown values are left out. For recommendation 3, I would fetch each value from its cited source and show you the file; no value from memory. Prices are left out of the official seed because they go stale.

## 8. Testing and security

**Security**
- Official data is read-only to the API by database grant, not only by code.
- My parts are isolated by workspace in the database; a part you cannot see answers "not found".
- Strict server validation: unknown fields refused, specs checked against the category, finite numbers only, `http(s)` links only, size and count limits.
- Text is shown as text; outside links open without passing a referrer or window handle.
- The public library route reads only official tables and has its own rate limit.
- No secrets in the repository or build; registration stays closed.

**Tests**
- *Domain:* category definitions, unit conversions both ways, validation, blank fields.
- *Database:* outsider, viewer, pending and blocked users; the API role cannot write official tables; quota; cascade on account deletion.
- *API:* strict bodies, version conflicts, repeated create, paging, public route and its limit.
- *Library files:* duplicate ids, missing source, bad units and a missing revision bump are rejected.
- *Browser:* browse signed out; search and filters; add with only a name; category fields; copy an official part and edit it without changing the original; Trash; disconnected; phone width; accessibility in both themes.
- *Backups:* round trip of My parts; older files still open.
- Then, as usual: `npm run check`, development first, production, real-browser test, Actions and live site.

**Backups.** The file format goes to version 2 and includes My parts. "Add from a backup file" adds them to My parts, skipping ids already there. Restoring such a file on This device says plainly how many parts will not be restored there.

Acceptance: B1 and B7 (the BOM half of B7 is tested in 1.10), E1, E2 and E11 extended to parts.

## 9. Changes to the specification

| Change | Why |
|---|---|
| Separate manufacturer and supplier links instead of one product link; a notes field | Your requirements |
| Materials are parts in the Raw material category; no `materials` table | One structure |
| No `app_admins` table until an admin screen exists | Nothing would use it |
| My parts exist only in the account (section 5 lists a device table) | Cloud-first (O18) |
| Motor type, and price per kg for raw material | Needed by later calculators |
| Backup format version 2 | My parts must be backed up |
