import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/cloud/config', () => ({ API_ORIGIN: 'https://api.test', cloudEnabled: true }))

const jwt = () => `h.${btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 900 })).replace(/=/g, '')}.s`

/** A pretend account service. `session` is who is signed in; `me` is what /v1/me says. */
function service(initial: { session: { id: string; email: string; name?: string } | null; me?: { status: string | null; displayName?: string | null } }) {
  const world = { ...initial, me: { displayName: null, ...initial.me }, down: false, deleted: false, calls: [] as string[] }
  const impl = async (url: string | URL | Request, init?: RequestInit) => {
    if (world.down) throw new TypeError('Failed to fetch')
    const path = String(url).replace('https://api.test', '')
    world.calls.push(`${init?.method ?? 'GET'} ${path}`)
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    if (path === '/managed/get-session') return json(world.session ? { user: world.session } : null)
    if (path === '/managed/token') return world.session ? json({ token: jwt() }) : json({ code: 'UNAUTHORIZED' }, 401)
    if (path === '/managed/sign-in/email') {
      const body = JSON.parse(String(init?.body)) as { password: string }
      if (body.password !== 'right-password') return json({ code: 'INVALID_EMAIL_OR_PASSWORD' }, 401)
      world.session = { id: 'u1', email: 'a@example.com', name: 'Alice' }
      return json({ ok: true })
    }
    if (path === '/managed/sign-out') {
      world.session = null
      return json({ ok: true })
    }
    if (path === '/v1/me' && init?.method === 'POST') {
      world.me.status ??= 'pending'
      return json({ userId: world.session?.id, ...world.me })
    }
    if (path === '/v1/me' && init?.method === 'PATCH') {
      world.me.displayName = (JSON.parse(String(init.body)) as { displayName: string | null }).displayName
      return json({ userId: world.session?.id, ...world.me })
    }
    if (path === '/v1/me') return json({ userId: world.session?.id, ...world.me })
    if (path === '/v1/account' && init?.method === 'DELETE') {
      if ((JSON.parse(String(init.body)) as { password: string }).password !== 'right-password') return json({ code: 'PASSWORD_WRONG' }, 403)
      world.deleted = true
      return json({ ok: true })
    }
    return json({ code: 'NOT_FOUND' }, 404)
  }
  vi.stubGlobal('fetch', vi.fn(impl))
  return world
}

async function load() {
  vi.resetModules()
  return {
    account: await import('../src/cloud/account'),
    db: await import('../src/cloud/accountDb'),
    errors: await import('../src/cloud/errors'),
  }
}
const names = async () => (await Dexie.getDatabaseNames()).sort()

beforeEach(() => localStorage.clear())
afterEach(async () => {
  vi.unstubAllGlobals()
  await Promise.all((await Dexie.getDatabaseNames()).map((n) => Dexie.delete(n)))
})

describe('account messages', () => {
  it('words known codes for people, and never shows technical text', async () => {
    const { errors } = await load()
    expect(errors.toAccountError(401, { code: 'INVALID_EMAIL_OR_PASSWORD', message: 'Invalid email or password' }).message).toMatch(/do not match/)
    expect(errors.toAccountError(400, { code: 'PASSWORD_TOO_SHORT' }).message).toMatch(/at least 10/)
    expect(errors.toAccountError(403, { code: 'REGISTRATION_CLOSED' }).message).toMatch(/not being accepted yet/)
    expect(errors.toAccountError(429, {}).message).toMatch(/Too many attempts/)
    expect(errors.toAccountError(500, { code: 'WEIRD', message: 'relation "app.x" does not exist' }).message).toBe('Something went wrong. Try again.')
    expect(errors.messageOf(new TypeError('boom'))).not.toMatch(/boom/)
  })

  it('shows messages our own API wrote for refusals, such as the sole-owner rule', async () => {
    const { errors } = await load()
    const e = errors.toAccountError(409, { code: 'REFUSED', error: 'You are the only owner of "Team". Transfer it first.' })
    expect(e.message).toContain('only owner of "Team"')
  })
})

