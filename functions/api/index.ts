// Entry point of the Neon Function `api`. All behaviour is in app.ts; this only reads the environment.
import { createRemoteJWKSet, jwtVerify } from 'jose'
import pg from 'pg'
import { createApp } from './app.ts'
import { s3Storage } from './storage.ts'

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
  // Neon adds these to the function's environment once the branch has Object Storage.
  storage: s3Storage({
    endpoint: need('AWS_ENDPOINT_URL_S3'), region: need('AWS_REGION'), accessKeyId: need('AWS_ACCESS_KEY_ID'), secretAccessKey: need('AWS_SECRET_ACCESS_KEY'),
  }),
  // Closed unless the owner deliberately deploys with REGISTRATION_OPEN=true (beta).
  registrationOpen: process.env.REGISTRATION_OPEN === 'true',
  origins: need('APP_ORIGINS').split(',').map((o) => o.trim()).filter(Boolean),
  async verify(token) {
    const { payload } = await jwtVerify(token, jwks, { issuer })
    if (typeof payload.sub !== 'string' || payload.sub.length < 1 || payload.sub.length > 200) throw new Error('No user in token')
    return payload.sub
  },
})
