import { readPreference } from '../../app/theme'
import { refresh, getCloud } from '../../cloud/workspace'
import { useAction } from '../../components/useAction'
import { BACKUP_FORMAT, BACKUP_VERSION, backupFileName, type BackupFile } from '../../domain/backup'
import { robotSchema } from '../../domain/robot'
import { useState } from 'react'
import { CloudImport } from '../workspace/CloudImport'
import { saveFile } from './download'

/** The loaded cloud workspace in the standard file format, after a fresh fetch. */
export async function cloudBackup(): Promise<BackupFile> {
  await refresh()
  const { robots, settings, phase } = getCloud()
  if (phase !== 'ready' || !settings) throw new Error('My workshop could not be read, so no backup was made.')
  return {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_VERSION,
    appVersion: __APP_VERSION__,
    exportedAt: new Date().toISOString(),
    data: {
      // Parsing keeps only the stored fields: versions and save states belong to the cloud, not to a file.
      robots: robots.map((r) => robotSchema.parse({ ...r, coverImageId: null })),
      settings: { ...settings },
      theme: readPreference(),
      images: [],
    },
  }
}
export function CloudBackupSection({ robotCount }: { robotCount: number }) {
  const { run, alert } = useAction()
  const [message, setMessage] = useState('')
  return (
    <section className="section" aria-labelledby="data">
      <h2 id="data" className="section-title">
        Your data and backups
      </h2>
      <p className="mb-2">
        My workshop is stored in your account, not in this browser, so it is reachable from any device you sign in on. A backup file is still
        useful as your own copy. It is not encrypted: anyone who has it can read your robots and notes.
      </p>
      {alert}
      <div className="mb-3 flex flex-wrap gap-3">
        <button
          type="button"
          className="button button-primary"
          onClick={() =>
            void run(async () => {
              const file = await cloudBackup()
              const name = backupFileName(new Date(file.exportedAt), 'cloud-backup')
              saveFile(file, name)
              setMessage(`Downloaded ${name}`)
            })
          }
        >
          Download backup of My workshop
        </button>
      </div>
      {message && (
        <p role="status" className="mb-3 break-all">
          {message}
        </p>
      )}
      <p className="mb-2 text-muted">Restoring never replaces My workshop. Adding from a backup file adds its robots and skips any that are already here.</p>
      <CloudImport robotCount={robotCount} />
    </section>
  )
}
