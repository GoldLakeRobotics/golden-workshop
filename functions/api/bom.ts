// BOM lines in the cloud workspace (milestone 1.9, specification sections 5, 6 and 21).
// Like robots: every update names the version the caller saw and a newer change is never overwritten silently.
import type { Hono } from 'hono'
import { z } from 'zod'
import { MAX_PER_REQUEST, lineInputSchema } from '../../src/domain/bom.ts'

type Query = (sql: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>
export interface BomRoutes {
  app: Hono<{ Variables: { user: string } }>
  run: <T>(c: { get: (key: 'user') => string }, work: (query: Query) => Promise<T>) => Promise<T>
  body: <T>(c: { req: { json: () => Promise<unknown> } }, schema: z.ZodType<T>) => Promise<T>
  Fail: new (status: 400 | 401 | 403 | 404 | 409 | 413 | 429, message: string, code?: string) => Error
}

// The same rules as src/domain/bom.ts (shared, so they cannot drift) and the CHECKs of migration 0005, but strict.
const fields = lineInputSchema.shape
const place = { parentId: z.uuid().nullable(), position: z.number().finite().min(-1e15).max(1e15) }
const createLine = z.strictObject({ id: z.uuid(), ...place, ...lineInputSchema.partial().shape, name: fields.name })
export const createBody = z.strictObject({ lines: z.array(createLine).min(1).max(MAX_PER_REQUEST) })
const changes = z.strictObject({ ...place, ...lineInputSchema.shape }).partial().refine((c) => Object.keys(c).length > 0, 'Nothing to change')
export const patchBody = z.strictObject({ version: z.int().positive(), changes })
export const batchPatchBody = z.strictObject({ items: z.array(z.strictObject({ id: z.uuid(), version: z.int().positive(), changes })).min(1).max(100) })

export const COLUMNS = `id, robot_id, parent_id, position, kind, name, part_number, manufacturer, category, supplier, material, method, product_url,
  cad_url, quantity, spare_quantity, optional, included, estimated_mass_kg, measured_mass_kg, price_minor, price_currency, units_per_pack,
  paid_minor, paid_currency, component_ref, attributes, notes, version`
const money = (minor: unknown, currency: unknown) => (minor === null ? null : { minor: Number(minor), currency })
export const record = (r: Record<string, unknown>) => ({
  id: r.id, robotId: r.robot_id, parentId: r.parent_id, position: r.position, kind: r.kind, name: r.name, partNumber: r.part_number,
  manufacturer: r.manufacturer, category: r.category, supplier: r.supplier, material: r.material, method: r.method, productUrl: r.product_url,
  cadUrl: r.cad_url, quantity: r.quantity, spareQuantity: r.spare_quantity, optional: r.optional, included: r.included,
  estimatedMassKg: r.estimated_mass_kg, measuredMassKg: r.measured_mass_kg, price: money(r.price_minor, r.price_currency), unitsPerPack: r.units_per_pack,
  paid: money(r.paid_minor, r.paid_currency), componentRef: r.component_ref, attributes: r.attributes, notes: r.notes, version: r.version,
})

const SIMPLE: Record<string, string> = {
  parentId: 'parent_id', position: 'position', kind: 'kind', name: 'name', partNumber: 'part_number', manufacturer: 'manufacturer', category: 'category',
  supplier: 'supplier', material: 'material', method: 'method', productUrl: 'product_url', cadUrl: 'cad_url', quantity: 'quantity',
  spareQuantity: 'spare_quantity', optional: 'optional', included: 'included', estimatedMassKg: 'estimated_mass_kg', measuredMassKg: 'measured_mass_kg',
  unitsPerPack: 'units_per_pack', notes: 'notes',
}
/** Column values for the fields given. Money is two columns; attributes and the reference are JSON. */
function columnsOf(input: Record<string, unknown>): [string, unknown][] {
  const out: [string, unknown][] = []
  for (const [key, value] of Object.entries(input)) {
    if (key === 'id') continue
    if (key === 'price' || key === 'paid') {
      const m = value as { minor: number; currency: string } | null
      out.push([`${key}_minor`, m?.minor ?? null], [`${key}_currency`, m?.currency ?? null])
    } else if (key === 'attributes') out.push(['attributes', JSON.stringify(value)])
    else if (key === 'componentRef') out.push(['component_ref', value === null ? null : JSON.stringify(value)])
    else out.push([SIMPLE[key]!, value])
  }
  return out
}

export function bomRoutes({ app, run, body, Fail }: BomRoutes) {
  const notFound = () => new Fail(404, 'Not found.', 'NOT_FOUND')
  const conflict = (current: unknown) => Object.assign(new Fail(409, 'This line was changed on another device or tab.', 'VERSION_CONFLICT'), { current })
  const ids = (c: { req: { param: (name: string) => string } }, needRobot = true) => {
    const ws = z.uuid().safeParse(c.req.param('id'))
    const robot = z.uuid().safeParse(needRobot ? c.req.param('rid') : '00000000-0000-4000-8000-000000000000')
    if (!ws.success || !robot.success) throw notFound()
    return { ws: ws.data, robot: robot.data }
  }
  /** A robot the caller cannot see looks exactly like one that does not exist. Returns whether it is in Trash. */
  const robotState = async (q: Query, ws: string, robot: string) => {
    const row = (await q('SELECT deleted_at FROM app.robots WHERE workspace_id = $1 AND id = $2 AND purged_at IS NULL', [ws, robot])).rows[0]
    if (!row) throw notFound()
    return { trashed: row.deleted_at !== null }
  }
  const editable = async (q: Query, ws: string, robot: string) => {
    if ((await robotState(q, ws, robot)).trashed) throw new Fail(409, 'Restore the robot before changing its BOM.', 'REFUSED')
  }
  const update = async (q: Query, ws: string, robot: string, id: string, version: number, input: Record<string, unknown>) => {
    const columns = columnsOf(input)
    const sets = columns.map(([name], i) => `${name} = $${i + 4}`).join(', ')
    const values = [ws, robot, id, ...columns.map(([, v]) => v), version]
    const updated = await q(`UPDATE app.bom_items SET ${sets} WHERE workspace_id = $1 AND robot_id = $2 AND id = $3 AND version = $${values.length} RETURNING ${COLUMNS}`, values)
    if (updated.rows[0]) return updated.rows[0]
    const current = (await q(`SELECT ${COLUMNS} FROM app.bom_items WHERE workspace_id = $1 AND robot_id = $2 AND id = $3`, [ws, robot, id])).rows[0]
    if (!current) throw notFound()
    // Same version but not updated: a rule, not a newer change, stopped it.
    if (current.version === version) throw new Fail(403, 'You cannot change this robot.', 'FORBIDDEN')
    throw conflict(record(current))
  }

  app.get('/v1/workspaces/:id/robots/:rid/bom', async (c) => {
    const { ws, robot } = ids(c)
    const rows = await run(c, async (q) => {
      await robotState(q, ws, robot)
      return (await q(`SELECT ${COLUMNS} FROM app.bom_items WHERE workspace_id = $1 AND robot_id = $2 ORDER BY position, id LIMIT 2001`, [ws, robot])).rows
    })
    return c.json({ lines: rows.map(record) })
  })

  // Every line of the workspace, a page at a time, for backups.
  app.get('/v1/workspaces/:id/bom', async (c) => {
    const { ws } = ids(c, false)
    const after = z.uuid().optional().safeParse(c.req.query('after') || undefined)
    if (!after.success) throw new Fail(400, 'That request is not valid.', 'INVALID')
    const rows = await run(c, async (q) => {
      if (!(await q('SELECT 1 FROM app.workspaces WHERE id = $1', [ws])).rowCount) throw notFound()
      return (await q(`SELECT ${COLUMNS} FROM app.bom_items WHERE workspace_id = $1 AND ($2::uuid IS NULL OR id > $2) ORDER BY id LIMIT 1000`, [ws, after.data ?? null])).rows
    })
    return c.json({ lines: rows.map(record), next: rows.length === 1000 ? rows[999]!.id : null })
  })

  // Creating twice with the same ids answers with the lines that are already there, so a retry cannot make duplicates.
  // Parents come before their sub-lines.
  app.post('/v1/workspaces/:id/robots/:rid/bom', async (c) => {
    const { ws, robot } = ids(c)
    const input = await body(c, createBody)
    if (new Set(input.lines.map((l) => l.id)).size !== input.lines.length) throw new Fail(400, 'That request is not valid.', 'INVALID')
    const rows = await run(c, async (q) => {
      await editable(q, ws, robot)
      const out: Record<string, unknown>[] = []
      for (const line of input.lines) {
        const columns = columnsOf(line)
        const names = ['workspace_id', 'robot_id', 'id', ...columns.map(([n]) => n)]
        const values = [ws, robot, line.id, ...columns.map(([, v]) => v)]
        const inserted = await q(
          `INSERT INTO app.bom_items (${names.join(', ')}) VALUES (${values.map((_, i) => `$${i + 1}`).join(', ')}) ON CONFLICT (workspace_id, id) DO NOTHING RETURNING ${COLUMNS}`,
          values,
        )
        const row = inserted.rows[0] ?? (await q(`SELECT ${COLUMNS} FROM app.bom_items WHERE workspace_id = $1 AND robot_id = $2 AND id = $3`, [ws, robot, line.id])).rows[0]
        // The id is taken by a line of another robot: not something to repeat.
        if (!row) throw new Fail(400, 'That request is not valid.', 'INVALID')
        out.push(row)
      }
      return out
    })
    return c.json({ lines: rows.map(record) }, 201)
  })

  app.patch('/v1/workspaces/:id/robots/:rid/bom/:lid', async (c) => {
    const { ws, robot } = ids(c)
    const line = z.uuid().safeParse(c.req.param('lid'))
    if (!line.success) throw notFound()
    const { version, changes: input } = await body(c, patchBody)
    const row = await run(c, async (q) => {
      await editable(q, ws, robot)
      return update(q, ws, robot, line.data, version, input)
    })
    return c.json(record(row))
  })

  // Several lines in one transaction (renumbering after many insertions, undoing a move). All or nothing.
  app.patch('/v1/workspaces/:id/robots/:rid/bom', async (c) => {
    const { ws, robot } = ids(c)
    const { items } = await body(c, batchPatchBody)
    if (new Set(items.map((i) => i.id)).size !== items.length) throw new Fail(400, 'That request is not valid.', 'INVALID')
    const rows = await run(c, async (q) => {
      await editable(q, ws, robot)
      const out: Record<string, unknown>[] = []
      for (const item of items) out.push(await update(q, ws, robot, item.id, item.version, item.changes))
      return out
    })
    return c.json({ lines: rows.map(record) })
  })

  // Deleting a line deletes the lines below it. Removing one that is already gone is not an error for the caller to fix.
  app.delete('/v1/workspaces/:id/robots/:rid/bom/:lid', async (c) => {
    const { ws, robot } = ids(c)
    const line = z.uuid().safeParse(c.req.param('lid'))
    const version = z.coerce.number().int().positive().safeParse(c.req.query('version'))
    if (!line.success || !version.success) throw new Fail(400, 'That request is not valid.', 'INVALID')
    await run(c, async (q) => {
      await editable(q, ws, robot)
      const removed = await q('DELETE FROM app.bom_items WHERE workspace_id = $1 AND robot_id = $2 AND id = $3 AND version = $4', [ws, robot, line.data, version.data])
      if (removed.rowCount) return
      const current = (await q(`SELECT ${COLUMNS} FROM app.bom_items WHERE workspace_id = $1 AND robot_id = $2 AND id = $3`, [ws, robot, line.data])).rows[0]
      if (!current) return
      if (current.version !== version.data) throw conflict(record(current))
      throw new Fail(403, 'You cannot change this robot.', 'FORBIDDEN')
    })
    return c.json({ ok: true })
  })
}
