// Creates the database roles and tables and writes the function's secrets to .env.function (git-ignored).
import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import pg from 'pg'
import { betterAuth } from 'better-auth'
import { getMigrations } from 'better-auth/db/migration'
import { readEnv } from './env.mjs'

const env = readEnv('.env')
const secrets = readEnv('.env.function')
const password = () => randomBytes(32).toString('base64url')
const urlFor = (role, pass) => {
  const url = new URL(env.DATABASE_URL)
  url.username = role
  url.password = pass
  return url.toString()
}
const owner = new pg.Client({ connectionString: env.DATABASE_URL_UNPOOLED })
await owner.connect()
const urls = {}
for (const role of ['app_api', 'selfauth_rw']) {
  const pass = password()
  const exists = (await owner.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role])).rowCount
  // Roles made with SQL do not join neon_superuser, so row-level security applies to them.
  await owner.query(`${exists ? 'ALTER' : 'CREATE'} ROLE ${role} LOGIN PASSWORD '${pass}'`)
  urls[role] = urlFor(role, pass)
}
await owner.query('CREATE SCHEMA IF NOT EXISTS selfauth')
await owner.query('GRANT USAGE, CREATE ON SCHEMA selfauth TO selfauth_rw')
await owner.query('ALTER ROLE selfauth_rw SET search_path = selfauth')
await owner.query(readFileSync('db/schema.sql', 'utf8'))
await owner.end()

const pool = new pg.Pool({ connectionString: urls.selfauth_rw.replace('-pooler', '') })
const { runMigrations } = await getMigrations(betterAuth({ database: pool, rateLimit: { enabled: true, storage: 'database' } }).options)
await runMigrations()
await pool.end()

const origins = ['http://localhost:5199', ...(process.argv.slice(2))]
writeFileSync('.env.function', Object.entries({
  APP_DATABASE_URL: urls.app_api,
  SELF_AUTH_DATABASE_URL: urls.selfauth_rw,
  SELF_AUTH_SECRET: secrets.SELF_AUTH_SECRET ?? password(),
  APP_ORIGINS: origins.join(','),
}).map(([k, v]) => `${k}=${v}`).join('\n') + '\n')
console.log('Database ready. Secrets written to .env.function')
