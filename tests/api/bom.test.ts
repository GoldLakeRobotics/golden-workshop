// @vitest-environment node
// BOM lines through the API, against a real database (specification sections 6, 21 and 23).
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../../functions/api/app.ts'
import { createBody } from '../../functions/api/bom.ts'
import { lineInputSchema, newLine } from '../../src/domain/bom.ts'
import { memoryStorage } from './storage.ts'
import { createTestDatabase, hasDatabase, type TestDatabase } from '../db/harness.ts'

const ORIGIN = 'https://workshop.example.com'
const verify = async (token: string) => token.slice(5)

describe.skipIf(!hasDatabase)('cloud BOM', () => {
  let db: TestDatabase
  let app: ReturnType<typeof createApp>
  let A: string, B: string, robot: string, otherRobot: string
  let n = 0
  const id = () => crypto.randomUUID()
  const call = async (user: string | null, method: string, path: string, body?: unknown) => {
    const headers: Record<string, string> = { 'x-forwarded-for': `10.2.${Math.floor(++n / 250)}.${n % 250}`, origin: ORIGIN, 'content-type': 'application/json' }
    if (user) headers.authorization = `Bearer user:${user}`
    const response = await app.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: response.status, body: (await response.json()) as Record<string, any> }
  }
  const base = () => `/v1/workspaces/${A}/robots/${robot}/bom`
  const line = (name = 'Part', extra: Record<string, unknown> = {}) => ({ id: id(), parentId: null, position: 1, name, ...extra })
  const add = async (lines: object[], user = 'alice', path = base()) => call(user, 'POST', path, { lines })
  const addOne = async (extra: Record<string, unknown> = {}) => (await add([line('Part', extra)])).body.lines[0]

  beforeAll(async () => {
    db = await createTestDatabase()
    app = createApp({ db: db.api, verify, origins: [ORIGIN], authBaseUrl: 'https://auth.example.test', registrationOpen: false, storage: memoryStorage().storage })
    for (const [u, status] of [['alice', 'active'], ['eve', 'active'], ['vic', 'active'], ['bob', 'active']]) await db.owner.query('INSERT INTO app.profiles (user_id, status) VALUES ($1, $2)', [u, status])
    A = (await db.owner.query("SELECT app.create_workspace('alice', 'Alice', 'personal', 'USD') AS id")).rows[0].id
    B = (await db.owner.query("SELECT app.create_workspace('bob', 'Bob', 'personal', 'USD') AS id")).rows[0].id
    await db.owner.query("INSERT INTO app.workspace_members VALUES ($1, 'eve', 'editor'), ($1, 'vic', 'viewer')", [A])
    robot = (await db.owner.query("INSERT INTO app.robots (workspace_id, name) VALUES ($1, 'R') RETURNING id", [A])).rows[0].id
    otherRobot = (await db.owner.query("INSERT INTO app.robots (workspace_id, name) VALUES ($1, 'R2') RETURNING id", [A])).rows[0].id
  })
  afterAll(async () => db?.close())

  it('creates lines with only a name, fills the defaults, and lists them in order', async () => {
    const a = line('First', { position: 2 }), b = line('Second', { position: 1 })
    const made = await add([a, b])
    expect(made.status).toBe(201)
    expect(made.body.lines[0]).toMatchObject({ id: a.id, robotId: robot, name: 'First', kind: 'cots', quantity: 1, spareQuantity: 0, optional: false, included: false, estimatedMassKg: null, price: null, paid: null, unitsPerPack: 1, componentRef: null, attributes: [], notes: '', version: 1 })
    const list = await call('alice', 'GET', base())
    const names = list.body.lines.map((l: { name: string }) => l.name)
    expect(names.indexOf('Second')).toBeLessThan(names.indexOf('First'))
  })

  it('stores every field and gives it back', async () => {
    const full = { ...newLine(robot, 'Motor', null, 3, { kind: 'assembly', partNumber: 'P1', manufacturer: 'M', category: 'Motor', supplier: 'S', material: 'Al', method: 'Machined', productUrl: 'https://x.example/p', cadUrl: 'https://x.example/c', quantity: 2.5, spareQuantity: 1, optional: true, included: true, estimatedMassKg: 0.4, measuredMassKg: 0.39, price: { minor: 1234, currency: 'USD' }, unitsPerPack: 10, paid: { minor: 1000, currency: 'EUR' }, componentRef: { source: 'mine', id: 'x' }, attributes: [{ name: 'KV', type: 'number', value: 1900, unit: '' }], notes: 'n' }), id: id() }
    const { robotId: _r, ...sent } = full
    void _r
    const made = await add([sent])
    expect(made.status).toBe(201)
    expect(made.body.lines[0]).toMatchObject({ ...full, version: 1 })
    expect(createBody.safeParse({ lines: [sent] }).success).toBe(true)
  })

  it('treats a repeat of the same ids as done, so a retry makes no duplicate', async () => {
    const l = line('Once')
    const first = await add([l])
    const again = await add([{ ...l, name: 'Changed' }])
    expect(again.body.lines[0]).toMatchObject({ id: l.id, name: 'Once', version: first.body.lines[0].version })
    expect((await db.owner.query('SELECT count(*)::int n FROM app.bom_items WHERE id = $1', [l.id])).rows[0].n).toBe(1)
  })

  it('refuses invalid input with nothing written, with the same rules as the app', async () => {
    const bad: Record<string, unknown>[] = [{ name: '' }, { name: ' ' }, { name: 'x'.repeat(121) }, { quantity: 0 }, { quantity: -1 }, { spareQuantity: -1 }, { estimatedMassKg: -0.1 },
      { price: { minor: 1.5, currency: 'USD' } }, { price: { minor: 1, currency: 'usd' } }, { unitsPerPack: 0 }, { unitsPerPack: 1.5 }, { productUrl: 'javascript:x' }, { kind: 'x' }, { extra: 1 }, { id: 'nope' },
      { attributes: [{ name: '', type: 'text', value: 'x', unit: '' }] }, { notes: 'x'.repeat(10001) }, { parentId: 'nope' }]
    for (const extra of bad) {
      const before = (await db.owner.query('SELECT count(*)::int n FROM app.bom_items')).rows[0].n
      expect((await add([line('Ok', extra)])).status, JSON.stringify(extra)).toBe(400)
      expect((await db.owner.query('SELECT count(*)::int n FROM app.bom_items')).rows[0].n).toBe(before)
    }
    for (const extra of [{ name: '' }, { quantity: 0 }, { unitsPerPack: 0 }, { productUrl: 'javascript:x' }]) {
      expect(lineInputSchema.safeParse({ ...newLine(robot, 'x', null, 1), ...extra }).success).toBe(false)
    }
    expect((await add([])).status).toBe(400)
    expect((await add(Array.from({ length: 501 }, () => line()))).status).toBe(400)
  })

  it('writes nothing of a batch with one bad line', async () => {
    const good = line('Good')
    const result = await add([good, line('Bad', { quantity: 0 })])
    expect(result.status).toBe(400)
    expect((await db.owner.query('SELECT count(*)::int n FROM app.bom_items WHERE id = $1', [good.id])).rows[0].n).toBe(0)
    const parentless = await add([good, line('Child', { parentId: id() })])
    expect(parentless.status).toBe(400)
    expect((await db.owner.query('SELECT count(*)::int n FROM app.bom_items WHERE id = $1', [good.id])).rows[0].n).toBe(0)
  })

  it('creates sub-lines in the same request, parents first', async () => {
    const p = line('Assembly', { kind: 'assembly' })
    const c = line('Child', { parentId: p.id })
    expect((await add([p, c])).status).toBe(201)
    expect((await add([line('Backwards', { parentId: id() }), p])).status).toBe(400)
  })

  describe('changes', () => {
    it('changes fields with the version seen, and returns the new version', async () => {
      const made = await addOne()
      const patched = await call('alice', 'PATCH', `${base()}/${made.id}`, { version: 1, changes: { name: 'Renamed', quantity: 3, price: { minor: 500, currency: 'USD' }, paid: null, attributes: [{ name: 'A', type: 'boolean', value: true, unit: '' }] } })
      expect(patched.status).toBe(200)
      expect(patched.body).toMatchObject({ name: 'Renamed', quantity: 3, price: { minor: 500, currency: 'USD' }, version: 2 })
      const cleared = await call('alice', 'PATCH', `${base()}/${made.id}`, { version: 2, changes: { price: null, estimatedMassKg: null } })
      expect(cleared.body).toMatchObject({ price: null, estimatedMassKg: null, version: 3 })
    })

    it('never overwrites a newer change: a stale version answers with the current line', async () => {
      const made = await addOne({ name: 'Original' })
      await call('eve', 'PATCH', `${base()}/${made.id}`, { version: 1, changes: { name: 'Eve was here' } })
      const stale = await call('alice', 'PATCH', `${base()}/${made.id}`, { version: 1, changes: { name: 'Alice too' } })
      expect(stale.status).toBe(409)
      expect(stale.body).toMatchObject({ code: 'VERSION_CONFLICT', current: { name: 'Eve was here', version: 2 } })
      expect((await db.owner.query('SELECT name FROM app.bom_items WHERE id = $1', [made.id])).rows[0].name).toBe('Eve was here')
    })

    it('refuses changes that are not allowed, and the fields the server owns', async () => {
      const made = await addOne()
      for (const changes of [{}, { id: id() }, { robotId: otherRobot }, { version: 5 }, { name: '' }, { quantity: 0 }, { seq: 1 }]) {
        expect((await call('alice', 'PATCH', `${base()}/${made.id}`, { version: 1, changes })).status, JSON.stringify(changes)).toBe(400)
      }
      expect((await call('alice', 'PATCH', `${base()}/${made.id}`, { changes: { name: 'x' } })).status).toBe(400)
    })

    it('moves a line, but never into itself, below its own sub-lines, or deeper than 10 levels', async () => {
      const a = await addOne({ name: 'A' })
      const b = await addOne({ name: 'B', parentId: a.id })
      const moved = await call('alice', 'PATCH', `${base()}/${a.id}`, { version: 1, changes: { parentId: b.id } })
      expect(moved.status).toBe(409)
      expect(moved.body.code).toBe('REFUSED')
      expect((await call('alice', 'PATCH', `${base()}/${a.id}`, { version: 1, changes: { parentId: a.id } })).status).toBe(409)
      let parent: string | null = null
      for (let level = 1; level <= 10; level++) parent = (await addOne({ parentId: parent })).id
      const deep = await add([line('Too deep', { parentId: parent })])
      expect(deep.status).toBe(409)
      expect(deep.body.code).toBe('LIMIT')
    })

    it('changes several lines in one go, or none', async () => {
      const x = await addOne(), y = await addOne()
      const ok = await call('alice', 'PATCH', base(), { items: [{ id: x.id, version: 1, changes: { position: 5 } }, { id: y.id, version: 1, changes: { position: 6 } }] })
      expect(ok.status).toBe(200)
      expect(ok.body.lines.map((l: { position: number }) => l.position)).toEqual([5, 6])
      const half = await call('alice', 'PATCH', base(), { items: [{ id: x.id, version: 2, changes: { position: 9 } }, { id: y.id, version: 1, changes: { position: 9 } }] })
      expect(half.status).toBe(409)
      expect((await db.owner.query('SELECT position FROM app.bom_items WHERE id = $1', [x.id])).rows[0].position).toBe(5)
      expect((await call('alice', 'PATCH', base(), { items: [{ id: x.id, version: 2, changes: { position: 1 } }, { id: x.id, version: 2, changes: { position: 2 } }] })).status).toBe(400)
    })
  })

  describe('delete', () => {
    it('deletes the line and the lines below it, and answers a repeat calmly', async () => {
      const p = await addOne({ kind: 'assembly' })
      await addOne({ parentId: p.id })
      expect((await call('alice', 'DELETE', `${base()}/${p.id}?version=1`)).status).toBe(200)
      expect((await db.owner.query('SELECT count(*)::int n FROM app.bom_items WHERE id = $1 OR parent_id = $1', [p.id])).rows[0].n).toBe(0)
      expect((await call('alice', 'DELETE', `${base()}/${p.id}?version=1`)).status).toBe(200)
    })

    it('does not delete a line that changed after it was last seen', async () => {
      const made = await addOne()
      await call('eve', 'PATCH', `${base()}/${made.id}`, { version: 1, changes: { name: 'New' } })
      const stale = await call('alice', 'DELETE', `${base()}/${made.id}?version=1`)
      expect(stale.status).toBe(409)
      expect(stale.body.current.name).toBe('New')
      expect((await call('alice', 'DELETE', `${base()}/${made.id}`)).status).toBe(400)
    })
  })

  describe('access', () => {
    it('lets a viewer read but not write; an outsider sees nothing, as if the robot did not exist', async () => {
      const made = await addOne()
      expect((await call('vic', 'GET', base())).body.lines.length).toBeGreaterThan(0)
      expect((await add([line()], 'vic')).status).toBe(403)
      expect((await call('vic', 'PATCH', `${base()}/${made.id}`, { version: 1, changes: { name: 'x' } })).status).toBe(403)
      expect((await call('vic', 'DELETE', `${base()}/${made.id}?version=1`)).status).toBe(403)
      for (const [method, path, body] of [['GET', base()], ['POST', base(), { lines: [line()] }], ['PATCH', `${base()}/${made.id}`, { version: 1, changes: { name: 'x' } }], ['DELETE', `${base()}/${made.id}?version=1`], ['GET', `/v1/workspaces/${A}/bom`]] as const) {
        expect((await call('bob', method, path, body)).status, `${method} ${path}`).toBe(404)
      }
      expect((await call(null, 'GET', base())).status).toBe(401)
      expect((await db.owner.query('SELECT name FROM app.bom_items WHERE id = $1', [made.id])).rows[0].name).toBe('Part')
    })

    it('keeps a line with its own robot: another robot cannot take or reach it', async () => {
      const made = await addOne()
      const elsewhere = `/v1/workspaces/${A}/robots/${otherRobot}/bom`
      expect((await call('alice', 'PATCH', `${elsewhere}/${made.id}`, { version: 1, changes: { name: 'x' } })).status).toBe(404)
      expect((await add([{ ...line(), id: made.id }], 'alice', elsewhere)).status).toBe(400)
      expect((await call('alice', 'GET', `/v1/workspaces/${A}/robots/${id()}/bom`)).status).toBe(404)
      expect((await call('alice', 'GET', `/v1/workspaces/nope/robots/${robot}/bom`)).status).toBe(404)
    })

    it('refuses changes to a robot in Trash, and its lines go with it when it is deleted for good', async () => {
      const r = (await db.owner.query("INSERT INTO app.robots (workspace_id, name) VALUES ($1, 'T') RETURNING id", [A])).rows[0].id
      const path = `/v1/workspaces/${A}/robots/${r}/bom`
      const made = (await add([line()], 'alice', path)).body.lines[0]
      await db.owner.query('UPDATE app.robots SET deleted_at = now() WHERE id = $1', [r])
      expect((await add([line()], 'alice', path)).status).toBe(409)
      expect((await call('alice', 'PATCH', `${path}/${made.id}`, { version: 1, changes: { name: 'x' } })).body.code).toBe('REFUSED')
      expect((await call('alice', 'DELETE', `${path}/${made.id}?version=1`)).status).toBe(409)
      expect((await call('alice', 'GET', path)).body.lines).toHaveLength(1)
      expect((await call('alice', 'DELETE', `/v1/workspaces/${A}/robots/${r}?version=${(await db.owner.query('SELECT version FROM app.robots WHERE id = $1', [r])).rows[0].version}`)).status).toBe(200)
      expect((await db.owner.query('SELECT count(*)::int n FROM app.bom_items WHERE robot_id = $1', [r])).rows[0].n).toBe(0)
    })
  })

  it('pages through every line of the workspace for backups', async () => {
    await db.owner.query(`INSERT INTO app.bom_items (workspace_id, robot_id, id, name, position) SELECT $1, $2, gen_random_uuid(), 'Bulk', n FROM generate_series(1, 1100) n`, [A, otherRobot])
    const total = (await db.owner.query('SELECT count(*)::int n FROM app.bom_items WHERE workspace_id = $1', [A])).rows[0].n
    const seen = new Set<string>()
    let after = ''
    for (let pages = 0; pages < 10; pages++) {
      const page = await call('alice', 'GET', `/v1/workspaces/${A}/bom${after}`)
      expect(page.status).toBe(200)
      for (const l of page.body.lines) seen.add(l.id)
      if (!page.body.next) break
      after = `?after=${page.body.next}`
    }
    expect(seen.size).toBe(total)
    expect((await call('alice', 'GET', `/v1/workspaces/${A}/bom?after=nope`)).status).toBe(400)
    expect((await call('bob', 'GET', `/v1/workspaces/${B}/bom`)).body.lines).toEqual([])
  })
})
