// Lets the restricted `app_api` role log in, with a new random password, and writes the function's connection string
// to .env.function (git-ignored). Run again to rotate the password; deploy the function afterwards.
//   node --env-file=.env db/api-login.ts https://workshop.example.com,https://other.example.com
// Set FUNCTION_ENV_FILE to write another file (production uses .env.function.production, so the two never mix).
// DATABASE_URL_UNPOOLED is the owner's direct connection and DATABASE_URL the pooled one (`neon env pull` writes both).
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import pg from 'pg'

const origins = process.argv[2]
const direct = process.env.DATABASE_URL_UNPOOLED
const pooled = process.env.DATABASE_URL
if (!origins || !direct || !pooled) throw new Error('Usage: node --env-file=.env db/api-login.ts <allowed origins, comma separated>')
for (const origin of origins.split(',')) {
  const url = new URL(origin)
  if (url.protocol !== 'https:' || url.origin !== origin) throw new Error(`"${origin}" must look like https://workshop.example.com`)
}

const password = randomBytes(32).toString('base64url')
const owner = new pg.Client({ connectionString: direct })
await owner.connect()
try {
  // The password has only letters, digits, - and _, so it can sit inside the quotes safely.
  await owner.query(`ALTER ROLE app_api LOGIN PASSWORD '${password}'`)
} finally {
  await owner.end()
}

const url = new URL(pooled)
url.username = 'app_api'
url.password = password
const file = process.env.FUNCTION_ENV_FILE ?? '.env.function'
const kept = existsSync(file) ? readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l && !/^(APP_DATABASE_URL|APP_ORIGINS)=/.test(l)) : []
writeFileSync(file, [...kept, `APP_DATABASE_URL=${url.toString()}`, `APP_ORIGINS=${origins}`].join('\n') + '\n')
console.log('app_api can log in. Connection string and allowed origins written to ' + file + '.')
