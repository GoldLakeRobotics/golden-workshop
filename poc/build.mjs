// Writes the test page into the function, and a static copy for hosting elsewhere: node build.mjs <function-url>
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { readEnv } from './env.mjs'
const page = readFileSync('web/index.html', 'utf8')
writeFileSync('functions/api/page.js', `export default ${JSON.stringify(page)}\n`)
const api = process.argv[2]
if (api) {
  mkdirSync('web/dist', { recursive: true })
  writeFileSync('web/dist/index.html', page.replace('__CONFIG__', JSON.stringify({ api, auth: readEnv('.env').NEON_AUTH_BASE_URL })))
}
