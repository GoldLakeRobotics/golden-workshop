import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { useAction } from '../../components/useAction'
import { db } from '../../data/db'
import { describeAge, needsBackupReminder } from '../../domain/backup'
import { downloadBackup } from './download'

// "Later" lasts until the app is next opened.
let dismissed = false

export function BackupReminder() {
  const state = useLiveQuery(async () => ({
    lastBackupAt: (await db.settings.get('app'))?.lastBackupAt ?? null,
    updates: (await db.robots.toArray()).map((r) => r.updatedAt),
  }))
  const [hidden, setHidden] = useState(dismissed)
  const { run, alert } = useAction()
  if (hidden || !state || !needsBackupReminder(state.lastBackupAt, state.updates)) return null

  return (
    <>
      {alert}
      <div role="region" aria-label="Backup reminder" className="notice">
        <p>
          {state.lastBackupAt ? `Your last backup was ${describeAge(state.lastBackupAt)}.` : 'You have not backed up yet.'} Your
          robots exist only in this browser.
        </p>
        <span className="flex gap-2">
          <button type="button" className="button button-primary" onClick={() => run(downloadBackup)}>
            Download backup
          </button>
          <button
            type="button"
            className="button"
            onClick={() => {
              dismissed = true
              setHidden(true)
            }}
          >
            Later
          </button>
        </span>
      </div>
    </>
  )
}
