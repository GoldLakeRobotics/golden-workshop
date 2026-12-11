import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { readPreference, type ThemePreference } from '../../app/theme'
import { Dialog } from '../../components/Dialog'
import { useAction } from '../../components/useAction'
import { restoreWorkspace, SafetyCopyError } from '../../data/backup'
import { db } from '../../data/db'
import { flushPendingSaves } from '../../data/pendingSaves'
import type { BackupFile } from '../../domain/backup'
import { downloadBackup } from './download'

interface Props {
  file: BackupFile
  /** A file from disk counts as a backup of what it restores; a safety copy does not. */
  fromDisk: boolean
  onThemeChange: (theme: ThemePreference) => void
  onClose: () => void
  onRestored: () => void
}

const count = (n: number, word: string, plural = `${word}s`) => `${n} ${n === 1 ? word : plural}`

/** Preview and confirmation. Nothing is written until "Replace my workspace" is chosen. */
export function RestoreDialog({ file, fromDisk, onThemeChange, onClose, onRestored }: Props) {
  const current = useLiveQuery(() => db.robots.count(), [])
  const [downloaded, setDownloaded] = useState('')
  const [noSafetyCopy, setNoSafetyCopy] = useState(false)
  const [busy, setBusy] = useState(false)
  const { run, alert } = useAction()
  const { robots, images, settings, bomItems } = file.data

  const restore = async (skipSafetyCopy: boolean) => {
    setBusy(true)
    const ok = await run(async () => {
      await flushPendingSaves()
      try {
        await restoreWorkspace(file, readPreference(), { skipSafetyCopy, backedUpAt: fromDisk ? file.exportedAt : undefined })
      } catch (error) {
        if (error instanceof SafetyCopyError) {
          setNoSafetyCopy(true)
          throw new Error(`${error.message} Download your current workspace first, then you can restore without one.`, { cause: error })
        }
        throw new Error('The restore failed and your workspace has not been changed.', { cause: error })
      }
    })
    setBusy(false)
    if (!ok) return
    onThemeChange(file.data.theme)
    onRestored()
  }

  return (
    <Dialog title="Restore workspace?" onClose={onClose}>
      {alert}
      <p>
        Saved {new Date(file.exportedAt).toLocaleString()} with version {file.appVersion}. It contains{' '}
        {count(robots.length, 'robot')}, {count(images.length, 'cover image')} and{' '}
        {count(settings.weightClasses?.length ?? 0, 'custom weight class', 'custom weight classes')}.
      </p>
      {robots.length > 0 && (
        <ul className="my-2 max-h-32 overflow-y-auto border-y border-line py-1" tabIndex={0} aria-label="Robots in this file">
          {robots.map((r) => (
            <li key={r.id} className="break-words">
              {r.name}
              {r.deletedAt ? ' (in Trash)' : r.archivedAt ? ' (archived)' : ''}
            </li>
          ))}
        </ul>
      )}
      {bomItems.length > 0 && (
        <p role="note" className="my-2">
          The file also has {count(bomItems.length, 'BOM line')}. This device cannot hold BOM lines, so they will not be restored. Add the file to My workshop instead to keep them.
        </p>
      )}
      <p className="mt-2 font-semibold">
        This replaces everything here: {count(current ?? 0, 'robot')} (including archived and Trash), their notes and images,
        your units, currency, weight classes and theme.
      </p>
      <p className="mt-1 text-muted">Nothing is merged. A safety copy of the current workspace is kept in this browser first.</p>

      <button
        type="button"
        className="button my-3"
        onClick={() => run(async () => setDownloaded(await downloadBackup()))}
      >
        Download current workspace first
      </button>
      {downloaded && (
        <p role="status" className="mb-3 break-all text-muted">
          Downloaded {downloaded}
        </p>
      )}

      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className="button" autoFocus onClick={onClose}>
          Cancel
        </button>
        {noSafetyCopy ? (
          <button type="button" className="button button-primary" disabled={busy || !downloaded} onClick={() => restore(true)}>
            Restore without a safety copy
          </button>
        ) : (
          <button type="button" className="button button-primary" disabled={busy} onClick={() => restore(false)}>
            Replace my workspace
          </button>
        )}
      </div>
    </Dialog>
  )
}
