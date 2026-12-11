// Gives each test file its own throwaway database, built by the real migrations, and the same restricted login the API uses.
// TEST_DATABASE_URL must be an owner connection that may create databases (a service Postgres in CI, a Neon branch locally).
// Nothing here ever changes an existing database: it creates one with a random name and drops it afterwards.
import { createHash, randomBytes } from 'node:crypto'
import pg from 'pg'
import { migrate } from '../../db/migrate.ts'

const adminUrl = process.env.TEST_DATABASE_URL
if (!adminUrl && process.env.CI) throw new Error('TEST_DATABASE_URL is not set, so the database tests would silently not run.')
/** False only on a machine with no test database; the database tests are then skipped and say so. */
export const hasDatabase = Boolean(adminUrl)

const withDatabase = (url: string, database: string) => {
  const next = new URL(url)
  next.pathname = `/${database}`
  if (next.searchParams.get('sslmode') === 'require') next.searchParams.set('sslmode', 'verify-full') // what `require` means to pg today, stated outright
  return next.toString()
}

export interface TestDatabase {
  /** The owner: bypasses row-level security, as migrations and administration do. */
  owner: pg.Client
  /** Pool connected as the restricted `app_api` role, exactly as the function connects. */
  api: pg.Pool
  /** Pool connected as the scheduled deletion job's role, which can only call the queue functions. */
  deleter: pg.Pool
  /** Runs `work` in a transaction as the verified user (or anonymous for null), as the API function does. */
  asUser<T>(user: string | null, work: (query: Query) => Promise<T>): Promise<T>
  /** Like asUser but returns the Postgres error code instead of throwing, with the change rolled back on error. */
  attempt(user: string | null, sql: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount: number; code?: string; message?: string }>
  close(): Promise<void>
}
export type Query = (sql: string, values?: unknown[]) => Promise<pg.QueryResult>

export async function createTestDatabase(): Promise<TestDatabase> {
  const admin = new pg.Client({ connectionString: adminUrl })
  await admin.connect()
  const name = `gw_test_${randomBytes(6).toString('hex')}`
  // The role is shared by every database in the cluster, so it is set up once, under a lock, with a password that is the
  // same for every test file in a run. Letters and digits only, so it can sit inside quotes.
  const password = createHash('sha256').update(`${adminUrl}|golden-workshop-test`).digest('hex').slice(0, 40)
  // Migrations also change the shared roles (ALTER ROLE, GRANT), and two at once fail with "tuple concurrently updated",
  // so the lock is held until this file's database is migrated.
  await admin.query('SELECT pg_advisory_lock(7_201_502)')
  const ownerUrl = withDatabase(adminUrl!, name)
  const owner = new pg.Client({ connectionString: ownerUrl })
  try {
    for (const role of ['app_api', 'app_deleter']) {
      await admin.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}') THEN CREATE ROLE ${role} NOLOGIN; END IF; END $$`)
      await admin.query(`ALTER ROLE ${role} LOGIN PASSWORD '${password}'`)
    }
    await admin.query(`CREATE DATABASE ${name}`)
    await owner.connect()
    await migrate(owner)
  } finally {
    await admin.query('SELECT pg_advisory_unlock(7_201_502)')
  }

  const apiUrl = new URL(ownerUrl)
  apiUrl.username = 'app_api'
  apiUrl.password = password
  const api = new pg.Pool({ connectionString: apiUrl.toString(), max: 4 })
  apiUrl.username = 'app_deleter'
  const deleter = new pg.Pool({ connectionString: apiUrl.toString(), max: 2 })

  async function asUser<T>(user: string | null, work: (query: Query) => Promise<T>): Promise<T> {
    const client = await api.connect()
    try {
      await client.query('BEGIN')
      if (user !== null) await client.query("SELECT set_config('app.user_id', $1, true)", [user])
      const result = await work((sql, values) => client.query(sql, values))
      await client.query('COMMIT')
      return result
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw error
    } finally {
      client.release()
    }
  }

  return {
    owner,
    api,
    deleter,
    asUser,
    async attempt(user, sql, values) {
      try {
        const result = await asUser(user, (q) => q(sql, values))
        return { rows: result.rows, rowCount: result.rowCount ?? 0 }
      } catch (error) {
        const { code, message } = error as { code?: string; message?: string }
        return { rows: [], rowCount: 0, code, message }
      }
    },
    async close() {
      await api.end()
      await deleter.end()
      await owner.end()
      await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`)
      await admin.end()
    },
  }
}
