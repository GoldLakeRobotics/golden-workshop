import { API_ORIGIN } from './config'
import { offlineError, toAccountError } from './errors'

interface Options {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  body?: unknown
  /** A picture sent as it is, instead of a JSON body. */
  webp?: ArrayBuffer
  /** The answer is a file, not JSON. */
  binary?: boolean
  token?: string
}

/** One call to the account service. The session cookie goes along; failures come back as worded AccountErrors. */
export async function request<T = unknown>(path: string, { method = 'GET', body, webp, binary, token }: Options = {}): Promise<T> {
  let response: Response
  try {
    response = await fetch(API_ORIGIN + path, {
      method,
      credentials: 'include',
      headers: {
        ...(webp ? { 'content-type': 'image/webp' } : body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: webp ?? (body === undefined ? undefined : JSON.stringify(body)),
    })
  } catch {
    throw offlineError()
  }
  const data: unknown = binary && response.ok ? await response.arrayBuffer().catch(() => null) : await response.json().catch(() => null)
  if (binary && response.ok && data === null) throw offlineError()
  if (!response.ok) throw toAccountError(response.status, data)
  return data as T
}

// The short-lived token for data calls is kept in memory only: never in storage, a backup or a log.
let cached: { token: string; expires: number } | null = null

export function forgetToken() {
  cached = null
}

/** A token for data calls, fetched with the session cookie and reused until a minute before it expires. */
export async function getToken(): Promise<string> {
  if (cached && cached.expires > Date.now() + 60_000) return cached.token
  const { token } = await request<{ token: string }>('/managed/token')
  const expires = Number(JSON.parse(atob(token.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/'))).exp) * 1000
  cached = { token, expires }
  return token
}

export async function authed<T>(path: string, options: Omit<Options, 'token'> = {}): Promise<T> {
  return request<T>(path, { ...options, token: await getToken() })
}
