// Robots and workspace settings in the cloud workspace (milestone 1.7, specification sections 23 and 24).
// Every update names the version the caller saw; if the stored version differs nothing changes and the current record
// comes back with a 409, so a newer change is never overwritten silently.
import type { Hono } from 'hono'
import { z } from 'zod'

type Query = (sql: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>
export interface RobotRoutes {
  app: Hono<{ Variables: { user: string } }>
  run: <T>(c: { get: (key: 'user') => string }, work: (query: Query) => Promise<T>) => Promise<T>
  body: <T>(c: { req: { json: () => Promise<unknown> } }, schema: z.ZodType<T>) => Promise<T>
  Fail: new (status: 400 | 401 | 403 | 404 | 409 | 413 | 429, message: string, code?: string) => Error
  /** Removes objects queued for removal (images.ts). */
  tidy: () => Promise<void>
  /** A copy or backup import adds at most this many robots. */
  maxImport: number
}

// These repeat the rules of src/domain/robot.ts and the CHECKs of migration 0001; tests/api keeps the three in step.
const MASS = ['kg', 'g', 'lb', 'oz'] as const
const LENGTH = ['mm', 'cm', 'm', 'in', 'ft'] as const
const time = z.iso.datetime({ offset: true })
const fields = {
  name: z.string().trim().min(1, 'Enter a name').max(100),
  description: z.string().max(2000),
  weightClassId: z.string().min(1).max(100).nullable(),
  weightLimitKg: z.number().positive().finite().nullable(),
  budget: z.strictObject({ minor: z.int().nonnegative().max(Number.MAX_SAFE_INTEGER), currency: z.string().regex(/^[A-Z]{3}$/) }).nullable(),
  status: z.enum(['concept', 'design', 'building', 'ready', 'retired']),
  cadUrl: z.string().max(2000).refine((v) => v === '' || /^https?:\/\/\S+$/i.test(v), 'Use a link starting http:// or https://'),
  notes: z.string().max(100_000),
  archivedAt: time.nullable(),
  deletedAt: time.nullable(),
}
const robotShape = z.strictObject(fields)
export const createBody = robotShape.omit({ archivedAt: true, deletedAt: true, notes: true }).extend({ id: z.uuid(), notes: fields.notes.default('') }).strict()
const patchBody = z.strictObject({ version: z.int().positive(), changes: robotShape.partial().refine((c) => Object.keys(c).length > 0, 'Nothing to change') })
const weightClasses = z.array(z.strictObject({ id: z.string().min(1).max(100), name: z.string().trim().min(1).max(60), limitKg: z.number().positive().finite() })).max(50)
const settingsPatch = z.strictObject({
  version: z.int().positive(),
  changes: z.strictObject({ currency: z.string().regex(/^[A-Z]{3}$/), weightClasses }).partial().refine((c) => Object.keys(c).length > 0, 'Nothing to change'),
})
export const units = z.strictObject({ robotMassUnit: z.enum(MASS), partMassUnit: z.enum(MASS), lengthUnit: z.enum(LENGTH) }).partial()
const importBody = z.strictObject({
  robots: z.array(createBody.extend({ archivedAt: fields.archivedAt.default(null), deletedAt: fields.deletedAt.default(null) })).max(100),
  // Only when the person ticked "also replace my currency, weight classes and units".
  settings: z.strictObject({ currency: z.string().regex(/^[A-Z]{3}$/).optional(), weightClasses: weightClasses.optional(), units: units.optional() }).optional(),
})

export const COLUMNS = `id, name, description, weight_class_id, weight_limit_kg, budget_minor, budget_currency, status, cad_url, notes,
  cover_image_id, archived_at, deleted_at, created_at, updated_at, version`
const iso = (value: unknown) => (value instanceof Date ? value.toISOString() : (value as string | null))
export const record = (r: Record<string, unknown>) => ({
  id: r.id, name: r.name, description: r.description, weightClassId: r.weight_class_id, weightLimitKg: r.weight_limit_kg,
  budget: r.budget_minor === null ? null : { minor: Number(r.budget_minor), currency: r.budget_currency },
  status: r.status, cadUrl: r.cad_url, notes: r.notes, coverImageId: r.cover_image_id,
  archivedAt: iso(r.archived_at), deletedAt: iso(r.deleted_at), createdAt: iso(r.created_at), updatedAt: iso(r.updated_at), version: r.version,
})
const settingsRecord = (r: Record<string, unknown>) => ({ currency: r.currency, weightClasses: r.weight_classes, version: r.version })

/** Column values for a robot's fields. A budget is two columns. */
function columnsOf(changes: Partial<Record<keyof typeof fields | 'id', unknown>>): [string, unknown][] {
  const out: [string, unknown][] = []
  const map: Record<string, string> = {
    name: 'name', description: 'description', weightClassId: 'weight_class_id', weightLimitKg: 'weight_limit_kg', status: 'status',
    cadUrl: 'cad_url', notes: 'notes', archivedAt: 'archived_at', deletedAt: 'deleted_at',
  }
  for (const [key, value] of Object.entries(changes)) {
    if (key === 'id') continue // the id is a column of its own, named by the caller
    if (key === 'budget') {
      const budget = value as { minor: number; currency: string } | null
      out.push(['budget_minor', budget?.minor ?? null], ['budget_currency', budget?.currency ?? null])
    } else out.push([map[key]!, value])
  }
  return out
}

export function robotRoutes({ app, run, body, Fail, tidy, maxImport }: RobotRoutes) {
  const notFound = () => new Fail(404, 'Not found.', 'NOT_FOUND')
  const conflict = (what: string, current: unknown) =>
    Object.assign(new Fail(409, `This ${what} was changed on another device or tab.`, 'VERSION_CONFLICT'), { current })
  const ids = (c: { req: { param: (name: string) => string } }) => {
    const ws = z.uuid().safeParse(c.req.param('id'))
    const robot = z.uuid().safeParse(c.req.param('rid') ?? '00000000-0000-4000-8000-000000000000')
    if (!ws.success || !robot.success) throw notFound()
    return { ws: ws.data, robot: robot.data }
  }
  /** A workspace the caller cannot see looks exactly like one that does not exist. */
  const visible = async (q: Query, ws: string) => {
    if (!(await q('SELECT 1 FROM app.workspaces WHERE id = $1', [ws])).rowCount) throw notFound()
  }

  app.get('/v1/workspaces/:id/robots', async (c) => {
    const { ws } = ids(c)
    const rows = await run(c, async (q) => {
      await visible(q, ws)
      return (await q(`SELECT ${COLUMNS} FROM app.robots WHERE workspace_id = $1 AND purged_at IS NULL ORDER BY created_at, id LIMIT 1000`, [ws])).rows
    })
    // Catches up on anything storage could not remove earlier.
    await tidy()
    return c.json({ robots: rows.map(record) })
  })

  // Creating twice with the same id answers with the robot that is already there, so a retry cannot make a duplicate.
  app.post('/v1/workspaces/:id/robots', async (c) => {
    const { ws } = ids(c)
    const input = await body(c, createBody)
    const row = await run(c, async (q) => {
      await visible(q, ws)
      const columns = columnsOf(input)
      const names = ['workspace_id', 'id', ...columns.map(([n]) => n)]
      const values = [ws, input.id, ...columns.map(([, v]) => v)]
      const inserted = await q(
        `INSERT INTO app.robots (${names.join(', ')}) VALUES (${values.map((_, i) => `$${i + 1}`).join(', ')}) ON CONFLICT (workspace_id, id) DO NOTHING RETURNING ${COLUMNS}`,
        values,
      )
      return inserted.rows[0] ?? (await q(`SELECT ${COLUMNS} FROM app.robots WHERE workspace_id = $1 AND id = $2`, [ws, input.id])).rows[0]
    })
    if (!row) throw new Fail(403, 'You cannot add robots here.', 'FORBIDDEN')
    return c.json(record(row), 201)
  })

  app.patch('/v1/workspaces/:id/robots/:rid', async (c) => {
    const { ws, robot } = ids(c)
    const { version, changes } = await body(c, patchBody)
    const row = await run(c, async (q) => {
      await visible(q, ws)
      const columns = columnsOf(changes)
      const sets = columns.map(([name], i) => `${name} = $${i + 3}`).join(', ')
      const values = [ws, robot, ...columns.map(([, v]) => v), version]
      const updated = await q(
        `UPDATE app.robots SET ${sets} WHERE workspace_id = $1 AND id = $2 AND version = $${values.length} AND purged_at IS NULL RETURNING ${COLUMNS}`,
        values,
      )
      if (updated.rows[0]) return updated.rows[0]
      const current = (await q(`SELECT ${COLUMNS} FROM app.robots WHERE workspace_id = $1 AND id = $2 AND purged_at IS NULL`, [ws, robot])).rows[0]
      if (!current) throw notFound()
      // Same version but not updated: a rule, not a newer change, stopped it.
      if (current.version === version) throw new Fail(403, 'You cannot change this robot.', 'FORBIDDEN')
      throw conflict('robot', record(current))
    })
    return c.json(record(row))
  })

  // Only a robot already in Trash can be removed for good. Removing one that is already gone is not an error for the caller to fix.
  app.delete('/v1/workspaces/:id/robots/:rid', async (c) => {
    const { ws, robot } = ids(c)
    const version = z.coerce.number().int().positive().safeParse(c.req.query('version'))
    if (!version.success) throw new Fail(400, 'That request is not valid.', 'INVALID')
    await run(c, async (q) => {
      await visible(q, ws)
      const removed = await q('DELETE FROM app.robots WHERE workspace_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NOT NULL', [ws, robot, version.data])
      if (removed.rowCount) return
      const current = (await q(`SELECT ${COLUMNS} FROM app.robots WHERE workspace_id = $1 AND id = $2`, [ws, robot])).rows[0]
      if (!current) return
      if (current.version !== version.data) throw conflict('robot', record(current))
      if (!current.deleted_at) throw new Fail(409, 'Only a robot in Trash can be deleted for good.', 'REFUSED')
      throw new Fail(403, 'You cannot delete this robot.', 'FORBIDDEN')
    })
    await tidy() // its picture went with it
    return c.json({ ok: true })
  })

  app.get('/v1/workspaces/:id/settings', async (c) => {
    const { ws } = ids(c)
    const row = await run(c, async (q) => {
      await visible(q, ws)
      return (await q('SELECT currency, weight_classes, version FROM app.workspace_settings WHERE workspace_id = $1', [ws])).rows[0]
    })
    if (!row) throw notFound()
    return c.json(settingsRecord(row))
  })

  app.patch('/v1/workspaces/:id/settings', async (c) => {
    const { ws } = ids(c)
    const { version, changes } = await body(c, settingsPatch)
    const row = await run(c, async (q) => {
      await visible(q, ws)
      const sets: string[] = []
      const values: unknown[] = [ws]
      if (changes.currency !== undefined) sets.push(`currency = $${values.push(changes.currency)}`)
      if (changes.weightClasses !== undefined) sets.push(`weight_classes = $${values.push(JSON.stringify(changes.weightClasses))}::jsonb`)
      const updated = await q(
        `UPDATE app.workspace_settings SET ${sets.join(', ')} WHERE workspace_id = $1 AND version = $${values.push(version)} RETURNING currency, weight_classes, version`,
        values,
      )
      if (updated.rows[0]) return updated.rows[0]
      const current = (await q('SELECT currency, weight_classes, version FROM app.workspace_settings WHERE workspace_id = $1', [ws])).rows[0]
      if (!current) throw notFound()
      if (current.version === version) throw new Fail(403, 'You cannot change these settings.', 'FORBIDDEN')
      throw conflict('workspace setting', settingsRecord(current))
    })
    return c.json(settingsRecord(row))
  })

  // Adds robots from a person's device or a backup file (section 24). All or nothing; ids already present are skipped.
  app.post('/v1/workspaces/:id/import', async (c) => {
    const { ws } = ids(c)
    const input = await body(c, importBody)
    if (input.robots.length > maxImport) throw new Fail(400, 'That request is not valid.', 'INVALID')
    const result = await run(c, async (q) => {
      await visible(q, ws)
      const present = new Set((await q('SELECT id FROM app.robots WHERE workspace_id = $1 AND id = ANY($2::uuid[])', [ws, input.robots.map((r) => r.id)])).rows.map((r) => String(r.id)))
      let copied = 0
      for (const robot of input.robots) {
        if (present.has(robot.id)) continue
        const columns = columnsOf(robot)
        const names = ['workspace_id', 'id', ...columns.map(([n]) => n)]
        const values = [ws, robot.id, ...columns.map(([, v]) => v)]
        await q(`INSERT INTO app.robots (${names.join(', ')}) VALUES (${values.map((_, i) => `$${i + 1}`).join(', ')})`, values)
        copied++
      }
      const s = input.settings
      if (s?.currency !== undefined || s?.weightClasses !== undefined) {
        const updated = await q(
          'UPDATE app.workspace_settings SET currency = coalesce($2, currency), weight_classes = coalesce($3::jsonb, weight_classes) WHERE workspace_id = $1',
          [ws, s.currency ?? null, s.weightClasses ? JSON.stringify(s.weightClasses) : null],
        )
        if (!updated.rowCount) throw new Fail(403, 'You cannot change these settings.', 'FORBIDDEN')
      }
      if (s?.units && Object.keys(s.units).length) await q('UPDATE app.profiles SET preferences = preferences || $1::jsonb', [JSON.stringify(s.units)])
      return { copied, skipped: [...present] }
    })
    return c.json(result)
  })
}
