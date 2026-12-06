// Isolation, permission, image, abuse and deletion checks against the deployed function: node test/api.mjs <url>
import { spawnSync } from 'node:child_process'
import pg from 'pg'
import { readEnv } from '../env.mjs'

const api = process.argv[2].replace(/\/$/, '')
const env = readEnv('.env')
const Origin = process.env.ORIGIN ?? 'http://localhost:5199'
let failed = 0
const ok = (label, pass, detail = '') => { if (!pass) failed++; console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}${detail ? `  [${detail}]` : ''}`) }
const owner = new pg.Client({ connectionString: env.DATABASE_URL })
await owner.connect()

async function call(user, method, path, body, extra = {}) {
  const raw = Buffer.isBuffer(body)
  const r = await fetch(api + path, {
    method,
    headers: { Origin, ...(user ? { Authorization: `Bearer ${user.token}` } : {}), ...(body && !raw ? { 'Content-Type': 'application/json' } : {}), ...extra },
    body: raw ? body : body && JSON.stringify(body),
  })
  const text = await r.text()
  let json; try { json = JSON.parse(text) } catch { json = null }
  return { status: r.status, json, headers: r.headers }
}

const password = 'Test-only-password-1'
const email = (n) => `poc-${n}-${Date.now()}${Math.floor(Math.random() * 1e6)}@example.com`
async function managedUser(n) {
  const base = env.NEON_AUTH_BASE_URL
  const up = await fetch(`${base}/sign-up/email`, { method: 'POST', headers: { Origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: email(n), password, name: n }) })
  const cookie = up.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
  const t = await fetch(`${base}/token`, { headers: { Origin, cookie } })
  return { token: (await t.json()).token, cookie, status: up.status }
}
async function selfUser(n) {
  const r = await call(null, 'POST', '/api/auth/sign-up/email', { email: email(n), password, name: n })
  return { token: r.headers.get('set-auth-token'), status: r.status }
}

for (const [kind, make] of [['managed', managedUser], ['self-hosted', selfUser]]) {
  console.log(`\n== ${kind}`)
  const [a, b, v] = [await make('a'), await make('b'), await make('v')]
  ok('registration', a.status === 200 && !!a.token && !!b.token && !!v.token, `status ${a.status}`)
  for (const u of [a, b, v]) u.me = (await call(u, 'GET', '/v1/me')).json
  ok('new accounts are pending', a.me?.status === 'pending')
  ok('pending user cannot create a workspace', (await call(a, 'POST', '/v1/workspaces', { name: 'x' })).status === 403)
  await owner.query("UPDATE app.profiles SET status = 'active' WHERE user_id = ANY($1)", [[a.me.userId, b.me.userId, v.me.userId]])

  const ws = (await call(a, 'POST', '/v1/workspaces', { name: 'A private' })).json.id
  const robot = (await call(a, 'POST', `/v1/workspaces/${ws}/robots`, { name: 'Secret bot' })).json.id
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(2000, 7)])
  const upload = await call(a, 'POST', `/v1/workspaces/${ws}/images`, png)
  ok('owner uploads an image', upload.status === 201, `status ${upload.status}`)
  const image = upload.json?.id
  const link = (await call(a, 'GET', `/v1/workspaces/${ws}/images/${image}`)).json?.url
  const got = link ? await fetch(link) : null
  ok('owner downloads it through a 5-minute link', got?.ok && Buffer.from(await got.arrayBuffer()).equals(png))
  const unsigned = link ? await fetch(link.split('?')[0]) : null
  ok('object is not readable without the signature', !!unsigned && !unsigned.ok, `status ${unsigned?.status}`)

  const attempts = [
    ['read robots', 'GET', `/v1/workspaces/${ws}/robots`],
    ['add a robot', 'POST', `/v1/workspaces/${ws}/robots`, { name: 'intruder' }],
    ['rename a robot', 'PATCH', `/v1/workspaces/${ws}/robots/${robot}`, { name: 'owned' }],
    ['delete a robot', 'DELETE', `/v1/workspaces/${ws}/robots/${robot}`],
    ['add themselves as member', 'POST', `/v1/workspaces/${ws}/members`, { userId: b.me.userId, role: 'owner' }],
    ['get an image link', 'GET', `/v1/workspaces/${ws}/images/${image}`],
    ['upload an image', 'POST', `/v1/workspaces/${ws}/images`, png],
  ]
  for (const [label, method, path, body] of attempts) {
    const r = await call(b, method, path, body)
    const leaked = r.status < 300 && !(Array.isArray(r.json) && r.json.length === 0)
    ok(`other user cannot ${label}`, !leaked, `status ${r.status}`)
  }
  ok('other user sees no workspaces', (await call(b, 'GET', '/v1/workspaces')).json.length === 0)

  ok('owner adds a viewer', (await call(a, 'POST', `/v1/workspaces/${ws}/members`, { userId: v.me.userId, role: 'viewer' })).status === 201)
  ok('viewer can read', (await call(v, 'GET', `/v1/workspaces/${ws}/robots`)).json?.length === 1)
  ok('viewer cannot write', (await call(v, 'POST', `/v1/workspaces/${ws}/robots`, { name: 'no' })).status === 403)
  ok('viewer cannot delete', (await call(v, 'DELETE', `/v1/workspaces/${ws}/robots/${robot}`)).status === 404)
  ok('viewer cannot promote themselves', (await call(v, 'POST', `/v1/workspaces/${ws}/members`, { userId: v.me.userId, role: 'owner' })).status >= 400)

  ok('no token is refused', (await call(null, 'GET', '/v1/workspaces')).status === 401)
  ok('altered token is refused', (await call({ token: a.token.slice(0, -4) + 'AAAA' }, 'GET', '/v1/workspaces')).status === 401)
  ok('unknown field is refused', (await call(a, 'POST', '/v1/workspaces', { name: 'x', created_by: 'y' })).status === 400)
  ok('non-image upload is refused', (await call(a, 'POST', `/v1/workspaces/${ws}/images`, Buffer.from('<svg onload=alert(1)>'))).status === 415)
  ok('oversized upload is refused', (await call(a, 'POST', `/v1/workspaces/${ws}/images`, Buffer.concat([png, Buffer.alloc(1_600_000)]))).status === 413)

  if (kind === 'self-hosted') {
    ok('account deletion needs the right password', (await call(a, 'DELETE', '/v1/account', { password: 'wrong-password-123' })).status === 403)
  }
  ok('deletion refused while sole owner of a shared workspace', (await call(a, 'DELETE', '/v1/account', { password })).status === 409)
  await owner.query('DELETE FROM app.members WHERE user_id = $1', [v.me.userId])
  const del = await call(a, 'DELETE', '/v1/account', { password })
  ok('account data and images deleted', del.json?.dataDeleted && del.json.objectsDeleted === 1, JSON.stringify(del.json))
  const rows = await owner.query('SELECT (SELECT count(*) FROM app.workspaces WHERE id = $1)::int + (SELECT count(*) FROM app.profiles WHERE user_id = $2)::int AS n', [ws, a.me.userId])
  ok('no rows left behind', rows.rows[0].n === 0)
  ok('image link no longer works', !(await fetch(link)).ok)
  if (kind === 'self-hosted') {
    ok('deleted user is signed out', (await call(a, 'GET', '/v1/me')).status === 401)
  } else {
    // Prove the management route removes the managed sign-in (CLI here; the function would call the same API).
    const bin = `${process.env.APPDATA}/npm/node_modules/neon/dist/cli.js`
    const r = spawnSync(process.execPath, [bin, 'neon-auth', 'user', 'delete', a.me.userId.slice(2), '--project-id', process.env.NEON_PROJECT_ID], { encoding: 'utf8', input: '' })
    const left = await owner.query('SELECT count(*)::int AS n FROM neon_auth."user" WHERE id::text = $1', [a.me.userId.slice(2)])
    ok('management API removes the managed sign-in', left.rows[0].n === 0, (r.stderr || '').slice(0, 120))
    const after = await fetch(`${env.NEON_AUTH_BASE_URL}/token`, { headers: { Origin, cookie: a.cookie } })
    ok('deleted user gets no new token', !after.ok, `status ${after.status}`)
  }
}

console.log('\n== database layer on its own')
const direct = new pg.Client({ connectionString: readEnv('.env.function').APP_DATABASE_URL })
await direct.connect()
const flags = (await direct.query('SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname = current_user')).rows[0]
ok('server role cannot bypass row-level security', !flags.rolbypassrls && !flags.rolsuper)
ok('with no user set, no rows are visible', (await direct.query('SELECT count(*)::int AS n FROM app.workspaces')).rows[0].n === 0)
for (const [label, sql] of [['auth tables', 'SELECT 1 FROM neon_auth."user"'], ['self-hosted auth tables', 'SELECT 1 FROM selfauth."user"'], ['approval status writes', "UPDATE app.profiles SET status = 'active'"], ['rate limit table', 'DELETE FROM app.rate_limits']]) {
  ok(`server role has no access to ${label}`, await direct.query(sql).then(() => false, (e) => e.code === '42501'))
}
const tables = (await owner.query("SELECT relname FROM pg_class WHERE relnamespace = 'app'::regnamespace AND relkind = 'r' AND NOT (relrowsecurity AND relforcerowsecurity)")).rows
ok('every table has forced row-level security', tables.length === 0)

console.log('\n== abuse limits')
const flood = await selfUser('flood')
const codes = []
for (let i = 0; i < 140; i += 20) codes.push(...(await Promise.all(Array.from({ length: 20 }, () => call(flood, 'GET', '/v1/workspaces').then((r) => r.status)))))
ok('per-user request limit applies', codes.includes(429), `${codes.filter((c) => c === 429).length} of ${codes.length} refused`)
const guesses = []
for (let i = 0; i < 8; i++) guesses.push((await call(null, 'POST', '/api/auth/sign-in/email', { email: 'nobody@example.com', password: 'wrong-password-123' })).status)
ok('self-hosted sign-in guessing is limited', guesses.includes(429), guesses.join(','))
const spoofed = []
for (let i = 0; i < 8; i++) spoofed.push((await call(null, 'POST', '/api/auth/sign-in/email', { email: 'nobody@example.com', password: 'wrong-password-123' }, { 'X-Forwarded-For': `10.0.0.${i}` })).status)
ok('a forged address header does not reset the limit', spoofed.includes(429), spoofed.join(','))

await owner.end(); await direct.end()
console.log(failed ? `\n${failed} FAILED` : '\nAll checks passed')
process.exit(failed ? 1 : 0)
