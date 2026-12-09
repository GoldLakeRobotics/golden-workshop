import Dexie from 'dexie'

/**
 * What this device keeps for one signed-in account, in a database of its own (specification section 23). Accounts never
 * share a database, and signing out, or another person signing in, removes it. The device's own workspace, the one used
 * without an account, is a different database and is never touched here.
 */
export const ACCOUNT_DB_PREFIX = 'golden-workshop~'
const POINTER = 'golden-workshop.account'

export interface Identity {
  id: string
  email: string
  name: string
}
export interface CachedProfile {
  id: 'me'
  status: string | null
  displayName: string | null
  checkedAt: string
}

export const accountDbName = (userId: string) => `${ACCOUNT_DB_PREFIX}${userId}`

/** Which account was last signed in on this device. Not a secret: the sign-in itself is a cookie the page cannot read. */
export function readIdentity(): Identity | null {
  try {
    const value = JSON.parse(localStorage.getItem(POINTER) ?? 'null') as Partial<Identity> | null
    return value && typeof value.id === 'string' && typeof value.email === 'string' ? { id: value.id, email: value.email, name: value.name ?? '' } : null
  } catch {
    return null
  }
}
export const writeIdentity = (identity: Identity) => localStorage.setItem(POINTER, JSON.stringify(identity))

export function openAccountDb(userId: string) {
  const db = new Dexie(accountDbName(userId)) as Dexie & { profile: Dexie.Table<CachedProfile, 'me'> }
  db.version(1).stores({ profile: 'id' })
  return db
}

export async function cacheProfile(userId: string, status: string | null, displayName: string | null) {
  const db = openAccountDb(userId)
  try {
    await db.profile.put({ id: 'me', status, displayName, checkedAt: new Date().toISOString() })
  } finally {
    db.close()
  }
}

export async function readCachedProfile(userId: string): Promise<CachedProfile | undefined> {
  const db = openAccountDb(userId)
  try {
    return await db.profile.get('me')
  } finally {
    db.close()
  }
}

/** Removes every account database except the one named (or all of them), and the pointer if it is not the one kept. */
export async function removeAccountData(keep?: string) {
  for (const name of await Dexie.getDatabaseNames()) {
    if (name.startsWith(ACCOUNT_DB_PREFIX) && name !== (keep && accountDbName(keep))) await Dexie.delete(name)
  }
  if (readIdentity()?.id !== keep) localStorage.removeItem(POINTER)
}
