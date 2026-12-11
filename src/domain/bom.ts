// Bill of materials: the line record and every rule of specification sections 6, 7 and 8. Pure: no React, no network.
import { z } from 'zod'
import { isCurrencyCode, minorDigits, type Money } from './money'
import { isHttpUrl } from './robot'

export const KINDS = ['cots', 'custom', 'assembly'] as const
export type Kind = (typeof KINDS)[number]
export const KIND_LABELS: Record<Kind, string> = { cots: 'Bought part', custom: 'Made part', assembly: 'Assembly' }
export const MAX_DEPTH = 10
export const MAX_LINES = 2000
export const MAX_PER_REQUEST = 500

/** Suggestions only: the category and method are free text. */
export const CATEGORIES = ['Motor', 'Gearbox', 'ESC', 'Battery', 'Wheel', 'Gear / pulley', 'Belt', 'Bearing', 'Fastener', 'Receiver', 'Electronics', 'Raw material', 'Structure', 'Weapon', 'Miscellaneous']
export const METHODS = ['3D printed', 'Machined', 'Laser cut', 'Waterjet cut', 'Bent sheet', 'Cast', 'Outsourced', 'Other']

const text = (max: number) => z.string().max(max)
const url = z.string().max(2000).refine((v) => v === '' || isHttpUrl(v), 'Use a link starting http:// or https://')
const money = z.object({ minor: z.int().nonnegative().max(Number.MAX_SAFE_INTEGER), currency: z.string().refine(isCurrencyCode) })

export const attributeSchema = z.object({
  name: z.string().trim().min(1, 'Enter a name').max(60),
  type: z.enum(['text', 'number', 'boolean']),
  value: z.union([z.string().max(200), z.number().finite(), z.boolean()]),
  unit: text(20),
})
export type Attribute = z.infer<typeof attributeSchema>

/** What a person edits. Only the name is required. */
export const lineInputSchema = z.object({
  name: z.string().trim().min(1, 'Enter a name').max(120),
  kind: z.enum(KINDS),
  partNumber: text(100),
  manufacturer: text(100),
  category: text(60),
  supplier: text(100),
  material: text(100),
  method: text(100),
  productUrl: url,
  cadUrl: url,
  quantity: z.number().positive('Quantity must be above zero').max(100_000),
  spareQuantity: z.number().min(0).max(100_000),
  optional: z.boolean(),
  included: z.boolean(),
  estimatedMassKg: z.number().min(0).finite().nullable(),
  measuredMassKg: z.number().min(0).finite().nullable(),
  price: money.nullable(),
  unitsPerPack: z.int().min(1).max(1_000_000),
  paid: money.nullable(),
  // Empty until the component library exists (specification section 5).
  componentRef: z.object({ source: z.enum(['official', 'mine']), id: z.string().min(1).max(100) }).nullable(),
  attributes: z.array(attributeSchema).max(50),
  notes: text(10_000),
})
export type LineInput = z.infer<typeof lineInputSchema>

export const lineSchema = lineInputSchema.extend({
  id: z.string().min(1),
  robotId: z.string().min(1),
  parentId: z.string().min(1).nullable(),
  position: z.number().finite(),
})
export type BomLine = z.infer<typeof lineSchema>

export const EMPTY_LINE: LineInput = {
  name: '', kind: 'cots', partNumber: '', manufacturer: '', category: '', supplier: '', material: '', method: '', productUrl: '', cadUrl: '',
  quantity: 1, spareQuantity: 0, optional: false, included: false, estimatedMassKg: null, measuredMassKg: null, price: null, unitsPerPack: 1,
  paid: null, componentRef: null, attributes: [], notes: '',
}

export function newLine(robotId: string, name: string, parentId: string | null, position: number, extra: Partial<LineInput> = {}): BomLine {
  return { ...EMPTY_LINE, ...extra, name, id: crypto.randomUUID(), robotId, parentId, position }
}

// ---- Tree helpers ----------------------------------------------------------------------------------------------------

const byPosition = (a: BomLine, b: BomLine) => a.position - b.position || (a.id < b.id ? -1 : 1)

