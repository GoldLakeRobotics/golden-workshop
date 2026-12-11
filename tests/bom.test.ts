import { describe, expect, it } from 'vitest'
import { copySubtree, formatUnitMoney, lineInputSchema, newLine, positionBetween, rollUp, standing, Tree, type BomLine, type LineInput } from '../src/domain/bom'
import { parseMass } from '../src/domain/units'
import { moneyCellText, parseMoneyText } from '../src/features/bom/format'
import { summarize } from '../src/features/bom/totals'

let n = 0
const make = (id: string, parentId: string | null, extra: Partial<LineInput> = {}): BomLine => ({ ...newLine('robot', id, parentId, ++n, extra), id })
const usd = (minor: number) => ({ minor, currency: 'USD' })
const eur = (minor: number) => ({ minor, currency: 'EUR' })

/**
 * Worked by hand. Masses in kg, money in minor units.
 *  Drivetrain
 *    Gearbox   x2 +1 spare, est 0.4, measured 0.395, $60.00
 *    Wheel     x4 +2 spare, est 0.09, $12.00
 *    Screw     x8, est 0.002, $5.00 for a pack of 100 (5 per screw)
 *  Weapon      +1 spare, measured 1.2 (replaces what is below)
 *    Bar       est 1.0, $40.00
 *    Shaft     est 0.3, $25.00, paid $30.00
 *  Frame
 *    Plate     x2, est 0.5, no price
 *    Bracket   x4, no mass, EUR 2.00
 *  Battery     est 0.3, $50.00, paid $48.00
 *  Camera      optional, not included, est 0.2, $20.00
 */
function robot(): BomLine[] {
  return [
    make('drive', null, { kind: 'assembly' }),
    make('gearbox', 'drive', { quantity: 2, spareQuantity: 1, estimatedMassKg: 0.4, measuredMassKg: 0.395, price: usd(6000) }),
    make('wheel', 'drive', { quantity: 4, spareQuantity: 2, estimatedMassKg: 0.09, price: usd(1200) }),
    make('screw', 'drive', { quantity: 8, estimatedMassKg: 0.002, price: usd(500), unitsPerPack: 100 }),
    make('weapon', null, { kind: 'assembly', spareQuantity: 1, measuredMassKg: 1.2 }),
    make('bar', 'weapon', { estimatedMassKg: 1.0, price: usd(4000) }),
    make('shaft', 'weapon', { estimatedMassKg: 0.3, price: usd(2500), paid: usd(3000) }),
    make('frame', null, { kind: 'assembly' }),
    make('plate', 'frame', { quantity: 2, estimatedMassKg: 0.5 }),
    make('bracket', 'frame', { quantity: 4, price: eur(200) }),
    make('battery', null, { estimatedMassKg: 0.3, price: usd(5000), paid: usd(4800) }),
    make('camera', null, { optional: true, estimatedMassKg: 0.2, price: usd(2000) }),
  ]
}

