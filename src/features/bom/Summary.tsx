import { useMemo } from 'react'
import type { BomLine } from '../../domain/bom'
import type { Money } from '../../domain/money'
import type { Settings } from '../../domain/settings'
import { summarize, type Tone } from './totals'

const toneClass: Record<Tone, string> = { ok: '', warn: 'text-muted', over: 'error font-semibold', none: 'text-muted' }

/** Weight against the limit and cost against the budget, in plain words. Incomplete totals say so. */
export function Summary({ robot, lines, settings, countOptional, sticky }: {
  robot: { weightLimitKg: number | null; budget: Money | null }
  lines: BomLine[]
  settings: Settings
  countOptional?: boolean
  sticky?: boolean
}) {
  const s = useMemo(() => summarize(lines, robot, settings, countOptional), [lines, robot, settings, countOptional])
  const { weight: w, cost: c } = s
  return (
    <section aria-label="Totals" className={`mt-3 rounded border border-line bg-panel p-3 ${sticky ? 'sticky bottom-0' : ''}`}>
      <div className="grid gap-x-8 gap-y-2 sm:grid-cols-2">
        <div>
          <p>
            <span className="text-muted">Weight </span>
            <strong data-testid="bom-weight">{w.value}</strong>
            {w.limit ? <span className="text-muted"> of {w.limit}</span> : <span className="text-muted"> (no weight limit set on the robot)</span>}
            {w.left && (
              <span className={`ml-2 ${toneClass[w.tone]}`} data-testid="bom-weight-left">
                · {w.left}
              </span>
            )}
          </p>
          {w.estimated && <p className="text-xs text-muted">From estimates only: {w.estimated}</p>}
          {w.missing > 0 && (
            <p className="text-xs text-muted">
              {w.missing} line{w.missing === 1 ? ' has' : 's have'} no weight yet, so the total is incomplete.
            </p>
          )}
        </div>
        <div>
          <p>
            <span className="text-muted">Estimated cost </span>
            <strong data-testid="bom-estimated">{c.estimated}</strong>
            {c.spares && <span className="text-muted"> (spares {c.spares})</span>}
          </p>
          <p>
            <span className="text-muted">Spent </span>
            <strong data-testid="bom-spent">{c.spent}</strong>
            <span className="text-muted"> · Expected total </span>
            <strong data-testid="bom-expected">{c.expected}</strong>
            {c.budget && <span className="text-muted"> of {c.budget} budget</span>}
            {c.left && (
              <span className={`ml-2 ${toneClass[c.tone]}`} data-testid="bom-budget-left">
                · {c.left}
              </span>
            )}
          </p>
          {c.missing > 0 && (
            <p className="text-xs text-muted">
              {c.missing} line{c.missing === 1 ? ' has' : 's have'} no price or amount paid yet, so cost totals are incomplete.
            </p>
          )}
          {c.note && <p className="text-xs text-muted">{c.note}</p>}
        </div>
      </div>
    </section>
  )
}
