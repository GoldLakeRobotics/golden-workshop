import { useState } from 'react'
import type { ThemePreference } from '../app/theme'
import { useAction } from '../components/useAction'
import { WeightInput, weightValue } from '../components/WeightInput'
import { BackupSection } from '../features/backup/BackupSection'
import { CloudBackupSection } from '../features/backup/CloudBackup'
import { Unavailable } from '../features/workspace/Unavailable'
import { useWorkspace } from '../features/workspace/useWorkspace'
import { COMMON_CURRENCIES } from '../domain/money'
import type { Settings } from '../domain/settings'
import { formatQuantity, LENGTH_UNITS, MASS_UNITS } from '../domain/units'
import presets from '../library/weightClasses.json'

const UNIT_FIELDS = [
  { key: 'robotMassUnit', label: 'Robot weight', units: MASS_UNITS },
  { key: 'partMassUnit', label: 'Part weight', units: MASS_UNITS },
  { key: 'lengthUnit', label: 'Dimensions', units: LENGTH_UNITS },
] as const

function WeightClasses({ settings, save, canEdit }: { settings: Settings; save: (c: Partial<Settings>) => Promise<boolean>; canEdit: boolean }) {
  const [name, setName] = useState('')
  const [weight, setWeight] = useState(() => weightValue(null, settings.robotMassUnit))
  const valid = name.trim() !== '' && typeof weight.kg === 'number' && weight.kg > 0

  return (
    <section className="section" aria-labelledby="classes">
      <h2 id="classes" className="section-title">
        Weight classes
      </h2>
      <p className="mb-2 text-muted">
        {presets.length} typical classes are built in. Add your own below; robots keep their limit if a class changes.
      </p>
      <ul className="mb-3">
        {settings.weightClasses.map((c) => (
          <li key={c.id} className="flex items-center justify-between gap-2 border-b border-line py-1">
            <span className="min-w-0 break-words">
              {c.name}: {formatQuantity(c.limitKg, settings.robotMassUnit)}
            </span>
            <button
              type="button"
              className="button"
              aria-label={`Remove ${c.name}`}
              disabled={!canEdit}
              onClick={() => save({ weightClasses: settings.weightClasses.filter((x) => x.id !== c.id) })}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
      <form
        className="max-w-sm"
        onSubmit={async (event) => {
          event.preventDefault()
          if (!valid) return
          const added = { id: crypto.randomUUID(), name: name.trim(), limitKg: weight.kg as number }
          if (await save({ weightClasses: [...settings.weightClasses, added] })) {
            setName('')
            setWeight(weightValue(null, weight.unit))
          }
        }}
      >
        <label className="field">
          Class name
          <input className="input" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        </label>
        <WeightInput label="Class limit" value={weight} onChange={setWeight} />
        <button type="submit" className="button" disabled={!valid || !canEdit}>
          Add class
        </button>
      </form>
    </section>
  )
}

export function DataSettings({ onThemeChange }: { onThemeChange: (theme: ThemePreference) => void }) {
  const ws = useWorkspace()
  const { settings, canEdit } = ws
  const { run, alert } = useAction()
  if (ws.unavailable) return <Unavailable message={ws.unavailable} />
  if (!settings) return null
  const save = (changes: Partial<Settings>) => run(() => ws.saveSettings(changes))

  return (
    <>
      {alert}
      <section className="section" aria-labelledby="units">
        <h2 id="units" className="section-title">
          Units and currency
        </h2>
        <div className="flex flex-wrap gap-4">
          {UNIT_FIELDS.map(({ key, label, units }) => (
            <label key={key} className="field mb-0">
              {label}
              <select className="input" disabled={!canEdit} value={settings[key]} onChange={(e) => save({ [key]: e.target.value })}>
                {units.map((u) => (
                  <option key={u}>{u}</option>
                ))}
              </select>
            </label>
          ))}
          <label className="field mb-0">
            Currency
            <select className="input" disabled={!canEdit} value={settings.currency} onChange={(e) => save({ currency: e.target.value })}>
              {[...new Set([settings.currency, ...COMMON_CURRENCIES])].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
        </div>
        <p className="mt-2 text-xs text-muted">
          Changing units never changes stored values. Part weight and dimension units will apply to parts when they are added.
          The currency is the default for new budgets. {ws.mode === 'cloud' ? 'In My workshop the currency and weight classes belong to the workspace; units belong to your account.' : ''}
        </p>
      </section>
      {/* Remounts so the new-class field follows a changed unit preference. */}
      <WeightClasses key={settings.robotMassUnit} settings={settings} save={save} canEdit={canEdit} />
      {ws.mode === 'device' ? <BackupSection onThemeChange={onThemeChange} /> : <CloudBackupSection robotCount={ws.robots?.length ?? 0} />}
    </>
  )
}
