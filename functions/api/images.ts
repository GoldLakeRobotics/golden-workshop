// Cover images (milestone 1.8, specification section 25). A row names every object before the object exists, and removing
// a row for any reason queues the object for removal, so a failure at any step leaves nothing untracked.
import type { Context, Hono } from 'hono'
import type pg from 'pg'
import { z } from 'zod'
import { MAX_COVER_BYTES, MAX_EDGE, webpSize } from '../../src/domain/image.ts'
import { COLUMNS, record, type RobotRoutes } from './robots.ts'
import type { Storage } from './storage.ts'

type Env = { Variables: { user: string } }

/**
 * Removes objects that are queued for removal. A key leaves the queue only when storage confirms, so anything that fails
 * is tried again later. Safe to call at any time, by anyone, as often as liked.
 */
export async function tidyStorage(db: pg.Pool, storage: Storage, batch = 20): Promise<void> {
  try {
    await db.query('SELECT app.sweep_images()')
    const { rows } = await db.query<{ key: string }>('SELECT app.pending_removals($1) AS key', [batch])
    await Promise.all(
      rows.map(async ({ key }) => {
        try {
          await storage.remove(key)
          await db.query('SELECT app.removal_done($1)', [key])
        } catch (error) {
          console.error('Could not remove a stored object', (error as Error).message)
        }
      }),
    )
  } catch (error) {
    console.error('Could not tidy storage', (error as { code?: string }).code ?? (error as Error).name)
  }
}

export interface ImageRoutes extends Pick<RobotRoutes, 'run' | 'Fail'> {
  app: Hono<Env>
  storage: Storage
  tidy: () => Promise<void>
  /** Counts one upload against the person's limit. */
  limitUploads: (user: string) => Promise<void>
}

