// @vitest-environment node
// Policy, quota and coverage tests for the database foundation (specification section 26: E1, E2, E11, E12).
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { migrate } from '../../db/migrate.ts'
import { createTestDatabase, hasDatabase, type TestDatabase } from './harness.ts'

const alice = 'u-alice' // owner of workspace A
const erin = 'u-erin' // editor in A
const vic = 'u-vic' // viewer in A
const bob = 'u-bob' // owner of workspace B, an outsider to A
const pat = 'u-pat' // pending account, member of A
const blk = 'u-blk' // blocked account, member of A
const stranger = 'u-stranger' // signed in, no profile

const VALID = 'INSERT INTO app.robots (workspace_id, name) VALUES ($1, $2) RETURNING id, version, seq, updated_by'

describe.skipIf(!hasDatabase)('database foundation', () => {
  let db: TestDatabase
  let A: string
  let B: string
  let robotA: string
  let robotB: string

  const count = async (user: string | null, table: string) => Number((await db.attempt(user, `SELECT count(*) AS n FROM app.${table}`)).rows[0]?.n)

  beforeAll(async () => {
    db = await createTestDatabase()
    for (const [id, status] of [[alice, 'active'], [erin, 'active'], [vic, 'active'], [bob, 'active'], [pat, 'pending'], [blk, 'blocked']]) {
      await db.owner.query('INSERT INTO app.profiles (user_id, status) VALUES ($1, $2)', [id, status])
    }
    A = (await db.owner.query('SELECT app.create_workspace($1, $2, $3, $4) AS id', [alice, 'Alice workspace', 'personal', 'USD'])).rows[0].id
    B = (await db.owner.query('SELECT app.create_workspace($1, $2, $3, $4) AS id', [bob, 'Bob workspace', 'personal', 'EUR'])).rows[0].id
    for (const [user, role] of [[erin, 'editor'], [vic, 'viewer'], [pat, 'editor'], [blk, 'viewer']]) {
      await db.owner.query('INSERT INTO app.workspace_members VALUES ($1, $2, $3)', [A, user, role])
    }
    robotA = (await db.owner.query(VALID, [A, 'Alice robot'])).rows[0].id
    robotB = (await db.owner.query(VALID, [B, 'Bob robot'])).rows[0].id
  })
  afterAll(async () => db?.close())

  it('applies each migration once', async () => {
    expect(await migrate(db.owner)).toEqual([])
    expect((await db.owner.query('SELECT name FROM app.migrations')).rows.map((r) => r.name)).toEqual(['0001_foundation.sql', '0002_accounts.sql', '0003_cloud_robots.sql', '0004_cover_images.sql', '0005_bom.sql'])
  })

  describe('E1: users cannot reach each other\'s rows', () => {
    it('sees only their own workspaces and everything inside them', async () => {
      expect((await db.attempt(bob, 'SELECT id FROM app.workspaces')).rows).toEqual([{ id: B }])
      expect((await db.attempt(alice, 'SELECT id FROM app.workspaces')).rows).toEqual([{ id: A }])
      for (const table of ['workspace_members', 'workspace_settings', 'robots']) {
        const rows = (await db.attempt(bob, `SELECT workspace_id FROM app.${table}`)).rows
        expect(rows.length, table).toBeGreaterThan(0)
        expect(rows.every((r) => r.workspace_id === B), table).toBe(true)
      }
      expect(await count(bob, 'profiles')).toBe(1)
    })

    it('cannot find another workspace by guessing its id', async () => {
      expect((await db.attempt(bob, 'SELECT id FROM app.robots WHERE id = $1', [robotA])).rows).toEqual([])
      expect((await db.attempt(bob, 'SELECT id FROM app.robots WHERE workspace_id = $1', [A])).rows).toEqual([])
      expect((await db.attempt(bob, 'SELECT id FROM app.workspaces WHERE id = $1', [A])).rows).toEqual([])
      expect((await db.attempt(alice, 'SELECT id FROM app.robots WHERE id = $1', [robotB])).rows).toEqual([])
    })

    it('cannot insert into, change or remove another workspace\'s rows', async () => {
      expect((await db.attempt(bob, VALID, [A, 'Intruder'])).code).toBe('42501')
      const update = await db.attempt(bob, 'UPDATE app.robots SET name = $2 WHERE id = $1', [robotA, 'Hijacked'])
      expect(update.rowCount).toBe(0)
      expect((await db.attempt(bob, 'DELETE FROM app.robots WHERE id = $1', [robotA])).rowCount).toBe(0)
      expect((await db.attempt(bob, 'UPDATE app.workspaces SET name = $2 WHERE id = $1', [A, 'Hijacked'])).rowCount).toBe(0)
      expect((await db.attempt(bob, 'UPDATE app.workspace_settings SET currency = $2 WHERE workspace_id = $1', [A, 'GBP'])).rowCount).toBe(0)
      expect((await db.attempt(bob, 'UPDATE app.profiles SET display_name = $2 WHERE user_id = $1', [alice, 'Hijacked'])).rowCount).toBe(0)
      const stored = (await db.owner.query('SELECT name FROM app.robots WHERE id = $1', [robotA])).rows[0]
      expect(stored.name).toBe('Alice robot')
    })

    it('cannot move a row into another workspace or take over a workspace', async () => {
      expect((await db.attempt(alice, 'UPDATE app.robots SET workspace_id = $2 WHERE id = $1', [robotA, B])).code).toBe('42501')
      expect((await db.attempt(alice, 'UPDATE app.workspaces SET owner_id = $2 WHERE id = $1', [A, bob])).code).toBe('42501')
      expect((await db.attempt(bob, 'INSERT INTO app.workspace_members VALUES ($1, $2, $3)', [A, bob, 'owner'])).code).toBe('42501')
      expect((await db.attempt(bob, 'INSERT INTO app.workspaces (name, kind, owner_id) VALUES ($1, $2, $3)', ['Mine', 'shared', bob])).code).toBe('42501')
    })

    it('cannot call the functions that create workspaces or stamp rows', async () => {
      const create = await db.attempt(bob, 'SELECT app.create_workspace($1, $2, $3, $4)', [bob, 'Sneaky', 'shared', 'USD'])
      expect(create.code).toBe('42501')
      expect((await db.attempt(bob, 'SELECT app.stamp()')).code).toBe('42501')
    })

    it('keeps roles apart inside a workspace', async () => {
      expect(await count(vic, 'robots')).toBeGreaterThan(0)
      expect((await db.attempt(vic, VALID, [A, 'Viewer robot'])).code).toBe('42501')
      expect((await db.attempt(vic, 'UPDATE app.robots SET name = $2 WHERE id = $1', [robotA, 'x'])).rowCount).toBe(0)
      expect((await db.attempt(vic, 'UPDATE app.workspace_settings SET currency = $2 WHERE workspace_id = $1', [A, 'GBP'])).rowCount).toBe(0)
      // An editor changes content but cannot rename the workspace.
      expect((await db.attempt(erin, 'UPDATE app.robots SET description = $2 WHERE id = $1', [robotA, 'by erin'])).rowCount).toBe(1)
      expect((await db.attempt(erin, 'UPDATE app.workspace_settings SET currency = $2 WHERE workspace_id = $1', [A, 'GBP'])).rowCount).toBe(1)
      expect((await db.attempt(erin, 'UPDATE app.workspaces SET name = $2 WHERE id = $1', [A, 'Renamed by erin'])).rowCount).toBe(0)
      expect((await db.attempt(alice, 'UPDATE app.workspaces SET name = $2 WHERE id = $1', [A, 'Alice workspace'])).rowCount).toBe(1)
    })

    it('never lets the API write fields the server owns', async () => {
      const forbidden = [
        'UPDATE app.robots SET version = 99', 'UPDATE app.robots SET seq = 1', 'UPDATE app.robots SET updated_by = \'x\'',
        'UPDATE app.robots SET created_at = now()', 'UPDATE app.robots SET purged_at = now()',
        'UPDATE app.workspaces SET change_seq = 0', 'UPDATE app.workspaces SET limits = \'{}\'', 'UPDATE app.workspaces SET kind = \'shared\'',
        'UPDATE app.workspace_settings SET version = 99',
      ]
      for (const sql of forbidden) expect((await db.attempt(alice, sql)).code, sql).toBe('42501')
      expect((await db.attempt(alice, 'INSERT INTO app.robots (workspace_id, name, version) VALUES ($1, $2, 50)', [A, 'x'])).code).toBe('42501')
      expect((await db.attempt(alice, 'INSERT INTO app.robots (workspace_id, name, seq) VALUES ($1, $2, 50)', [A, 'x'])).code).toBe('42501')
      // A person cannot approve themselves or lift their own limits.
      expect((await db.attempt(pat, 'UPDATE app.profiles SET status = \'active\'')).code).toBe('42501')
      expect((await db.attempt(alice, 'UPDATE app.profiles SET limits = \'{"workspaces_per_user": 999}\'')).code).toBe('42501')
    })

    it('stamps version, position in the stream and author on the server', async () => {
      const made = (await db.attempt(alice, VALID, [A, 'Stamped'])).rows[0] as { id: string; version: number; seq: string; updated_by: string }
      expect(made.version).toBe(1)
      expect(made.updated_by).toBe(alice)
      await db.attempt(erin, 'UPDATE app.robots SET name = $2 WHERE id = $1', [made.id, 'Stamped again'])
      const after = (await db.owner.query('SELECT version, seq, updated_by FROM app.robots WHERE id = $1', [made.id])).rows[0]
      expect(after.version).toBe(2)
      expect(after.updated_by).toBe(erin)
      expect(Number(after.seq)).toBeGreaterThan(Number(made.seq))
      const top = (await db.owner.query('SELECT change_seq FROM app.workspaces WHERE id = $1', [A])).rows[0].change_seq
      const highest = (await db.owner.query('SELECT max(seq) AS m FROM (SELECT seq FROM app.robots WHERE workspace_id = $1 UNION ALL SELECT seq FROM app.workspace_settings WHERE workspace_id = $1) s', [A])).rows[0].m
      expect(top).toBe(highest)
    })

    it('has no write route for members, no delete of robots outside Trash and no direct workspace creation', async () => {
      expect((await db.attempt(alice, 'INSERT INTO app.workspace_members VALUES ($1, $2, $3)', [A, bob, 'editor'])).code).toBe('42501')
      expect((await db.attempt(alice, 'UPDATE app.workspace_members SET role = \'viewer\' WHERE user_id = $1', [vic])).code).toBe('42501')
      expect((await db.attempt(alice, 'DELETE FROM app.workspace_members WHERE user_id = $1', [vic])).code).toBe('42501')
      expect((await db.attempt(alice, 'DELETE FROM app.robots')).rowCount).toBe(0) // only a robot already in Trash can go
      expect((await db.attempt(alice, 'DELETE FROM app.workspaces')).code).toBe('42501')
      expect((await db.attempt(alice, 'DELETE FROM app.profiles')).code).toBe('42501')
    })

    it('keeps an owner in every workspace', async () => {
      await expect(db.owner.query('DELETE FROM app.workspace_members WHERE workspace_id = $1 AND user_id = $2', [B, bob])).rejects.toMatchObject({ code: '55000' })
      // Deleting the whole workspace removes its members without complaint.
      const temp = (await db.owner.query('SELECT app.create_workspace($1, $2, $3, $4) AS id', [vic, 'Temp', 'shared', 'USD'])).rows[0].id
      await db.owner.query('DELETE FROM app.workspaces WHERE id = $1', [temp])
      expect((await db.owner.query('SELECT 1 FROM app.workspace_members WHERE workspace_id = $1', [temp])).rowCount).toBe(0)
    })
  })

  describe('E2: anonymous and pending users write nothing', () => {
    it('shows an anonymous caller no rows at all', async () => {
      for (const table of ['profiles', 'workspaces', 'workspace_members', 'workspace_settings', 'robots']) expect(await count(null, table), table).toBe(0)
      expect(await count(stranger, 'workspaces')).toBe(0)
    })

    it('refuses every write from an anonymous caller', async () => {
      expect((await db.attempt(null, VALID, [A, 'Anon'])).code).toBe('42501')
      expect((await db.attempt(null, 'UPDATE app.robots SET name = \'x\'')).rowCount).toBe(0)
      expect((await db.attempt(null, 'UPDATE app.workspaces SET name = \'x\'')).rowCount).toBe(0)
      expect((await db.attempt(null, 'UPDATE app.profiles SET display_name = \'x\'')).rowCount).toBe(0)
      expect((await db.attempt(stranger, VALID, [A, 'Nobody'])).code).toBe('42501')
    })

    it('refuses every write from a pending account, even in a workspace it belongs to', async () => {
      expect((await db.attempt(pat, VALID, [A, 'Pending'])).code).toBe('42501')
      expect((await db.attempt(pat, 'UPDATE app.robots SET name = \'x\' WHERE id = $1', [robotA])).rowCount).toBe(0)
      expect((await db.attempt(pat, 'UPDATE app.workspace_settings SET currency = \'GBP\' WHERE workspace_id = $1', [A])).rowCount).toBe(0)
      expect((await db.attempt(pat, 'UPDATE app.profiles SET display_name = \'x\'')).rowCount).toBe(0)
    })

    it('shows a blocked account nothing and lets it write nothing', async () => {
      expect(await count(blk, 'robots')).toBe(0)
      expect(await count(blk, 'workspaces')).toBe(0)
      expect((await db.attempt(blk, VALID, [A, 'Blocked'])).code).toBe('42501')
    })

    it('lets the API role reach rate limits only through app.hit', async () => {
      expect((await db.attempt(null, 'SELECT * FROM app.rate_limits')).code).toBe('42501')
      expect((await db.attempt(null, 'INSERT INTO app.rate_limits VALUES (\'k\', now(), 0)')).code).toBe('42501')
      const hits = []
      for (let i = 0; i < 3; i++) hits.push((await db.attempt(null, 'SELECT app.hit($1, 2, 60) AS ok', ['test-key'])).rows[0]?.ok)
      expect(hits).toEqual([true, true, false])
      await db.owner.query('UPDATE app.rate_limits SET window_start = now() - interval \'2 minutes\' WHERE key = $1', ['test-key'])
      expect((await db.attempt(null, 'SELECT app.hit($1, 2, 60) AS ok', ['test-key'])).rows[0]?.ok).toBe(true)
    })
  })

  describe('E11: quotas refuse the excess clearly and write nothing', () => {
    it('stops the 101st robot in a workspace', async () => {
      const ws = (await db.owner.query('SELECT app.create_workspace($1, $2, $3, $4) AS id', [vic, 'Full', 'shared', 'USD'])).rows[0].id
      await db.owner.query('INSERT INTO app.robots (workspace_id, name) SELECT $1, \'r\' || n FROM generate_series(1, 100) n', [ws])
      const refused = await db.attempt(vic, VALID, [ws, 'One too many'])
      expect(refused.code).toBe('54000')
      expect(refused.message).toBe('This workspace already has the maximum of 100 robots.')
      expect((await db.owner.query('SELECT count(*)::int AS n FROM app.robots WHERE workspace_id = $1', [ws])).rows[0].n).toBe(100)
    })

    it('writes nothing of a statement that would pass the limit part way', async () => {
      const ws = (await db.owner.query('SELECT app.create_workspace($1, $2, $3, $4) AS id', [erin, 'Part way', 'shared', 'USD'])).rows[0].id
      await db.owner.query('UPDATE app.workspaces SET limits = \'{"robots_per_workspace": 5}\' WHERE id = $1', [ws])
      await db.owner.query('INSERT INTO app.robots (workspace_id, name) SELECT $1, \'r\' || n FROM generate_series(1, 3) n', [ws])
      const refused = await db.attempt(erin, 'INSERT INTO app.robots (workspace_id, name) SELECT $1, \'x\' || n FROM generate_series(1, 4) n', [ws])
      expect(refused.code).toBe('54000')
      expect((await db.owner.query('SELECT count(*)::int AS n FROM app.robots WHERE workspace_id = $1', [ws])).rows[0].n).toBe(3)
      // Two more fit exactly, and the next is refused.
      expect((await db.attempt(erin, 'INSERT INTO app.robots (workspace_id, name) SELECT $1, \'y\' || n FROM generate_series(1, 2) n', [ws])).code).toBeUndefined()
      expect((await db.attempt(erin, VALID, [ws, 'Sixth'])).code).toBe('54000')
    })

    it('lets two simultaneous inserts take only the last free place', async () => {
      await db.owner.query("INSERT INTO app.profiles (user_id, status) VALUES ($1, 'active')", ['u-racer'])
      const ws = (await db.owner.query('SELECT app.create_workspace($1, $2, $3, $4) AS id', ['u-racer', 'Race', 'shared', 'USD'])).rows[0].id
      await db.owner.query(`UPDATE app.workspaces SET limits = '{"robots_per_workspace": 3}' WHERE id = $1`, [ws])
      await db.owner.query("INSERT INTO app.robots (workspace_id, name) SELECT $1, 'r' || n FROM generate_series(1, 2) n", [ws])
      const results = await Promise.all([db.attempt('u-racer', VALID, [ws, 'a']), db.attempt('u-racer', VALID, [ws, 'b'])])
      expect(results.filter((r) => !r.code)).toHaveLength(1)
      expect(results.filter((r) => r.code === '54000')).toHaveLength(1)
      expect((await db.owner.query('SELECT count(*)::int AS n FROM app.robots WHERE workspace_id = $1', [ws])).rows[0].n).toBe(3)
    })

    it('stops a fourth workspace for one person, and leaves no half-made workspace', async () => {
      await db.owner.query('INSERT INTO app.profiles (user_id, status) VALUES ($1, \'active\')', ['u-hoarder'])
      for (const n of [1, 2, 3]) await db.owner.query('SELECT app.create_workspace($1, $2, \'shared\', \'USD\')', ['u-hoarder', `Mine ${n}`])
      await expect(db.owner.query('SELECT app.create_workspace($1, $2, \'shared\', \'USD\')', ['u-hoarder', 'Mine 4'])).rejects.toMatchObject({
        code: '54000', message: 'You already own the maximum of 3 workspaces.',
      })
      expect((await db.owner.query('SELECT count(*)::int AS n FROM app.workspaces WHERE owner_id = $1', ['u-hoarder'])).rows[0].n).toBe(3)
      expect((await db.owner.query('SELECT count(*)::int AS n FROM app.workspace_members WHERE user_id = $1', ['u-hoarder'])).rows[0].n).toBe(3)
      expect((await db.owner.query('SELECT count(*)::int AS n FROM app.workspace_settings s JOIN app.workspaces w ON w.id = s.workspace_id WHERE w.owner_id = $1', ['u-hoarder'])).rows[0].n).toBe(3)
    })

    it('allows only one personal workspace', async () => {
      await expect(db.owner.query('SELECT app.create_workspace($1, \'Again\', \'personal\', \'USD\')', [alice])).rejects.toMatchObject({ code: '23505' })
    })

    const invalid: [string, string, unknown[]][] = [
      ['an empty name', `INSERT INTO app.robots (workspace_id, name) VALUES ($1, '')`, []],
      ['a blank name', `INSERT INTO app.robots (workspace_id, name) VALUES ($1, '   ')`, []],
      ['a name over 100 characters', 'INSERT INTO app.robots (workspace_id, name) VALUES ($1, $2)', ['x'.repeat(101)]],
      ['a description over 2000 characters', `INSERT INTO app.robots (workspace_id, name, description) VALUES ($1, 'r', $2)`, ['x'.repeat(2001)]],
      ['notes over 100000 characters', `INSERT INTO app.robots (workspace_id, name, notes) VALUES ($1, 'r', $2)`, ['x'.repeat(100_001)]],
      ['a weight limit of zero', `INSERT INTO app.robots (workspace_id, name, weight_limit_kg) VALUES ($1, 'r', 0)`, []],
      ['a negative weight limit', `INSERT INTO app.robots (workspace_id, name, weight_limit_kg) VALUES ($1, 'r', -1)`, []],
      ['a weight limit that is not a number', `INSERT INTO app.robots (workspace_id, name, weight_limit_kg) VALUES ($1, 'r', 'NaN')`, []],
      ['an unknown status', `INSERT INTO app.robots (workspace_id, name, status) VALUES ($1, 'r', 'bogus')`, []],
      ['a link that is not http', `INSERT INTO app.robots (workspace_id, name, cad_url) VALUES ($1, 'r', 'javascript:alert(1)')`, []],
      ['a negative budget', `INSERT INTO app.robots (workspace_id, name, budget_minor, budget_currency) VALUES ($1, 'r', -1, 'USD')`, []],
      ['a currency in lower case', `INSERT INTO app.robots (workspace_id, name, budget_minor, budget_currency) VALUES ($1, 'r', 5, 'usd')`, []],
      ['a budget without a currency', `INSERT INTO app.robots (workspace_id, name, budget_minor) VALUES ($1, 'r', 5)`, []],
    ]
    it.each(invalid)('rejects %s with a check violation', async (_label, sql, extra) => {
      expect((await db.attempt(alice, sql, [A, ...extra])).code).toBe('23514')
    })

    it('accepts the values the app produces', async () => {
      const ok = await db.attempt(alice, `INSERT INTO app.robots (workspace_id, name, description, weight_class_id, weight_limit_kg, budget_minor, budget_currency, status, cad_url, notes)
        VALUES ($1, 'Ünïcode ✓ robot', 'd', 'custom-1', 13.6, 25000, 'USD', 'building', 'https://example.com/cad', 'n') RETURNING id`, [A])
      expect(ok.code).toBeUndefined()
      expect((await db.attempt(alice, 'INSERT INTO app.robots (workspace_id, name, budget_minor) VALUES ($1, \'half\', 5)', [A])).code).toBe('23514')
    })
  })

  describe('E12: every table is covered', () => {
    it('has row-level security enabled and forced on every table', async () => {
      const tables = (await db.owner.query(
        `SELECT n.nspname || '.' || c.relname AS name, c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced
           FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE c.relkind IN ('r', 'p') AND n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg_toast%'`,
      )).rows
      expect(tables.map((t) => t.name).sort()).toEqual([
        'app.bom_items', 'app.deletion_queue', 'app.images', 'app.migrations', 'app.profiles', 'app.rate_limits', 'app.robots', 'app.storage_deletions', 'app.workspace_members', 'app.workspace_settings', 'app.workspaces',
      ])
      for (const table of tables) expect({ name: table.name, enabled: table.enabled, forced: table.forced }).toEqual({ name: table.name, enabled: true, forced: true })
    })

    it('gives the API role no more than the table privileges it needs', async () => {
      const grants = (await db.owner.query(
        `SELECT table_name, privilege_type FROM information_schema.role_table_grants WHERE grantee = 'app_api' AND table_schema = 'app' ORDER BY 1, 2`,
      )).rows.map((r) => `${r.table_name}:${r.privilege_type}`)
      expect(grants).toEqual([
        'bom_items:DELETE', 'bom_items:SELECT', 'images:DELETE', 'images:SELECT', 'profiles:SELECT', 'robots:DELETE', 'robots:SELECT', 'workspace_members:SELECT', 'workspace_settings:SELECT', 'workspaces:SELECT',
      ])
      const anyone = (await db.owner.query(`SELECT count(*)::int AS n FROM information_schema.role_table_grants WHERE grantee = 'PUBLIC' AND table_schema = 'app'`)).rows[0].n
      expect(anyone).toBe(0)
    })

    it('allows the API role to write only the named columns', async () => {
      const columns = (await db.owner.query(
        `SELECT table_name || '.' || column_name || ':' || privilege_type AS g FROM information_schema.column_privileges
          WHERE grantee = 'app_api' AND table_schema = 'app' AND privilege_type IN ('INSERT', 'UPDATE') ORDER BY 1`,
      )).rows.map((r) => r.g as string)
      const writable = (table: string, privilege: string) => columns.filter((c) => c.startsWith(`${table}.`) && c.endsWith(`:${privilege}`)).map((c) => c.split('.')[1]!.split(':')[0])
      expect(writable('robots', 'INSERT')).toEqual(expect.arrayContaining(['workspace_id', 'id', 'name']))
      for (const server of ['version', 'seq', 'updated_by', 'created_at', 'updated_at', 'purged_at']) {
        expect(writable('robots', 'INSERT'), server).not.toContain(server)
        expect(writable('robots', 'UPDATE'), server).not.toContain(server)
      }
      expect(writable('robots', 'UPDATE')).not.toContain('workspace_id')
      expect(writable('workspaces', 'UPDATE')).toEqual(['name'])
      expect(writable('profiles', 'UPDATE').sort()).toEqual(['display_name', 'preferences'])
      expect(writable('workspace_members', 'INSERT')).toEqual([])
      expect(writable('workspace_settings', 'UPDATE').sort()).toEqual(['currency', 'manual_rates', 'weight_classes'])
    })

    it('exposes only the intended functions', async () => {
      const open = (await db.owner.query(
        `SELECT p.proname FROM pg_proc p WHERE p.pronamespace = 'app'::regnamespace
            AND (p.proacl IS NULL OR EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0))`,
      )).rows
      expect(open, 'functions callable by everyone').toEqual([])
      const callable = (await db.owner.query(
        `SELECT p.proname FROM pg_proc p WHERE p.pronamespace = 'app'::regnamespace AND has_function_privilege('app_api', p.oid, 'EXECUTE') ORDER BY 1`,
      )).rows.map((r) => r.proname)
      expect(callable).toEqual([
        'ensure_profile', 'has_role', 'hit', 'is_active', 'pending_removals', 'queue_stray_object', 'removal_done', 'request_deletion', 'sweep_images', 'uid',
      ])
    })

    it('sets a search path on every SECURITY DEFINER function', async () => {
      const unsafe = (await db.owner.query(
        `SELECT proname FROM pg_proc WHERE pronamespace = 'app'::regnamespace AND prosecdef AND NOT coalesce(proconfig::text LIKE '%search_path=%', false)`,
      )).rows
      expect(unsafe).toEqual([])
    })

    it('connects as a role that owns nothing, cannot bypass policies and cannot create anything', async () => {
      const role = (await db.owner.query(
        `SELECT rolsuper, rolbypassrls, rolcreatedb, rolcreaterole, rolreplication FROM pg_roles WHERE rolname = 'app_api'`,
      )).rows[0]
      expect(role).toEqual({ rolsuper: false, rolbypassrls: false, rolcreatedb: false, rolcreaterole: false, rolreplication: false })
      const owned = (await db.owner.query(`SELECT count(*)::int AS n FROM pg_class c JOIN pg_roles r ON r.oid = c.relowner WHERE r.rolname = 'app_api'`)).rows[0].n
      expect(owned).toBe(0)
      expect((await db.attempt(null, 'CREATE TABLE public.sneaky (x int)')).code).toBe('42501')
      expect((await db.attempt(null, 'CREATE TABLE app.sneaky (x int)')).code).toBe('42501')
      expect((await db.attempt(null, 'CREATE FUNCTION app.uid2() RETURNS int LANGUAGE sql AS \'SELECT 1\'')).code).toBe('42501')
      expect((await db.attempt(null, 'SELECT * FROM app.migrations')).code).toBe('42501')
    })
  })
})
