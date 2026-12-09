// The owner's account tools, run from their own computer with the owner connection (never from the API function).
//   node --env-file=.env db/admin.ts pending            who is waiting for approval
//   node --env-file=.env db/admin.ts list               everyone, with status
//   node --env-file=.env db/admin.ts approve <email>    approve (or restore a blocked account); creates their workshop
//   node --env-file=.env db/admin.ts block <email>      block an account without deleting anything
import pg from 'pg'

const [command, email] = process.argv.slice(2)
const url = process.env.DATABASE_URL_UNPOOLED
if (!url || !['pending', 'list', 'approve', 'block'].includes(command ?? '') || (command === 'approve' || command === 'block') && !email) {
  throw new Error('Usage: node --env-file=.env db/admin.ts pending | list | approve <email> | block <email>')
}
const db = new pg.Client({ connectionString: url.replace('sslmode=require', 'sslmode=verify-full') })
await db.connect()
try {
  if (command === 'pending' || command === 'list') {
    const { rows } = await db.query(
      `SELECT u.email, p.status, p.created_at::date AS since FROM app.profiles p LEFT JOIN neon_auth."user" u ON u.id::text = p.user_id
        WHERE $1 OR p.status = 'pending' ORDER BY p.created_at`, [command === 'list'])
    console.table(rows)
  } else {
    const found = await db.query<{ id: string }>('SELECT id FROM neon_auth."user" WHERE lower(email) = lower($1)', [email])
    if (found.rowCount !== 1) throw new Error(`No sign-in with the email ${email}.`)
    await db.query(command === 'approve' ? 'SELECT app.approve_user($1)' : 'SELECT app.block_user($1)', [found.rows[0]!.id])
    console.log(`${email}: ${command === 'approve' ? 'approved' : 'blocked'}.`)
  }
} finally {
  await db.end()
}