describe('signed-out devices', () => {
  it('never contact the service when nobody has signed in here', async () => {
    const world = service({ session: null })
    const { account } = await load()
    account.startAccount()
    expect(account.getAccountState()).toEqual({ kind: 'signed-out' })
    expect(world.calls).toEqual([])
  })
})

describe('signing in', () => {
  it('creates a pending profile on first contact, remembers who, and stores no token', async () => {
    const world = service({ session: null, me: { status: null } })
    const { account, db } = await load()
    await expect(account.signIn('a@example.com', 'bad')).rejects.toMatchObject({ code: 'INVALID_EMAIL_OR_PASSWORD' })
    expect(account.getAccountState().kind).toBe('signed-out')
    await account.signIn('a@example.com', 'right-password')
    expect(account.getAccountState()).toMatchObject({ kind: 'signed-in', status: 'pending', online: true, identity: { id: 'u1', email: 'a@example.com' } })
    expect(world.calls).toContain('POST /v1/me')
    expect(db.readIdentity()).toEqual({ id: 'u1', email: 'a@example.com', name: 'Alice' })
    expect(await db.readCachedProfile('u1')).toMatchObject({ status: 'pending' })
    // The short-lived token is in memory only.
    expect(JSON.stringify({ ...localStorage })).not.toContain('h.')
    expect(await names()).toEqual(['golden-workshop~u1'])
  })

  it('saves a display name', async () => {
    service({ session: { id: 'u1', email: 'a@example.com' }, me: { status: 'active' } })
    const { account } = await load()
    await account.refreshAccount()
    await account.saveDisplayName('Alice B')
    expect(account.getAccountState()).toMatchObject({ displayName: 'Alice B' })
  })
})

describe('leaving and switching', () => {
  it('signing out removes this account\'s device data and leaves the device workspace alone', async () => {
    service({ session: { id: 'u1', email: 'a@example.com' }, me: { status: 'active' } })
    const { account, db } = await load()
    const device = new Dexie('golden-workshop')
    device.version(1).stores({ robots: 'id' })
    await device.table('robots').add({ id: 'r1' })
    device.close()
    await account.refreshAccount()
    expect(await names()).toContain('golden-workshop~u1')
    await account.signOut()
    expect(account.getAccountState()).toEqual({ kind: 'signed-out', notice: undefined })
    expect(db.readIdentity()).toBeNull()
    expect(await names()).toEqual(['golden-workshop'])
    const again = new Dexie('golden-workshop')
    await again.open()
    expect(await again.table('robots').count()).toBe(1)
    again.close()
  })

  it('removes the previous person\'s data when someone else signs in on the same device', async () => {
    const world = service({ session: { id: 'u1', email: 'a@example.com' }, me: { status: 'active' } })
    const { account, db } = await load()
    await account.refreshAccount()
    world.session = { id: 'u2', email: 'b@example.com' }
    await account.refreshAccount()
    expect(await names()).toEqual(['golden-workshop~u2'])
    expect(db.readIdentity()?.id).toBe('u2')
  })

  it('says the session ended, keeping the device data for the same person to sign back in', async () => {
    const world = service({ session: { id: 'u1', email: 'a@example.com' }, me: { status: 'active' } })
    const { account } = await load()
    await account.refreshAccount()
    world.session = null
    await account.refreshAccount()
    expect(account.getAccountState()).toMatchObject({ kind: 'session-ended', identity: { email: 'a@example.com' } })
    expect(await names()).toEqual(['golden-workshop~u1'])
  })

  it('treats a token the service refuses as an ended session', async () => {
    const world = service({ session: { id: 'u1', email: 'a@example.com' }, me: { status: 'active' } })
    const { account } = await load()
    await account.refreshAccount()
    vi.mocked(fetch).mockImplementation(async (url) =>
      String(url).endsWith('/managed/get-session') ? new Response(JSON.stringify({ user: world.session }), { status: 200 }) : new Response(JSON.stringify({ code: 'SESSION_ENDED' }), { status: 401 }),
    )
    // Force a new token request.
    vi.resetModules()
    const fresh = await import('../src/cloud/account')
    await fresh.refreshAccount()
    expect(fresh.getAccountState().kind).toBe('session-ended')
  })
})

