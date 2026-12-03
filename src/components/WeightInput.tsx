import { useId, useState } from 'react'
import { formatNumber, fromBase, MASS_UNITS, parseAmount, toBase, type MassUnit } from '../domain/units'

export interface Weight {
  /** null = not set; undefined = the text is not a number. */
  kg: number | null | undefined
  text: string
  unit: MassUnit
}

const asText = (kg: number | null | undefined, unit: MassUnit) => (kg == null ? '' : formatNumber(fromBase(kg, unit), 4))

export const weightValue = (kg: number | null, unit: MassUnit): Weight => ({ kg, unit, text: asText(kg, unit) })

/** The stored value changes only when the number is typed; switching units only re-displays it. */
export function WeightInput({ label, value, onChange }: { label: string; value: Weight; onChange: (v: Weight) => void }) {
  const id = useId()
  const [touched, setTouched] = useState(false)
  const invalid = value.kg === undefined
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="flex gap-2">
        <input
          id={id}
          className="input min-w-0 flex-1"
          inputMode="decimal"
          value={value.text}
          aria-invalid={invalid}
          onBlur={() => setTouched(true)}
          onChange={(e) => {
            const amount = parseAmount(e.target.value)
            onChange({ ...value, text: e.target.value, kg: amount == null ? amount : toBase(amount, value.unit) })
          }}
        />
        <select
          className="input"
          aria-label={`${label} unit`}
          value={value.unit}
          onChange={(e) => {
            const unit = e.target.value as MassUnit
            onChange({ kg: value.kg, unit, text: value.kg === undefined ? value.text : asText(value.kg, unit) })
          }}
        >
          {MASS_UNITS.map((u) => (
            <option key={u}>{u}</option>
          ))}
        </select>
      </div>
      {invalid && touched && <p className="error">Enter a number, for example 1.36</p>}
    </div>
  )
}
