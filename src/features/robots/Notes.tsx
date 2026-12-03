import { useCallback, useEffect, useRef, useState } from 'react'
import { useAction } from '../../components/useAction'
import { registerPendingSave } from '../../data/pendingSaves'
import { updateRobot } from '../../data/robots'

/** Saves shortly after typing stops, and at once on leaving the field, the page or before an update. */
export function Notes({ robotId, saved }: { robotId: string; saved: string }) {
  const [draft, setDraft] = useState<string | null>(null)
  const pending = useRef<string | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const { run, alert } = useAction()
  const runRef = useRef(run)
  useEffect(() => {
    runRef.current = run
  })

  const flush = useCallback(async () => {
    window.clearTimeout(timer.current)
    const text = pending.current
    if (text === null) return
    const ok = await runRef.current(() => updateRobot(robotId, { notes: text }))
    // Keep the draft if the write failed or more was typed while it ran.
    if (ok && pending.current === text) {
      pending.current = null
      setDraft(null)
    }
  }, [robotId])

  useEffect(() => {
    const unregister = registerPendingSave(flush)
    const onHide = () => void flush()
    window.addEventListener('pagehide', onHide)
    document.addEventListener('visibilitychange', onHide)
    return () => {
      void flush()
      unregister()
      window.removeEventListener('pagehide', onHide)
      document.removeEventListener('visibilitychange', onHide)
    }
  }, [flush])

  return (
    <>
      {alert}
      <label className="field">
        Notes
        <textarea
          className="input"
          rows={16}
          maxLength={100_000}
          value={draft ?? saved}
          onBlur={() => void flush()}
          onChange={(e) => {
            setDraft(e.target.value)
            pending.current = e.target.value
            window.clearTimeout(timer.current)
            timer.current = window.setTimeout(() => void flush(), 600)
          }}
        />
      </label>
      <p role="status" className="text-xs text-muted">
        {draft === null ? 'Saved on this device' : 'Saving…'}
      </p>
    </>
  )
}