describe('weight', () => {
  const { totals, results, withoutMass } = rollUp(robot())

  it('prefers the measured mass, and keeps both', () => {
    expect(results.get('gearbox')!.unitMass).toEqual({ kg: 0.395, missing: 0, from: 'measured' })
    expect(robot()[1]!.estimatedMassKg).toBe(0.4) // the estimate is still there
    expect(totals.weight.known).toBeCloseTo(0.79 + 0.36 + 0.016 + 1.2 + 1.0 + 0.3, 9)
    expect(totals.weightEstimated.known).toBeCloseTo(0.8 + 0.36 + 0.016 + 1.3 + 1.0 + 0.3, 9)
  })

  it('rolls assemblies up from quantities per parent instance, and shows unit and total apart', () => {
    expect(results.get('drive')!.unitMass.kg).toBeCloseTo(1.166, 9)
    const doubled = rollUp([make('a', null, { kind: 'assembly', quantity: 3 }), make('b', 'a', { quantity: 2, estimatedMassKg: 0.5 })])
    expect(doubled.results.get('a')!.unitMass.kg).toBe(1) // one assembly
    expect(doubled.totals.weight.known).toBe(3) // three assemblies
  })

  it('lets a measured assembly replace its sub-lines without counting both', () => {
    expect(results.get('weapon')!.unitMass).toEqual({ kg: 1.2, missing: 0, from: 'measured' })
    expect(results.get('bar')!.massReplaced).toBe(true)
    expect(results.get('drive')!.massReplaced).toBe(false)
  })

  it('leaves spare parts out of the robot weight', () => {
    const none = rollUp(robot().map((l) => ({ ...l, spareQuantity: 0 })))
    expect(none.totals.weight.known).toBeCloseTo(totals.weight.known, 9)
    expect(results.get('wheel')!.spares).toBe(2)
  })

  it('does not count a missing mass as zero, and says the total is incomplete', () => {
    expect(totals.weight.missing).toBe(1)
    expect(withoutMass).toEqual(['bracket'])
    expect(results.get('bracket')!.unitMass.from).toBe('none')
    expect(results.get('frame')!.unitMass).toMatchObject({ kg: 1, missing: 1, from: 'children' })
    const zero = rollUp([make('z', null, { estimatedMassKg: 0 })])
    expect(zero.totals.weight).toEqual({ known: 0, missing: 0 }) // zero is a known value
  })

  it('counts an optional line only when it is included', () => {
    expect(results.get('camera')!.excluded).toBe(true)
    expect(totals.excludedLines).toBe(1)
    const lines = robot().map((l) => (l.id === 'camera' ? { ...l, included: true } : l))
    expect(rollUp(lines).totals.weight.known).toBeCloseTo(totals.weight.known + 0.2, 9)
    expect(rollUp(robot(), { countOptional: true }).totals.weight.known).toBeCloseTo(totals.weight.known + 0.2, 9)
  })

  it('leaves everything below an excluded line out', () => {
    const r = rollUp([make('o', null, { kind: 'assembly', optional: true }), make('c', 'o', { estimatedMassKg: 9, price: usd(900) })])
    expect(r.totals.weight).toEqual({ known: 0, missing: 0 })
    expect(r.totals.expected).toEqual({ known: {}, missing: 0 })
  })
})

describe('cost', () => {
  const { totals, results, withoutPrice } = rollUp(robot())

  it('prices a pack per unit', () => {
    expect(results.get('screw')!.unitCost.amounts).toEqual({ USD: 5 })
    const four = rollUp([make('s', null, { quantity: 4, price: usd(500), unitsPerPack: 100 })])
    expect(four.totals.installedValue.known.USD).toBe(20) // 4% of the pack
  })

  it('adds installed and spare units into the estimate, per currency, and keeps them apart', () => {
    expect(totals.installedValue.known).toEqual({ USD: 28340, EUR: 800 })
    expect(totals.spareValue.known.USD).toBe(14900)
    expect(totals.spareValue.known.EUR ?? 0).toBe(0)
    expect(totals.estimated.known).toEqual({ USD: 43240, EUR: 800 })
  })

  it('keeps what was paid apart from the estimate and prefers it in the expected total', () => {
    expect(totals.spent).toEqual({ USD: 7800 })
    expect(totals.expected.known).toEqual({ USD: 41040, EUR: 800 })
  })

  it('does not count a missing price as zero', () => {
    expect(totals.estimated.missing).toBe(1)
    expect(totals.expected.missing).toBe(1)
    expect(withoutPrice).toEqual(['plate'])
    // A line that was paid for needs no price to count.
    const paid = rollUp([make('p', null, { paid: usd(900) })])
    expect(paid.totals.expected).toEqual({ known: { USD: 900 }, missing: 0 })
    expect(paid.totals.estimated.missing).toBe(1)
  })

  it('lets the price or amount paid on an assembly replace what is below, once', () => {
    const lines = [
      make('a', null, { kind: 'assembly', price: usd(10000), paid: usd(9000) }),
      make('x', 'a', { quantity: 2, price: usd(1000), paid: usd(1500) }),
      make('y', 'a', { price: usd(2000) }),
    ]
    const r = rollUp(lines)
    expect(r.totals.estimated.known).toEqual({ USD: 10000 })
    expect(r.totals.spent).toEqual({ USD: 9000 })
    expect(r.totals.expected.known).toEqual({ USD: 9000 })
    expect(r.results.get('x')).toMatchObject({ costReplaced: true, paidReplaced: true })
    const priceOnly = rollUp(lines.map((l) => (l.id === 'a' ? { ...l, paid: null } : l)))
    expect(priceOnly.totals.expected.known).toEqual({ USD: 10000 })
    expect(priceOnly.totals.spent).toEqual({ USD: 1500 }) // what is paid below still counts as spent
  })

  it('gives a spare assembly its sub-lines', () => {
    const r = rollUp([make('a', null, { kind: 'assembly', quantity: 2, spareQuantity: 1 }), make('b', 'a', { quantity: 3, spareQuantity: 1, price: usd(100) })])
    expect(r.results.get('b')).toMatchObject({ installed: 6, spares: 1 + 3 * 1 })
    expect(r.totals.estimated.known).toEqual({ USD: (6 + 4) * 100 })
  })
})

