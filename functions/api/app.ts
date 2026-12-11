// The API (milestones 1.5 to 1.8): who is calling, how often, from where, and what the database lets them see.
// Everything is injected, so the tests run the same code against a throwaway Postgres with signed test tokens.
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { cors } from 'hono/cors'
import type pg from 'pg'
import { z } from 'zod'
import { bomRoutes } from './bom.ts'
import { imageRoutes, tidyStorage } from './images.ts'
import { robotRoutes, units } from './robots.ts'
import type { Storage } from './storage.ts'

export interface Deps {
  /** A pool that connects as the restricted `app_api` role. */
  db: pg.Pool
  /** Returns the verified user id for a bearer token, or throws. */
  verify: (token: string) => Promise<string>
  /** Origins that may call the API from a browser, exactly as written, for example https://workshop.example.com. */
  origins: string[]
  /** Address of the managed sign-in service that `/managed` forwards to. */
  authBaseUrl: string
  /** Whether new accounts may be created. Closed until the beta starts; people with accounts can still sign in. */
  registrationOpen: boolean
  /** The private bucket for cover images. The tests use one in memory. */
  storage: Storage
  /** Replaces some of the default limits; the tests use small ones. */
  limits?: Partial<typeof LIMITS>
  /** Replaces `fetch` for calls to the sign-in service; the tests use a fake one. */
  fetchAuth?: typeof fetch
}

/** The limits of specification section 27 that apply to every request. */
export const LIMITS = { perAddress: 300, perUser: 240, uploads: 60, auth: 30, perMinute: 60, bodyBytes: 1_048_576, authBodyBytes: 16_384, rows: 1000 }

/** The only sign-in service calls the browser may make through this API. */
export const MANAGED_ROUTES: Record<'GET' | 'POST', string[]> = {
  GET: ['get-session', 'token'],
  POST: ['sign-up/email', 'sign-in/email', 'sign-out', 'email-otp/verify-email', 'email-otp/send-verification-otp',
    'request-password-reset', 'reset-password', 'change-password', 'update-user'],
}

export class Fail extends Error {
  status: 400 | 401 | 403 | 404 | 409 | 413 | 429
  code: string
  constructor(status: Fail['status'], message: string, code = 'ERROR') {
    super(message)
    this.status = status
    this.code = code
  }
}

type Query = (sql: string, values?: unknown[]) => Promise<pg.QueryResult>
type Env = { Variables: { user: string } }

const meBody = z.strictObject({ displayName: z.string().trim().min(1).max(100).nullable().optional(), preferences: units.optional() })
  .refine((b) => b.displayName !== undefined || b.preferences !== undefined)
const deleteBody = z.object({ password: z.string().min(1).max(200) }).strict()

