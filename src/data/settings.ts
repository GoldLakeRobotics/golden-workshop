import { useLiveQuery } from 'dexie-react-hooks'
import { defaultSettings, type Settings } from '../domain/settings'
import { db as appDb, type SettingsRow, type WorkshopDb } from './db'

export async function readSettings(db: WorkshopDb = appDb): Promise<Settings> {
  const saved: Partial<SettingsRow> = { ...(await db.settings.get('app')) }
  delete saved.id
  return { ...defaultSettings(navigator.language), ...saved }
}

export async function saveSettings(changes: Partial<Settings>, db: WorkshopDb = appDb): Promise<void> {
  await db.transaction('rw', db.settings, async () => {
    const current = await db.settings.get('app')
    await db.settings.put({ ...current, ...changes, id: 'app' })
  })
}

export const useSettings = () => useLiveQuery(() => readSettings(), [])