describe('limits', () => {
  it('reports over, within and at most', () => {
    expect(standing({ known: 5.1, missing: 0 }, 5)).toEqual({ state: 'over', by: expect.closeTo(0.1, 9) })
    expect(standing({ known: 5.1, missing: 2 }, 5).state).toBe('over') // a known sum over the limit is over
    expect(standing({ known: 4, missing: 0 }, 5)).toEqual({ state: 'within', left: 1 })
    expect(standing({ known: 4, missing: 1 }, 5)).toEqual({ state: 'atMost', left: 1 }) // never "within"
    expect(standing({ known: 5, missing: 0 }, 5)).toEqual({ state: 'within', left: 0 })
    expect(standing({ known: 4, missing: 0 }, null)).toEqual({ state: 'none' })
  })
})

describe('tree', () => {
  const lines = [make('a', null), make('b', 'a'), make('c', 'b'), make('d', null)]
  const tree = new Tree(lines)

  it('refuses a move inside itself or below its own sub-lines', () => {
    const [a, b, c] = [tree.byId.get('a')!, tree.byId.get('b')!, tree.byId.get('c')!]
    expect(tree.canMoveUnder(a, 'a')).toBe(false)
    expect(tree.canMoveUnder(a, 'c')).toBe(false)
    expect(tree.canMoveUnder(b, 'c')).toBe(false)
    expect(tree.canMoveUnder(c, null)).toBe(true)
    expect(tree.canMoveUnder(c, 'd')).toBe(true)
  })

  it('refuses nesting deeper than 10 levels', () => {
    const chain = Array.from({ length: 10 }, (_, i) => make(`n${i}`, i ? `n${i - 1}` : null))
    const deep = new Tree([...chain, make('x', null)])
    expect(deep.depth(deep.byId.get('n9')!)).toBe(10)
    expect(deep.canMoveUnder(deep.byId.get('x')!, 'n9')).toBe(false)
    expect(deep.canMoveUnder(deep.byId.get('x')!, 'n8')).toBe(true)
  })

  it('copies a subtree with new ids and the same shape', () => {
    let k = 0
    const copy = copySubtree(tree, 'a', null, 9, () => `new${++k}`)
    expect(copy.map((l) => [l.id, l.parentId])).toEqual([['new1', null], ['new2', 'new1'], ['new3', 'new2']])
    expect(copy[0]!.position).toBe(9)
    expect(lines.map((l) => l.id)).toEqual(['a', 'b', 'c', 'd'])
  })

  it('never loses a line whose parent is missing, and ignores a cycle', () => {
    const orphan = new Tree([make('o', 'gone')])
    expect(orphan.children(null).map((l) => l.id)).toEqual(['o'])
    const loop = rollUp([make('p', 'q', { estimatedMassKg: 1 }), make('q', 'p', { estimatedMassKg: 1 })])
    expect(loop.totals.weight).toEqual({ known: 0, missing: 0 })
  })

  it('finds a position between neighbours', () => {
    expect(positionBetween(undefined, undefined)).toBe(1)
    expect(positionBetween(2, undefined)).toBe(3)
    expect(positionBetween(undefined, 2)).toBe(1)
    expect(positionBetween(1, 2)).toBe(1.5)
  })
})

