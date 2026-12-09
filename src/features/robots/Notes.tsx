import { useCallback, useEffect, useRef, useState } from 'react'
import { useAction } from '../../components/useAction'
import { registerPendingSave } from '../../data/pendingSaves'
import { updateRobot } from '../../data/robots'
import { canEdit, edit, flush, saveMineOverIt, useCloud, takeLatest } from '../../cloud/workspace'
import type { RobotRow } from '../workspace/useWorkspace'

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

const CLOUD_STATUS = { unsaved: 'Not saved yet', saving: 'Saving…', failed: 'Not saved', conflict: 'Not saved' } as const

/** Notes in the cloud workspace. What is typed lives in the cloud store, so leaving the page cannot lose it. */
export function CloudNotes({ robot }: { robot: RobotRow }) {
  const editable = canEdit(useCloud())
  const id = robot.id
  useEffect(() => () => void flush(id), [id])

  return (
    <>
      <label className="field">
        Notes
        <textarea
          className="input"
          rows={16}
          maxLength={100_000}
          value={robot.notes}
          readOnly={!editable}
          onBlur={() => void flush(id)}
          onChange={(e) => edit(id, { notes: e.target.value })}
        />
      </label>
      {robot.save === 'conflict' && (
        <div role="alert" className="notice">
          <p>{robot.saveError} Your text is kept until you choose.</p>
          <span className="flex gap-2">
            <button type="button" className="button" onClick={() => takeLatest(id)}>
              Use the latest
            </button>
            <button type="button" className="button button-primary" disabled={!editable} onClick={() => saveMineOverIt(id)}>
              Save mine over it
            </button>
          </span>
        </div>
      )}
      <p role="status" className={robot.save === 'failed' ? 'error text-xs' : 'text-xs text-muted'}>
        {robot.save === 'failed' ? `Not saved: ${robot.saveError}` : robot.save ? CLOUD_STATUS[robot.save] : 'Saved'}
        {!editable && ' · Editing is paused until you are connected and signed in.'}
      </p>
    </>
  )
}
