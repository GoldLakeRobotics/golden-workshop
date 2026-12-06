// Deploys the function with its secrets: node deploy.mjs
import { spawnSync } from 'node:child_process'
import { readEnv } from './env.mjs'
const env = readEnv('.env.function')
const args = ['functions', 'deploy', 'api', '--project-id', process.env.NEON_PROJECT_ID, '--branch', 'main', '--src', 'functions/api', '--wait']
for (const [k, v] of Object.entries(env)) args.push('--env', `${k}=${v}`)
args.push('--env', `POC_OPEN=${process.env.POC_OPEN === 'true'}`)
const cli = `${process.env.APPDATA}/npm/node_modules/neon/`
const { createRequire } = await import('node:module')
const pkg = createRequire(import.meta.url)(`${cli}package.json`)
const bin = cli + (typeof pkg.bin === 'string' ? pkg.bin : pkg.bin.neon)
const r = spawnSync(process.execPath, [bin, ...args], { encoding: 'utf8' })
let out = (r.stdout ?? '') + (r.stderr ?? '')
for (const v of Object.values(env)) if (v.length > 20) out = out.split(v).join('***')
console.log(out)
process.exit(r.status ?? 1)