export function imageRoutes({ app, run, Fail, storage, tidy, limitUploads }: ImageRoutes) {
  type Query = Parameters<Parameters<typeof run>[1]>[0]
  const notFound = () => new Fail(404, 'Not found.', 'NOT_FOUND')
  const conflict = (current: unknown) =>
    Object.assign(new Fail(409, 'This robot was changed on another device or tab.', 'VERSION_CONFLICT'), { current })
  const uuid = (value: string | undefined) => {
    const parsed = z.uuid().safeParse(value)
    if (!parsed.success) throw notFound()
    return parsed.data
  }
  const versionOf = (c: Context) => {
    const parsed = z.coerce.number().int().positive().safeParse(c.req.query('version'))
    if (!parsed.success) throw new Fail(400, 'That request is not valid.', 'INVALID')
    return parsed.data
  }
  /** The robot, if the caller can see it and it is at the version they saw. */
  const current = async (q: Query, ws: string, robot: string) => {
    const row = (await q(`SELECT ${COLUMNS} FROM app.robots WHERE workspace_id = $1 AND id = $2 AND purged_at IS NULL`, [ws, robot])).rows[0]
    if (!row) throw notFound()
    return row
  }
  const setCover = (q: Query, ws: string, robot: string, image: string | null, version: number) =>
    q(
      `UPDATE app.robots SET cover_image_id = $3 WHERE workspace_id = $1 AND id = $2 AND version = $4 AND deleted_at IS NULL
        AND ($3::uuid IS NULL OR EXISTS (SELECT 1 FROM app.images WHERE workspace_id = $1 AND id = $3)) RETURNING ${COLUMNS}`,
      [ws, robot, image, version],
    )
  const removeRow = (q: Query, ws: string, image: unknown) => q('DELETE FROM app.images WHERE workspace_id = $1 AND id = $2', [ws, image])

  app.put('/v1/workspaces/:id/robots/:rid/cover', async (c) => {
    const ws = uuid(c.req.param('id'))
    const robot = uuid(c.req.param('rid'))
    const version = versionOf(c)
    const image = z.uuid().safeParse(c.req.query('image'))
    if (!image.success) throw new Fail(400, 'That request is not valid.', 'INVALID')
    await limitUploads(c.get('user'))
    const bytes = await c.req.arrayBuffer()
    if (bytes.byteLength > MAX_COVER_BYTES) throw new Fail(413, 'That picture is over the 500 KB limit.', 'TOO_LARGE')
    const size = webpSize(bytes)
    if (!size) throw new Fail(400, 'Only still WebP pictures can be saved.', 'INVALID')
    if (size.width > MAX_EDGE || size.height > MAX_EDGE) throw new Fail(400, `Pictures can be at most ${MAX_EDGE} × ${MAX_EDGE} pixels.`, 'INVALID')

    // 1. Check everything, then record the object before it exists.
    const start = await run(c, async (q) => {
      const row = await current(q, ws, robot)
      if (row.cover_image_id === image.data) return { done: record(row) } // the same upload again, after a lost answer
      if (row.version !== version) throw conflict(record(row))
      if (row.deleted_at) throw new Fail(409, 'Restore the robot before changing its picture.', 'REFUSED')
      await q('SELECT app.sweep_images()')
      await q('INSERT INTO app.images (workspace_id, id, robot_id, bytes, width, height) VALUES ($1, $2, $3, $4, $5, $6)',
        [ws, image.data, robot, bytes.byteLength, size.width, size.height])
      return { previous: row.cover_image_id as string | null }
    })
    if (start.done) return c.json(start.done)

    // 2. Write the object. 3. Only then point the robot at it, and drop the old one.
    const key = `w/${ws}/img/${image.data}`
    try {
      await storage.put(key, bytes)
    } catch (error) {
      console.error('Upload failed', (error as Error).message)
      await run(c, (q) => removeRow(q, ws, image.data))
      await tidy()
      return c.json({ error: 'The picture could not be stored. Try again.', code: 'STORAGE' }, 502)
    }
    const outcome = await run(c, async (q) => {
      const updated = await setCover(q, ws, robot, image.data, version)
      if (updated.rows[0]) {
        if (start.previous) await removeRow(q, ws, start.previous)
        return { saved: record(updated.rows[0]) }
      }
      // Something changed while the picture was being written: the new one goes, the old one stays.
      if (!(await removeRow(q, ws, image.data)).rowCount) await q('SELECT app.queue_stray_object($1, $2)', [ws, image.data])
      const row = (await q(`SELECT ${COLUMNS} FROM app.robots WHERE workspace_id = $1 AND id = $2`, [ws, robot])).rows[0]
      return { latest: row ? record(row) : null }
    })
    await tidy()
    if (outcome.saved) return c.json(outcome.saved)
    if (outcome.latest) throw conflict(outcome.latest)
    throw notFound()
  })

  app.delete('/v1/workspaces/:id/robots/:rid/cover', async (c) => {
    const ws = uuid(c.req.param('id'))
    const robot = uuid(c.req.param('rid'))
    const version = versionOf(c)
    const result = await run(c, async (q) => {
      const row = await current(q, ws, robot)
      if (!row.cover_image_id) return record(row) // already gone
      if (row.version !== version) throw conflict(record(row))
      const updated = await setCover(q, ws, robot, null, version)
      if (!updated.rows[0]) throw new Fail(403, 'You cannot change this robot.', 'FORBIDDEN')
      await removeRow(q, ws, row.cover_image_id)
      return record(updated.rows[0])
    })
    await tidy()
    return c.json(result)
  })

  // The only way to read a picture: through here, with a token, as a member of its workspace.
  app.get('/v1/workspaces/:id/images/:image', async (c) => {
    const ws = uuid(c.req.param('id'))
    const image = uuid(c.req.param('image'))
    const found = await run(c, async (q) => (await q('SELECT 1 FROM app.images WHERE workspace_id = $1 AND id = $2', [ws, image])).rowCount)
    if (!found) throw notFound()
    const bytes = await storage.get(`w/${ws}/img/${image}`)
    if (!bytes) throw notFound()
    return c.body(bytes, 200, { 'content-type': 'image/webp' })
  })
}
