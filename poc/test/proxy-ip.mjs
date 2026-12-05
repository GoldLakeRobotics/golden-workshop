// What address does managed auth record, and how are limits shared, when requests go through the function?
import pg from 'pg'
import { readEnv } from '../env.mjs'
const api = process.argv[2]
const db = new pg.Client({ connectionString: readEnv('.env').DATABASE_URL }); await db.connect()
const headers = { 'Content-Type': 'application/json', Origin: new URL(api).origin }
const email = `poc-ip-${Date.now()}@example.com`
const r = await fetch(`${api}/managed/sign-up/email`, { method: 'POST', headers, body: JSON.stringify({ email, password: 'Test-only-password-1', name: 'ip' }) })
const mine = (await (await fetch('https://checkip.amazonaws.com')).text()).trim()
const rec = await db.query('SELECT s."ipAddress" AS ip FROM neon_auth.session s JOIN neon_auth."user" u ON u.id = s."userId" WHERE u.email = $1', [email])
console.log('sign-up', r.status, '| recorded address is the caller:', rec.rows[0]?.ip === mine)
await db.end()
