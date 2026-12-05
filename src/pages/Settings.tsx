import { APP_NAME, APP_VERSION, COPYRIGHT_HOLDER, ORGANISATION } from '../app/config'
import type { ThemePreference } from '../app/theme'
import { DataSettings } from './DataSettings'

const THEMES: { value: ThemePreference; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
]

interface Props {
  theme: ThemePreference
  onThemeChange: (theme: ThemePreference) => void
}

export function Settings({ theme, onThemeChange }: Props) {
  return (
    <>
      <h1 className="page-title">Settings</h1>

      <DataSettings onThemeChange={onThemeChange} />

      {/* The border sits on a wrapper: a legend would otherwise straddle it. */}
      <div className="section">
        <fieldset>
          <legend className="section-title">Theme</legend>
          <div className="flex flex-wrap gap-4">
            {THEMES.map(({ value, label }) => (
              <label key={value} className="flex items-center gap-2">
                <input type="radio" name="theme" checked={theme === value} onChange={() => onThemeChange(value)} />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
      </div>

      <section className="section" aria-labelledby="about">
        <h2 id="about" className="section-title">
          About
        </h2>
        <p>
          {APP_NAME} {APP_VERSION}, developed under {ORGANISATION}.
        </p>
        <p className="text-muted">Copyright © 2026 {COPYRIGHT_HOLDER}. Released under the MIT License.</p>
      </section>
    </>
  )
}
