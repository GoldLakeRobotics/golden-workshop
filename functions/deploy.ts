// Deploys the function `api` to the Neon branch named by NEON_PROJECT_ID and --branch (default: main), with its two
// secrets from .env.function (written by db/api-login.ts). Secret values are hidden from the output.
//   node functions/deploy.ts [branch]      (FUNCTION_ENV_FILE picks another env file, e.g. .env.function.production)
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const envFile = process.env.FUNCTION_ENV_FILE ?? '.env.function'
const project = process.env.NEON_PROJECT_ID
if (!project) throw new Error('Set NEON_PROJECT_ID to the project to deploy to.')
const env = Object.fromEntries(
  readFileSync(envFile, 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
) as Record<string, string>
for (const key of ['APP_DATABASE_URL', 'APP_ORIGINS']) if (!env[key]) throw new Error(`${envFile} has no ${key}; run db/api-login.ts first.`)

const args = ['functions', 'deploy', 'api', '--project-id', project, '--branch', process.argv[2] ?? 'main', '--src', 'functions/api/index.ts', '--wait']
for (const key of ['APP_DATABASE_URL', 'APP_ORIGINS']) args.push('--env', `${key}=${env[key]}`)
// Neon keeps a setting that a later deploy leaves out, so registration is always stated: closed unless the file says true.
args.push('--env', `REGISTRATION_OPEN=${env.REGISTRATION_OPEN === 'true'}`)

// The CLI is a .cmd file on Windows, which cannot be started safely with arguments that hold secrets, so run its script with node.
const root = spawnSync('npm', ['root', '-g'], { encoding: 'utf8', shell: process.platform === 'win32' }).stdout.trim()
const cli = `${root}/neon/`
const pkg = createRequire(import.meta.url)(`${cli}package.json`) as { bin: string | Record<string, string> }
const result = spawnSync(process.execPath, [cli + (typeof pkg.bin === 'string' ? pkg.bin : pkg.bin.neon), ...args], { encoding: 'utf8' })
let out = (result.stdout ?? '') + (result.stderr ?? '')
for (const value of Object.values(env)) if (value.length > 12) out = out.split(value).join('***')
console.log(out)
process.exit(result.status ?? 1)
