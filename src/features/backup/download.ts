import { exportWorkspace, recordBackup } from '../../data/backup'
import { flushPendingSaves } from '../../data/pendingSaves'
import { readPreference } from '../../app/theme'
import { backupFileName, MAX_BACKUP_BYTES, type BackupFile } from '../../domain/backup'

export function saveFile(file: BackupFile, name: string): number {
  const blob = new Blob([JSON.stringify(file)], { type: 'application/json' })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
  return blob.size
}

/** Downloads the whole workspace and notes when. The browser does not report whether the file was kept. */
export async function downloadBackup(): Promise<string> {
  await flushPendingSaves()
  const file = await exportWorkspace(readPreference())
  const name = backupFileName(new Date(file.exportedAt))
  if (saveFile(file, name) > MAX_BACKUP_BYTES)
    throw new Error('This backup is too large to be restored. Remove some cover images and download again.')
  await recordBackup(file.exportedAt)
  return name
}
