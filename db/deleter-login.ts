// Lets the role `app_deleter` log in with a new random password and writes the job's connection string to .env.deleter
// (git-ignored). Load it into the protected GitHub environment without ever printing it:
//   node --env-file=.env db/deleter-login.ts
//   gh secret set DELETION_DATABASE_URL --env account-deletion < .env.deleter-value
import { randomBytes } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import pg from 'pg'

const direct = process.env.DATABASE_URL_UNPOOLED
if (!direct) throw new Error('Set DATABASE_URL_UNPOOLED (the owner connection) first.')
const password = randomBytes(32).toString('base64url')
const owner = new pg.Client({ connectionString: direct.replace('sslmode=require', 'sslmode=verify-full') })
await owner.connect()
try {
  // The password has only letters, digits, - and _, so it can sit inside the quotes safely.
  await owner.query(`ALTER ROLE app_deleter LOGIN PASSWORD '${password}'`)
} finally {
  await owner.end()
}
const url = new URL(direct)
url.username = 'app_deleter'
url.password = password
writeFileSync('.env.deleter-value', url.toString())
console.log('app_deleter can log in. The connection string is in .env.deleter-value (git-ignored); load it into the GitHub environment and delete the file.')
