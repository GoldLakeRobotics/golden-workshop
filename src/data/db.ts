import Dexie, { type EntityTable, type Transaction } from 'dexie'
import type { Robot } from '../domain/robot'
import type { Settings } from '../domain/settings'

// The origin is shared with other GitHub Pages sites, so the name must be unique.
export const DB_NAME = 'golden-workshop'

export interface Migration {
  version: number
  /** Only the tables this version adds or re-indexes. */
  stores: Record<string, string | null>
  upgrade?: (tx: Transaction) => void | PromiseLike<void>
}

/**
 * Released entries are never edited: add a new one, with a fixture test (SPECIFICATION.md section 16).
 * Each upgrade runs in one IndexedDB transaction, so a failure leaves the old data as it was.
 */
export const MIGRATIONS: Migration[] = [{ version: 1, stores: { robots: 'id', settings: 'id' } }]

export type SettingsRow = Partial<Settings> & { id: 'app' }

export type WorkshopDb = Dexie & {
  robots: EntityTable<Robot, 'id'>
  settings: EntityTable<SettingsRow, 'id'>
}

export function createDb(name = DB_NAME, migrations = MIGRATIONS): WorkshopDb {
  const db = new Dexie(name) as WorkshopDb
  for (const { version, stores, upgrade } of migrations) {
    const defined = db.version(version).stores(stores)
    if (upgrade) defined.upgrade(upgrade)
  }
  return db
}

export class NewerDataError extends Error {}

/** Opens the database, refusing data written by a newer version of the app. It never resets. */
export async function openDb(db: WorkshopDb, migrations = MIGRATIONS): Promise<void> {
  const known = Math.max(...migrations.map((m) => m.version))
  await db.open()
  // Dexie stores its version multiplied by 10, and will open a newer database without complaint.
  if (db.backendDB().version >= (known + 1) * 10) {
    db.close()
    throw new NewerDataError('Saved data was written by a newer version of Golden Workshop.')
  }
}

export const db = createDb()
