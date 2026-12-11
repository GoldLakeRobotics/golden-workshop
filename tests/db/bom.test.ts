// @vitest-environment node
// BOM lines: who can reach them, and the rules the database keeps (specification sections 5, 6 and 21).
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestDatabase, hasDatabase, type TestDatabase } from './harness.ts'

const owner = 'b-owner', editor = 'b-editor', viewer = 'b-viewer', outsider = 'b-outsider', pending = 'b-pending'

describe.skipIf(!hasDatabase)('BOM lines in the database', () => {
  let db: TestDatabase
  let A: string, B: string, robotA: string
  const id = () => crypto.randomUUID()
  const add = (user: string | null, ws: string, robot: string, extra: Record<string, unknown> = {}) => {
    const row = { id: id(), name: 'Part', ...extra }
    const names = ['workspace_id', 'robot_id', ...Object.keys(row)]
    return db.attempt(user, `INSERT INTO app.bom_items (${names.join(', ')}, position) VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')}, 1) RETURNING id, version, seq, updated_by`, [ws, robot, ...Object.values(row)])
  }
  const count = async (sql = '', values: unknown[] = []) => (await db.owner.query(`SELECT count(*)::int n FROM app.bom_items ${sql}`, values)).rows[0].n as number

  beforeAll(async () => {
    db = await createTestDatabase()
    for (const [u, status] of [[owner, 'active'], [editor, 'active'], [viewer, 'active'], [outsider, 'active'], [pending, 'pending']]) {
      await db.owner.query('INSERT INTO app.profiles (user_id, status) VALUES ($1, $2)', [u, status])
    }
    A = (await db.owner.query("SELECT app.create_workspace($1, 'A', 'personal', 'USD') AS id", [owner])).rows[0].id
    B = (await db.owner.query("SELECT app.create_workspace($1, 'B', 'personal', 'USD') AS id", [outsider])).rows[0].id
    for (const [u, role] of [[editor, 'editor'], [viewer, 'viewer'], [pending, 'editor']]) await db.owner.query('INSERT INTO app.workspace_members VALUES ($1, $2, $3)', [A, u, role])
    robotA = (await db.owner.query("INSERT INTO app.robots (workspace_id, name) VALUES ($1, 'RA') RETURNING id", [A])).rows[0].id
  })
  afterAll(async () => db?.close())

  describe('who can reach lines', () => {
    it('lets owners and editors add, change and delete, and stamps the server fields', async () => {
      const made = await add(owner, A, robotA)
      expect(made.rows[0]).toMatchObject({ version: 1, updated_by: owner })
      const line = made.rows[0]!.id
      expect((await db.attempt(editor, 'UPDATE app.bom_items SET name = $1 WHERE id = $2 RETURNING version, updated_by', ['Renamed', line])).rows[0]).toMatchObject({ version: 2, updated_by: editor })
      expect((await db.attempt(editor, 'DELETE FROM app.bom_items WHERE id = $1', [line])).rowCount).toBe(1)
    })

    it('lets a viewer read but not write', async () => {
      const line = (await add(owner, A, robotA)).rows[0]!.id
      expect((await db.attempt(viewer, 'SELECT id FROM app.bom_items WHERE id = $1', [line])).rowCount).toBe(1)
      expect((await add(viewer, A, robotA)).code).toBe('42501')
      expect((await db.attempt(viewer, 'UPDATE app.bom_items SET name = $1 WHERE id = $2', ['x', line])).rowCount).toBe(0)
      expect((await db.attempt(viewer, 'DELETE FROM app.bom_items WHERE id = $1', [line])).rowCount).toBe(0)
    })

    it('shows an outsider nothing and lets them change nothing', async () => {
      const line = (await add(owner, A, robotA)).rows[0]!.id
      expect((await db.attempt(outsider, 'SELECT id FROM app.bom_items WHERE id = $1', [line])).rowCount).toBe(0)
      expect((await db.attempt(outsider, 'UPDATE app.bom_items SET name = $1 WHERE id = $2', ['x', line])).rowCount).toBe(0)
      expect((await db.attempt(outsider, 'DELETE FROM app.bom_items WHERE id = $1', [line])).rowCount).toBe(0)
      expect((await add(outsider, A, robotA)).code).toBe('42501')
      expect((await add(outsider, B, robotA)).code).toBe('23503') // a robot of another workspace does not exist there
    })

    it('refuses anonymous and pending callers', async () => {
      expect((await db.attempt(null, 'SELECT id FROM app.bom_items')).rowCount).toBe(0)
      expect((await add(null, A, robotA)).code).toBe('42501')
      expect((await add(pending, A, robotA)).code).toBe('42501')
    })

    it('never lets the API write fields the server owns or move a line to another robot', async () => {
      const line = (await add(owner, A, robotA)).rows[0]!.id
      for (const column of ['version', 'seq', 'updated_by', 'created_at', 'updated_at', 'workspace_id', 'robot_id']) {
        expect((await db.attempt(owner, `UPDATE app.bom_items SET ${column} = ${column} WHERE id = $1`, [line])).code, column).toBe('42501')
      }
    })

    it('keeps a line with the robot of its parent, in the same workspace', async () => {
      const other = (await db.owner.query("INSERT INTO app.robots (workspace_id, name) VALUES ($1, 'R2') RETURNING id", [A])).rows[0].id
      const parent = (await add(owner, A, robotA)).rows[0]!.id
      expect((await add(owner, A, other, { parent_id: parent })).code).toBe('23503')
    })
  })

  describe('rules', () => {
    it('stops a line inside itself or below its own sub-lines', async () => {
      const a = (await add(owner, A, robotA)).rows[0]!.id
      const b = (await add(owner, A, robotA, { parent_id: a })).rows[0]!.id
      const c = (await add(owner, A, robotA, { parent_id: b })).rows[0]!.id
      for (const [line, parent] of [[a, a], [a, b], [a, c], [b, c]]) {
        const result = await db.attempt(owner, 'UPDATE app.bom_items SET parent_id = $2 WHERE id = $1', [line, parent])
        expect(result.code, `${line} under ${parent}`).toMatch(/^(23514|55000)$/)
      }
      expect((await db.attempt(owner, 'UPDATE app.bom_items SET parent_id = NULL WHERE id = $1', [c])).rowCount).toBe(1)
    })

    it('stops nesting beyond 10 levels, including by moving a whole branch', async () => {
      let parent: string | null = null
      const chain: string[] = []
      for (let level = 1; level <= 10; level++) {
        const made = await add(owner, A, robotA, { parent_id: parent })
        expect(made.code, `level ${level}`).toBeUndefined()
        parent = made.rows[0]!.id as string
        chain.push(parent)
      }
      expect((await add(owner, A, robotA, { parent_id: parent })).code).toBe('54000')
      const branch = (await add(owner, A, robotA)).rows[0]!.id
      await add(owner, A, robotA, { parent_id: branch })
      expect((await db.attempt(owner, 'UPDATE app.bom_items SET parent_id = $2 WHERE id = $1', [branch, chain[8]])).code).toBe('54000')
      expect((await db.attempt(owner, 'UPDATE app.bom_items SET parent_id = $2 WHERE id = $1', [branch, chain[7]])).rowCount).toBe(1)
    })

    it('stops the 2,001st line of a robot and writes nothing of a statement that passes the limit part way', async () => {
      const robot = (await db.owner.query("INSERT INTO app.robots (workspace_id, name) VALUES ($1, 'Big') RETURNING id", [A])).rows[0].id
      await db.owner.query(`INSERT INTO app.bom_items (workspace_id, robot_id, id, name, position) SELECT $1, $2, gen_random_uuid(), 'L' || n, n FROM generate_series(1, 1999) n`, [A, robot])
      const many = await db.attempt(owner, `INSERT INTO app.bom_items (workspace_id, robot_id, id, name, position) SELECT $1, $2, gen_random_uuid(), 'X', n FROM generate_series(1, 3) n`, [A, robot])
      expect(many.code).toBe('54000')
      expect(many.message).toContain('2000')
      expect(await count('WHERE robot_id = $1', [robot])).toBe(1999)
      expect((await add(owner, A, robot)).code).toBeUndefined()
      expect((await add(owner, A, robot)).code).toBe('54000')
    })

    it('keeps names, links, quantities, prices and masses within their rules', async () => {
      const bad: Record<string, unknown>[] = [
        { name: '   ' }, { name: 'x'.repeat(121) }, { product_url: 'javascript:alert(1)' }, { cad_url: 'ftp://x' }, { quantity: 0 }, { quantity: 100001 },
        { spare_quantity: -1 }, { estimated_mass_kg: -1 }, { measured_mass_kg: 'Infinity' }, { price_minor: 100 }, { paid_currency: 'USD' },
        { price_minor: 100, price_currency: 'usd' }, { units_per_pack: 0 }, { kind: 'part' }, { attributes: '{}' }, { component_ref: '[]' },
        { notes: 'x'.repeat(10001) },
      ]
      for (const extra of bad) expect((await add(owner, A, robotA, extra)).code, JSON.stringify(extra)).toMatch(/^(23514|22003|22P02|42804)$/)
      const good = await add(owner, A, robotA, { name: 'Ok', product_url: 'https://example.com/a', quantity: 2.5, spare_quantity: 0.5, estimated_mass_kg: 0, price_minor: 0, price_currency: 'USD', units_per_pack: 100, kind: 'custom', attributes: '[{"name":"Voltage","type":"number","value":24,"unit":"V"}]' })
      expect(good.code).toBeUndefined()
    })
  })

  describe('removal', () => {
    it('deletes the sub-lines with a line, and a robot deleted for good takes its lines', async () => {
      const robot = (await db.owner.query("INSERT INTO app.robots (workspace_id, name, deleted_at) VALUES ($1, 'Gone', now()) RETURNING id", [A])).rows[0].id
      const a = (await add(owner, A, robot)).rows[0]!.id
      await add(owner, A, robot, { parent_id: a })
      await add(owner, A, robot)
      expect((await db.attempt(owner, 'DELETE FROM app.bom_items WHERE id = $1', [a])).rowCount).toBe(1)
      expect(await count('WHERE robot_id = $1', [robot])).toBe(1)
      await db.attempt(owner, 'DELETE FROM app.robots WHERE id = $1', [robot])
      expect(await count('WHERE robot_id = $1', [robot])).toBe(0)
    })

    it('removes every line with the workspace when an account is deleted', async () => {
      const user = 'b-leaver'
      await db.owner.query("INSERT INTO app.profiles (user_id, status) VALUES ($1, 'active')", [user])
      const ws = (await db.owner.query("SELECT app.create_workspace($1, 'L', 'personal', 'USD') AS id", [user])).rows[0].id
      const robot = (await db.owner.query("INSERT INTO app.robots (workspace_id, name) VALUES ($1, 'R') RETURNING id", [ws])).rows[0].id
      await add(user, ws, robot)
      expect(await count('WHERE workspace_id = $1', [ws])).toBe(1)
      await db.attempt(user, 'SELECT app.request_deletion()')
      expect(await count('WHERE workspace_id = $1', [ws])).toBe(0)
    })

    it('numbers changes in the workspace stream like every other table', async () => {
      const first = (await add(owner, A, robotA)).rows[0]!
      const second = (await add(owner, A, robotA)).rows[0]!
      expect(Number(second.seq)).toBeGreaterThan(Number(first.seq))
    })
  })
})
