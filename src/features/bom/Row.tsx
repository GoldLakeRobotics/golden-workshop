import type { BomRow, LineChanges } from '../../cloud/bom'
import type { BomLine, LineResult } from '../../domain/bom'
import type { MassUnit } from '../../domain/units'
import { parseAmount, parseMass } from '../../domain/units'
import { Cell } from './Cell'
import { amountsText, massText, moneyCellText, parseMoneyText } from './format'

export const COLS = { name: 0, qty: 1, spare: 2, est: 3, measured: 4, price: 5, paid: 6 }
export const hideOnPhone = 'hidden md:table-cell'
export const COLUMN_COUNT = 10

/** One line of the table. The cells that are not sums are edited in place. */
export function Row({ line, depth, index, result, hasChildren, open, selected, editable, partUnit, currency, change, onToggle, onDetails, onSelect }: {
  line: BomRow
  depth: number
  index: number
  result: LineResult | undefined
  hasChildren: boolean
  open: boolean
  selected: boolean
  editable: boolean
  partUnit: MassUnit
  currency: string
  change: (line: BomLine, changes: LineChanges, label?: string) => void
  onToggle: () => void
  onDetails: () => void
  onSelect: () => void
}) {
  const excluded = result?.excluded ?? false
  const unit = result?.unitMass
  const lineKg = unit ? line.quantity * unit.kg : 0
  const lineCost = result && result.unitCost.from !== 'none' ? Object.fromEntries(Object.entries(result.unitCost.amounts).map(([c, m]) => [c, m * line.quantity])) : null
  const derivedPrice = line.price !== null && line.unitsPerPack > 1
  const sums = hasChildren && !line.price
  const dis = !editable
  const atLeast = (missing: number | undefined) => ((missing ?? 0) > 0 ? '≥ ' : '')

  return (
    <tr data-line={line.id} data-selected={selected} className={excluded ? 'text-muted' : undefined} onFocusCapture={onSelect} onClick={onSelect}>
      <td>
        <div className="flex items-center" style={{ paddingLeft: `${depth * 16}px` }}>
          {hasChildren ? (
            <button type="button" className="icon-button p-1" aria-expanded={open} aria-label={`${open ? 'Collapse' : 'Expand'} ${line.name}`} onClick={onToggle}>
              {open ? '▾' : '▸'}
            </button>
          ) : (
            <span className="inline-block w-6 shrink-0" aria-hidden />
          )}
          <Cell
            text
            label={`Name of ${line.name}`}
            value={line.name}
            row={index}
            col={COLS.name}
            disabled={dis}
            commit={(t) => {
              if (t.trim() === '') return 'Enter a name.'
              if (t.trim().length > 120) return 'Use at most 120 characters.'
              change(line, { name: t.trim() }, `rename ${line.name}`)
            }}
          />
          {line.optional && (
            <button
              type="button"
              className="tool ml-1 shrink-0"
              aria-pressed={line.included}
              disabled={dis}
              title="Optional part: it counts only when included"
              onClick={() => change(line, { included: !line.included }, `${line.included ? 'exclude' : 'include'} ${line.name}`)}
            >
              {line.included ? 'Included' : 'Not counted'}
            </button>
          )}
        </div>
      </td>
      <td>
        <Cell
          label={`Quantity of ${line.name}`}
          value={String(line.quantity)}
          row={index}
          col={COLS.qty}
          disabled={dis}
          commit={(t) => {
            const n = parseAmount(t)
            if (n == null || n <= 0) return 'Quantity must be above zero.'
            if (n > 100_000) return 'Use at most 100,000.'
            change(line, { quantity: n }, `quantity of ${line.name}`)
          }}
        />
      </td>
      <td className={hideOnPhone}>
        <Cell
          label={`Spares of ${line.name}`}
          value={line.spareQuantity ? String(line.spareQuantity) : ''}
          placeholder="0"
          row={index}
          col={COLS.spare}
          disabled={dis}
          commit={(t) => {
            const n = parseAmount(t)
            if (n === undefined || (n ?? 0) > 100_000) return 'Enter a number of spares, or leave it empty.'
            change(line, { spareQuantity: n ?? 0 }, `spares of ${line.name}`)
          }}
        />
      </td>
      <td className={hideOnPhone}>
        {sums ? (
          <span className="cell-derived" title="Added up from the lines below">
            {unit && unit.from === 'children' ? `${atLeast(unit.missing)}${massText(unit.kg, partUnit)}` : ''}
          </span>
        ) : (
          <Cell
            label={`Estimated weight of ${line.name}`}
            value={massText(line.estimatedMassKg, partUnit, 4)}
            row={index}
            col={COLS.est}
            disabled={dis}
            commit={(t) => {
              const kg = parseMass(t, partUnit)
              if (kg === undefined) return 'Enter a weight like 12 or 12 oz.'
              change(line, { estimatedMassKg: kg }, `weight of ${line.name}`)
            }}
          />
        )}
      </td>
      <td className={hideOnPhone}>
        <Cell
          label={`Measured weight of ${line.name}`}
          value={massText(line.measuredMassKg, partUnit, 4)}
          row={index}
          col={COLS.measured}
          disabled={dis}
          commit={(t) => {
            const kg = parseMass(t, partUnit)
            if (kg === undefined) return 'Enter a weight like 12 or 12 oz.'
            change(line, { measuredMassKg: kg }, `measured weight of ${line.name}`)
          }}
        />
      </td>
      <td className={hideOnPhone}>
        {derivedPrice || sums ? (
          <span className="cell-derived" title={derivedPrice ? `Pack price ÷ ${line.unitsPerPack}. Change it in the details.` : 'Added up from the lines below'}>
            {result && result.unitCost.from !== 'none' ? `${result.unitCost.missing ? '≥ ' : ''}${amountsText(result.unitCost.amounts, currency)}` : ''}
          </span>
        ) : (
          <Cell
            label={`Cost each of ${line.name}`}
            value={moneyCellText(line.price, currency)}
            row={index}
            col={COLS.price}
            disabled={dis}
            commit={(t) => {
              const price = parseMoneyText(t, currency)
              if (price === undefined) return 'Enter an amount like 12.50.'
              change(line, { price }, `price of ${line.name}`)
            }}
          />
        )}
      </td>
      <td className={hideOnPhone}>
        <Cell
          label={`Amount paid for ${line.name}`}
          value={moneyCellText(line.paid, currency)}
          row={index}
          col={COLS.paid}
          disabled={dis}
          commit={(t) => {
            const paid = parseMoneyText(t, currency)
            if (paid === undefined) return 'Enter an amount like 12.50.'
            change(line, { paid }, `amount paid for ${line.name}`)
          }}
        />
      </td>
      <td className="px-1.5 text-right" data-col="line-weight">
        {excluded ? (
          <span className="text-muted">not counted</span>
        ) : result?.massReplaced ? (
          <span className="text-muted" title="Included in the measured weight of an assembly above">
            in assembly
          </span>
        ) : unit && unit.from === 'none' ? (
          <span className="text-muted" title="No weight yet">
            —
          </span>
        ) : (
          <span title={unit?.from === 'measured' ? 'Measured weight' : undefined}>
            {atLeast(unit?.missing)}
            {massText(lineKg, partUnit)}
            {unit?.from === 'measured' ? ' ✓' : ''}
          </span>
        )}
      </td>
      <td className="px-1.5 text-right" data-col="line-cost">
        {excluded ? (
          <span className="text-muted">not counted</span>
        ) : result?.costReplaced ? (
          <span className="text-muted" title="Included in the price of an assembly above">
            in assembly
          </span>
        ) : lineCost ? (
          <span>
            {result!.unitCost.missing ? '≥ ' : ''}
            {amountsText(lineCost, currency)}
          </span>
        ) : (
          <span className="text-muted" title="No price yet">
            —
          </span>
        )}
      </td>
      <td className="px-1 text-right">
        <button type="button" className="tool" aria-label={`Details for ${line.name}`} onClick={onDetails}>
          Details
        </button>
      </td>
    </tr>
  )
}
