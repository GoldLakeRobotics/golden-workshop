// Safety copies: live tables only, never other snapshots, with images referenced by ID.
import type { Transaction } from 'dexie'
import type { Robot } from '../domain/robot'
import type { SettingsRow } from './db'

export const KEEP_SNAPSHOTS = 5

export type SnapshotReason = 'restore' | 'upgrade'

export interface Snapshot {
  id: string
  createdAt: string
  reason: SnapshotReason
  /** Database version the records were written with. */
  schemaVersion: number
  robots: Robot[]
  settings: Omit<SettingsRow, 'id' | 'lastBackupAt'>
  theme: 'system' | 'light' | 'dark' | null
}

export function stripSettings(row: SettingsRow | undefined): Snapshot['settings'] {
  const copy: Partial<SettingsRow> = { ...row }
  delete copy.id
  delete copy.lastBackupAt
  return copy
}

const copied = new WeakSet<Transaction>()

/** Records the data as it was before the first step of an upgrade. */
export async function takePreMigrationSnapshot(tx: Transaction, toVersion: number): Promise<void> {
  if (copied.has(tx)) return
  copied.add(tx)
  const robots = (await tx.table('robots').toArray()) as Robot[]
  const settings = (await tx.table('settings').get('app')) as SettingsRow | undefined
  if (robots.length === 0 && !settings) return
  const snapshot: Snapshot = {
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    reason: 'upgrade',
    schemaVersion: toVersion - 1,
    robots,
    settings: stripSettings(settings),
    theme: null,
  }
  await tx.table('snapshots').add(snapshot)
}