export function createApp({ db, verify, origins, authBaseUrl, registrationOpen, storage, limits: custom, fetchAuth = fetch }: Deps) {
  const LIMIT = { ...LIMITS, ...custom }
  const allowed = (origin: string | undefined): origin is string => Boolean(origin && origins.includes(origin))

  /** Runs queries as one verified user. Row-level security applies to everything inside, and nothing is kept afterwards. */
  async function asUser<T>(user: string, work: (query: Query) => Promise<T>): Promise<T> {
    const client = await db.connect()
    try {
      await client.query('BEGIN')
      await client.query("SELECT set_config('app.user_id', $1, true)", [user])
      const result = await work((sql, values) => client.query(sql, values))
      await client.query('COMMIT')
      return result
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw error
    } finally {
      client.release()
    }
  }

  async function limit(key: string, max: number) {
    const { rows } = await db.query<{ ok: boolean }>('SELECT app.hit($1, $2, $3) AS ok', [key, max, LIMIT.perMinute])
    if (!rows[0]?.ok) throw new Fail(429, 'Too many requests. Wait a minute and try again.', 'RATE_LIMITED')
  }

  // The platform appends the real client address last; anything before it was sent by the caller and is ignored.
  const clientIp = (forwardedFor: string | undefined) => (forwardedFor ?? '').split(',').at(-1)?.trim() || 'unknown'

  /** A browser always names its origin when changing something, and cookies are sent automatically, so refuse the rest. */
  const requireOrigin = (method: string, origin: string | undefined) => {
    if (method !== 'GET' && method !== 'OPTIONS' && !allowed(origin)) throw new Fail(403, 'This origin is not allowed.', 'ORIGIN')
  }

  async function body<T>(c: { req: { json: () => Promise<unknown> } }, schema: z.ZodType<T>): Promise<T> {
    const parsed = schema.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) throw new Fail(400, 'That request is not valid.', 'INVALID')
    return parsed.data
  }

  const app = new Hono<Env>()

  // The session cookie rides on sign-in calls and on account deletion, so CORS allows credentials, for the app's origin only.
  app.use('*', cors({
    origin: (origin) => (allowed(origin) ? origin : null),
    credentials: true,
    allowHeaders: ['Content-Type', 'Authorization'],
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    maxAge: 600,
  }))
  app.use('*', async (c, next) => {
    await next()
    c.header('X-Content-Type-Options', 'nosniff')
    c.header('Referrer-Policy', 'no-referrer')
    c.header('Cache-Control', 'no-store')
    c.header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'")
  })
  app.onError((error, c) => {
    if (error instanceof Fail) {
      // A version conflict carries the current record, so the app can show it without another request.
      const current = (error as Fail & { current?: unknown }).current
      return c.json({ error: error.message, code: error.code, ...(current !== undefined && { current }) }, error.status)
    }
    const code = (error as { code?: string }).code
    // Only messages written by our own quota and account rules (54000, 55000) reach the person.
    if (code === '54000') return c.json({ error: error.message, code: 'LIMIT' }, 409)
    if (code === '55000') return c.json({ error: error.message, code: 'REFUSED' }, 409)
    if (code === '42501') return c.json({ error: 'Not allowed.', code: 'FORBIDDEN' }, 403)
    if (code?.startsWith('23')) return c.json({ error: 'That change is not valid.', code: 'INVALID' }, 400)
    console.error('Unhandled error', code ?? error.name)
    return c.json({ error: 'Something went wrong on the server.', code: 'SERVER' }, 500)
  })

  app.get('/health', (c) => c.json({ ok: true }))

  const tidy = () => tidyStorage(db, storage)

  // Run once a day by the deletion workflow, so that anything storage could not remove is tried again even if nobody is
  // using the app. It needs no sign-in: all it can do is finish removals that are already queued.
  app.post('/sweep', async (c) => {
    await limit(`sweep:${clientIp(c.req.header('x-forwarded-for'))}`, 5)
    await tidyStorage(db, storage, 100)
    return c.json({ ok: true })
  })

  // ---- Sign-in: forwarded to the managed service so that its session cookie belongs to this host, not to a third party's.
  app.on(['GET', 'POST'], '/managed/*', bodyLimit({ maxSize: LIMIT.authBodyBytes, onError: (c) => c.json({ error: 'That request is too large.', code: 'TOO_LARGE' }, 413) }), async (c) => {
    const route = new URL(c.req.url).pathname.slice('/managed/'.length)
    const method = c.req.method as 'GET' | 'POST'
    if (!MANAGED_ROUTES[method].includes(route)) throw new Fail(404, 'Not found.', 'NOT_FOUND')
    const origin = c.req.header('origin')
    requireOrigin(method, origin)
    await limit(`auth:${clientIp(c.req.header('x-forwarded-for'))}`, LIMIT.auth)
    const payload = method === 'POST' ? await c.req.arrayBuffer() : undefined
    if (route === 'sign-up/email' && !registrationOpen) {
      throw new Fail(403, 'New accounts are not being accepted yet. If you already have an account, sign in.', 'REGISTRATION_CLOSED')
    }
    const headers = new Headers()
    for (const name of ['content-type', 'cookie', 'user-agent']) {
      const value = c.req.header(name)
      if (value) headers.set(name, value)
    }
    // Only the address the platform added: anything the caller sent is dropped.
    headers.set('x-forwarded-for', clientIp(c.req.header('x-forwarded-for')))
    // A same-origin GET carries no origin; the sign-in service wants one.
    headers.set('origin', origin ?? origins[0] ?? '')
    const reply = await fetchAuth(`${authBaseUrl}/${route}${new URL(c.req.url).search}`, { method, headers, body: payload, redirect: 'manual' })
    const out = new Headers()
    const type = reply.headers.get('content-type')
    if (type) out.set('content-type', type)
    for (const cookie of reply.headers.getSetCookie()) out.append('set-cookie', cookie)
    return new Response(reply.body, { status: reply.status, headers: out })
  })

  // ---- Data routes: a verified token for every one.
  app.use('/v1/*', async (c, next) => {
    requireOrigin(c.req.method, c.req.header('origin'))
    await limit(`ip:${clientIp(c.req.header('x-forwarded-for'))}`, LIMIT.perAddress)
    const token = /^Bearer (\S+)$/.exec(c.req.header('authorization') ?? '')?.[1]
    if (!token) throw new Fail(401, 'Sign in to continue.', 'SIGN_IN_REQUIRED')
    const user = await verify(token).catch(() => {
      throw new Fail(401, 'Your session has ended. Sign in again.', 'SESSION_ENDED')
    })
    await limit(`user:${user}`, LIMIT.perUser)
    c.set('user', user)
    await next()
  })
  app.use('/v1/*', bodyLimit({ maxSize: LIMIT.bodyBytes, onError: (c) => c.json({ error: 'That request is too large.', code: 'TOO_LARGE' }, 413) }))

  const run = <T>(c: { get: (key: 'user') => string }, work: (query: Query) => Promise<T>) => asUser(c.get('user'), work)

  // `status` is null for someone who has signed in but has no profile yet.
  const me = async (c: { get: (key: 'user') => string }) => {
    const rows = await run(c, async (q) => (await q('SELECT status, display_name, preferences FROM app.profiles')).rows)
    return {
      userId: c.get('user'), status: (rows[0]?.status as string | undefined) ?? null, displayName: (rows[0]?.display_name as string | null | undefined) ?? null,
      preferences: (rows[0]?.preferences as Record<string, string> | undefined) ?? {},
    }
  }
  app.get('/v1/me', async (c) => c.json(await me(c)))
  // First contact: creates the pending profile. Safe to repeat.
  app.post('/v1/me', async (c) => {
    await run(c, (q) => q('SELECT app.ensure_profile()'))
    return c.json(await me(c))
  })
  app.patch('/v1/me', async (c) => {
    const input = await body(c, meBody)
    const updated = await run(c, (q) =>
      q('UPDATE app.profiles SET display_name = CASE WHEN $1::boolean THEN $2 ELSE display_name END, preferences = preferences || $3::jsonb',
        [input.displayName !== undefined, input.displayName ?? null, JSON.stringify(input.preferences ?? {})]))
    if (!updated.rowCount) throw new Fail(403, 'Your account has not been approved yet.', 'NOT_APPROVED')
    return c.json(await me(c))
  })

  /** Checks the password by signing in with it, so the sign-in service stays the only place that knows passwords. */
  async function passwordMatches(cookie: string | undefined, origin: string, user: string, password: string): Promise<boolean> {
    const get = (path: string, init: RequestInit) => fetchAuth(`${authBaseUrl}/${path}`, { ...init, redirect: 'manual' })
    const session = await get('get-session', { headers: { cookie: cookie ?? '', origin } })
    const who = (await session.json().catch(() => null)) as { user?: { id?: string; email?: string } } | null
    if (!session.ok || who?.user?.id !== user || !who.user.email) return false
    const attempt = await get('sign-in/email', {
      method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify({ email: who.user.email, password }),
    })
    const signedIn = (await attempt.json().catch(() => null)) as { user?: { id?: string } } | null
    return attempt.ok && signedIn?.user?.id === user
  }

  // Deletes the data at once and queues the removal of the sign-in (specification section 22).
  app.delete('/v1/account', async (c) => {
    const input = await body(c, deleteBody)
    const user = c.get('user')
    await limit(`delete:${user}`, 5)
    const origin = c.req.header('origin') as string // requireOrigin has already insisted on one
    if (!(await passwordMatches(c.req.header('cookie'), origin, user, input.password))) throw new Fail(403, 'That password is not right.', 'PASSWORD_WRONG')
    await run(c, (q) => q('SELECT app.request_deletion()'))
    await tidyStorage(db, storage, 200) // pictures in the workspaces that went with the account
    return c.json({ ok: true })
  })

  app.get('/v1/workspaces', async (c) => {
    const rows = await run(c, async (q) => (await q('SELECT id, name, kind FROM app.workspaces ORDER BY created_at LIMIT $1', [LIMIT.rows])).rows)
    return c.json({ workspaces: rows })
  })

  robotRoutes({ app, run, body, Fail, tidy, maxImport: 100 })
  bomRoutes({ app, run, body, Fail })
  imageRoutes({ app, run, Fail, storage, tidy, limitUploads: (user) => limit(`upload:${user}`, LIMIT.uploads) })

  app.notFound((c) => c.json({ error: 'Not found.', code: 'NOT_FOUND' }, 404))
  return app
}
