// Fails when the built site holds something that looks like a secret (specification section 26, E12).
//   node scripts/scan.ts [folder ...]     (default: dist)
// It matches the shapes of real secrets, so ordinary text does not trip it. It reports file names and kinds, never the text.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const PATTERNS: Record<string, RegExp> = {
  'database connection string with a password': /postgres(?:ql)?:\/\/[^\s:@/'"]+:[^\s@'"]+@/i,
  'Neon API key': /\bnapi_[a-z0-9]{20,}/i,
  'Neon database password': /\bnpg_[A-Za-z0-9]{10,}/,
  'AWS access key': /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
  'private key': /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/,
  'GitHub token': /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}|\bgithub_pat_[A-Za-z0-9_]{30,}/,
  'Cloudflare token': /\bcf(?:ut|at)_[A-Za-z0-9]{20,}/,
  'server-only setting name': /\b(?:APP_DATABASE_URL|DATABASE_URL_UNPOOLED|AWS_SECRET_ACCESS_KEY|NEON_API_KEY|CLOUDFLARE_API_TOKEN)\b/,
}

/** The kinds of secret found in the text, each once. */
export function findSecrets(text: string): string[] {
  return Object.entries(PATTERNS).filter(([, pattern]) => pattern.test(text)).map(([kind]) => kind)
}

function* files(folder: string): Generator<string> {
  for (const name of readdirSync(folder)) {
    const path = join(folder, name)
    if (statSync(path).isDirectory()) yield* files(path)
    else yield path
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const folders = process.argv.length > 2 ? process.argv.slice(2) : ['dist']
  let checked = 0
  const found: string[] = []
  for (const folder of folders) {
    if (!existsSync(folder)) throw new Error(`${folder} does not exist. Build first.`)
    for (const path of files(folder)) {
      checked++
      for (const kind of findSecrets(readFileSync(path, 'latin1'))) found.push(`${path}: ${kind}`)
    }
  }
  if (found.length) {
    console.error(`Possible secrets in the built output:\n${found.join('\n')}`)
    process.exit(1)
  }
  console.log(`No secrets found in ${checked} files.`)
}
