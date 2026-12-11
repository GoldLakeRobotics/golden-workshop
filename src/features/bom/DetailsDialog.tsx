import { useId, useState } from 'react'
import { Dialog } from '../../components/Dialog'
import { WeightInput, weightValue, type Weight } from '../../components/WeightInput'
import { CATEGORIES, KINDS, KIND_LABELS, METHODS, lineInputSchema, type Attribute, type BomLine, type LineInput } from '../../domain/bom'
import { COMMON_CURRENCIES } from '../../domain/money'
import type { Settings } from '../../domain/settings'
import { moneyCellText, parseMoneyText } from './format'

const INPUT_KEYS = Object.keys(lineInputSchema.shape) as (keyof LineInput)[]

/** Everything about one line, for the fields that do not fit the table (and for phones, where this is the edit sheet). */
export function DetailsDialog({ line, settings, canEdit, onSave, onClose }: {
  line: BomLine
  settings: Settings
  canEdit: boolean
  onSave: (changes: Partial<LineInput>) => void
  onClose: () => void
}) {
  const ids = useId()
  const [form, setForm] = useState<LineInput>(() => Object.fromEntries(INPUT_KEYS.map((k) => [k, line[k]])) as unknown as LineInput)
  const [estimated, setEstimated] = useState<Weight>(() => weightValue(line.estimatedMassKg, settings.partMassUnit))
  const [measured, setMeasured] = useState<Weight>(() => weightValue(line.measuredMassKg, settings.partMassUnit))
  const [price, setPrice] = useState(() => moneyCellText(line.price, settings.currency))
  const [paid, setPaid] = useState(() => moneyCellText(line.paid, settings.currency))
  const [quantity, setQuantity] = useState(String(line.quantity))
  const [spare, setSpare] = useState(String(line.spareQuantity))
  const [pack, setPack] = useState(String(line.unitsPerPack))
  const set = <K extends keyof LineInput>(key: K, value: LineInput[K]) => setForm((f) => ({ ...f, [key]: value }))

  const priceMoney = parseMoneyText(price, settings.currency)
  const paidMoney = parseMoneyText(paid, settings.currency)
  const draft = {
    ...form,
    quantity: quantity.trim() === '' ? NaN : Number(quantity),
    spareQuantity: spare.trim() === '' ? 0 : Number(spare),
    unitsPerPack: pack.trim() === '' ? NaN : Number(pack),
    estimatedMassKg: estimated.kg === undefined ? NaN : estimated.kg,
    measuredMassKg: measured.kg === undefined ? NaN : measured.kg,
    price: priceMoney === undefined ? ({ minor: NaN, currency: 'USD' } as never) : priceMoney,
    paid: paidMoney === undefined ? ({ minor: NaN, currency: 'USD' } as never) : paidMoney,
  }
  const parsed = lineInputSchema.safeParse(draft)
  const problem = parsed.success ? '' : (parsed.error.issues[0]?.path[0] === 'price' ? 'Enter the price like 12.50, with a currency code if it is not ' + settings.currency + '.'
    : parsed.error.issues[0]?.path[0] === 'paid' ? 'Enter the amount paid like 12.50.'
    : parsed.error.issues[0]?.path[0] === 'unitsPerPack' ? 'Units per pack must be a whole number of 1 or more.'
    : parsed.error.issues[0]?.path[0] === 'quantity' && !Number.isFinite(draft.quantity) ? 'Enter a quantity.'
    : parsed.error.issues[0]?.message ?? 'Check the fields.')

  const submit = () => {
    if (!parsed.success) return
    const next = parsed.data
    const changes: Partial<LineInput> = {}
    for (const key of INPUT_KEYS) if (JSON.stringify(next[key]) !== JSON.stringify(line[key])) Object.assign(changes, { [key]: next[key] })
    if (Object.keys(changes).length) onSave(changes)
    onClose()
  }
  const text = (key: 'name' | 'partNumber' | 'manufacturer' | 'category' | 'supplier' | 'material' | 'method' | 'productUrl' | 'cadUrl', label: string, list?: string[], hint?: string) => (
    <div className="field" key={key}>
      <label htmlFor={`${ids}-${key}`}>{label}</label>
      <input id={`${ids}-${key}`} className="input" disabled={!canEdit} list={list ? `${ids}-${key}-list` : undefined} value={form[key]} onChange={(e) => set(key, e.target.value)} />
      {list && <datalist id={`${ids}-${key}-list`}>{list.map((o) => <option key={o} value={o} />)}</datalist>}
      {hint && <span className="text-xs text-muted">{hint}</span>}
    </div>
  )
  const attributes = form.attributes
  const setAttribute = (i: number, next: Partial<Attribute>) => set('attributes', attributes.map((a, j) => (j === i ? { ...a, ...next } : a)))

  return (
    <Dialog title={`Details: ${line.name}`} wide onClose={onClose}>
      <form onSubmit={(e) => (e.preventDefault(), submit())}>
        <div className="grid gap-x-3 sm:grid-cols-2">
          {text('name', 'Name')}
          <div className="field">
            <label htmlFor={`${ids}-kind`}>Type</label>
            <select id={`${ids}-kind`} className="input" disabled={!canEdit} value={form.kind} onChange={(e) => set('kind', e.target.value as LineInput['kind'])}>
              {KINDS.map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor={`${ids}-qty`}>Quantity on the robot</label>
            <input id={`${ids}-qty`} className="input" inputMode="decimal" disabled={!canEdit} value={quantity} onChange={(e) => setQuantity(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor={`${ids}-spare`}>Spares (kept aside, not on the robot)</label>
            <input id={`${ids}-spare`} className="input" inputMode="decimal" disabled={!canEdit} value={spare} onChange={(e) => setSpare(e.target.value)} />
          </div>
          <label className="mb-3 flex items-center gap-2">
            <input type="checkbox" disabled={!canEdit} checked={form.optional} onChange={(e) => set('optional', e.target.checked)} /> Optional part
          </label>
          {form.optional && (
            <label className="mb-3 flex items-center gap-2">
              <input type="checkbox" disabled={!canEdit} checked={form.included} onChange={(e) => set('included', e.target.checked)} /> Count it in the totals
            </label>
          )}
        </div>

        <h3 className="section-title mt-2">Weight (each)</h3>
        <div className="grid gap-x-3 sm:grid-cols-2">
          <WeightInput label="Estimated" value={estimated} onChange={setEstimated} />
          <WeightInput label="Measured" value={measured} onChange={setMeasured} />
        </div>
        <p className="mb-3 text-xs text-muted">A measured weight is used instead of the estimate and of anything below it. Both are kept.</p>

        <h3 className="section-title">Cost</h3>
        <div className="grid gap-x-3 sm:grid-cols-3">
          <div className="field">
            <label htmlFor={`${ids}-price`}>Price</label>
            <input id={`${ids}-price`} className="input" inputMode="decimal" disabled={!canEdit} aria-invalid={priceMoney === undefined} value={price} onChange={(e) => setPrice(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor={`${ids}-pack`}>Units per pack</label>
            <input id={`${ids}-pack`} className="input" inputMode="numeric" disabled={!canEdit} value={pack} onChange={(e) => setPack(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor={`${ids}-paid`}>Paid (total)</label>
            <input id={`${ids}-paid`} className="input" inputMode="decimal" disabled={!canEdit} aria-invalid={paidMoney === undefined} value={paid} onChange={(e) => setPaid(e.target.value)} />
          </div>
        </div>
        <p className="mb-3 text-xs text-muted">
          The price is for one pack of the units above, so each costs the price divided by the pack size. “Paid” is what you actually paid for the whole line. Type a currency code after an
          amount (for example 12.50 EUR) if it is not {settings.currency}. Known: {COMMON_CURRENCIES.slice(0, 6).join(', ')}…
        </p>

        <h3 className="section-title">About the part</h3>
        <div className="grid gap-x-3 sm:grid-cols-2">
          {text('partNumber', 'Part number')}
          {text('manufacturer', 'Manufacturer')}
          {text('category', 'Category', CATEGORIES)}
          {text('supplier', 'Supplier')}
          {text('material', 'Material')}
          {text('method', 'Manufacturing method', METHODS)}
          {text('productUrl', 'Product link', undefined, 'https://…')}
          {text('cadUrl', 'CAD link', undefined, 'https://…')}
        </div>

        <h3 className="section-title">Specifications</h3>
        {attributes.map((a, i) => (
          <div key={i} className="mb-2 grid grid-cols-[1fr_5.5rem_1fr_4rem_auto] gap-1">
            <input className="input min-w-0" aria-label={`Specification ${i + 1} name`} disabled={!canEdit} value={a.name} onChange={(e) => setAttribute(i, { name: e.target.value })} />
            <select className="input" aria-label={`Specification ${i + 1} type`} disabled={!canEdit} value={a.type} onChange={(e) => setAttribute(i, { type: e.target.value as Attribute['type'], value: e.target.value === 'boolean' ? false : e.target.value === 'number' ? 0 : '' })}>
              <option value="text">Text</option>
              <option value="number">Number</option>
              <option value="boolean">Yes/No</option>
            </select>
            {a.type === 'boolean' ? (
              <label className="flex items-center gap-2 px-1"><input type="checkbox" disabled={!canEdit} checked={a.value === true} onChange={(e) => setAttribute(i, { value: e.target.checked })} /> Yes</label>
            ) : (
              <input className="input min-w-0" aria-label={`Specification ${i + 1} value`} inputMode={a.type === 'number' ? 'decimal' : undefined} disabled={!canEdit} value={String(a.value)}
                onChange={(e) => setAttribute(i, { value: a.type === 'number' ? (Number.isFinite(Number(e.target.value)) && e.target.value.trim() !== '' ? Number(e.target.value) : e.target.value as never) : e.target.value })} />
            )}
            <input className="input min-w-0" aria-label={`Specification ${i + 1} unit`} placeholder="unit" disabled={!canEdit} value={a.unit} onChange={(e) => setAttribute(i, { unit: e.target.value })} />
            <button type="button" className="button" aria-label={`Remove specification ${i + 1}`} disabled={!canEdit} onClick={() => set('attributes', attributes.filter((_, j) => j !== i))}>×</button>
          </div>
        ))}
        <button type="button" className="button mb-3" disabled={!canEdit || attributes.length >= 50} onClick={() => set('attributes', [...attributes, { name: '', type: 'text', value: '', unit: '' }])}>
          Add specification
        </button>

        <div className="field">
          <label htmlFor={`${ids}-notes`}>Notes</label>
          <textarea id={`${ids}-notes`} className="input min-h-20" disabled={!canEdit} value={form.notes} onChange={(e) => set('notes', e.target.value)} />
        </div>

        {problem && <p role="alert" className="error mb-2">{problem}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="button" onClick={onClose}>{canEdit ? 'Cancel' : 'Close'}</button>
          {canEdit && <button type="submit" className="button button-primary" disabled={!parsed.success}>Save</button>}
        </div>
      </form>
    </Dialog>
  )
}
