// The API skeleton (milestone 1.5): who is calling, how often, from where, and what the database lets them see.
// Everything is injected, so the tests run the same code against a throwaway Postgres with signed test tokens.
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { cors } from 'hono/cors'
import type pg from 'pg'
import { z } from 'zod'

export interface Deps {
  /** A pool that connects as the restricted `app_api` role. */
  db: pg.Pool
  /** Returns the verified user id for a bearer token, or throws. */
  verify: (token: string) => Promise<string>
  /** Origins that may call the API from a browser, exactly as written, for example https://workshop.example.com. */
  origins: string[]
  /** Replaces some of the default limits; the tests use small ones. */
  limits?: Partial<typeof LIMITS>
}

/** The limits of specification section 27 that apply to every request. */
export const LIMITS = { perAddress: 300, perUser: 120, perMinute: 60, bodyBytes: 1_048_576, rows: 1000 }

export class Fail extends Error {
  status: 400 | 401 | 403 | 404 | 409 | 413 | 429
  constructor(status: Fail['status'], message: string) {
    super(message)
    this.status = status
  }
}

type Query = (sql: string, values?: unknown[]) => Promise<pg.QueryResult>
type Env = { Variables: { user: string } }

const uuid = z.uuid()

export function createApp({ db, verify, origins, limits: custom }: Deps) {
  const LIMIT = { ...LIMITS, ...custom }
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
    if (!rows[0]?.ok) throw new Fail(429, 'Too many requests. Wait a minute and try again.')
  }

  // The platform appends the real client address last; anything before it was sent by the caller and is ignored.
  const clientIp = (forwardedFor: string | undefined) => (forwardedFor ?? '').split(',').at(-1)?.trim() || 'unknown'

  const app = new Hono<Env>()

  app.use('*', cors({
    origin: (origin) => (origins.includes(origin) ? origin : null),
    allowHeaders: ['Content-Type', 'Authorization'],
    allowMethods: ['GET', 'POST', 'PATCH', 'DELETE'],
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
    if (error instanceof Fail) return c.json({ error: error.message }, error.status)
    const code = (error as { code?: string }).code
    // Only messages written by our own quota and owner rules (54000, 55000) reach the person.
    if (code === '54000' || code === '55000') return c.json({ error: error.message }, 409)
    if (code === '42501') return c.json({ error: 'Not allowed.' }, 403)
    if (code?.startsWith('23')) return c.json({ error: 'That change is not valid.' }, 400)
    console.error('Unhandled error', code ?? error.name)
    return c.json({ error: 'Something went wrong on the server.' }, 500)
  })

  app.get('/health', (c) => c.json({ ok: true }))

  app.use('/v1/*', async (c, next) => {
    // A browser always names its origin when changing something. Tokens are not cookies, so this is a second line of defence.
    const origin = c.req.header('origin')
    if (c.req.method !== 'GET' && c.req.method !== 'OPTIONS' && (!origin || !origins.includes(origin))) throw new Fail(403, 'This origin is not allowed.')
    await limit(`ip:${clientIp(c.req.header('x-forwarded-for'))}`, LIMIT.perAddress)
    const token = /^Bearer (\S+)$/.exec(c.req.header('authorization') ?? '')?.[1]
    if (!token) throw new Fail(401, 'Sign in to continue.')
    const user = await verify(token).catch(() => {
      throw new Fail(401, 'Your session has ended. Sign in again.')
    })
    await limit(`user:${user}`, LIMIT.perUser)
    c.set('user', user)
    await next()
  })
  app.use('/v1/*', bodyLimit({ maxSize: LIMIT.bodyBytes, onError: (c) => c.json({ error: 'That request is too large.' }, 413) }))

  const read = <T>(c: { get: (key: 'user') => string }, work: (query: Query) => Promise<T>) => asUser(c.get('user'), work)

  // `status` is null for someone who has signed in but has no profile yet (accounts arrive in milestone 1.6).
  app.get('/v1/me', async (c) => {
    const rows = await read(c, async (q) => (await q('SELECT status FROM app.profiles')).rows)
    return c.json({ userId: c.get('user'), status: (rows[0]?.status as string | undefined) ?? null })
  })

  app.get('/v1/workspaces', async (c) => {
    const rows = await read(c, async (q) => (await q('SELECT id, name, kind FROM app.workspaces ORDER BY created_at LIMIT $1', [LIMIT.rows])).rows)
    return c.json({ workspaces: rows })
  })

  app.get('/v1/workspaces/:id/robots', async (c) => {
    const id = uuid.safeParse(c.req.param('id'))
    if (!id.success) throw new Fail(404, 'Not found.')
    const rows = await read(c, async (q) => {
      // A workspace the caller cannot see looks exactly like one that does not exist.
      if (!(await q('SELECT 1 FROM app.workspaces WHERE id = $1', [id.data])).rowCount) throw new Fail(404, 'Not found.')
      return (await q(
        'SELECT id, name, status, version, seq FROM app.robots WHERE workspace_id = $1 AND purged_at IS NULL ORDER BY seq LIMIT $2',
        [id.data, LIMIT.rows],
      )).rows
    })
    return c.json({ robots: rows })
  })

  app.notFound((c) => c.json({ error: 'Not found.' }, 404))
  return app
}
