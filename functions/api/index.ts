// Entry point of the Neon Function `api`. All behaviour is in app.ts; this only reads the environment.
import { createRemoteJWKSet, jwtVerify } from 'jose'
import pg from 'pg'
import { createApp } from './app.ts'

function need(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`Missing environment variable ${name}`)
  return value
}

// Neon adds the sign-in addresses to the function's environment. The two secrets below are set at deploy time.
const jwks = createRemoteJWKSet(new URL(need('NEON_AUTH_JWKS_URL')))
const issuer = new URL(need('NEON_AUTH_BASE_URL')).origin

// Verify the database's certificate fully, which is what Neon's `sslmode=require` means to pg today.
const databaseUrl = need('APP_DATABASE_URL').replace('sslmode=require', 'sslmode=verify-full')

export default createApp({
  db: new pg.Pool({ connectionString: databaseUrl, max: 4 }),
  authBaseUrl: need('NEON_AUTH_BASE_URL'),
  // Closed unless the owner deliberately deploys with REGISTRATION_OPEN=true (beta).
  registrationOpen: process.env.REGISTRATION_OPEN === 'true',
  origins: need('APP_ORIGINS').split(',').map((o) => o.trim()).filter(Boolean),
  async verify(token) {
    const { payload } = await jwtVerify(token, jwks, { issuer })
    if (typeof payload.sub !== 'string' || payload.sub.length < 1 || payload.sub.length > 200) throw new Error('No user in token')
    return payload.sub
  },
})