describe('entry', () => {
  it('needs only a name', () => {
    expect(lineInputSchema.safeParse({ ...newLine('r', 'Bolt', null, 1) }).success).toBe(true)
    expect(lineInputSchema.safeParse({ ...newLine('r', '  ', null, 1) }).success).toBe(false)
  })

  it('reads masses with or without a unit', () => {
    expect(parseMass('12 oz', 'g')).toBeCloseTo(0.340194, 5)
    expect(parseMass('0.3lb', 'g')).toBeCloseTo(0.136078, 5)
    expect(parseMass('250', 'g')).toBe(0.25)
    expect(parseMass('', 'g')).toBeNull()
    expect(parseMass('12 stone', 'g')).toBeUndefined()
    expect(parseMass('-1', 'g')).toBeUndefined()
  })

  it('shows fractions of a cent', () => {
    expect(formatUnitMoney(5, 'USD', 'en-US')).toBe('$0.05')
    expect(formatUnitMoney(5.25, 'USD', 'en-US')).toBe('$0.0525')
    expect(formatUnitMoney(6000, 'USD', 'en-US')).toBe('$60.00')
  })
})

describe('what the screens say', () => {
  const settings = { robotMassUnit: 'kg' as const, partMassUnit: 'g' as const, lengthUnit: 'mm' as const, currency: 'USD', weightClasses: [] }

  it('reads money with an optional symbol and currency code', () => {
    expect(parseMoneyText('12.50', 'USD')).toEqual({ minor: 1250, currency: 'USD' })
    expect(parseMoneyText('$12', 'USD')).toEqual({ minor: 1200, currency: 'USD' })
    expect(parseMoneyText('12.5 eur', 'USD')).toEqual({ minor: 1250, currency: 'EUR' })
    expect(parseMoneyText('500', 'JPY')).toEqual({ minor: 500, currency: 'JPY' })
    expect(parseMoneyText('', 'USD')).toBeNull()
    for (const bad of ['abc', '1.234', '12 dollars', '.', 'EUR']) expect(parseMoneyText(bad, 'USD'), bad).toBeUndefined()
    expect(moneyCellText({ minor: 1250, currency: 'EUR' }, 'USD')).toBe('12.50 EUR')
    expect(moneyCellText({ minor: 1250, currency: 'USD' }, 'USD')).toBe('12.50')
  })

  it('says over, left, at least and at most in plain words', () => {
    const lines = [make('a', null, { estimatedMassKg: 1.2, price: usd(10000) }), make('b', null, { estimatedMassKg: 0.1 })]
    const ok = summarize(lines, { weightLimitKg: 1.36, budget: usd(20000) }, settings, false, 'en-US')
    expect(ok.weight).toMatchObject({ value: '1.3 kg', limit: '1.36 kg', left: '0.06 kg left', tone: 'ok', missing: 0 })
    expect(ok.cost).toMatchObject({ estimated: 'at least $100.00', expected: 'at least $100.00', budget: '$200.00', left: 'at most $100.00 left', tone: 'warn', missing: 1 })
    const over = summarize(lines, { weightLimitKg: 1, budget: usd(5000) }, settings, false, 'en-US')
    expect(over.weight).toMatchObject({ left: '0.3 kg over the limit', tone: 'over' })
    expect(over.cost.left).toBe('$50.00 over budget')
    const gap = summarize([...lines, make('c', null)], { weightLimitKg: 1.36, budget: null }, settings, false, 'en-US')
    expect(gap.weight).toMatchObject({ value: 'at least 1.3 kg', left: 'at most 0.06 kg left', tone: 'warn', missing: 1 })
    expect(gap.cost).toMatchObject({ budget: null, left: '' })
  })

  it('shows estimates apart only when a measurement changes the answer, and never mixes currencies', () => {
    const lines = [make('a', null, { estimatedMassKg: 1, measuredMassKg: 1.1, price: eur(500) }), make('b', null, { price: usd(300), paid: usd(250) })]
    const s = summarize(lines, { weightLimitKg: null, budget: usd(1000) }, settings, false, 'en-US')
    expect(s.weight).toMatchObject({ value: 'at least 1.1 kg', estimated: 'at least 1 kg', limit: null, left: '', tone: 'none' })
    expect(s.cost.estimated).toBe('$3.00 + €5.00')
    expect(s.cost.spent).toBe('$2.50')
    expect(s.cost.expected).toBe('$2.50 + €5.00')
    expect(s.cost.note).toMatch(/EUR not converted/)
    expect(s.cost.left).toBe('$7.50 left')
  })
})
