// @vitest-environment node
// The API against a real database: sign-in required, cross-user isolation (E1, E2), account routes, limits and safe errors.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp, LIMITS, MANAGED_ROUTES, type Deps } from '../../functions/api/app.ts'
import { memoryStorage } from './storage.ts'
import { createTestDatabase, hasDatabase, type TestDatabase } from '../db/harness.ts'

const ORIGIN = 'https://workshop.example.com'
const AUTH = 'https://auth.example.com/neondb/auth'
// Stands in for the real token check: the "token" is `user:<id>`, and anything else is refused.
const verify = async (token: string) => {
  if (!token.startsWith('user:')) throw new Error('bad token')
  return token.slice(5)
}

/** A stand-in for the managed sign-in service that records what it was asked. */
function fakeAuth() {
  const calls: { url: string; method: string; headers: Record<string, string>; body: string }[] = []
  const impl = async (url: string | URL | Request, init?: RequestInit) => {
    const headers = Object.fromEntries(new Headers(init?.headers).entries())
    const body = typeof init?.body === 'string' ? init.body : init?.body ? new TextDecoder().decode(init.body as ArrayBuffer) : ''
    const path = String(url).slice(AUTH.length + 1).split('?')[0]
    calls.push({ url: String(url), method: init?.method ?? 'GET', headers, body })
    // The cookie is `session=<user id>`; the right password is `correct-password`.
    const session = /session=([^;]+)/.exec(headers.cookie ?? '')?.[1]
    if (path === 'get-session') return Response.json(session ? { user: { id: session, email: `${session}@example.com` } } : null)
    if (path === 'sign-in/email' && body.includes('password')) {
      const ok = (JSON.parse(body) as { password: string }).password === 'correct-password'
      return ok ? Response.json({ user: { id: (JSON.parse(body) as { email: string }).email.split('@')[0] } }) : Response.json({ code: 'INVALID_EMAIL_OR_PASSWORD' }, { status: 401 })
    }
    const out = new Headers({ 'content-type': 'application/json' })
    out.append('set-cookie', 'neon-session=abc; Path=/; HttpOnly; Secure; SameSite=None; Partitioned')
    return new Response(JSON.stringify({ route: path }), { status: 200, headers: out })
  }
  return { calls, fetch: impl as typeof fetch }
}