export class Tree {
  readonly byId = new Map<string, BomLine>()
  private readonly kids = new Map<string | null, BomLine[]>()
  constructor(readonly lines: BomLine[]) {
    for (const line of lines) this.byId.set(line.id, line)
    for (const line of lines) {
      // A line whose parent is not there is shown at the top, never lost.
      const parent = line.parentId !== null && this.byId.has(line.parentId) ? line.parentId : null
      const list = this.kids.get(parent) ?? []
      list.push(line)
      this.kids.set(parent, list)
    }
    for (const list of this.kids.values()) list.sort(byPosition)
  }
  children(id: string | null): BomLine[] {
    return this.kids.get(id) ?? []
  }
  parentOf(line: BomLine): BomLine | null {
    return line.parentId === null ? null : (this.byId.get(line.parentId) ?? null)
  }
  /** The line and everything below it, parents first. */
  subtree(id: string): BomLine[] {
    const root = this.byId.get(id)
    if (!root) return []
    const out: BomLine[] = []
    const seen = new Set<string>()
    const visit = (line: BomLine) => {
      if (seen.has(line.id)) return
      seen.add(line.id)
      out.push(line)
      for (const child of this.children(line.id)) visit(child)
    }
    visit(root)
    return out
  }
  /** Levels above the line, so a top-level line has depth 1. */
  depth(line: BomLine): number {
    let depth = 1
    for (let p = this.parentOf(line); p && depth <= MAX_DEPTH + 1; p = this.parentOf(p)) depth++
    return depth
  }
  /** Levels below the line (0 for a line with no sub-lines). */
  height(id: string): number {
    const below = this.children(id).map((c) => 1 + this.height(c.id))
    return below.length ? Math.max(...below) : 0
  }
  /** Whether `line` may become a child of `parentId` (null = top level) without a cycle or going too deep. */
  canMoveUnder(line: BomLine, parentId: string | null): boolean {
    if (parentId === null) return true
    if (this.subtree(line.id).some((l) => l.id === parentId)) return false
    const parent = this.byId.get(parentId)
    return !!parent && this.depth(parent) + 1 + this.height(line.id) <= MAX_DEPTH
  }
}

/** A position between two neighbours (either may be missing). */
export function positionBetween(before: number | undefined, after: number | undefined): number {
  if (before === undefined && after === undefined) return 1
  if (before === undefined) return after! - 1
  if (after === undefined) return before + 1
  return (before + after) / 2
}
/** Floating positions can run out of room after very many insertions between the same two lines. */
export const tooClose = (a: number, b: number) => Math.abs(a - b) < 1e-6

/** Independent copies of a line and everything below it, with new ids. The copy of the line itself goes under `parentId`. */
export function copySubtree(tree: Tree, id: string, parentId: string | null, position: number, makeId: () => string = () => crypto.randomUUID()): BomLine[] {
  const ids = new Map<string, string>()
  for (const line of tree.subtree(id)) ids.set(line.id, makeId())
  return tree.subtree(id).map((line) => ({
    ...line,
    attributes: line.attributes.map((a) => ({ ...a })),
    id: ids.get(line.id)!,
    parentId: line.id === id ? parentId : ids.get(line.parentId!)!,
    position: line.id === id ? position : line.position,
  }))
}

// ---- Weight and cost -------------------------------------------------------------------------------------------------

/** Minor units per currency. Sums stay fractional (a screw from a pack is a fraction of a cent) and round only for display. */
export type Amounts = Record<string, number>
const add = (into: Amounts, from: Amounts, times = 1) => {
  for (const [currency, minor] of Object.entries(from)) into[currency] = (into[currency] ?? 0) + minor * times
}

export interface MassFigure {
  kg: number
  /** Counted lines below (or this line) without any mass. The figure is then a lower bound. */
  missing: number
  from: 'measured' | 'estimate' | 'children' | 'none'
}
export interface CostFigure {
  amounts: Amounts
  missing: number
  from: 'price' | 'children' | 'none'
}
export interface Total<T> {
  known: T
  missing: number
}

export interface LineResult {
  depth: number
  /** Optional and not included, or below such a line: contributes nothing. */
  excluded: boolean
  /** Counted sub-lines (excluded ones do not count). */
  childCount: number
  /** Covered by a measured mass on a line above. */
  massReplaced: boolean
  /** Covered by a price on a line above. */
  costReplaced: boolean
  /** Covered by an amount paid on a line above. */
  paidReplaced: boolean
  installed: number
  spares: number
  /** Measured first. */
  unitMass: MassFigure
  unitCost: CostFigure
  /** What was paid for this line, or for what is below it when the line has no amount of its own. */
  spent: Amounts
}

