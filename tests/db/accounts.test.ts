// @vitest-environment node
// Accounts at the database: first contact, approval, deletion and the deletion queue (milestone 1.6; E2, E3).
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestDatabase, hasDatabase, type TestDatabase } from './harness.ts'

describe.skipIf(!hasDatabase)('accounts', () => {
  let db: TestDatabase
  const profile = async (id: string) => (await db.owner.query('SELECT * FROM app.profiles WHERE user_id = $1', [id])).rows[0]
  const owner1 = async (sql: string, values?: unknown[]) => (await db.owner.query(sql, values)).rows
  const status = async (id: string) => (await profile(id))?.status
  const makeWorkspace = async (user: string, name: string, kind = 'shared') =>
    (await owner1('SELECT app.create_workspace($1, $2, $3, $4) AS id', [user, name, kind, 'USD']))[0]!.id as string

  beforeAll(async () => {
    db = await createTestDatabase()
  })
  afterAll(async () => db?.close())

  describe('first contact and approval', () => {
    it('creates a pending profile once, and never changes an existing one', async () => {
      expect((await db.attempt('u-new', 'SELECT app.ensure_profile() AS s')).rows[0]?.s).toBe('pending')
      expect((await db.attempt('u-new', 'SELECT app.ensure_profile() AS s')).rows[0]?.s).toBe('pending')
      expect((await owner1('SELECT count(*)::int AS n FROM app.profiles WHERE user_id = $1', ['u-new']))[0]!.n).toBe(1)
      await owner1("INSERT INTO app.profiles (user_id, status) VALUES ('u-blocked', 'blocked')")
      expect((await db.attempt('u-blocked', 'SELECT app.ensure_profile() AS s')).rows[0]?.s).toBe('blocked')
      expect((await db.attempt(null, 'SELECT app.ensure_profile()')).code).toBe('42501')
    })

    it('lets a pending account do nothing until approved, then gives it a personal workspace', async () => {
      await db.attempt('u-wait', 'SELECT app.ensure_profile()')
      expect((await db.attempt('u-wait', 'SELECT id FROM app.workspaces')).rows).toEqual([])
      expect((await db.attempt('u-wait', 'UPDATE app.profiles SET display_name = $1', ['Sam'])).rowCount).toBe(0)
      await owner1("SELECT app.approve_user('u-wait', 'EUR')")
      expect(await status('u-wait')).toBe('active')
      const ws = (await db.attempt('u-wait', 'SELECT id, kind, name FROM app.workspaces')).rows
      expect(ws).toHaveLength(1)
      expect(ws[0]).toMatchObject({ kind: 'personal', name: 'My workshop' })
      expect((await owner1('SELECT currency FROM app.workspace_settings WHERE workspace_id = $1', [ws[0]!.id]))[0]!.currency).toBe('EUR')
      expect((await db.attempt('u-wait', 'UPDATE app.profiles SET display_name = $1', ['Sam'])).rowCount).toBe(1)
      const robot = await db.attempt('u-wait', 'INSERT INTO app.robots (workspace_id, name) VALUES ($1, $2) RETURNING id', [ws[0]!.id, 'First'])
      expect(robot.code).toBeUndefined()
    })

    it('refuses to approve an account that is not waiting, and never makes a second personal workspace', async () => {
      await expect(db.owner.query("SELECT app.approve_user('u-wait')")).rejects.toMatchObject({ code: '55000' })
      await expect(db.owner.query("SELECT app.approve_user('nobody')")).rejects.toMatchObject({ code: '55000' })
      await owner1("SELECT app.block_user('u-wait')")
      expect(await status('u-wait')).toBe('blocked')
      await owner1("SELECT app.approve_user('u-wait')")
      expect((await owner1("SELECT count(*)::int AS n FROM app.workspaces WHERE owner_id = 'u-wait' AND kind = 'personal'"))[0]!.n).toBe(1)
    })

    it('shows a blocked account nothing, and keeps its data for when it is approved again', async () => {
      await owner1("SELECT app.block_user('u-wait')")
      expect((await db.attempt('u-wait', 'SELECT id FROM app.robots')).rows).toEqual([])
      expect((await db.attempt('u-wait', 'INSERT INTO app.robots (workspace_id, name) SELECT id, $1 FROM app.workspaces', ['x'])).rowCount).toBe(0)
      await owner1("SELECT app.approve_user('u-wait')")
      expect((await db.attempt('u-wait', 'SELECT id FROM app.robots')).rows).toHaveLength(1)
    })

    it('keeps the approval and blocking functions away from the API role', async () => {
      for (const sql of ["SELECT app.approve_user('u-new')", "SELECT app.block_user('u-new')"]) expect((await db.attempt('u-new', sql)).code, sql).toBe('42501')
    })
  })

  describe('E3: deleting an account', () => {
    it('removes everything of a sole owner, in one step, and queues the sign-in removal', async () => {
      await owner1("INSERT INTO app.profiles (user_id, status) VALUES ('u-gone', 'active'), ('u-friend', 'active')")
      const mine = await makeWorkspace('u-gone', 'Mine', 'personal')
      await makeWorkspace('u-gone', 'Also mine')
      await owner1('INSERT INTO app.robots (workspace_id, name) SELECT $1, \'r\' || n FROM generate_series(1, 5) n', [mine])
      // A workspace someone else owns, where this person is only an editor.
      const theirs = await makeWorkspace('u-friend', 'Theirs')
      await owner1("INSERT INTO app.workspace_members VALUES ($1, 'u-gone', 'editor')", [theirs])
      await owner1("INSERT INTO app.robots (workspace_id, name) VALUES ($1, 'friend robot')", [theirs])
      await owner1("UPDATE app.profiles SET display_name = 'Gone Person', preferences = '{\"a\":1}' WHERE user_id = 'u-gone'")

      expect((await db.attempt('u-gone', 'SELECT app.request_deletion()')).code).toBeUndefined()

      expect((await owner1("SELECT count(*)::int AS n FROM app.workspaces WHERE owner_id = 'u-gone'"))[0]!.n).toBe(0)
      expect((await owner1('SELECT count(*)::int AS n FROM app.robots WHERE workspace_id = $1', [mine]))[0]!.n).toBe(0)
      expect((await owner1("SELECT count(*)::int AS n FROM app.workspace_members WHERE user_id = 'u-gone'"))[0]!.n).toBe(0)
      expect(await profile('u-gone')).toMatchObject({ status: 'deleted', display_name: null, preferences: {} })
      expect((await owner1("SELECT state, attempts FROM app.deletion_queue WHERE user_id = 'u-gone'"))[0]).toEqual({ state: 'pending', attempts: 0 })
      // The other person's workspace and robot are untouched.
      expect((await owner1('SELECT count(*)::int AS n FROM app.robots WHERE workspace_id = $1', [theirs]))[0]!.n).toBe(1)
    })

    it('stops everything for a token that is still valid, and cannot be undone by signing in again', async () => {
      expect((await db.attempt('u-gone', 'SELECT id FROM app.workspaces')).rows).toEqual([])
      expect((await db.attempt('u-gone', 'SELECT app.ensure_profile() AS s')).rows[0]?.s).toBe('deleted')
      expect((await db.attempt('u-gone', 'UPDATE app.profiles SET display_name = $1', ['back']).then((r) => r.rowCount))).toBe(0)
      expect(await status('u-gone')).toBe('deleted')
    })

    it('can be asked twice without a second queue entry', async () => {
      expect((await db.attempt('u-gone', 'SELECT app.request_deletion()')).code).toBeUndefined()
      expect((await owner1("SELECT count(*)::int AS n FROM app.deletion_queue WHERE user_id = 'u-gone'"))[0]!.n).toBe(1)
    })

    it('refuses, changing nothing, while the person is the only owner of a workspace others use', async () => {
      await owner1("INSERT INTO app.profiles (user_id, status) VALUES ('u-boss', 'active'), ('u-crew', 'active')")
      const team = await makeWorkspace('u-boss', 'The team')
      await owner1("INSERT INTO app.workspace_members VALUES ($1, 'u-crew', 'editor')", [team])
      const refused = await db.attempt('u-boss', 'SELECT app.request_deletion()')
      expect(refused.code).toBe('55000')
      expect(refused.message).toContain('"The team"')
      expect(await status('u-boss')).toBe('active')
      expect((await owner1("SELECT count(*)::int AS n FROM app.deletion_queue WHERE user_id = 'u-boss'"))[0]!.n).toBe(0)
      expect((await owner1('SELECT count(*)::int AS n FROM app.workspaces WHERE id = $1', [team]))[0]!.n).toBe(1)
      // Once there is a second owner, deletion works and the team keeps its workspace.
      await owner1("UPDATE app.workspace_members SET role = 'owner' WHERE workspace_id = $1 AND user_id = 'u-crew'", [team])
      expect((await db.attempt('u-boss', 'SELECT app.request_deletion()')).code).toBeUndefined()
      expect((await owner1('SELECT count(*)::int AS n FROM app.workspaces WHERE id = $1', [team]))[0]!.n).toBe(1)
      expect((await owner1('SELECT user_id FROM app.workspace_members WHERE workspace_id = $1', [team])).map((r) => r.user_id)).toEqual(['u-crew'])
    })

    it('refuses an account that does not exist, and an anonymous caller', async () => {
      expect((await db.attempt('u-nobody', 'SELECT app.request_deletion()')).code).toBe('55000')
      expect((await db.attempt(null, 'SELECT app.request_deletion()')).code).toBe('42501')
    })
  })

  describe('the deletion queue, as the scheduled job sees it', () => {
    const asJob = async (sql: string, values?: unknown[]) => (await db.deleter.query(sql, values)).rows
    const entry = async (id: string) => (await owner1('SELECT * FROM app.deletion_queue WHERE user_id = $1', [id]))[0]!

    beforeAll(async () => {
      await owner1("DELETE FROM app.deletion_queue")
      for (const id of ['q1', 'q2', 'q3']) {
        await owner1("INSERT INTO app.profiles (user_id, status) VALUES ($1, 'deleted')", [id])
        await owner1('INSERT INTO app.deletion_queue (user_id, requested_at) VALUES ($1, now() - interval \'3 hours\')', [id])
      }
    })

    it('can reach only its five functions, and no tables', async () => {
      for (const sql of ['SELECT * FROM app.deletion_queue', 'SELECT * FROM app.profiles', 'DELETE FROM app.deletion_queue', 'SELECT * FROM app.rate_limits']) {
        await expect(db.deleter.query(sql), sql).rejects.toMatchObject({ code: '42501' })
      }
      for (const sql of ["SELECT app.request_deletion()", "SELECT app.ensure_profile()", "SELECT app.approve_user('q1')", "SELECT app.hit('k', 1, 1)", "SELECT app.create_workspace('q1', 'x', 'shared', 'USD')"]) {
        await expect(db.deleter.query(sql), sql).rejects.toMatchObject({ code: '42501' })
      }
      const role = (await owner1("SELECT rolsuper, rolbypassrls, rolcreatedb, rolcreaterole FROM pg_roles WHERE rolname = 'app_deleter'"))[0]
      expect(role).toEqual({ rolsuper: false, rolbypassrls: false, rolcreatedb: false, rolcreaterole: false })
    })

    it('hands out each due entry once, and leases it', async () => {
      const first = await asJob('SELECT user_id FROM app.deletion_claim(2)')
      expect(first.map((r) => r.user_id)).toEqual(['q1', 'q2'])
      expect((await asJob('SELECT user_id FROM app.deletion_claim(10)')).map((r) => r.user_id)).toEqual(['q3'])
      expect(await asJob('SELECT user_id FROM app.deletion_claim(10)')).toEqual([])
    })

    it('records a failure and waits longer each time, up to a day', async () => {
      const waits: number[] = []
      for (let i = 0; i < 7; i++) {
        await asJob('SELECT app.deletion_failed($1, $2)', ['q1', `Neon said no (${i})`])
        const row = await entry('q1')
        waits.push(Math.round((new Date(row.next_attempt_at).getTime() - Date.now()) / 3_600_000))
      }
      expect(waits).toEqual([1, 2, 4, 8, 16, 24, 24])
      const row = await entry('q1')
      expect(row.attempts).toBe(7)
      expect(row.last_error).toBe('Neon said no (6)')
      expect(row.state).toBe('pending')
      // Not due again until its time.
      await owner1("UPDATE app.deletion_queue SET next_attempt_at = now() + interval '1 hour' WHERE user_id = 'q1'")
      expect((await asJob('SELECT user_id FROM app.deletion_claim(10)')).map((r) => r.user_id)).not.toContain('q1')
      await owner1("UPDATE app.deletion_queue SET next_attempt_at = now() - interval '1 minute' WHERE user_id = 'q1'")
      expect((await asJob('SELECT user_id, attempts FROM app.deletion_claim(10)')).filter((r) => r.user_id === 'q1')).toEqual([{ user_id: 'q1', attempts: 7 }])
    })

    it('keeps a long error message short', async () => {
      await asJob('SELECT app.deletion_failed($1, $2)', ['q2', 'x'.repeat(5000)])
      expect((await entry('q2')).last_error).toHaveLength(500)
    })

    it('reports what is waiting, so the job can raise the alarm', async () => {
      const report = (await asJob('SELECT * FROM app.deletion_report()'))[0]
      expect(report).toMatchObject({ pending: 3, done: 0, retrying: 2, most_attempts: 7 })
      expect(Number(report.oldest_pending_hours)).toBeGreaterThanOrEqual(3)
    })

    it('marks finished work, once, and clears the last error', async () => {
      await asJob('SELECT app.deletion_done($1)', ['q2'])
      const row = await entry('q2')
      expect(row).toMatchObject({ state: 'done', last_error: null })
      expect(row.completed_at).not.toBeNull()
      const before = row.completed_at
      await asJob('SELECT app.deletion_done($1)', ['q2'])
      await asJob('SELECT app.deletion_failed($1, $2)', ['q2', 'late'])
      expect(await entry('q2')).toMatchObject({ state: 'done', completed_at: before, attempts: 1 })
    })

    it('purges finished entries and their tombstones after 90 days, never earlier', async () => {
      expect((await asJob('SELECT app.deletion_purge() AS n'))[0]!.n).toBe(0)
      await owner1("UPDATE app.deletion_queue SET completed_at = now() - interval '89 days' WHERE user_id = 'q2'")
      expect((await asJob('SELECT app.deletion_purge() AS n'))[0]!.n).toBe(0)
      await owner1("UPDATE app.deletion_queue SET completed_at = now() - interval '91 days' WHERE user_id = 'q2'")
      expect((await asJob('SELECT app.deletion_purge() AS n'))[0]!.n).toBe(1)
      expect(await profile('q2')).toBeUndefined()
      expect((await owner1("SELECT count(*)::int AS n FROM app.deletion_queue WHERE user_id = 'q2'"))[0]!.n).toBe(0)
      // Entries still pending are never purged.
      expect(await profile('q3')).toBeDefined()
    })
  })
})
