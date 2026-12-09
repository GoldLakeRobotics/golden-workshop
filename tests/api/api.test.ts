// @vitest-environment node
// The API skeleton against a real database: sign-in required, cross-user isolation (E1, E2), limits and safe errors.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp, LIMITS } from '../../functions/api/app.ts'
import { createTestDatabase, hasDatabase, type TestDatabase } from '../db/harness.ts'

const ORIGIN = 'https://workshop.example.com'
// Stands in for the real token check: the "token" is `user:<id>`, and anything else is refused.
const verify = async (token: string) => {
  if (!token.startsWith('user:')) throw new Error('bad token')
  return token.slice(5)
}

describe.skipIf(!hasDatabase)('API skeleton', () => {
  let db: TestDatabase
  let app: ReturnType<typeof createApp>
  let A: string
  let B: string
  let n = 0

  /** A request from a caller with its own address, so the address limit of one test never affects another. */
  const call = (path: string, init: { user?: string; token?: string; method?: string; origin?: string | null; headers?: Record<string, string>; body?: string } = {}, target = app) => {
    const headers: Record<string, string> = { 'x-forwarded-for': `10.0.${Math.floor(++n / 250)}.${n % 250}`, ...init.headers }
    if (init.user !== undefined) headers.authorization = `Bearer user:${init.user}`
    if (init.token !== undefined) headers.authorization = `Bearer ${init.token}`
    if (init.origin !== null) headers.origin = init.origin ?? ORIGIN
    return target.request(path, { method: init.method ?? 'GET', headers, body: init.body })
  }

  beforeAll(async () => {
    db = await createTestDatabase()
    app = createApp({ db: db.api, verify, origins: [ORIGIN] })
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

  it('tells a signed-in person their status, or that they have no profile yet', async () => {
    expect(await (await call('/v1/me', { user: 'u-alice' })).json()).toEqual({ userId: 'u-alice', status: 'active' })
    expect(await (await call('/v1/me', { user: 'u-pat' })).json()).toEqual({ userId: 'u-pat', status: 'pending' })
    expect(await (await call('/v1/me', { user: 'u-new' })).json()).toEqual({ userId: 'u-new', status: null })
  })

  describe('E1: one user cannot reach another\'s data through any route', () => {
    it('lists only the caller\'s workspaces', async () => {
      expect(await (await call('/v1/workspaces', { user: 'u-bob' })).json()).toEqual({ workspaces: [{ id: B, name: 'Bob', kind: 'personal' }] })
      expect(await (await call('/v1/workspaces', { user: 'u-new' })).json()).toEqual({ workspaces: [] })
    })

    it('shows robots to members, and to nobody else', async () => {
      const own = await (await call(`/v1/workspaces/${A}/robots`, { user: 'u-alice' })).json() as { robots: { name: string; version: number }[] }
      expect(own.robots.map((r) => r.name)).toEqual(['Alice robot'])
      expect(own.robots[0]?.version).toBe(1)
      const other = await call(`/v1/workspaces/${A}/robots`, { user: 'u-bob' })
      const missing = await call('/v1/workspaces/00000000-0000-4000-8000-000000000000/robots', { user: 'u-bob' })
      // Someone else's workspace looks exactly like one that does not exist.
      expect(other.status).toBe(404)
      expect(await other.json()).toEqual(await missing.json())
      expect((await call('/v1/workspaces/not-a-uuid/robots', { user: 'u-bob' })).status).toBe(404)
      expect((await call(`/v1/workspaces/${A}/robots`, { user: 'u-new' })).status).toBe(404)
    })
  })

  describe('writes need the app\'s own origin', () => {
    it('refuses a state-changing request with no origin or the wrong origin', async () => {
      for (const method of ['POST', 'PATCH', 'DELETE']) {
        expect((await call('/v1/workspaces', { user: 'u-alice', method, origin: null })).status, method).toBe(403)
        expect((await call('/v1/workspaces', { user: 'u-alice', method, origin: 'https://evil.example.com' })).status, method).toBe(403)
      }
    })
    it('has no write routes yet, even from the right origin', async () => {
      expect((await call('/v1/workspaces', { user: 'u-alice', method: 'POST', body: '{}' })).status).toBe(404)
    })
  })

  describe('CORS', () => {
    it('answers the app\'s origin and no other', async () => {
      const allowed = await call('/v1/me', { method: 'OPTIONS', origin: ORIGIN, headers: { 'access-control-request-method': 'GET' } })
      expect(allowed.headers.get('access-control-allow-origin')).toBe(ORIGIN)
      expect(allowed.headers.get('access-control-allow-credentials')).toBeNull()
      const denied = await call('/v1/me', { method: 'OPTIONS', origin: 'https://evil.example.com', headers: { 'access-control-request-method': 'GET' } })
      expect(denied.headers.get('access-control-allow-origin')).toBeNull()
      const simple = await call('/v1/me', { user: 'u-alice', origin: 'https://evil.example.com' })
      expect(simple.headers.get('access-control-allow-origin')).toBeNull()
    })
  })

  describe('limits', () => {
    it('limits each signed-in user, and counts users separately', async () => {
      const small = createApp({ db: db.api, verify, origins: [ORIGIN], limits: { perUser: 3 } })
      const statuses = []
      for (let i = 0; i < 5; i++) statuses.push((await call('/v1/me', { user: 'u-limited' }, small)).status)
      expect(statuses).toEqual([200, 200, 200, 429, 429])
      expect((await call('/v1/me', { user: 'u-other-limited' }, small)).status).toBe(200)
      expect(await (await call('/v1/me', { user: 'u-limited' }, small)).json()).toEqual({ error: 'Too many requests. Wait a minute and try again.' })
    })

    it('limits each address, using the address the platform added and not one the caller claims', async () => {
      const small = createApp({ db: db.api, verify, origins: [ORIGIN], limits: { perAddress: 3 } })
      const from = (claimed: string) => call('/v1/me', { user: 'u-alice', headers: { 'x-forwarded-for': `${claimed}, 203.0.113.9` } }, small)
      expect([(await from('1.1.1.1')).status, (await from('2.2.2.2')).status, (await from('3.3.3.3')).status]).toEqual([200, 200, 200])
      expect((await from('4.4.4.4')).status).toBe(429)
      // Another address is not affected.
      expect((await call('/v1/me', { user: 'u-alice', headers: { 'x-forwarded-for': '203.0.113.10' } }, small)).status).toBe(200)
    })

    it('refuses an oversized body', async () => {
      const response = await call('/v1/workspaces', { user: 'u-alice', method: 'POST', body: 'x'.repeat(LIMITS.bodyBytes + 1), headers: { 'content-length': String(LIMITS.bodyBytes + 1) } })
      expect(response.status).toBe(413)
    })
  })

  describe('errors', () => {
    it('shows nothing about the server when the database fails', async () => {
      const broken = createApp({
        db: { connect: async () => { throw Object.assign(new Error('password authentication failed for user "app_api" at host db.internal.example'), { code: '28P01' }) },
              query: async () => ({ rows: [{ ok: true }] }) } as never,
        verify, origins: [ORIGIN],
      })
      const response = await call('/v1/me', { user: 'u-alice' }, broken)
      expect(response.status).toBe(500)
      const text = await response.text()
      expect(text).toBe('{"error":"Something went wrong on the server."}')
      expect(text).not.toMatch(/password|internal|app_api/)
    })

    it('does not say why a token was refused', async () => {
      const response = await call('/v1/me', { token: 'user-secret-detail-but-wrong' })
      expect(await response.json()).toEqual({ error: 'Your session has ended. Sign in again.' })
    })

    it('answers unknown routes with a plain 404', async () => {
      const response = await call('/nothing', { origin: null })
      expect(response.status).toBe(404)
      expect(await response.json()).toEqual({ error: 'Not found.' })
    })
  })
})
