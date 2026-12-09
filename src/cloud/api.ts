import { API_ORIGIN } from './config'
import { offlineError, toAccountError } from './errors'

interface Options {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'
  body?: unknown
  token?: string
}

/** One call to the account service. The session cookie goes along; failures come back as worded AccountErrors. */
export async function request<T = unknown>(path: string, { method = 'GET', body, token }: Options = {}): Promise<T> {
  let response: Response
  try {
    response = await fetch(API_ORIGIN + path, {
      method,
      credentials: 'include',
      headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw offlineError()
  }
  const data: unknown = await response.json().catch(() => null)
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
