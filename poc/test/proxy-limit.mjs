// If managed auth limits by the function's address, one person's bad guesses can lock out everyone using the proxy.
import { readEnv } from '../env.mjs'
const api = process.argv[2]
const attempt = async (url, origin, extra = {}) => (await fetch(url + '/sign-in/email', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, ...extra }, body: JSON.stringify({ email: 'nobody@example.com', password: 'wrong-password-123' }) })).status
const run = async (label, url, origin, extra) => { const codes = []; for (let i = 0; i < 14; i++) codes.push(await attempt(url, origin, extra?.(i))); console.log(label, codes.join(',')) }
await run('through proxy        ', `${api}/managed`, api)
await run('direct, right after  ', readEnv('.env').NEON_AUTH_BASE_URL, 'http://localhost:5199')
await run('proxy, forged address', `${api}/managed`, api, (i) => ({ 'X-Forwarded-For': `10.9.8.${i}` }))
