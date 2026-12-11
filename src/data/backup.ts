import { BACKUP_FORMAT, BACKUP_VERSION, fromBase64, parseBackup, toBase64, type BackupFile } from '../domain/backup'
import type { Robot } from '../domain/robot'
import { db as appDb, type WorkshopDb } from './db'
import { removeUnusedImages, type StoredImage } from './images'
import { KEEP_SNAPSHOTS, stripSettings, type Snapshot, type SnapshotReason } from './snapshotStore'

type Theme = BackupFile['data']['theme']

const encodeImage = ({ bytes, ...image }: StoredImage) => ({ ...image, data: toBase64(bytes) })
const decodeImage = ({ data, ...image }: BackupFile['data']['images'][number]): StoredImage => ({ ...image, bytes: fromBase64(data) })

async function imagesFor(db: WorkshopDb, robots: Robot[]) {
  const ids = [...new Set(robots.flatMap((r) => r.coverImageId ?? []))]
  const images = await db.images.bulkGet(ids)
  return images.flatMap((image) => (image ? [encodeImage(image)] : []))
}

function envelope(data: BackupFile['data'], exportedAt = new Date().toISOString()): BackupFile {
  return { format: BACKUP_FORMAT, formatVersion: BACKUP_VERSION, appVersion: __APP_VERSION__, exportedAt, data }
}

/** Reads everything in one transaction, so the file is a consistent picture. */
export function exportWorkspace(theme: Theme, db: WorkshopDb = appDb): Promise<BackupFile> {
  return db.transaction('r', db.robots, db.settings, db.images, async () => {
    const robots = await db.robots.toArray()
    const settings = stripSettings(await db.settings.get('app')) as BackupFile['data']['settings']
    return envelope({ robots, settings, theme, images: await imagesFor(db, robots), bomItems: [] })
  })
}

export const recordBackup = (at: string, db: WorkshopDb = appDb) =>
  db.transaction('rw', db.settings, async () => {
    await db.settings.put({ ...(await db.settings.get('app')), id: 'app', lastBackupAt: at })
  })

export async function takeSnapshot(reason: SnapshotReason, theme: Theme, db: WorkshopDb = appDb): Promise<void> {
  await db.transaction('rw', db.robots, db.settings, db.images, db.snapshots, async () => {
    const robots = await db.robots.toArray()
    const row = await db.settings.get('app')
    // Nothing to protect.
    if (robots.length === 0 && !row) return
    await db.snapshots.add({
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      reason,
      schemaVersion: db.verno,
      robots,
      settings: stripSettings(row),
      theme,
    })
    const old = await db.snapshots.orderBy('createdAt').reverse().offset(KEEP_SNAPSHOTS).primaryKeys()
    await db.snapshots.bulkDelete(old)
    await removeUnusedImages(db)
  })
}

/** A safety copy in the same form as a backup file, so both are restored and checked the same way. */
export async function snapshotToBackup(snapshot: Snapshot, currentTheme: Theme, db: WorkshopDb = appDb): Promise<BackupFile> {
  // Copies taken before schema 2 have no cover field.
  const robots = snapshot.robots.map((r) => ({ ...r, coverImageId: r.coverImageId ?? null }))
  const file = envelope(
    {
      robots,
      settings: snapshot.settings as BackupFile['data']['settings'],
      theme: snapshot.theme ?? currentTheme,
      images: await imagesFor(db, robots),
      bomItems: [],
    },
    snapshot.createdAt,
  )
  return parseBackup(JSON.stringify(file))
}

export class SafetyCopyError extends Error {}

/**
 * Replaces the whole workspace. A safety copy is saved first; if that fails nothing else happens
 * unless the caller says the user has already downloaded one. The replacement is all or nothing.
 */
export async function restoreWorkspace(
  file: BackupFile,
  currentTheme: Theme,
  { skipSafetyCopy = false, backedUpAt }: { skipSafetyCopy?: boolean; backedUpAt?: string } = {},
  db: WorkshopDb = appDb,
): Promise<void> {
  if (!skipSafetyCopy) {
    try {
      await takeSnapshot('restore', currentTheme, db)
    } catch (cause) {
      throw new SafetyCopyError('Could not save a safety copy, so nothing was changed.', { cause })
    }
  }
  const { robots, settings, images } = file.data
  await db.transaction('rw', db.robots, db.settings, db.images, db.snapshots, async () => {
    // A restored file is itself a backup; restoring a safety copy leaves the last backup date alone.
    const lastBackupAt = backedUpAt ?? (await db.settings.get('app'))?.lastBackupAt
    await db.robots.clear()
    await db.settings.clear()
    await db.images.bulkPut(images.map(decodeImage))
    await db.robots.bulkAdd(robots)
    await db.settings.add({ ...settings, id: 'app', ...(lastBackupAt && { lastBackupAt }) })
    await removeUnusedImages(db)
  })
}
