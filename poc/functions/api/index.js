// Proof of concept only: one Neon Function holding self-hosted auth, data access, images and account deletion.
import { randomUUID } from 'node:crypto'
import { DeleteObjectsCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { betterAuth } from 'better-auth'
import { bearer } from 'better-auth/plugins'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { cors } from 'hono/cors'
import { createRemoteJWKSet, jwtVerify } from 'jose'
import pg from 'pg'
import { z } from 'zod'
import page from './page.js'

const env = process.env
const origins = env.APP_ORIGINS.split(',')
// Registration and the test page are closed unless this is deliberately set to 'true' at deploy time.
const open = env.POC_OPEN === 'true'
const db = new pg.Pool({ connectionString: env.APP_DATABASE_URL, max: 4 })
const s3 = new S3Client({ forcePathStyle: true, endpoint: env.AWS_ENDPOINT_URL_S3, region: env.AWS_REGION })
const BUCKET = 'workspace-files'
const jwks = createRemoteJWKSet(new URL(env.NEON_AUTH_JWKS_URL))
const issuer = new URL(env.NEON_AUTH_BASE_URL).origin

let selfAuth
const authFor = (url) => (selfAuth ??= betterAuth({
  baseURL: new URL(url).origin.replace('http:', 'https:'),
  secret: env.SELF_AUTH_SECRET,
  database: new pg.Pool({ connectionString: env.SELF_AUTH_DATABASE_URL, max: 3 }),
  trustedOrigins: origins,
  emailAndPassword: { enabled: true, minPasswordLength: 12 },
  user: { deleteUser: { enabled: true } },
  plugins: [bearer()],
  rateLimit: { enabled: true, storage: 'database' },
  advanced: { defaultCookieAttributes: { sameSite: 'none', secure: true, partitioned: true } },
}))

class Fail extends Error { constructor(status, message) { super(message); this.status = status } }

/** Runs queries as one verified user. Row-level security applies to everything inside. */
async function asUser(userId, work) {
  const client = await db.connect()
  try {
    await client.query('BEGIN')
    await client.query("SELECT set_config('app.user_id', $1, true)", [userId])
    const result = await work((sql, values) => client.query(sql, values))
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

const clientIp = (c) => (c.req.header('x-forwarded-for') ?? '').split(',').at(-1).trim() || 'unknown'
async function limit(key, max, seconds) {
  const { rows } = await db.query('SELECT app.hit($1, $2, $3) AS ok', [key, max, seconds])
  if (!rows[0].ok) throw new Fail(429, 'Too many requests')
}

/** The caller, from a managed-auth JWT or a self-hosted session (cookie or bearer). */
async function identify(c) {
  const token = c.req.header('authorization')?.replace(/^Bearer /, '')
  if (token?.split('.').length === 3) {
    try {
      const { payload } = await jwtVerify(token, jwks, { issuer })
      if (payload.sub && payload.role === 'authenticated') return { id: `m:${payload.sub}`, kind: 'managed', raw: payload.sub }
    } catch { /* may be a signed self-hosted session token */ }
  }
  const session = await authFor(c.req.url).api.getSession({ headers: c.req.raw.headers })
  if (session) return { id: `s:${session.user.id}`, kind: 'self', raw: session.user.id }
  throw new Fail(401, 'Sign in required')
}

const name = z.object({ name: z.string().trim().min(1).max(100) }).strict()
const member = z.object({ userId: z.string().min(3).max(100), role: z.enum(['owner', 'editor', 'viewer']) }).strict()
const uuid = (value) => { const r = z.uuid().safeParse(value); if (!r.success) throw new Fail(404, 'Not found'); return r.data }
async function body(c, schema) {
  const r = schema.safeParse(await c.req.json().catch(() => null))
  if (!r.success) throw new Fail(400, 'Invalid input')
  return r.data
}

function imageType(b) {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png'
  if (b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP') return 'image/webp'
  return null
}

const app = new Hono()
app.use('*', cors({
  origin: (origin) => (origins.includes(origin) ? origin : null),
  credentials: true,
  allowHeaders: ['Content-Type', 'Authorization'],
  allowMethods: ['GET', 'POST', 'PATCH', 'DELETE'],
  exposeHeaders: ['set-auth-token'],
}))
app.use('*', async (c, next) => {
  await next()
  c.header('X-Content-Type-Options', 'nosniff')
  c.header('Referrer-Policy', 'no-referrer')
  if (!c.req.path.startsWith('/poc')) c.header('Cache-Control', 'no-store')
})
// Closed means no new accounts through any route.
app.use('*', async (c, next) => {
  if (!open && c.req.method === 'POST' && /sign-up/.test(c.req.path)) return c.json({ error: 'Registration is closed' }, 403)
  await next()
})

app.onError((error, c) => {
  if (error instanceof Fail) return c.json({ error: error.message }, error.status)
  if (error.code === '42501') return c.json({ error: 'Not allowed' }, 403)
  if (error.code === '54000' || error.code === '55000') return c.json({ error: error.message }, 409)
  if (error.code?.startsWith('23')) return c.json({ error: 'Invalid change' }, 400)
  console.error(error)
  return c.json({ error: 'Server error' }, 500)
})

app.get('/health', (c) => c.json({ ok: true, open }))
app.get('/poc', (c) => !open ? c.notFound() : c.html(page.replace('__CONFIG__', JSON.stringify({ api: '', auth: env.NEON_AUTH_BASE_URL }))))
// Forwards to managed auth, so that its session cookie belongs to this host instead of Neon's auth host.
app.on(['GET', 'POST'], '/managed/*', async (c) => {
  await limit(`auth:${clientIp(c)}`, 30, 60)
  const url = new URL(c.req.url)
  const headers = new Headers()
  for (const h of ['content-type', 'cookie', 'user-agent']) if (c.req.header(h)) headers.set(h, c.req.header(h))
  // Only the address the platform added: anything the caller sent is dropped.
  headers.set('x-forwarded-for', clientIp(c))
  // A same-origin GET carries no Origin; managed auth wants one.
  headers.set('origin', c.req.header('origin') ?? `https://${url.host}`)
  const body = c.req.method === 'POST' ? await c.req.arrayBuffer() : undefined
  const r = await fetch(env.NEON_AUTH_BASE_URL + url.pathname.slice('/managed'.length) + url.search, { method: c.req.method, headers, body, redirect: 'manual' })
  const out = new Headers()
  for (const h of ['content-type', 'location']) if (r.headers.get(h)) out.set(h, r.headers.get(h))
  for (const cookie of r.headers.getSetCookie()) out.append('set-cookie', cookie)
  return new Response(r.body, { status: r.status, headers: out })
})
app.on(['GET', 'POST'], '/api/auth/*', (c) => authFor(c.req.url).handler(c.req.raw))

// Cookies are sent automatically, so state changes must come from an allowed origin.
app.use('/v1/*', async (c, next) => {
  const origin = c.req.header('origin')
  const own = origin && new URL(origin).host === new URL(c.req.url).host
  if (c.req.method !== 'GET' && c.req.header('cookie') && !own && !origins.includes(origin)) throw new Fail(403, 'Origin not allowed')
  await limit(`ip:${clientIp(c)}`, 300, 60)
  const user = await identify(c)
  await limit(`user:${user.id}`, 120, 60)
  c.set('user', user)
  await next()
})
app.use('/v1/*', bodyLimit({ maxSize: 1_572_864, onError: (c) => c.json({ error: 'Too large' }, 413) }))

const run = (c, work) => asUser(c.get('user').id, work)
const one = (result) => { if (!result.rowCount) throw new Fail(404, 'Not found'); return result.rows[0] }

app.get('/v1/me', async (c) => {
  const user = c.get('user')
  const status = await run(c, async (q) => (await q('SELECT app.ensure_profile() AS status')).rows[0].status)
  return c.json({ userId: user.id, auth: user.kind, status })
})
app.get('/v1/workspaces', async (c) => c.json((await run(c, (q) => q('SELECT id, name FROM app.workspaces'))).rows))
app.post('/v1/workspaces', async (c) => {
  const input = await body(c, name)
  const r = await run(c, (q) => q('SELECT app.create_workspace($1) AS id', [input.name]))
  return c.json({ id: r.rows[0].id }, 201)
})
app.post('/v1/workspaces/:ws/members', async (c) => {
  const input = await body(c, member)
  await run(c, (q) => q('INSERT INTO app.members VALUES ($1, $2, $3)', [uuid(c.req.param('ws')), input.userId, input.role]))
  return c.json({ ok: true }, 201)
})
app.get('/v1/workspaces/:ws/robots', async (c) =>
  c.json((await run(c, (q) => q('SELECT id, name FROM app.robots WHERE workspace_id = $1 LIMIT 100', [uuid(c.req.param('ws'))]))).rows))
app.post('/v1/workspaces/:ws/robots', async (c) => {
  const input = await body(c, name)
  const r = await run(c, (q) => q('INSERT INTO app.robots (workspace_id, name) VALUES ($1, $2) RETURNING id', [uuid(c.req.param('ws')), input.name]))
  return c.json(r.rows[0], 201)
})
app.patch('/v1/workspaces/:ws/robots/:id', async (c) => {
  const input = await body(c, name)
  const r = await run(c, (q) => q('UPDATE app.robots SET name = $3 WHERE workspace_id = $1 AND id = $2 RETURNING id',
    [uuid(c.req.param('ws')), uuid(c.req.param('id')), input.name]))
  return c.json(one(r))
})
app.delete('/v1/workspaces/:ws/robots/:id', async (c) => {
  const r = await run(c, (q) => q('DELETE FROM app.robots WHERE workspace_id = $1 AND id = $2 RETURNING id',
    [uuid(c.req.param('ws')), uuid(c.req.param('id'))]))
  return c.json(one(r))
})

app.post('/v1/workspaces/:ws/images', async (c) => {
  const ws = uuid(c.req.param('ws'))
  await limit(`upload:${c.get('user').id}`, 10, 60)
  const bytes = Buffer.from(await c.req.arrayBuffer())
  const type = imageType(bytes)
  if (!type) throw new Fail(415, 'Only JPEG, PNG or WebP images')
  const id = randomUUID()
  // The row is inserted first, so permission is checked before anything is stored; a failed upload rolls it back.
  await run(c, async (q) => {
    await q('INSERT INTO app.images VALUES ($1, $2, $3, $4)', [ws, id, type, bytes.length])
    await s3.send(new PutObjectCommand({ Bucket: BUCKET, Key: `w/${ws}/img/${id}`, Body: bytes, ContentType: type }))
  })
  return c.json({ id }, 201)
})
app.get('/v1/workspaces/:ws/images/:id', async (c) => {
  const ws = uuid(c.req.param('ws'))
  const id = uuid(c.req.param('id'))
  one(await run(c, (q) => q('SELECT 1 FROM app.images WHERE workspace_id = $1 AND id = $2', [ws, id])))
  const url = await getSignedUrl(s3, new GetObjectCommand({ Bucket: BUCKET, Key: `w/${ws}/img/${id}` }), { expiresIn: 300 })
  return c.json({ url })
})

app.delete('/v1/account', async (c) => {
  const user = c.get('user')
  const input = await body(c, z.object({ password: z.string().max(200).optional() }).strict())
  const auth = authFor(c.req.url)
  if (user.kind === 'self') {
    // Check the password before deleting anything.
    const ok = await auth.api.verifyPassword({ headers: c.req.raw.headers, body: { password: input.password ?? '' } }).catch(() => null)
    if (!ok) throw new Fail(403, 'Wrong password')
  }
  const keys = await run(c, async (q) => (await q('SELECT app.delete_my_data() AS key')).rows.map((r) => r.key))
  if (keys.length) await s3.send(new DeleteObjectsCommand({ Bucket: BUCKET, Delete: { Objects: keys.map((Key) => ({ Key })) } }))
  let authUserDeleted = false
  if (user.kind === 'self') {
    await auth.api.deleteUser({ headers: c.req.raw.headers, body: { password: input.password } })
    authUserDeleted = true
  }
  // Managed auth has no self-service deletion; removing the sign-in needs a Neon management key (not configured here).
  return c.json({ dataDeleted: true, objectsDeleted: keys.length, authUserDeleted })
})

export default app
