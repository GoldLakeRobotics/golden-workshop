import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useState } from 'react'
import type { ThemePreference } from '../../app/theme'
import { readPreference } from '../../app/theme'
import { useAction } from '../../components/useAction'
import { snapshotToBackup } from '../../data/backup'
import { db } from '../../data/db'
import type { Snapshot } from '../../data/snapshotStore'
import { backupFileName, describeAge, MAX_BACKUP_BYTES, parseBackup, type BackupFile } from '../../domain/backup'
import { downloadBackup, saveFile } from './download'
import { RestoreDialog } from './RestoreDialog'

const REASONS = { restore: 'Before a restore', upgrade: 'Before an app upgrade' }

function StorageStatus() {
  const [persisted, setPersisted] = useState<boolean | null>(null)
  const [usage, setUsage] = useState<number | null>(null)
  const [refused, setRefused] = useState(false)
  useEffect(() => {
    void navigator.storage?.persisted?.().then(setPersisted)
    void navigator.storage?.estimate?.().then((e) => setUsage(e.usage ?? null))
  }, [])

  if (persisted === null) return <p className="text-muted">This browser does not report its storage status.</p>
  return (
    <>
      <p>
        <strong>{persisted ? 'Protected storage:' : 'Standard storage:'}</strong>{' '}
        {persisted
          ? 'the browser has agreed not to clear this data automatically. Clearing site data yourself still removes it.'
          : 'the browser may clear this data, for example when space runs short.'}
        {usage !== null && ` About ${(usage / 1024 / 1024).toFixed(1)} MB is in use by this site, including the app.`}
      </p>
      {refused && <p className="mt-1">The browser declined. Installing the app or using it more may help.</p>}
      {!persisted && (
        <button
          type="button"
          className="button mt-2"
          onClick={async () => {
            const granted = await navigator.storage.persist()
            setPersisted(granted)
            setRefused(!granted)
          }}
        >
          Ask the browser to keep it
        </button>
      )}
    </>
  )
}

export function BackupSection({ onThemeChange }: { onThemeChange: (theme: ThemePreference) => void }) {
  const lastBackupAt = useLiveQuery(async () => (await db.settings.get('app'))?.lastBackupAt ?? null, [])
  const snapshots = useLiveQuery(() => db.snapshots.orderBy('createdAt').reverse().toArray(), [])
  const [pending, setPending] = useState<{ file: BackupFile; fromDisk: boolean } | null>(null)
  const [message, setMessage] = useState('')
  const [problem, setProblem] = useState('')
  const { run, alert } = useAction()

  const choose = async (file: File) => {
    setMessage('')
    setProblem('')
    try {
      if (file.size > MAX_BACKUP_BYTES) throw new Error('This file is too large to be a Golden Workshop backup.')
      setPending({ file: parseBackup(await file.text()), fromDisk: true })
    } catch (error) {
      setProblem(`${error instanceof Error ? error.message : 'The file could not be read.'} Nothing was changed.`)
    }
  }

  const openSnapshot = (snapshot: Snapshot, action: 'restore' | 'download') =>
    run(async () => {
      const file = await snapshotToBackup(snapshot, readPreference())
      if (action === 'restore') setPending({ file, fromDisk: false })
      else saveFile(file, backupFileName(new Date(snapshot.createdAt), 'safety-copy'))
    })

  return (
    <section className="section" aria-labelledby="data">
      <h2 id="data" className="section-title">
        Your data and backups
      </h2>
      <p className="mb-2">
        Everything is stored only in this browser on this device. Nothing is uploaded. Clearing site data, removing the
        browser profile or losing the device loses it, so keep backup files somewhere else.
      </p>
      <p className="mb-1 font-semibold">To move to another computer or browser</p>
      <ol className="mb-3 list-decimal pl-5">
        <li>Download a backup here.</li>
        <li>Copy the .gworkshop file to the other device, for example by USB drive or your own cloud folder.</li>
        <li>Open Golden Workshop there, go to Settings and choose the file under “Restore from a backup”.</li>
      </ol>
      <p className="mb-3 text-muted">A backup file is not encrypted: anyone who has it can read your robots and notes.</p>

      {alert}
      <p className="mb-2">
        Last backup:{' '}
        <strong>{lastBackupAt ? `${new Date(lastBackupAt).toLocaleDateString()} (${describeAge(lastBackupAt)})` : 'never'}</strong>
      </p>
      <button
        type="button"
        className="button button-primary"
        onClick={() => {
          setProblem('')
          void run(async () => setMessage(`Downloaded ${await downloadBackup()}`))
        }}
      >
        Download backup
      </button>

      <label className="field mt-4 max-w-sm">
        Restore from a backup
        <input
          type="file"
          className="input"
          // No "accept" filter: some phones then hide files with unfamiliar extensions.
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) void choose(file)
          }}
        />
      </label>
      {problem && (
        <p role="alert" className="error mb-3">
          {problem}
        </p>
      )}
      {message && (
        <p role="status" className="mb-3 break-all">
          {message}
        </p>
      )}

      {!!snapshots?.length && (
        <details className="mb-3">
          <summary className="cursor-pointer py-1 font-semibold">Safety copies ({snapshots.length})</summary>
          <p className="my-1 text-muted">
            Made automatically and kept in this browser (the last 5). They do not replace downloaded backups.
          </p>
          <ul>
            {snapshots.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-line py-1">
                <span>
                  {new Date(s.createdAt).toLocaleString()} · {REASONS[s.reason]} · {s.robots.length} {s.robots.length === 1 ? 'robot' : 'robots'}
                </span>
                <span className="flex gap-2">
                  <button type="button" className="button" onClick={() => openSnapshot(s, 'download')}>
                    Download
                  </button>
                  <button type="button" className="button" onClick={() => openSnapshot(s, 'restore')}>
                    Restore
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}

      <div className="mt-3">
        <StorageStatus />
      </div>

      {pending && (
        <RestoreDialog
          {...pending}
          onThemeChange={onThemeChange}
          onClose={() => setPending(null)}
          onRestored={() => {
            setPending(null)
            setProblem('')
            const lost = pending.file.data.bomItems.length
            setMessage(`Workspace restored.${lost ? ` ${lost} BOM ${lost === 1 ? 'line was' : 'lines were'} not restored: this device cannot hold BOM lines.` : ''}`)
          }}
        />
      )}
    </section>
  )
}
