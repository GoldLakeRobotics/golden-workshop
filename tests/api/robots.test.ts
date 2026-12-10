// @vitest-environment node
// Robots and settings in the cloud workspace, through the API, against a real database (specification sections 23 and 24).
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../../functions/api/app.ts'
import { createBody } from '../../functions/api/robots.ts'
import { robotInputSchema } from '../../src/domain/robot.ts'
import { memoryStorage } from './storage.ts'
import { createTestDatabase, hasDatabase, type TestDatabase } from '../db/harness.ts'

const ORIGIN = 'https://workshop.example.com'
const verify = async (token: string) => token.slice(5)
const ZERO = '00000000-0000-4000-8000-000000000000'

describe.skipIf(!hasDatabase)('cloud robots', () => {
  let db: TestDatabase
  let app: ReturnType<typeof createApp>
  let A: string
  let B: string
  let n = 0
  const id = () => crypto.randomUUID()

  const call = async (user: string | null, method: string, path: string, body?: unknown) => {
    const headers: Record<string, string> = { 'x-forwarded-for': `10.1.${Math.floor(++n / 250)}.${n % 250}`, origin: ORIGIN, 'content-type': 'application/json' }
    if (user) headers.authorization = `Bearer user:${user}`
    const response = await app.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: response.status, body: (await response.json()) as Record<string, any> }
  }
  const robot = (name = 'Bot', extra: object = {}) => ({ id: id(), name, description: '', weightClassId: null, weightLimitKg: null, budget: null, status: 'concept', cadUrl: '', ...extra })
  const create = async (user: string, ws: string, extra: object = {}) => (await call(user, 'POST', `/v1/workspaces/${ws}/robots`, robot('Bot', extra))).body

  beforeAll(async () => {
    db = await createTestDatabase()
    app = createApp({ db: db.api, verify, origins: [ORIGIN], authBaseUrl: 'https://auth.example.test', registrationOpen: false, storage: memoryStorage().storage })
    for (const [u, status] of [['alice', 'active'], ['bob', 'active'], ['pat', 'pending']]) await db.owner.query('INSERT INTO app.profiles (user_id, status) VALUES ($1, $2)', [u, status])
    A = (await db.owner.query("SELECT app.create_workspace('alice', 'Alice', 'personal', 'USD') AS id")).rows[0].id
    B = (await db.owner.query("SELECT app.create_workspace('bob', 'Bob', 'personal', 'USD') AS id")).rows[0].id
  })
  afterAll(async () => db?.close())

  describe('create and read', () => {
    it('creates a robot with every field, returns it with a version, and lists it', async () => {
      const input = robot('Full', { description: 'd', weightClassId: 'beetle', weightLimitKg: 1.36, budget: { minor: 12345, currency: 'USD' }, status: 'building', cadUrl: 'https://cad.example.com/x', notes: 'n' })
      const made = await call('alice', 'POST', `/v1/workspaces/${A}/robots`, input)
      expect(made.status).toBe(201)
      expect(made.body).toMatchObject({ ...input, coverImageId: null, archivedAt: null, deletedAt: null, version: 1 })
      expect(typeof made.body.createdAt).toBe('string')
      const list = await call('alice', 'GET', `/v1/workspaces/${A}/robots`)
      expect(list.body.robots.find((r: { id: string }) => r.id === input.id)).toMatchObject(input)
    })

    it('treats a repeat of the same id as done, so a retry after a lost answer makes no duplicate', async () => {
      const input = robot('Once')
      const first = await call('alice', 'POST', `/v1/workspaces/${A}/robots`, input)
      const again = await call('alice', 'POST', `/v1/workspaces/${A}/robots`, { ...input, name: 'Changed on retry' })
      expect(again.body).toMatchObject({ id: input.id, name: 'Once', version: first.body.version })
      expect((await db.owner.query('SELECT count(*)::int n FROM app.robots WHERE id = $1', [input.id])).rows[0].n).toBe(1)
    })

    it('refuses invalid input with nothing written, and the server rules match the app\'s', async () => {
      for (const bad of [{ name: '' }, { name: '   ' }, { name: 'x'.repeat(101) }, { weightLimitKg: 0 }, { weightLimitKg: -1 }, { status: 'nope' }, { cadUrl: 'ftp://x' },
        { budget: { minor: -1, currency: 'USD' } }, { budget: { minor: 1, currency: 'usd' } }, { notes: 'x'.repeat(100_001) }, { extra: 1 }, { id: 'not-a-uuid' }]) {
        const response = await call('alice', 'POST', `/v1/workspaces/${A}/robots`, { ...robot(), ...bad })
        expect(response.status, JSON.stringify(bad).slice(0, 40)).toBe(400)
      }
      // The same inputs are refused by the app's own schema, so the two cannot drift apart unnoticed.
      for (const bad of [{ name: '' }, { weightLimitKg: 0 }, { status: 'nope' }, { cadUrl: 'ftp://x' }]) {
        const input = { ...robot(), ...bad }
        expect(robotInputSchema.safeParse(input).success).toBe(false)
        expect(createBody.safeParse(input).success).toBe(false)
      }
      const ok: Record<string, unknown> = robot('Fine')
      delete ok.id
      expect(robotInputSchema.safeParse(ok).success && createBody.safeParse({ ...ok, id: id() }).success).toBe(true)
    })

    it('needs sign-in, and the app\'s origin to change anything', async () => {
      expect((await call(null, 'GET', `/v1/workspaces/${A}/robots`)).status).toBe(401)
      const response = await app.request(`/v1/workspaces/${A}/robots`, { method: 'POST', headers: { authorization: 'Bearer user:alice', 'content-type': 'application/json', 'x-forwarded-for': '10.9.9.9' }, body: JSON.stringify(robot()) })
      expect(response.status).toBe(403)
    })
  })

  describe('E1 and E2: other people and waiting accounts', () => {
    it('never shows, changes or deletes another person\'s robots, and says only "not found"', async () => {
      const mine = await create('alice', A)
      const others = [
        await call('bob', 'GET', `/v1/workspaces/${A}/robots`),
        await call('bob', 'POST', `/v1/workspaces/${A}/robots`, robot()),
        await call('bob', 'PATCH', `/v1/workspaces/${A}/robots/${mine.id}`, { version: 1, changes: { name: 'Hacked' } }),
        await call('bob', 'DELETE', `/v1/workspaces/${A}/robots/${mine.id}?version=1`),
        await call('bob', 'GET', `/v1/workspaces/${A}/settings`),
        await call('bob', 'PATCH', `/v1/workspaces/${A}/settings`, { version: 1, changes: { currency: 'EUR' } }),
        await call('bob', 'POST', `/v1/workspaces/${A}/import`, { robots: [robot()] }),
      ]
      expect(others.map((r) => r.status)).toEqual(Array(7).fill(404))
      expect(new Set(others.map((r) => JSON.stringify(r.body))).size).toBe(1)
      expect(JSON.stringify((await call('bob', 'GET', `/v1/workspaces/${B}/robots`)).body)).not.toContain(mine.id)
      // Bob cannot reach Alice's robot by naming his own workspace either.
      expect((await call('bob', 'PATCH', `/v1/workspaces/${B}/robots/${mine.id}`, { version: 1, changes: { name: 'x' } })).status).toBe(404)
      expect((await db.owner.query('SELECT name FROM app.robots WHERE id = $1', [mine.id])).rows[0].name).toBe('Bot')
    })

    it('lets a waiting or unknown account write nothing', async () => {
      for (const user of ['pat', 'nobody']) {
        expect((await call(user, 'POST', `/v1/workspaces/${A}/robots`, robot())).status, user).toBe(404)
      }
      const W = (await db.owner.query("SELECT app.create_workspace('bob', 'Second', 'shared', 'USD') AS id")).rows[0].id
      await db.owner.query("INSERT INTO app.workspace_members VALUES ($1, 'pat', 'editor')", [W])
      const response = await call('pat', 'POST', `/v1/workspaces/${W}/robots`, robot())
      expect(response.status).toBe(403)
      expect((await db.owner.query('SELECT count(*)::int n FROM app.robots WHERE workspace_id = $1', [W])).rows[0].n).toBe(0)
    })

    it('stops a blocked account at once', async () => {
      await db.owner.query("INSERT INTO app.profiles (user_id, status) VALUES ('carl', 'active')")
      const W = (await db.owner.query("SELECT app.create_workspace('carl', 'Carl', 'personal', 'USD') AS id")).rows[0].id
      const mine = await create('carl', W)
      await db.owner.query("SELECT app.block_user('carl')")
      expect((await call('carl', 'GET', `/v1/workspaces/${W}/robots`)).status).toBe(404)
      expect((await call('carl', 'PATCH', `/v1/workspaces/${W}/robots/${mine.id}`, { version: 1, changes: { name: 'x' } })).status).toBe(404)
    })
  })

  describe('E6: version checks', () => {
    it('applies a change made against the current version and raises it by one', async () => {
      const made = await create('alice', A)
      const saved = await call('alice', 'PATCH', `/v1/workspaces/${A}/robots/${made.id}`, { version: 1, changes: { name: 'Renamed', budget: { minor: 500, currency: 'EUR' }, notes: 'hello' } })
      expect(saved.status).toBe(200)
      expect(saved.body).toMatchObject({ name: 'Renamed', budget: { minor: 500, currency: 'EUR' }, notes: 'hello', version: 2 })
      const cleared = await call('alice', 'PATCH', `/v1/workspaces/${A}/robots/${made.id}`, { version: 2, changes: { budget: null } })
      expect(cleared.body).toMatchObject({ budget: null, version: 3 })
    })

    it('refuses a change made against an old version, changes nothing, and returns the current record', async () => {
      const made = await create('alice', A)
      await call('alice', 'PATCH', `/v1/workspaces/${A}/robots/${made.id}`, { version: 1, changes: { name: 'Device one' } })
      const late = await call('alice', 'PATCH', `/v1/workspaces/${A}/robots/${made.id}`, { version: 1, changes: { name: 'Device two' } })
      expect(late.status).toBe(409)
      expect(late.body).toMatchObject({ code: 'VERSION_CONFLICT', current: { name: 'Device one', version: 2 } })
      expect(late.body.error).toContain('changed on another device')
      expect((await db.owner.query('SELECT name, version FROM app.robots WHERE id = $1', [made.id])).rows[0]).toEqual({ name: 'Device one', version: 2 })
    })

    it('"Save mine over it" works by sending the latest version again, and is refused again if it moved again', async () => {
      const made = await create('alice', A)
      await call('alice', 'PATCH', `/v1/workspaces/${A}/robots/${made.id}`, { version: 1, changes: { name: 'Theirs' } })
      const conflict = await call('alice', 'PATCH', `/v1/workspaces/${A}/robots/${made.id}`, { version: 1, changes: { notes: 'Mine' } })
      await call('alice', 'PATCH', `/v1/workspaces/${A}/robots/${made.id}`, { version: conflict.body.current.version, changes: { name: 'Theirs again' } })
      const stale = await call('alice', 'PATCH', `/v1/workspaces/${A}/robots/${made.id}`, { version: conflict.body.current.version, changes: { notes: 'Mine' } })
      expect(stale.status).toBe(409)
      expect(stale.body.current).toMatchObject({ name: 'Theirs again', version: 3 })
      const mineOverIt = await call('alice', 'PATCH', `/v1/workspaces/${A}/robots/${made.id}`, { version: stale.body.current.version, changes: { notes: 'Mine' } })
      expect(mineOverIt.body).toMatchObject({ notes: 'Mine', name: 'Theirs again', version: 4 })
    })

    it('lets only one of two simultaneous changes win', async () => {
      const made = await create('alice', A)
      const results = await Promise.all([1, 2, 3, 4].map((k) => call('alice', 'PATCH', `/v1/workspaces/${A}/robots/${made.id}`, { version: 1, changes: { name: `Racer ${k}` } })))
      expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409, 409])
      expect((await db.owner.query('SELECT version FROM app.robots WHERE id = $1', [made.id])).rows[0].version).toBe(2)
    })

    it('refuses malformed changes and unknown fields, and a missing robot is not found', async () => {
      const made = await create('alice', A)
      const patch = (body: unknown) => call('alice', 'PATCH', `/v1/workspaces/${A}/robots/${made.id}`, body)
      expect((await patch({ changes: { name: 'x' } })).status).toBe(400)
      expect((await patch({ version: 1, changes: {} })).status).toBe(400)
      expect((await patch({ version: 1, changes: { version: 9 } })).status).toBe(400)
      expect((await patch({ version: 1, changes: { workspaceId: B } })).status).toBe(400)
      expect((await patch({ version: 1, changes: { name: '' } })).status).toBe(400)
      expect((await call('alice', 'PATCH', `/v1/workspaces/${A}/robots/${ZERO}`, { version: 1, changes: { name: 'x' } })).status).toBe(404)
    })
  })

  describe('Trash and deleting for good', () => {
    it('trashes and restores with an update, and deletes only from Trash with the current version', async () => {
      const made = await create('alice', A)
      const refused = await call('alice', 'DELETE', `/v1/workspaces/${A}/robots/${made.id}?version=1`)
      expect(refused.status).toBe(409)
      expect(refused.body.code).toBe('REFUSED')
      const trashed = await call('alice', 'PATCH', `/v1/workspaces/${A}/robots/${made.id}`, { version: 1, changes: { deletedAt: new Date().toISOString() } })
      expect(trashed.body.deletedAt).not.toBeNull()
      const stale = await call('alice', 'DELETE', `/v1/workspaces/${A}/robots/${made.id}?version=1`)
      expect(stale.status).toBe(409)
      expect(stale.body.code).toBe('VERSION_CONFLICT')
      expect((await call('alice', 'DELETE', `/v1/workspaces/${A}/robots/${made.id}`)).status).toBe(400)
      expect((await call('alice', 'DELETE', `/v1/workspaces/${A}/robots/${made.id}?version=2`)).body).toEqual({ ok: true })
      expect((await db.owner.query('SELECT count(*)::int n FROM app.robots WHERE id = $1', [made.id])).rows[0].n).toBe(0)
      // Repeating it, as after a lost answer, is harmless.
      expect((await call('alice', 'DELETE', `/v1/workspaces/${A}/robots/${made.id}?version=2`)).status).toBe(200)
    })

    it('does not let the API role delete anything else', async () => {
      const made = await create('alice', A)
      expect((await db.attempt('alice', 'DELETE FROM app.robots WHERE id = $1', [made.id])).rowCount).toBe(0)
      expect((await db.attempt('alice', 'DELETE FROM app.workspaces WHERE id = $1', [A])).code).toBe('42501')
      expect((await db.attempt('alice', 'DELETE FROM app.workspace_settings WHERE workspace_id = $1', [A])).code).toBe('42501')
    })
  })

  describe('settings', () => {
    it('reads and changes currency and weight classes with version checks', async () => {
      const start = await call('alice', 'GET', `/v1/workspaces/${A}/settings`)
      expect(start.body).toMatchObject({ currency: 'USD', weightClasses: [], version: 1 })
      const classes = [{ id: 'c1', name: 'Mine', limitKg: 2 }]
      const saved = await call('alice', 'PATCH', `/v1/workspaces/${A}/settings`, { version: 1, changes: { currency: 'EUR', weightClasses: classes } })
      expect(saved.body).toMatchObject({ currency: 'EUR', weightClasses: classes, version: 2 })
      const stale = await call('alice', 'PATCH', `/v1/workspaces/${A}/settings`, { version: 1, changes: { currency: 'GBP' } })
      expect(stale.status).toBe(409)
      expect(stale.body.current).toMatchObject({ currency: 'EUR', version: 2 })
      for (const bad of [{ currency: 'eur' }, { weightClasses: [{ id: 'x', name: '', limitKg: 1 }] }, { weightClasses: [{ id: 'x', name: 'n', limitKg: 0 }] }, { weightClasses: Array(51).fill({ id: 'x', name: 'n', limitKg: 1 }) }]) {
        expect((await call('alice', 'PATCH', `/v1/workspaces/${A}/settings`, { version: 2, changes: bad })).status).toBe(400)
      }
    })

    it('keeps unit preferences with the person, and refuses unknown ones', async () => {
      expect((await call('bob', 'PATCH', '/v1/me', { preferences: { robotMassUnit: 'lb', lengthUnit: 'in' } })).body.preferences).toEqual({ robotMassUnit: 'lb', lengthUnit: 'in' })
      expect((await call('bob', 'PATCH', '/v1/me', { preferences: { partMassUnit: 'g' } })).body.preferences).toEqual({ robotMassUnit: 'lb', lengthUnit: 'in', partMassUnit: 'g' })
      expect((await call('bob', 'PATCH', '/v1/me', { preferences: { robotMassUnit: 'stone' } })).status).toBe(400)
      expect((await call('bob', 'PATCH', '/v1/me', { preferences: { theme: 'dark' } })).status).toBe(400)
      expect((await call('bob', 'GET', '/v1/me')).body.preferences).toMatchObject({ robotMassUnit: 'lb' })
      expect((await call('bob', 'PATCH', '/v1/me', { displayName: 'Bob' })).body.displayName).toBe('Bob')
    })
  })

  describe('E8: copying from a device or a backup file', () => {
    it('adds new robots, skips ones already there, and repeating it creates no duplicates', async () => {
      await db.owner.query("INSERT INTO app.profiles (user_id, status) VALUES ('dana', 'active')")
      const W = (await db.owner.query("SELECT app.create_workspace('dana', 'Dana', 'personal', 'USD') AS id")).rows[0].id
      const robots = [robot('One'), robot('Two', { notes: 'n', archivedAt: new Date().toISOString() }), robot('Three', { deletedAt: new Date().toISOString() })]
      const first = await call('dana', 'POST', `/v1/workspaces/${W}/import`, { robots })
      expect(first.body).toEqual({ copied: 3, skipped: [] })
      const second = await call('dana', 'POST', `/v1/workspaces/${W}/import`, { robots: [...robots, robot('Four')] })
      expect(second.body.copied).toBe(1)
      expect(second.body.skipped.sort()).toEqual(robots.map((r) => r.id).sort())
      const rows = (await call('dana', 'GET', `/v1/workspaces/${W}/robots`)).body.robots
      expect(rows).toHaveLength(4)
      expect(rows.find((r: { id: string }) => r.id === robots[1]!.id)).toMatchObject({ notes: 'n', archivedAt: expect.any(String) })
      expect(rows.find((r: { id: string }) => r.id === robots[2]!.id).deletedAt).not.toBeNull()
    })

    it('writes nothing when the copy would pass the limit, or any robot is invalid', async () => {
      await db.owner.query("INSERT INTO app.profiles (user_id, status) VALUES ('eve', 'active')")
      const W = (await db.owner.query("SELECT app.create_workspace('eve', 'Eve', 'personal', 'USD') AS id")).rows[0].id
      for (let i = 0; i < 98; i++) await db.owner.query('INSERT INTO app.robots (workspace_id, name) VALUES ($1, $2)', [W, `r${i}`])
      const over = await call('eve', 'POST', `/v1/workspaces/${W}/import`, { robots: [robot('a'), robot('b'), robot('c')] })
      expect(over.status).toBe(409)
      expect(over.body).toMatchObject({ code: 'LIMIT', error: expect.stringContaining('maximum of 100') })
      expect((await db.owner.query('SELECT count(*)::int n FROM app.robots WHERE workspace_id = $1', [W])).rows[0].n).toBe(98)
      const invalid = await call('eve', 'POST', `/v1/workspaces/${W}/import`, { robots: [robot('ok'), robot('', {})] })
      expect(invalid.status).toBe(400)
      expect((await call('eve', 'POST', `/v1/workspaces/${W}/import`, { robots: Array.from({ length: 101 }, () => robot()) })).status).toBe(400)
      expect((await call('eve', 'POST', `/v1/workspaces/${W}/import`, { robots: [robot('ok')] })).body.copied).toBe(1)
    })

    it('changes settings and units only when they are sent', async () => {
      await db.owner.query("INSERT INTO app.profiles (user_id, status) VALUES ('fay', 'active')")
      const W = (await db.owner.query("SELECT app.create_workspace('fay', 'Fay', 'personal', 'USD') AS id")).rows[0].id
      await call('fay', 'POST', `/v1/workspaces/${W}/import`, { robots: [robot()] })
      expect((await call('fay', 'GET', `/v1/workspaces/${W}/settings`)).body.currency).toBe('USD')
      await call('fay', 'POST', `/v1/workspaces/${W}/import`, { robots: [], settings: { currency: 'GBP', weightClasses: [{ id: 'k', name: 'K', limitKg: 3 }], units: { lengthUnit: 'ft' } } })
      expect((await call('fay', 'GET', `/v1/workspaces/${W}/settings`)).body).toMatchObject({ currency: 'GBP', weightClasses: [{ id: 'k', name: 'K', limitKg: 3 }] })
      expect((await call('fay', 'GET', '/v1/me')).body.preferences).toEqual({ lengthUnit: 'ft' })
    })
  })
})
