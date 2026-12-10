// @vitest-environment node
// Cover images through the API, against a real database and a bucket in memory (specification section 25).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../../functions/api/app.ts'
import { createTestDatabase, hasDatabase, type TestDatabase } from '../db/harness.ts'
import { memoryStorage, webp } from './storage.ts'

const ORIGIN = 'https://workshop.example.com'
const verify = async (token: string) => token.slice(5)

describe.skipIf(!hasDatabase)('cover images', () => {
  let db: TestDatabase
  let app: ReturnType<typeof createApp>
  let bucket: ReturnType<typeof memoryStorage>
  let A: string
  let n = 0
  let people = 0
  const id = () => crypto.randomUUID()

  const send = async (user: string | null, method: string, path: string, body?: BodyInit, type = 'application/json') => {
    const headers: Record<string, string> = { 'x-forwarded-for': `10.2.${Math.floor(++n / 250)}.${n % 250}`, origin: ORIGIN, 'content-type': type }
    if (user) headers.authorization = `Bearer user:${user}`
    const response = await app.request(path, { method, headers, body })
    const binary = response.headers.get('content-type')?.startsWith('image/')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: response.status, headers: response.headers, body: (binary ? await response.arrayBuffer() : await response.json()) as any }
  }
  const json = (user: string, method: string, path: string, body?: unknown) => send(user, method, path, body === undefined ? undefined : JSON.stringify(body))
  const upload = (user: string, ws: string, robot: string, version: number, bytes = webp(), image = id()) =>
    send(user, 'PUT', `/v1/workspaces/${ws}/robots/${robot}/cover?version=${version}&image=${image}`, bytes, 'image/webp').then((r) => ({ ...r, image }))
  const create = async (user: string, ws: string) =>
    (await json(user, 'POST', `/v1/workspaces/${ws}/robots`, { id: id(), name: 'Bot', description: '', weightClassId: null, weightLimitKg: null, budget: null, status: 'concept', cadUrl: '' })).body as { id: string; version: number }
  const person = async () => {
    const user = `img-${++people}`
    await db.owner.query("INSERT INTO app.profiles (user_id, status) VALUES ($1, 'active')", [user])
    const ws = (await db.owner.query("SELECT app.create_workspace($1, 'W', 'personal', 'USD') AS id", [user])).rows[0].id as string
    return { user, ws }
  }
  const count = async (sql: string, values: unknown[] = []) => (await db.owner.query(`SELECT count(*)::int n FROM ${sql}`, values)).rows[0].n as number
  const keys = (ws: string) => [...bucket.objects.keys()].filter((k) => k.startsWith(`w/${ws}/`))
  const cover = async (ws: string, robot: string) =>
    (await db.owner.query('SELECT cover_image_id FROM app.robots WHERE workspace_id = $1 AND id = $2', [ws, robot])).rows[0]?.cover_image_id as string | null | undefined

  beforeAll(async () => {
    db = await createTestDatabase()
    for (const u of ['alice', 'bob', 'vic']) await db.owner.query("INSERT INTO app.profiles (user_id, status) VALUES ($1, 'active')", [u])
    A = (await db.owner.query("SELECT app.create_workspace('alice', 'Alice', 'personal', 'USD') AS id")).rows[0].id
    await db.owner.query("INSERT INTO app.workspace_members VALUES ($1, 'vic', 'viewer')", [A])
  })
  beforeEach(() => {
    bucket = memoryStorage()
    app = createApp({ db: db.api, verify, origins: [ORIGIN], authBaseUrl: 'https://auth.example.test', registrationOpen: false, storage: bucket.storage })
  })
  afterAll(async () => db?.close())

  describe('upload, replace and remove', () => {
    it('stores the picture under the workspace, points the robot at it, and gives the bytes back only through the API', async () => {
      const robot = await create('alice', A)
      const bytes = webp(1600, 900, 2000)
      const saved = await upload('alice', A, robot.id, 1, bytes)
      expect(saved.status).toBe(200)
      expect(saved.body).toMatchObject({ coverImageId: saved.image, version: 2 })
      expect(keys(A)).toContain(`w/${A}/img/${saved.image}`)
      const read = await send('alice', 'GET', `/v1/workspaces/${A}/images/${saved.image}`)
      expect(read.status).toBe(200)
      expect(read.headers.get('content-type')).toBe('image/webp')
      expect(read.headers.get('cache-control')).toBe('no-store')
      expect(new Uint8Array(read.body)).toEqual(new Uint8Array(bytes))
      expect((await db.owner.query('SELECT bytes, width, height FROM app.images WHERE id = $1', [saved.image])).rows[0]).toEqual({ bytes: 2000, width: 1600, height: 900 })
    })

    it('keeps the old picture until the new one is in place, then removes it from storage', async () => {
      const robot = await create('alice', A)
      const first = await upload('alice', A, robot.id, 1)
      let during: { cover: string | null | undefined; objects: string[] } | undefined
      bucket.afterPut = async () => void (during = { cover: await cover(A, robot.id), objects: keys(A) })
      const second = await upload('alice', A, robot.id, 2)
      expect(second.status).toBe(200)
      expect(during!.cover).toBe(first.image)
      expect(during!.objects).toContain(`w/${A}/img/${first.image}`)
      expect(keys(A)).toContain(`w/${A}/img/${second.image}`)
      expect(keys(A)).not.toContain(`w/${A}/img/${first.image}`)
      expect(await count('app.images WHERE robot_id = $1', [robot.id])).toBe(1)
      expect(await count('app.storage_deletions')).toBe(0)
    })

    it('answers a repeat of the same upload as done, without storing it twice', async () => {
      const robot = await create('alice', A)
      const image = id()
      const first = await upload('alice', A, robot.id, 1, webp(), image)
      const again = await upload('alice', A, robot.id, 1, webp(), image)
      expect(again.status).toBe(200)
      expect(again.body.version).toBe(first.body.version)
      expect(await count('app.images WHERE robot_id = $1', [robot.id])).toBe(1)
    })

    it('removes a picture, and repeating the removal is harmless', async () => {
      const robot = await create('alice', A)
      const saved = await upload('alice', A, robot.id, 1)
      const removed = await send('alice', 'DELETE', `/v1/workspaces/${A}/robots/${robot.id}/cover?version=2`)
      expect(removed.body).toMatchObject({ coverImageId: null, version: 3 })
      expect(keys(A)).not.toContain(`w/${A}/img/${saved.image}`)
      expect((await send('alice', 'DELETE', `/v1/workspaces/${A}/robots/${robot.id}/cover?version=2`)).status).toBe(200)
      expect((await send('alice', 'GET', `/v1/workspaces/${A}/images/${saved.image}`)).status).toBe(404)
    })

    it('refuses an old version, changing nothing and storing nothing', async () => {
      const robot = await create('alice', A)
      const first = await upload('alice', A, robot.id, 1)
      const before = keys(A)
      const stale = await upload('alice', A, robot.id, 1)
      expect(stale.status).toBe(409)
      expect(stale.body).toMatchObject({ code: 'VERSION_CONFLICT', current: { coverImageId: first.image, version: 2 } })
      expect((await send('alice', 'DELETE', `/v1/workspaces/${A}/robots/${robot.id}/cover?version=1`)).status).toBe(409)
      expect(keys(A)).toEqual(before)
    })

    it('does not let a field update set or clear the picture', async () => {
      const robot = await create('alice', A)
      const response = await json('alice', 'PATCH', `/v1/workspaces/${A}/robots/${robot.id}`, { version: 1, changes: { coverImageId: id() } })
      expect(response.status).toBe(400)
    })
  })

  describe('server-side checks', () => {
    it('accepts only still WebP pictures within the limits, judged from the bytes', async () => {
      const robot = await create('alice', A)
      const png = new Uint8Array(64)
      png.set([0x89, 0x50, 0x4e, 0x47])
      const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>').buffer as ArrayBuffer
      const animated = new Uint8Array(webp())
      animated.set([...'VP8X'].map((c) => c.charCodeAt(0)), 12)
      animated[20] = 0x02
      const padded = new Uint8Array(80)
      padded.set(new Uint8Array(webp()))
      for (const [name, bytes, status] of [
        ['png', png.buffer, 400], ['svg', svg, 400], ['animated', animated.buffer, 400], ['trailing bytes', padded.buffer, 400],
        ['empty', new ArrayBuffer(0), 400], ['too wide', webp(1601, 10), 400], ['too tall', webp(10, 1601), 400], ['too big', webp(10, 10, 512_001), 413],
      ] as const) {
        expect((await upload('alice', A, robot.id, 1, bytes as ArrayBuffer)).status, name).toBe(status)
      }
      expect(await count('app.images WHERE robot_id = $1', [robot.id])).toBe(0)
      expect((await upload('alice', A, robot.id, 1, webp(1600, 1600, 512_000))).status).toBe(200)
    })

    it('refuses a robot in Trash, and keeps the picture of a robot moved there', async () => {
      const robot = await create('alice', A)
      const saved = await upload('alice', A, robot.id, 1)
      await json('alice', 'PATCH', `/v1/workspaces/${A}/robots/${robot.id}`, { version: 2, changes: { deletedAt: new Date().toISOString() } })
      expect(keys(A)).toContain(`w/${A}/img/${saved.image}`)
      expect(await cover(A, robot.id)).toBe(saved.image)
      const refused = await upload('alice', A, robot.id, 3)
      expect(refused.status).toBe(409)
      expect(refused.body.code).toBe('REFUSED')
    })

    it('limits uploads per person and requires the app\'s origin', async () => {
      const { user, ws } = await person()
      app = createApp({ db: db.api, verify, origins: [ORIGIN], authBaseUrl: 'https://auth.example.test', registrationOpen: false, storage: bucket.storage, limits: { uploads: 1 } })
      const robot = await create(user, ws)
      expect((await upload(user, ws, robot.id, 1)).status).toBe(200)
      expect((await upload(user, ws, robot.id, 2)).status).toBe(429)
      const response = await app.request(`/v1/workspaces/${ws}/robots/${robot.id}/cover?version=2&image=${id()}`, { method: 'PUT', headers: { authorization: `Bearer user:${user}`, 'x-forwarded-for': '10.8.8.8' }, body: webp() })
      expect(response.status).toBe(403)
    })
  })

  describe('private to the workspace', () => {
    it('lets other people neither read, replace nor remove a picture, and says only "not found"', async () => {
      const robot = await create('alice', A)
      const saved = await upload('alice', A, robot.id, 1)
      const B = (await db.owner.query("SELECT app.create_workspace('bob', 'Bob', 'personal', 'USD') AS id")).rows[0].id
      const mine = await create('bob', B)
      const attempts = [
        await send('bob', 'GET', `/v1/workspaces/${A}/images/${saved.image}`),
        await send('bob', 'GET', `/v1/workspaces/${B}/images/${saved.image}`),
        await upload('bob', A, robot.id, 2),
        await send('bob', 'DELETE', `/v1/workspaces/${A}/robots/${robot.id}/cover?version=2`),
        await upload('bob', B, robot.id, 2),
      ]
      expect(attempts.map((a) => a.status)).toEqual([404, 404, 404, 404, 404])
      expect((await send(null, 'GET', `/v1/workspaces/${A}/images/${saved.image}`)).status).toBe(401)
      expect(await cover(A, robot.id)).toBe(saved.image)
      expect(mine.id).toBeTruthy()
    })

    it('lets a viewer read but not change', async () => {
      const robot = await create('alice', A)
      const saved = await upload('alice', A, robot.id, 1)
      expect((await send('vic', 'GET', `/v1/workspaces/${A}/images/${saved.image}`)).status).toBe(200)
      expect((await upload('vic', A, robot.id, 2)).status).toBe(403)
      expect((await send('vic', 'DELETE', `/v1/workspaces/${A}/robots/${robot.id}/cover?version=2`)).status).toBe(403)
      expect((await db.attempt('vic', 'DELETE FROM app.images WHERE id = $1', [saved.image])).rowCount).toBe(0)
      expect(await cover(A, robot.id)).toBe(saved.image)
    })

    it('gives the API role no way to queue the removal of a picture still in use', async () => {
      const robot = await create('alice', A)
      const saved = await upload('alice', A, robot.id, 1)
      await db.attempt('alice', 'SELECT app.queue_stray_object($1, $2)', [A, saved.image])
      expect(await count('app.storage_deletions')).toBe(0)
      expect((await db.attempt('alice', 'SELECT * FROM app.storage_deletions')).code).toBe('42501')
      expect((await db.attempt('alice', 'INSERT INTO app.storage_deletions (key) VALUES ($1)', ['x'])).code).toBe('42501')
    })
  })

  describe('no orphaned objects', () => {
    it('leaves nothing behind when storage cannot write the object, and keeps the old picture', async () => {
      const robot = await create('alice', A)
      const first = await upload('alice', A, robot.id, 1)
      bucket.failPut = true
      const failed = await upload('alice', A, robot.id, 2)
      expect(failed.status).toBe(502)
      expect(failed.body.code).toBe('STORAGE')
      expect(await cover(A, robot.id)).toBe(first.image)
      expect(await count('app.images WHERE robot_id = $1', [robot.id])).toBe(1)
      expect(await count('app.storage_deletions')).toBe(0)
    })

    it('removes the new object when the robot changes while it is being written', async () => {
      const robot = await create('alice', A)
      const first = await upload('alice', A, robot.id, 1)
      bucket.afterPut = async () => {
        bucket.afterPut = null
        await json('alice', 'PATCH', `/v1/workspaces/${A}/robots/${robot.id}`, { version: 2, changes: { name: 'Renamed meanwhile' } })
      }
      const late = await upload('alice', A, robot.id, 2)
      expect(late.status).toBe(409)
      expect(late.body.current).toMatchObject({ name: 'Renamed meanwhile', coverImageId: first.image })
      expect(keys(A)).not.toContain(`w/${A}/img/${late.image}`)
      expect(keys(A)).toContain(`w/${A}/img/${first.image}`)
    })

    it('removes the new object when the robot is deleted for good while it is being written', async () => {
      const robot = await create('alice', A)
      bucket.afterPut = async () => {
        bucket.afterPut = null
        await json('alice', 'PATCH', `/v1/workspaces/${A}/robots/${robot.id}`, { version: 1, changes: { deletedAt: new Date().toISOString() } })
        await send('alice', 'DELETE', `/v1/workspaces/${A}/robots/${robot.id}?version=2`)
      }
      const late = await upload('alice', A, robot.id, 1)
      expect(late.status).toBe(404)
      expect(keys(A)).not.toContain(`w/${A}/img/${late.image}`)
      expect(await count('app.storage_deletions')).toBe(0)
    })

    it('keeps a removal queued until storage confirms it, and finishes it on the daily sweep', async () => {
      const robot = await create('alice', A)
      const saved = await upload('alice', A, robot.id, 1)
      bucket.failRemove = true
      await send('alice', 'DELETE', `/v1/workspaces/${A}/robots/${robot.id}/cover?version=2`)
      expect(await count('app.storage_deletions')).toBe(1)
      expect(keys(A)).toContain(`w/${A}/img/${saved.image}`)
      // The queued id cannot be reused, or the removal would take the new object.
      expect((await upload('alice', A, robot.id, 3, webp(), saved.image)).status).toBe(400)
      bucket.failRemove = false
      const swept = await app.request('/sweep', { method: 'POST', headers: { 'x-forwarded-for': '10.7.7.7' } })
      expect(swept.status).toBe(200)
      expect(keys(A)).not.toContain(`w/${A}/img/${saved.image}`)
      expect(await count('app.storage_deletions')).toBe(0)
    })

    it('removes an upload that never finished, after an hour', async () => {
      const robot = await create('alice', A)
      const stray = id()
      await db.owner.query('INSERT INTO app.images (workspace_id, id, robot_id, bytes, width, height) VALUES ($1, $2, $3, 100, 4, 3)', [A, stray, robot.id])
      bucket.objects.set(`w/${A}/img/${stray}`, webp())
      await json('alice', 'GET', `/v1/workspaces/${A}/robots`)
      expect(keys(A)).toContain(`w/${A}/img/${stray}`) // still within the hour
      await db.owner.query("UPDATE app.images SET created_at = now() - interval '2 hours' WHERE id = $1", [stray])
      await json('alice', 'GET', `/v1/workspaces/${A}/robots`)
      expect(keys(A)).not.toContain(`w/${A}/img/${stray}`)
      expect(await count('app.images WHERE id = $1', [stray])).toBe(0)
    })

    it('removes the picture when the robot is deleted for good', async () => {
      const robot = await create('alice', A)
      const saved = await upload('alice', A, robot.id, 1)
      await json('alice', 'PATCH', `/v1/workspaces/${A}/robots/${robot.id}`, { version: 2, changes: { deletedAt: new Date().toISOString() } })
      await send('alice', 'DELETE', `/v1/workspaces/${A}/robots/${robot.id}?version=3`)
      expect(keys(A)).not.toContain(`w/${A}/img/${saved.image}`)
      expect(await count('app.images WHERE id = $1', [saved.image])).toBe(0)
    })

    it('removes every picture of the workspaces that go when an account is deleted', async () => {
      const { user, ws } = await person()
      const email = `${user}@example.com`
      const fetchAuth = (async (url: string | URL | Request) =>
        new Response(JSON.stringify({ user: { id: user, email } }), { status: String(url).includes('get-session') || String(url).includes('sign-in') ? 200 : 404 })) as typeof fetch
      app = createApp({ db: db.api, verify, origins: [ORIGIN], authBaseUrl: 'https://auth.example.test', registrationOpen: false, storage: bucket.storage, fetchAuth })
      const one = await create(user, ws)
      const two = await create(user, ws)
      await upload(user, ws, one.id, 1)
      await upload(user, ws, two.id, 1)
      expect(keys(ws)).toHaveLength(2)
      expect((await json(user, 'DELETE', '/v1/account', { password: 'right' })).status).toBe(200)
      expect(keys(ws)).toHaveLength(0)
      expect(await count('app.images WHERE workspace_id = $1', [ws])).toBe(0)
      expect(await count('app.storage_deletions')).toBe(0)
    })
  })

  describe('50 MB per workspace', () => {
    const fill = async (user: string, ws: string, total: number) => {
      const robot = await create(user, ws)
      for (let left = total; left > 0; left -= 500_000) {
        await db.owner.query('INSERT INTO app.images (workspace_id, id, robot_id, bytes, width, height) VALUES ($1, $2, $3, $4, 4, 3)', [ws, id(), robot.id, Math.min(left, 500_000)])
      }
    }

    it('refuses a picture that would pass the allowance, stores nothing, and counts a replacement fairly', async () => {
      const { user, ws } = await person()
      const robot = await create(user, ws)
      const first = await upload(user, ws, robot.id, 1, webp(4, 3, 400_000))
      await fill(user, ws, 52_428_800 - 400_000 - 1000)
      const other = await create(user, ws)
      const over = await upload(user, ws, other.id, 1, webp(4, 3, 2000))
      expect(over.status).toBe(409)
      expect(over.body).toMatchObject({ code: 'LIMIT', error: expect.stringContaining('50 MB') })
      expect(keys(ws)).not.toContain(`w/${ws}/img/${over.image}`)
      // The old 400 KB picture does not count against the one replacing it.
      const replaced = await upload(user, ws, robot.id, 2, webp(4, 3, 401_000))
      expect(replaced.status).toBe(200)
      expect(keys(ws)).not.toContain(`w/${ws}/img/${first.image}`)
    })

    it('does not let two uploads at once both take the last room', async () => {
      const { user, ws } = await person()
      await fill(user, ws, 52_428_800 - 3000)
      const one = await create(user, ws)
      const two = await create(user, ws)
      const results = await Promise.all([upload(user, ws, one.id, 1, webp(4, 3, 2000)), upload(user, ws, two.id, 1, webp(4, 3, 2000))])
      expect(results.map((r) => r.status).sort()).toEqual([200, 409])
    })
  })
})
