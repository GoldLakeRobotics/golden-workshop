// Copies robots into the cloud workspace from this device or a backup file, only when the person asks (specification section 24).
import { useState } from 'react'
import { importRobots, type ImportResult } from '../../cloud/workspace'
import { Dialog } from '../../components/Dialog'
import { useAction } from '../../components/useAction'
import { db } from '../../data/db'
import { readSettings } from '../../data/settings'
import { MAX_BACKUP_BYTES, parseBackup, type BackupSettings } from '../../domain/backup'
import type { Robot } from '../../domain/robot'
import type { Settings } from '../../domain/settings'
import { downloadBackup } from '../backup/download'

const LIMIT = 100
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
interface Source {
  from: 'device' | 'file'
  label: string
  robots: Robot[]
  settings: BackupSettings
}

function ImportDialog({ source, robotCount, onClose }: { source: Source; robotCount: number; onClose: () => void }) {
  const candidates = source.robots.filter((r) => !r.deletedAt)
  const usable = candidates.filter((r) => UUID.test(r.id))
  const [chosen, setChosen] = useState(() => new Set(usable.map((r) => r.id)))
  const [withSettings, setWithSettings] = useState(false)
  const [result, setResult] = useState<ImportResult | null>(null)
  const [backedUp, setBackedUp] = useState('')
  const { run, alert } = useAction()
  const room = LIMIT - robotCount
  const over = chosen.size > room
  const names = new Map(source.robots.map((r) => [r.id, r.name]))

  const copy = () =>
    run(async () => {
      setResult(await importRobots(usable.filter((r) => chosen.has(r.id)), { settings: withSettings ? (source.settings as Partial<Settings>) : undefined }))
    })

  return (
    <Dialog title={source.from === 'device' ? 'Copy projects from this device' : 'Add from a backup file'} onClose={onClose}>
      {result ? (
        <>
          <p role="status" className="mb-2">
            Copied {result.copied} {result.copied === 1 ? 'robot' : 'robots'} to My workshop.
            {result.skipped.length > 0 && ` Skipped ${result.skipped.length} that ${result.skipped.length === 1 ? 'was' : 'were'} already there: ${result.skipped.map((id) => names.get(id) ?? id).join(', ')}.`}
          </p>
          <p className="mb-3 text-muted">{source.from === 'device' ? 'Nothing on this device was changed or removed.' : 'The file was not changed.'}</p>
          <div className="flex justify-end">
            <button type="button" className="button button-primary" onClick={onClose}>
              Done
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="mb-2">
            {source.label}. {usable.length} {usable.length === 1 ? 'robot' : 'robots'} can be copied. My workshop has room for {Math.max(room, 0)} more (up to {LIMIT}).
          </p>
          {candidates.length < source.robots.length && <p className="mb-2 text-muted">Robots in Trash are not copied.</p>}
          {usable.length < candidates.length && <p className="mb-2 text-muted">{candidates.length - usable.length} older robots have a kind of ID the cloud cannot take and are not offered.</p>}
          <p className="mb-2 text-muted">Cover images are not copied yet.</p>
          {alert}
          <ul className="mb-3 max-h-56 overflow-auto">
            {usable.map((r) => (
              <li key={r.id}>
                <label className="flex items-center gap-2 py-0.5">
                  <input
                    type="checkbox"
                    checked={chosen.has(r.id)}
                    onChange={(e) => {
                      const next = new Set(chosen)
                      if (e.target.checked) next.add(r.id)
                      else next.delete(r.id)
                      setChosen(next)
                    }}
                  />
                  <span className="min-w-0 break-words">{r.name}</span>
                </label>
              </li>
            ))}
          </ul>
          <label className="mb-3 flex items-center gap-2">
            <input type="checkbox" checked={withSettings} onChange={(e) => setWithSettings(e.target.checked)} />
            Also replace my cloud currency, weight classes and units with the ones from {source.from === 'device' ? 'this device' : 'the file'}
          </label>
          {over && (
            <p role="alert" className="error mb-3">
              You selected {chosen.size}, but there is room for {Math.max(room, 0)}. Untick some robots.
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            {source.from === 'device' && (
              <button type="button" className="button" onClick={() => void run(async () => setBackedUp(await downloadBackup()))}>
                Download a backup first
              </button>
            )}
            <button type="button" className="button" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="button button-primary" disabled={over || chosen.size === 0} onClick={() => void copy()}>
              Copy {chosen.size}
            </button>
          </div>
          {backedUp && <p role="status" className="mt-2 break-all text-muted">Downloaded {backedUp}</p>}
        </>
      )}
    </Dialog>
  )
}

/** Buttons for the robot list in the cloud workspace. */
export function CloudImport({ robotCount }: { robotCount: number }) {
  const [source, setSource] = useState<Source | null>(null)
  const [problem, setProblem] = useState('')

  const fromDevice = async () => {
    setProblem('')
    const [robots, settings] = await Promise.all([db.robots.toArray(), readSettings()])
    setSource({ from: 'device', label: 'These robots are in this browser', robots, settings })
  }
  const fromFile = async (file: File) => {
    setProblem('')
    try {
      if (file.size > MAX_BACKUP_BYTES) throw new Error('This file is too large to be a Golden Workshop backup.')
      const backup = parseBackup(await file.text())
      setSource({ from: 'file', label: `${file.name} was made ${new Date(backup.exportedAt).toLocaleDateString()}`, robots: backup.data.robots, settings: backup.data.settings })
    } catch (error) {
      setProblem(`${error instanceof Error ? error.message : 'The file could not be read.'} Nothing was changed.`)
    }
  }

  return (
    <div className="mb-3 flex flex-wrap items-center gap-3">
      <button type="button" className="button" onClick={() => void fromDevice()}>
        Copy projects from this device…
      </button>
      <label className="button cursor-pointer">
        Add from a backup file…
        <input
          type="file"
          className="sr-only"
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) void fromFile(file)
          }}
        />
      </label>
      {problem && (
        <p role="alert" className="error">
          {problem}
        </p>
      )}
      {source && <ImportDialog source={source} robotCount={robotCount} onClose={() => setSource(null)} />}
    </div>
  )
}