export interface BomTotals {
  /** Installed weight, measured values where present. */
  weight: Total<number>
  /** Installed weight from estimates only, ignoring every measurement. */
  weightEstimated: Total<number>
  /** Required (installed + spare) units at the unit cost. */
  estimated: Total<Amounts>
  installedValue: Total<Amounts>
  spareValue: Total<Amounts>
  /** Sum of the amounts paid. Lines with nothing paid add nothing and are not "missing". */
  spent: Amounts
  /** Paid where known, otherwise estimated. */
  expected: Total<Amounts>
  lines: number
  excludedLines: number
}

export interface Rollup {
  results: Map<string, LineResult>
  totals: BomTotals
  /** Counted lines that have no mass (best figure), for pointing the person at them. */
  withoutMass: string[]
  withoutPrice: string[]
}

export function rollUp(lines: BomLine[], options: { countOptional?: boolean } = {}): Rollup {
  const tree = new Tree(lines)
  const results = new Map<string, LineResult>()
  const withoutMass: string[] = []
  const withoutPrice: string[] = []
  const unitCostOf = (l: BomLine) => (l.price ? l.price.minor / l.unitsPerPack : null)
  const isExcluded = (l: BomLine) => l.optional && !l.included && !options.countOptional
  const counted = (id: string) => tree.children(id).filter((c) => !isExcluded(c))

  const memoMass = new Map<string, MassFigure>()
  const mass = (l: BomLine, useMeasured: boolean): MassFigure => {
    const key = `${l.id}:${useMeasured}`
    const known = memoMass.get(key)
    if (known) return known
    let figure: MassFigure
    const kids = counted(l.id)
    if (useMeasured && l.measuredMassKg !== null) figure = { kg: l.measuredMassKg, missing: 0, from: 'measured' }
    else if (kids.length) {
      figure = { kg: 0, missing: 0, from: 'children' }
      for (const k of kids) {
        const m = mass(k, useMeasured)
        figure.kg += k.quantity * m.kg
        figure.missing += m.missing
      }
    } else if (l.estimatedMassKg !== null) figure = { kg: l.estimatedMassKg, missing: 0, from: 'estimate' }
    else figure = { kg: 0, missing: 1, from: 'none' }
    memoMass.set(key, figure)
    return figure
  }

  const memoCost = new Map<string, CostFigure>()
  const cost = (l: BomLine): CostFigure => {
    const known = memoCost.get(l.id)
    if (known) return known
    let figure: CostFigure
    const unit = unitCostOf(l)
    const kids = counted(l.id)
    if (unit !== null) figure = { amounts: { [l.price!.currency]: unit }, missing: 0, from: 'price' }
    else if (kids.length) {
      figure = { amounts: {}, missing: 0, from: 'children' }
      for (const k of kids) {
        const c = cost(k)
        add(figure.amounts, c.amounts, k.quantity)
        figure.missing += c.missing
      }
    } else figure = { amounts: {}, missing: 1, from: 'none' }
    memoCost.set(l.id, figure)
    return figure
  }

  /** Σ of what a line (and below) is worth, given absolute installed and spare units. */
  const worth = (l: BomLine, I: Map<string, number>, S: Map<string, number>, what: { installed: boolean; spares: boolean; paid: boolean }): Total<Amounts> => {
    const out: Total<Amounts> = { known: {}, missing: 0 }
    if (what.paid && l.paid) {
      out.known[l.paid.currency] = l.paid.minor
      return out
    }
    const unit = unitCostOf(l)
    const kids = counted(l.id)
    if (unit !== null) {
      out.known[l.price!.currency] = ((what.installed ? I.get(l.id)! : 0) + (what.spares ? S.get(l.id)! : 0)) * unit
      return out
    }
    if (kids.length) {
      for (const k of kids) {
        const t = worth(k, I, S, what)
        add(out.known, t.known)
        out.missing += t.missing
      }
      return out
    }
    out.missing = 1
    return out
  }

  const spentOf = (l: BomLine): Amounts => {
    if (l.paid) return { [l.paid.currency]: l.paid.minor }
    const out: Amounts = {}
    for (const k of counted(l.id)) add(out, spentOf(k))
    return out
  }

  // Top-down pass: depth, exclusion, installed and spare units, and what a line above replaces.
  const I = new Map<string, number>()
  const S = new Map<string, number>()
  const visit = (l: BomLine, depth: number, parent: LineResult | null, parentLine: BomLine | null, seen: Set<string>) => {
    if (seen.has(l.id)) return
    seen.add(l.id)
    const excluded = isExcluded(l) || (parent?.excluded ?? false)
    const installed = l.quantity * (parentLine ? I.get(parentLine.id)! : 1)
    const spares = l.spareQuantity + l.quantity * (parentLine ? S.get(parentLine.id)! : 0)
    I.set(l.id, installed)
    S.set(l.id, spares)
    const result: LineResult = {
      depth, excluded, childCount: counted(l.id).length,
      massReplaced: !!parent && (parent.massReplaced || (parentLine!.measuredMassKg !== null && !parent.excluded)),
      costReplaced: !!parent && (parent.costReplaced || (parentLine!.price !== null && !parent.excluded)),
      paidReplaced: !!parent && (parent.paidReplaced || (parentLine!.paid !== null && !parent.excluded)),
      installed, spares,
      unitMass: mass(l, true), unitCost: cost(l), spent: spentOf(l),
    }
    results.set(l.id, result)
    for (const c of tree.children(l.id)) visit(c, depth + 1, result, l, seen)
  }
  const seen = new Set<string>()
  for (const root of tree.children(null)) visit(root, 1, null, null, seen)

  const totals: BomTotals = {
    weight: { known: 0, missing: 0 }, weightEstimated: { known: 0, missing: 0 },
    estimated: { known: {}, missing: 0 }, installedValue: { known: {}, missing: 0 }, spareValue: { known: {}, missing: 0 },
    spent: {}, expected: { known: {}, missing: 0 }, lines: 0, excludedLines: 0,
  }
  for (const [, r] of results) {
    if (r.excluded) totals.excludedLines++
    else totals.lines++
  }
  const roots = tree.children(null).filter((r) => !isExcluded(r))
  for (const r of roots) {
    const best = mass(r, true)
    const est = mass(r, false)
    totals.weight.known += r.quantity * best.kg
    totals.weight.missing += best.missing
    totals.weightEstimated.known += r.quantity * est.kg
    totals.weightEstimated.missing += est.missing
    for (const [key, what] of [
      ['estimated', { installed: true, spares: true, paid: false }],
      ['installedValue', { installed: true, spares: false, paid: false }],
      ['spareValue', { installed: false, spares: true, paid: false }],
      ['expected', { installed: true, spares: true, paid: true }],
    ] as const) {
      const t = worth(r, I, S, what)
      add(totals[key].known, t.known)
      totals[key].missing += t.missing
    }
    add(totals.spent, spentOf(r))
  }

  // Lines to point at: counted lines that cause a gap, not assemblies that merely inherit one.
  for (const l of lines) {
    const r = results.get(l.id)
    if (!r || r.excluded) continue
    if (!r.massReplaced && r.unitMass.from === 'none') withoutMass.push(l.id)
    if (!r.costReplaced && r.unitCost.from === 'none') withoutPrice.push(l.id)
  }
  return { results, totals, withoutMass, withoutPrice }
}

// ---- Reading a total against a limit (rule 4.10) ---------------------------------------------------------------------

export type Standing =
  | { state: 'over'; by: number }
  | { state: 'within'; left: number }
  /** Under the limit so far, but values are missing, so it may still be over. */
  | { state: 'atMost'; left: number }
  | { state: 'none' }

export function standing(total: { known: number; missing: number }, limit: number | null): Standing {
  if (limit === null) return { state: 'none' }
  const eps = 1e-9 * Math.max(1, Math.abs(limit))
  if (total.known > limit + eps) return { state: 'over', by: total.known - limit }
  const left = Math.max(0, limit - total.known)
  return total.missing === 0 ? { state: 'within', left } : { state: 'atMost', left }
}

/** Rounds a fractional minor amount for display. */
export const roundMinor = (value: number) => Math.round(value)

/** Money for display where a unit cost may be a fraction of a minor unit ($0.0525 per screw). */
export function formatUnitMoney(minor: number, currency: string, locale?: string): string {
  const digits = minorDigits(currency)
  const major = minor / 10 ** digits
  const extra = Math.abs(minor - Math.round(minor)) > 1e-9 ? 3 : 0
  return new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits + extra }).format(major)
}
export type { Money }
