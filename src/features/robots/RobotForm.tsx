import { useState, type FormEvent } from 'react'
import { useAction } from '../../components/useAction'
import { WeightInput, weightValue } from '../../components/WeightInput'
import { COMMON_CURRENCIES, moneyToText, parseMoney } from '../../domain/money'
import { robotInputSchema, STATUS_LABELS, STATUSES, type RobotInput, type RobotStatus } from '../../domain/robot'
import type { Settings } from '../../domain/settings'
import { allClasses } from './classes'

interface Props {
  initial: RobotInput
  settings: Settings
  submitLabel: string
  /** Creating shows only the essentials; the rest is behind "More details". */
  expanded: boolean
  onSubmit: (input: RobotInput) => Promise<unknown>
  onCancel: () => void
}

export function RobotForm({ initial, settings, submitLabel, expanded, onSubmit, onCancel }: Props) {
  const [name, setName] = useState(initial.name)
  const [classId, setClassId] = useState(initial.weightClassId)
  const [weight, setWeight] = useState(() => weightValue(initial.weightLimitKg, settings.robotMassUnit))
  const [description, setDescription] = useState(initial.description)
  const [status, setStatus] = useState(initial.status)
  const [cadUrl, setCadUrl] = useState(initial.cadUrl)
  const [currency, setCurrency] = useState(initial.budget?.currency ?? settings.currency)
  const [budget, setBudget] = useState(initial.budget ? moneyToText(initial.budget) : '')
  const [problem, setProblem] = useState('')
  const { run, alert } = useAction()
  const classes = allClasses(settings.weightClasses)
  const preset = classes.find((c) => c.id === classId)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const money = parseMoney(budget, currency)
    if (weight.kg === undefined) return setProblem('The weight limit is not a number.')
    if (money === undefined) return setProblem(`The budget is not a valid ${currency} amount. Use a dot for decimals.`)
    const parsed = robotInputSchema.safeParse({
      name, description, status, cadUrl: cadUrl.trim(), weightClassId: preset ? classId : null, weightLimitKg: weight.kg, budget: money,
    })
    if (!parsed.success) return setProblem(parsed.error.issues[0]!.message)
    setProblem('')
    await run(() => onSubmit(parsed.data))
  }

  return (
    <form onSubmit={submit} noValidate>
      {alert}
      {problem && (
        <p role="alert" className="error mb-3">
          {problem}
        </p>
      )}
      <label className="field">
        Name
        <input className="input" value={name} maxLength={100} autoFocus onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">
        Weight class
        <select
          className="input"
          value={preset ? preset.id : ''}
          onChange={(e) => {
            const next = classes.find((c) => c.id === e.target.value)
            setClassId(next?.id ?? null)
            if (next) setWeight(weightValue(next.limitKg, weight.unit))
          }}
        >
          <option value="">Custom</option>
          {classes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <WeightInput label="Weight limit" value={weight} onChange={setWeight} />
      <p className="mb-3 text-xs text-muted">Class limits are typical values. Check your event rulebook.</p>

      <details open={expanded} className="mb-3">
        <summary className="cursor-pointer py-1 font-semibold">More details</summary>
        <div className="pt-2">
          <label className="field">
            Description
            <textarea className="input" rows={3} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} />
          </label>
          <label className="field">
            Status
            <select className="input" value={status} onChange={(e) => setStatus(e.target.value as RobotStatus)}>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABELS[s]}
                </option>
              ))}
            </select>
          </label>
          <div className="flex items-end gap-2">
            <label className="field min-w-0 flex-1">
              Budget
              <input className="input" inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} />
            </label>
            <label className="field">
              Currency
              <select className="input" value={currency} onChange={(e) => setCurrency(e.target.value)}>
                {[...new Set([currency, settings.currency, ...COMMON_CURRENCIES])].map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
          </div>
          <label className="field">
            CAD link
            <input className="input" type="url" placeholder="https://" value={cadUrl} onChange={(e) => setCadUrl(e.target.value)} />
          </label>
        </div>
      </details>

      <div className="flex justify-end gap-2">
        <button type="button" className="button" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="button button-primary">
          {submitLabel}
        </button>
      </div>
    </form>
  )
}
