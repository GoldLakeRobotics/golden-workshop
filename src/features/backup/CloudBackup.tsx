import { readPreference } from '../../app/theme'
import { AccountError } from '../../cloud/errors'
import { allBomLines } from '../../cloud/bom'
import { coverBytes, getCloud, refresh } from '../../cloud/workspace'
import { useAction } from '../../components/useAction'
import { BACKUP_FORMAT, BACKUP_VERSION, backupFileName, toBase64, type BackupFile } from '../../domain/backup'
import { webpSize } from '../../domain/image'
import { robotSchema } from '../../domain/robot'
import { useState } from 'react'
import { CloudImport } from '../workspace/CloudImport'
import { saveFile } from './download'

/** The loaded cloud workspace and its cover pictures in the standard file format, after a fresh fetch. */
export async function cloudBackup(): Promise<{ file: BackupFile; missing: number }> {
  await refresh()
  const { robots, settings, phase } = getCloud()
  if (phase !== 'ready' || !settings) throw new Error('My workshop could not be read, so no backup was made.')
  const bomItems = await allBomLines()
  const images: BackupFile['data']['images'] = []
  const kept = new Set<string>()
  let missing = 0
  // One at a time: the whole file is made or, if the connection fails, none of it.
  for (const robot of robots) {
    if (!robot.coverImageId) continue
    try {
      const bytes = await coverBytes(robot.coverImageId)
      const size = webpSize(bytes)
      if (!size) throw new AccountError('NOT_FOUND', 'Not a picture.')
      images.push({ id: robot.coverImageId, type: 'image/webp', ...size, createdAt: robot.updatedAt, updatedAt: robot.updatedAt, data: toBase64(bytes) })
      kept.add(robot.coverImageId)
    } catch (error) {
      // A picture that no longer exists must not stop every later backup. Anything else does.
      if (!(error instanceof AccountError) || error.code !== 'NOT_FOUND') throw error
      missing++
    }
  }
  const file: BackupFile = {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_VERSION,
    appVersion: __APP_VERSION__,
    exportedAt: new Date().toISOString(),
    data: {
      // Parsing keeps only the stored fields: versions and save states belong to the cloud, not to a file.
      robots: robots.map((r) => robotSchema.parse({ ...r, coverImageId: r.coverImageId && kept.has(r.coverImageId) ? r.coverImageId : null })),
      settings: { ...settings },
      theme: readPreference(),
      images,
      bomItems: bomItems.filter((l) => robots.some((r) => r.id === l.robotId)),
    },
  }
  return { file, missing }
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
              setMessage('Preparing the backup…')
              try {
                const { file, missing } = await cloudBackup()
                const name = backupFileName(new Date(file.exportedAt), 'cloud-backup')
                saveFile(file, name)
                const lost = missing === 1 ? '1 cover picture could not be found and is not in the file.' : `${missing} cover pictures could not be found and are not in the file.`
                setMessage(`Downloaded ${name}${missing ? `. ${lost}` : ''}`)
              } catch (error) {
                setMessage('')
                throw error
              }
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