describe.skipIf(!hasDatabase)('API', () => {
  let db: TestDatabase
  let A: string
  let B: string
  let n = 0
  const auth = fakeAuth()
  const make = (extra: Partial<Deps> = {}) => createApp({ db: db.api, verify, origins: [ORIGIN], authBaseUrl: AUTH, registrationOpen: true, fetchAuth: auth.fetch, storage: memoryStorage().storage, ...extra })
  let app: ReturnType<typeof createApp>

  /** A request from a caller with its own address, so the address limit of one test never affects another. */
  const call = (path: string, init: { user?: string; token?: string; method?: string; origin?: string | null; headers?: Record<string, string>; body?: string } = {}, target = app) => {
    const headers: Record<string, string> = { 'x-forwarded-for': `10.0.${Math.floor(++n / 250)}.${n % 250}`, ...init.headers }
    if (init.user !== undefined) headers.authorization = `Bearer user:${init.user}`
    if (init.token !== undefined) headers.authorization = `Bearer ${init.token}`
    if (init.origin !== null) headers.origin = init.origin ?? ORIGIN
    return target.request(path, { method: init.method ?? 'GET', headers, body: init.body })
  }
  const json = async (response: Response) => (await response.json()) as Record<string, unknown>

  beforeAll(async () => {
    db = await createTestDatabase()
    app = make()
    for (const [id, status] of [['u-alice', 'active'], ['u-bob', 'active'], ['u-pat', 'pending']]) {
      await db.owner.query('INSERT INTO app.profiles (user_id, status) VALUES ($1, $2)', [id, status])
    }
    A = (await db.owner.query('SELECT app.create_workspace($1, $2, $3, $4) AS id', ['u-alice', 'Alice', 'personal', 'USD'])).rows[0].id
    B = (await db.owner.query('SELECT app.create_workspace($1, $2, $3, $4) AS id', ['u-bob', 'Bob', 'personal', 'USD'])).rows[0].id
    await db.owner.query('INSERT INTO app.robots (workspace_id, name) VALUES ($1, $2), ($3, $4)', [A, 'Alice robot', B, 'Bob robot'])
  })
  afterAll(async () => db?.close())

  it('answers the health check without signing in, and sends safe headers', async () => {
    const response = await call('/health', { origin: null })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('referrer-policy')).toBe('no-referrer')
  })

  it('requires a valid token for every data route', async () => {
    for (const path of ['/v1/me', '/v1/workspaces', `/v1/workspaces/${A}/robots`]) {
      expect((await call(path)).status, path).toBe(401)
      expect((await call(path, { token: 'garbage' })).status, path).toBe(401)
      expect((await call(path, { headers: { authorization: 'Basic abc' } })).status, path).toBe(401)
    }
  })

  describe('who you are', () => {
    it('tells a signed-in person their status, or that they have no profile yet', async () => {
      expect(await json(await call('/v1/me', { user: 'u-alice' }))).toEqual({ userId: 'u-alice', status: 'active', displayName: null, preferences: {} })
      expect(await json(await call('/v1/me', { user: 'u-pat' }))).toMatchObject({ status: 'pending' })
      expect(await json(await call('/v1/me', { user: 'u-new' }))).toMatchObject({ status: null })
    })

    it('creates a pending profile on first contact, only from the app, and repeating it changes nothing', async () => {
      expect((await call('/v1/me', { user: 'u-first', method: 'POST', origin: null })).status).toBe(403)
      expect(await json(await call('/v1/me', { user: 'u-first', method: 'POST' }))).toMatchObject({ status: 'pending' })
      expect(await json(await call('/v1/me', { user: 'u-first', method: 'POST' }))).toMatchObject({ status: 'pending' })
      expect((await db.owner.query('SELECT count(*)::int AS n FROM app.profiles WHERE user_id = $1', ['u-first'])).rows[0].n).toBe(1)
    })

    it('lets an approved person set their name, and a waiting one not', async () => {
      const set = (user: string, displayName: unknown) => call('/v1/me', { user, method: 'PATCH', body: JSON.stringify({ displayName }) })
      expect(await json(await set('u-alice', '  Alice B  '))).toMatchObject({ displayName: 'Alice B' })
      expect(await json(await set('u-alice', null))).toMatchObject({ displayName: null })
      const waiting = await set('u-pat', 'Pat')
      expect(waiting.status).toBe(403)
      expect(await waiting.json()).toMatchObject({ code: 'NOT_APPROVED' })
      for (const bad of ['', '   ', 'x'.repeat(101), 5]) expect((await set('u-alice', bad)).status, String(bad)).toBe(400)
      expect((await call('/v1/me', { user: 'u-alice', method: 'PATCH', body: JSON.stringify({ displayName: 'x', status: 'active' }) })).status).toBe(400)
    })

    it('shows nothing to a waiting person until the owner approves, then their workshop', async () => {
      await call('/v1/me', { user: 'u-wait', method: 'POST' })
      expect(await json(await call('/v1/workspaces', { user: 'u-wait' }))).toEqual({ workspaces: [] })
      await db.owner.query("SELECT app.approve_user('u-wait')")
      const after = (await json(await call('/v1/workspaces', { user: 'u-wait' }))).workspaces as { name: string }[]
      expect(after.map((w) => w.name)).toEqual(['My workshop'])
    })
  })

  describe('E1: one user cannot reach another\'s data through any route', () => {
    it('lists only the caller\'s workspaces', async () => {
      expect(await json(await call('/v1/workspaces', { user: 'u-bob' }))).toEqual({ workspaces: [{ id: B, name: 'Bob', kind: 'personal' }] })
      expect(await json(await call('/v1/workspaces', { user: 'u-stranger' }))).toEqual({ workspaces: [] })
    })

    it('shows robots to members, and to nobody else', async () => {
      const own = (await json(await call(`/v1/workspaces/${A}/robots`, { user: 'u-alice' }))) as { robots: { name: string; version: number }[] }
      expect(own.robots.map((r) => r.name)).toEqual(['Alice robot'])
      expect(own.robots[0]?.version).toBe(1)
      const other = await call(`/v1/workspaces/${A}/robots`, { user: 'u-bob' })
      const missing = await call('/v1/workspaces/00000000-0000-4000-8000-000000000000/robots', { user: 'u-bob' })
      // Someone else's workspace looks exactly like one that does not exist.
      expect(other.status).toBe(404)
      expect(await other.json()).toEqual(await missing.json())
      expect((await call('/v1/workspaces/not-a-uuid/robots', { user: 'u-bob' })).status).toBe(404)
      expect((await call(`/v1/workspaces/${A}/robots`, { user: 'u-stranger' })).status).toBe(404)
    })

    it('stops showing a workspace the moment access is removed or the account is blocked', async () => {
      await db.owner.query("INSERT INTO app.profiles (user_id, status) VALUES ('u-guest', 'active')")
      await db.owner.query("INSERT INTO app.workspace_members VALUES ($1, 'u-guest', 'viewer')", [A])
      expect((await call(`/v1/workspaces/${A}/robots`, { user: 'u-guest' })).status).toBe(200)
      await db.owner.query("DELETE FROM app.workspace_members WHERE user_id = 'u-guest'")
      expect((await call(`/v1/workspaces/${A}/robots`, { user: 'u-guest' })).status).toBe(404)
      await db.owner.query("INSERT INTO app.workspace_members VALUES ($1, 'u-guest', 'viewer')", [A])
      await db.owner.query("SELECT app.block_user('u-guest')")
      expect((await call(`/v1/workspaces/${A}/robots`, { user: 'u-guest' })).status).toBe(404)
      expect(await json(await call('/v1/workspaces', { user: 'u-guest' }))).toEqual({ workspaces: [] })
    })
  })

  describe('expired and refused sessions', () => {
    it('says the session ended when the token is no longer valid, without saying why', async () => {
      const response = await call('/v1/me', { token: 'expired-or-forged' })
      expect(response.status).toBe(401)
      expect(await response.json()).toEqual({ error: 'Your session has ended. Sign in again.', code: 'SESSION_ENDED' })
    })
  })

  describe('sign-in, forwarded to the managed service', () => {
    const post = (route: string, init: Parameters<typeof call>[1] = {}, target = app) =>
      call(`/managed/${route}`, { method: 'POST', body: '{"email":"a@example.com"}', headers: { 'content-type': 'application/json', ...init.headers }, ...init }, target)

    it('forwards the allowed calls, keeping the cookie and returning the new one', async () => {
      auth.calls.length = 0
      const response = await post('sign-in/email', { headers: { cookie: 'session=u-alice', 'content-type': 'application/json' } })
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ route: 'sign-in/email' })
      expect(response.headers.get('set-cookie')).toContain('neon-session=abc')
      expect(response.headers.get('set-cookie')).toContain('Partitioned')
      expect(response.headers.get('access-control-allow-origin')).toBe(ORIGIN)
      expect(response.headers.get('access-control-allow-credentials')).toBe('true')
      const sent = auth.calls.at(-1)!
      expect(sent.url).toBe(`${AUTH}/sign-in/email`)
      expect(sent.headers.cookie).toBe('session=u-alice')
      expect(sent.headers.origin).toBe(ORIGIN)
      expect(sent.body).toBe('{"email":"a@example.com"}')
    })

    it('forwards every allowed route and no other', async () => {
      for (const route of MANAGED_ROUTES.POST) expect((await post(route)).status, route).toBe(200)
      for (const route of MANAGED_ROUTES.GET) expect((await call(`/managed/${route}`)).status, route).toBe(200)
      for (const route of ['admin/list-users', 'delete-user', 'list-sessions', 'revoke-sessions', 'organization/create', '']) {
        expect((await post(route)).status, route).toBe(404)
      }
      expect((await call('/managed/sign-in/email')).status).toBe(404)
      expect((await call('/managed/sign-out', { method: 'GET' })).status).toBe(404)
    })

    it('forwards only the address the platform added, and nothing else the caller sent', async () => {
      auth.calls.length = 0
      await post('sign-in/email', { headers: { 'x-forwarded-for': '6.6.6.6, 203.0.113.7', authorization: 'Bearer user:u-alice', 'x-evil': '1', 'content-type': 'application/json' } })
      const sent = auth.calls.at(-1)!
      expect(sent.headers['x-forwarded-for']).toBe('203.0.113.7')
      expect(sent.headers.authorization).toBeUndefined()
      expect(sent.headers['x-evil']).toBeUndefined()
    })

    it('refuses changes that do not come from the app, because the cookie rides along', async () => {
      auth.calls.length = 0
      expect((await post('sign-in/email', { origin: null })).status).toBe(403)
      expect((await post('sign-in/email', { origin: 'https://evil.example.com' })).status).toBe(403)
      expect(auth.calls).toHaveLength(0)
      const preflight = await call('/managed/sign-in/email', { method: 'OPTIONS', origin: 'https://evil.example.com', headers: { 'access-control-request-method': 'POST' } })
      expect(preflight.headers.get('access-control-allow-origin')).toBeNull()
    })

    it('limits each address, and limits nothing else by it', async () => {
      const small = make({ limits: { auth: 3 } })
      const from = (address: string) => post('sign-in/email', { headers: { 'x-forwarded-for': address, 'content-type': 'application/json' } }, small)
      expect([(await from('198.51.100.1')).status, (await from('198.51.100.1')).status, (await from('198.51.100.1')).status]).toEqual([200, 200, 200])
      const refused = await from('198.51.100.1')
      expect(refused.status).toBe(429)
      expect(await refused.json()).toMatchObject({ code: 'RATE_LIMITED' })
      expect((await from('198.51.100.2')).status).toBe(200)
    })

    it('does not create accounts while registration is closed, but lets people with accounts in', async () => {
      const closed = make({ registrationOpen: false })
      auth.calls.length = 0
      const refused = await post('sign-up/email', {}, closed)
      expect(refused.status).toBe(403)
      expect(await refused.json()).toMatchObject({ code: 'REGISTRATION_CLOSED' })
      expect(auth.calls).toHaveLength(0)
      for (const route of ['sign-in/email', 'email-otp/verify-email', 'request-password-reset', 'reset-password', 'sign-out']) {
        expect((await post(route, {}, closed)).status, route).toBe(200)
      }
      expect((await post('sign-up/email')).status).toBe(200)
    })

    it('refuses an oversized body', async () => {
      const response = await post('sign-in/email', { body: 'x'.repeat(LIMITS.authBodyBytes + 1), headers: { 'content-length': String(LIMITS.authBodyBytes + 1) } })
      expect(response.status).toBe(413)
    })
  })

  describe('deleting an account', () => {
    const remove = (user: string, password: string, cookieUser = user, init: Parameters<typeof call>[1] = {}) =>
      call('/v1/account', { user, method: 'DELETE', body: JSON.stringify({ password }), headers: { cookie: `session=${cookieUser}`, 'content-type': 'application/json' }, ...init })
    const setUp = async (id: string) => {
      await db.owner.query("INSERT INTO app.profiles (user_id, status) VALUES ($1, 'active')", [id])
      const ws = (await db.owner.query("SELECT app.create_workspace($1, 'Mine', 'personal', 'USD') AS id", [id])).rows[0].id
      await db.owner.query("INSERT INTO app.robots (workspace_id, name) VALUES ($1, 'r')", [ws])
      return ws as string
    }

    it('needs the right password, and changes nothing without it', async () => {
      const ws = await setUp('u-del1')
      const wrong = await remove('u-del1', 'nope')
      expect(wrong.status).toBe(403)
      expect(await wrong.json()).toMatchObject({ code: 'PASSWORD_WRONG', error: 'That password is not right.' })
      expect((await db.owner.query('SELECT count(*)::int AS n FROM app.robots WHERE workspace_id = $1', [ws])).rows[0].n).toBe(1)
      expect((await db.owner.query("SELECT count(*)::int AS n FROM app.deletion_queue WHERE user_id = 'u-del1'")).rows[0].n).toBe(0)
    })

    it('refuses a session that belongs to somebody else, or no session at all', async () => {
      await setUp('u-del2')
      expect((await remove('u-del2', 'correct-password', 'u-alice')).status).toBe(403)
      expect((await remove('u-del2', 'correct-password', 'u-del2', { headers: { 'content-type': 'application/json' } })).status).toBe(403)
      expect((await db.owner.query("SELECT status FROM app.profiles WHERE user_id = 'u-del2'")).rows[0].status).toBe('active')
    })

    it('needs the app\'s origin and a well-formed request', async () => {
      await setUp('u-del3')
      expect((await remove('u-del3', 'correct-password', 'u-del3', { origin: null })).status).toBe(403)
      expect((await call('/v1/account', { user: 'u-del3', method: 'DELETE', body: '{}' })).status).toBe(400)
      expect((await db.owner.query("SELECT status FROM app.profiles WHERE user_id = 'u-del3'")).rows[0].status).toBe('active')
    })

    it('deletes the data, queues the sign-in, and shuts the account out at once', async () => {
      const ws = await setUp('u-del4')
      const done = await remove('u-del4', 'correct-password')
      expect(done.status).toBe(200)
      expect((await db.owner.query('SELECT count(*)::int AS n FROM app.workspaces WHERE id = $1', [ws])).rows[0].n).toBe(0)
      expect((await db.owner.query("SELECT state FROM app.deletion_queue WHERE user_id = 'u-del4'")).rows[0].state).toBe('pending')
      // The token is still valid for a few minutes, but the account is gone.
      expect(await json(await call('/v1/me', { user: 'u-del4' }))).toMatchObject({ status: 'deleted' })
      expect(await json(await call('/v1/workspaces', { user: 'u-del4' }))).toEqual({ workspaces: [] })
      expect(await json(await call('/v1/me', { user: 'u-del4', method: 'POST' }))).toMatchObject({ status: 'deleted' })
      expect((await remove('u-del4', 'correct-password')).status).toBe(200)
    })

    it('explains why it cannot delete while others depend on the person', async () => {
      await setUp('u-boss')
      await db.owner.query("INSERT INTO app.profiles (user_id, status) VALUES ('u-crew', 'active')")
      const team = (await db.owner.query("SELECT app.create_workspace('u-boss', 'The team', 'shared', 'USD') AS id")).rows[0].id
      await db.owner.query("INSERT INTO app.workspace_members VALUES ($1, 'u-crew', 'editor')", [team])
      const refused = await remove('u-boss', 'correct-password')
      expect(refused.status).toBe(409)
      expect(await refused.json()).toMatchObject({ code: 'REFUSED', error: expect.stringContaining('"The team"') })
      expect((await db.owner.query("SELECT status FROM app.profiles WHERE user_id = 'u-boss'")).rows[0].status).toBe('active')
    })

    it('limits repeated attempts', async () => {
      await setUp('u-del6')
      const codes = []
      for (let i = 0; i < 7; i++) codes.push((await remove('u-del6', 'nope')).status)
      expect(codes).toEqual([403, 403, 403, 403, 403, 429, 429])
    })
  })

  describe('limits', () => {
    it('limits each signed-in user, and counts users separately', async () => {
      const small = make({ limits: { perUser: 3 } })
      const statuses = []
      for (let i = 0; i < 5; i++) statuses.push((await call('/v1/me', { user: 'u-limited' }, small)).status)
      expect(statuses).toEqual([200, 200, 200, 429, 429])
      expect((await call('/v1/me', { user: 'u-other-limited' }, small)).status).toBe(200)
      expect(await (await call('/v1/me', { user: 'u-limited' }, small)).json()).toEqual({ error: 'Too many requests. Wait a minute and try again.', code: 'RATE_LIMITED' })
    })

    it('limits each address, using the address the platform added and not one the caller claims', async () => {
      const small = make({ limits: { perAddress: 3 } })
      const from = (claimed: string) => call('/v1/me', { user: 'u-alice', headers: { 'x-forwarded-for': `${claimed}, 203.0.113.9` } }, small)
      expect([(await from('1.1.1.1')).status, (await from('2.2.2.2')).status, (await from('3.3.3.3')).status]).toEqual([200, 200, 200])
      expect((await from('4.4.4.4')).status).toBe(429)
      expect((await call('/v1/me', { user: 'u-alice', headers: { 'x-forwarded-for': '203.0.113.10' } }, small)).status).toBe(200)
    })

    it('refuses an oversized body', async () => {
      const response = await call('/v1/me', { user: 'u-alice', method: 'PATCH', body: 'x'.repeat(LIMITS.bodyBytes + 1), headers: { 'content-length': String(LIMITS.bodyBytes + 1) } })
      expect(response.status).toBe(413)
    })
  })

  describe('writes need the app\'s own origin', () => {
    it('refuses a state-changing request with no origin or the wrong origin', async () => {
      for (const method of ['POST', 'PATCH', 'DELETE']) {
        expect((await call('/v1/me', { user: 'u-alice', method, origin: null })).status, method).toBe(403)
        expect((await call('/v1/me', { user: 'u-alice', method, origin: 'https://evil.example.com' })).status, method).toBe(403)
      }
    })
  })

  describe('CORS', () => {
    it('answers the app\'s origin and no other', async () => {
      const allowed = await call('/v1/me', { method: 'OPTIONS', origin: ORIGIN, headers: { 'access-control-request-method': 'GET' } })
      expect(allowed.headers.get('access-control-allow-origin')).toBe(ORIGIN)
      const denied = await call('/v1/me', { method: 'OPTIONS', origin: 'https://evil.example.com', headers: { 'access-control-request-method': 'GET' } })
      expect(denied.headers.get('access-control-allow-origin')).toBeNull()
      const simple = await call('/v1/me', { user: 'u-alice', origin: 'https://evil.example.com' })
      expect(simple.headers.get('access-control-allow-origin')).toBeNull()
    })
  })

  describe('errors', () => {
    it('shows nothing about the server when the database fails', async () => {
      const broken = make({
        db: { connect: async () => { throw Object.assign(new Error('password authentication failed for user "app_api" at host db.internal.example'), { code: '28P01' }) },
              query: async () => ({ rows: [{ ok: true }] }) } as never,
      })
      const response = await call('/v1/me', { user: 'u-alice' }, broken)
      expect(response.status).toBe(500)
      const text = await response.text()
      expect(JSON.parse(text)).toEqual({ error: 'Something went wrong on the server.', code: 'SERVER' })
      expect(text).not.toMatch(/password|internal|app_api/)
    })

    it('answers unknown routes with a plain 404', async () => {
      const response = await call('/nothing', { origin: null })
      expect(response.status).toBe(404)
      expect(await response.json()).toEqual({ error: 'Not found.', code: 'NOT_FOUND' })
    })
  })
})
