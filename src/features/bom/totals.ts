// The headline weight and cost figures of a BOM, worded for people (specification sections 7 and 8).
import { rollUp, standing, type Amounts, type BomLine, type Rollup, type Standing } from '../../domain/bom'
import type { Money } from '../../domain/money'
import type { Settings } from '../../domain/settings'
import { formatQuantity } from '../../domain/units'
import { amountsText } from './format'

export type Tone = 'ok' | 'warn' | 'over' | 'none'
export interface Summary {
  rollup: Rollup
  empty: boolean
  weight: {
    /** "1.23 kg", or "at least 1.23 kg" when lines have no mass. */
    value: string
    estimated: string | null
    limit: string | null
    left: string
    tone: Tone
    missing: number
  }
  cost: {
    estimated: string
    spares: string | null
    spent: string
    expected: string
    budget: string | null
    left: string
    tone: Tone
    missing: number
    /** Amounts in a currency other than the budget's are listed in the totals but not compared. */
    note: string
  }
}

const money = (minor: number, currency: string, locale?: string) => amountsText({ [currency]: minor }, currency, locale)

function wording(s: Standing, show: (n: number) => string, what: string): { left: string; tone: Tone } {
  if (s.state === 'none') return { left: '', tone: 'none' }
  if (s.state === 'over') return { left: `${show(s.by)} over ${what}`, tone: 'over' }
  if (s.state === 'within') return { left: `${show(s.left)} left`, tone: 'ok' }
  return { left: `at most ${show(s.left)} left`, tone: 'warn' }
}

export function summarize(lines: BomLine[], robot: { weightLimitKg: number | null; budget: Money | null }, settings: Settings, countOptional = false, locale?: string): Summary {
  const rollup = rollUp(lines, { countOptional })
  const { totals } = rollup
  const unit = settings.robotMassUnit
  const w = totals.weight
  const weight = wording(standing(w, robot.weightLimitKg), (kg) => formatQuantity(kg, unit), 'the limit')
  const measuredAny = lines.some((l) => l.measuredMassKg !== null)
  const differs = Math.abs(totals.weightEstimated.known - w.known) > 1e-9 || totals.weightEstimated.missing !== w.missing

  const budget = robot.budget
  const expected = totals.expected
  const inBudget = budget ? { known: expected.known[budget.currency] ?? 0, missing: expected.missing } : null
  const left = budget && inBudget ? wording(standing(inBudget, budget.minor), (minor) => money(Math.round(minor), budget.currency, locale), 'budget') : { left: '', tone: 'none' as Tone }
  const others = budget ? Object.keys(expected.known).filter((c) => c !== budget.currency && Math.abs(expected.known[c]!) > 1e-9) : []
  const spares = totals.spareValue.known
  const hasSpares = Object.values(spares).some((v) => Math.abs(v) > 1e-9)

  const atLeast = (text: string, missing: number) => (missing ? `at least ${text}` : text)
  return {
    rollup,
    empty: lines.length === 0,
    weight: {
      value: atLeast(formatQuantity(w.known, unit), w.missing),
      estimated: measuredAny && differs ? atLeast(formatQuantity(totals.weightEstimated.known, unit), totals.weightEstimated.missing) : null,
      limit: robot.weightLimitKg === null ? null : formatQuantity(robot.weightLimitKg, unit),
      ...weight,
      missing: w.missing,
    },
    cost: {
      estimated: atLeast(amountsText(totals.estimated.known, settings.currency, locale), totals.estimated.missing),
      spares: hasSpares ? amountsText(spares, settings.currency, locale) : null,
      spent: amountsText(totals.spent as Amounts, settings.currency, locale),
      expected: atLeast(amountsText(expected.known, settings.currency, locale), expected.missing),
      budget: budget ? money(budget.minor, budget.currency, locale) : null,
      ...left,
      missing: expected.missing,
      note: others.length ? `${others.join(', ')} not converted, so not compared with the budget.` : '',
    },
  }
}
