// Applies the SQL files in db/migrations once each, in order, with the owner connection.
//   node db/migrate.ts          (DATABASE_URL_UNPOOLED or DATABASE_URL names the database)
// Migrations never run from the API function, and the API role has no right to this schema's bookkeeping.
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import pg from 'pg'

const folder = fileURLToPath(new URL('./migrations/', import.meta.url))

/** Applies every migration not yet recorded and returns the names it applied. Each runs in its own transaction. */
export async function migrate(client: pg.Client): Promise<string[]> {
  await client.query('SELECT pg_advisory_lock(7_201_501)') // two runs at once must not both apply the same file
  try {
    await client.query('CREATE SCHEMA IF NOT EXISTS app')
    await client.query('CREATE TABLE IF NOT EXISTS app.migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())')
    // Nothing but the owner may touch the record of what ran.
    await client.query('REVOKE ALL ON app.migrations FROM PUBLIC')
    await client.query('ALTER TABLE app.migrations ENABLE ROW LEVEL SECURITY')
    await client.query('ALTER TABLE app.migrations FORCE ROW LEVEL SECURITY')
    const done = new Set((await client.query<{ name: string }>('SELECT name FROM app.migrations')).rows.map((r) => r.name))
    const applied: string[] = []
    for (const file of readdirSync(folder).filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f)).sort()) {
      if (done.has(file)) continue
      await client.query('BEGIN')
      try {
        await client.query(readFileSync(folder + file, 'utf8'))
        await client.query('INSERT INTO app.migrations (name) VALUES ($1)', [file])
        await client.query('COMMIT')
      } catch (error) {
        await client.query('ROLLBACK')
        throw new Error(`Migration ${file} failed and was rolled back: ${(error as Error).message}`, { cause: error })
      }
      applied.push(file)
    }
    return applied
  } finally {
    await client.query('SELECT pg_advisory_unlock(7_201_501)')
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL
  if (!url) throw new Error('Set DATABASE_URL_UNPOOLED (the direct owner connection) first.')
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  try {
    const applied = await migrate(client)
    console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Database is up to date.')
  } finally {
    await client.end()
  }
}
