// Writes dist/_headers for Cloudflare Pages: node scripts/headers.mjs <api origin>
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

/** Headers for static hosting. `api` is the one extra origin the app may talk to. */
export function buildHeaders(api) {
  const url = new URL(api)
  if (url.protocol !== 'https:' || url.origin !== api) throw new Error('The API origin must look like https://api.example.com')
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'", // React sets some inline style attributes
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src 'self' ${api}`,
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ')
  return `/*
  Content-Security-Policy: ${csp}
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  X-Frame-Options: DENY
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()
  Cross-Origin-Opener-Policy: same-origin
  Strict-Transport-Security: max-age=86400

/sw.js
  Cache-Control: no-cache

# no-transform stops Cloudflare injecting its analytics script, which our policy forbids and we do not want.
/
  Cache-Control: no-cache, no-transform

/index.html
  Cache-Control: no-cache, no-transform

/assets/*
  Cache-Control: public, max-age=31536000, immutable
`
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const api = process.argv[2]
  if (!api) throw new Error('Usage: node scripts/headers.mjs https://api.example.com')
  writeFileSync('dist/_headers', buildHeaders(api))
  console.log('Wrote dist/_headers')
}