describe('connection', () => {
  it('shows what the device last knew when the service cannot be reached', async () => {
    const world = service({ session: { id: 'u1', email: 'a@example.com' }, me: { status: 'active', displayName: 'Alice' } })
    const { account } = await load()
    await account.refreshAccount()
    world.down = true
    await account.refreshAccount()
    expect(account.getAccountState()).toMatchObject({ kind: 'signed-in', online: false, status: 'active', displayName: 'Alice' })
    world.down = false
    await account.refreshAccount()
    expect(account.getAccountState()).toMatchObject({ online: true })
  })

  it('is signed out, not broken, when offline on a device nobody signed in on', async () => {
    const world = service({ session: null })
    world.down = true
    const { account } = await load()
    await account.refreshAccount()
    expect(account.getAccountState().kind).toBe('signed-out')
  })
})

describe('deleting the account', () => {
  it('needs the right password, then signs out, explains, and clears account data', async () => {
    const world = service({ session: { id: 'u1', email: 'a@example.com' }, me: { status: 'active' } })
    const { account, db } = await load()
    await account.refreshAccount()
    await expect(account.deleteAccount('nope')).rejects.toMatchObject({ code: 'PASSWORD_WRONG' })
    expect(world.deleted).toBe(false)
    expect(account.getAccountState().kind).toBe('signed-in')
    await account.deleteAccount('right-password')
    expect(world.deleted).toBe(true)
    expect(account.getAccountState()).toMatchObject({ kind: 'signed-out', notice: expect.stringContaining('being deleted') })
    expect(db.readIdentity()).toBeNull()
    expect(await names()).toEqual([])
  })
})

describe('password reset link', () => {
  it('is read once from the address and removed from it', async () => {
    window.history.replaceState(null, '', '/?token=abc123')
    const { account } = await load()
    account.captureResetLink()
    expect(location.search).toBe('')
    expect(location.hash).toBe('#/account/reset')
    expect(account.takeResetLink()).toEqual({ token: 'abc123' })
    account.clearResetLink()
    expect(account.takeResetLink()).toBeNull()
    window.history.replaceState(null, '', '/?error=INVALID_TOKEN')
    account.captureResetLink()
    expect(account.takeResetLink()).toEqual({ problem: true })
    window.history.replaceState(null, '', '/')
  })
})

describe('status summary', () => {
  it('has a plain line for every state', async () => {
    const { AccountStatus } = await import('../src/features/account/AccountStatus')
    expect(AccountStatus).toBeTypeOf('function')
    const { summarise } = await import('../src/features/account/AccountStatus')
    const identity = { id: 'u1', email: 'a@example.com', name: 'Alice' }
    expect(summarise({ kind: 'off' })).toBeNull()
    expect(summarise({ kind: 'signed-out' })).toEqual({ title: 'Not signed in', detail: 'Using this device only' })
    expect(summarise({ kind: 'signed-in', identity, status: 'pending', displayName: null, online: true, checkedAt: null })).toEqual({ title: 'Alice', detail: 'Waiting for approval' })
    expect(summarise({ kind: 'signed-in', identity, status: 'active', displayName: 'Al', online: false, checkedAt: null })).toEqual({ title: 'Al', detail: 'Offline' })
    expect(summarise({ kind: 'session-ended', identity })?.detail).toMatch(/Sign in again/)
  })
})
