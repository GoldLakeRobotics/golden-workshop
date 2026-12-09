import { useSyncExternalStore } from 'react'
import { cacheProfile, readCachedProfile, readIdentity, removeAccountData, writeIdentity, type Identity } from './accountDb'
import { authed, forgetToken, request } from './api'
import { cloudEnabled } from './config'
import { AccountError } from './errors'

export type AccountStatus = 'pending' | 'active' | 'blocked' | 'deleted'

export type AccountState =
  /** This copy of the app has no accounts. */
  | { kind: 'off' }
  | { kind: 'checking'; identity: Identity | null }
  | { kind: 'signed-out'; notice?: string }
  /** `online: false` shows what was last known, because the service cannot be reached. */
  | { kind: 'signed-in'; identity: Identity; status: AccountStatus; displayName: string | null; online: boolean; checkedAt: string | null }
  /** Someone was signed in here, and the service says the session is over (expired, or ended on another device). */
  | { kind: 'session-ended'; identity: Identity }

const firstIdentity = cloudEnabled ? readIdentity() : null
let state: AccountState = !cloudEnabled ? { kind: 'off' } : firstIdentity ? { kind: 'checking', identity: firstIdentity } : { kind: 'signed-out' }
const listeners = new Set<() => void>()
const set = (next: AccountState) => {
  state = next
  listeners.forEach((listener) => listener())
}
export const getAccountState = () => state
export const subscribeAccount = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
export const useAccount = () => useSyncExternalStore(subscribeAccount, getAccountState)

interface SessionUser {
  id: string
  email: string
  name?: string
}
interface Me {
  userId: string
  status: AccountStatus | null
  displayName: string | null
}

let refreshing: Promise<void> | null = null

/** Asks the service who is signed in and in what state their account is, and updates what the app shows. */
export function refreshAccount(): Promise<void> {
  if (!cloudEnabled) return Promise.resolve()
  refreshing ??= check().finally(() => (refreshing = null))
  return refreshing
}

async function check(): Promise<void> {
  const known = readIdentity()
  try {
    const session = await request<{ user?: SessionUser } | null>('/managed/get-session')
    if (!session?.user) {
      forgetToken()
      set(known ? { kind: 'session-ended', identity: known } : { kind: 'signed-out' })
      return
    }
    const identity: Identity = { id: session.user.id, email: session.user.email, name: session.user.name ?? '' }
    // Another person signing in on this device never sees, or leaves behind, the first person's data.
    if (known && known.id !== identity.id) await removeAccountData(identity.id)
    writeIdentity(identity)
    let me = await authed<Me>('/v1/me')
    if (me.status === null) me = await authed<Me>('/v1/me', { method: 'POST' })
    const status = me.status ?? 'pending'
    await cacheProfile(identity.id, status, me.displayName).catch(() => undefined)
    set({ kind: 'signed-in', identity, status, displayName: me.displayName, online: true, checkedAt: new Date().toISOString() })
  } catch (error) {
    if (error instanceof AccountError && (error.code === 'SESSION_ENDED' || error.code === 'UNAUTHORIZED')) {
      forgetToken()
      set(known ? { kind: 'session-ended', identity: known } : { kind: 'signed-out' })
    } else if (known) {
      // The service cannot be reached: show what this device last knew, and keep working.
      const cached = await readCachedProfile(known.id).catch(() => undefined)
      set({ kind: 'signed-in', identity: known, status: (cached?.status as AccountStatus | null) ?? 'pending', displayName: cached?.displayName ?? null, online: false, checkedAt: cached?.checkedAt ?? null })
    } else {
      set({ kind: 'signed-out' })
    }
  }
}

/** Checks for an existing sign-in when the app opens, but only on a device where someone has signed in before. */
let started = false
export function startAccount() {
  if (!cloudEnabled || started) return
  started = true
  if (readIdentity()) void refreshAccount()
  const again = () => {
    if (state.kind === 'signed-in' || state.kind === 'session-ended') void refreshAccount()
  }
  window.addEventListener('online', again)
  window.addEventListener('offline', () => state.kind === 'signed-in' && set({ ...state, online: false }))
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && again())
}

// ---- Actions. Each one throws an AccountError whose message is ready to show.

/** Returns true when the person is now signed in, false when they must enter the code we emailed. */
export async function signUp(email: string, password: string, name: string): Promise<boolean> {
  await request('/managed/sign-up/email', { method: 'POST', body: { email, password, name } })
  await refreshAccount()
  return getAccountState().kind === 'signed-in'
}

/** Lets the cloud workspace refuse a sign-in as someone else while input is unsaved. It throws to refuse. */
let signInGuard: ((email: string) => void) | null = null
export const setSignInGuard = (guard: (email: string) => void) => void (signInGuard = guard)

export async function signIn(email: string, password: string): Promise<void> {
  signInGuard?.(email.trim())
  await request('/managed/sign-in/email', { method: 'POST', body: { email, password } })
  await refreshAccount()
}

/** Returns true when the code also signed the person in. */
export async function verifyEmail(email: string, code: string): Promise<boolean> {
  await request('/managed/email-otp/verify-email', { method: 'POST', body: { email, otp: code } })
  await refreshAccount()
  return getAccountState().kind === 'signed-in'
}

export const resendCode = (email: string) =>
  request('/managed/email-otp/send-verification-otp', { method: 'POST', body: { email, type: 'email-verification' } }).then(() => undefined)

export const requestPasswordReset = (email: string) =>
  request('/managed/request-password-reset', { method: 'POST', body: { email, redirectTo: `${location.origin}/` } }).then(() => undefined)

export const resetPassword = (token: string, newPassword: string) =>
  request('/managed/reset-password', { method: 'POST', body: { token, newPassword } }).then(() => undefined)

/** Signs out here. The person's cached account data on this device goes with it; the device's own workspace stays. */
export async function signOut(notice?: string): Promise<void> {
  await request('/managed/sign-out', { method: 'POST', body: {} }).catch(() => undefined)
  forgetToken()
  await removeAccountData()
  set({ kind: 'signed-out', notice })
}

/** Used when the person has seen that the session ended and chooses to leave this device's account data behind. */
export const dismissEndedSession = () => signOut()

export async function saveDisplayName(displayName: string | null): Promise<void> {
  const me = await authed<Me>('/v1/me', { method: 'PATCH', body: { displayName } })
  if (state.kind === 'signed-in') {
    set({ ...state, displayName: me.displayName })
    await cacheProfile(state.identity.id, state.status, me.displayName).catch(() => undefined)
  }
}

export async function deleteAccount(password: string): Promise<void> {
  await authed('/v1/account', { method: 'DELETE', body: { password } })
  await signOut('Your account and its data are being deleted. This normally finishes within a day. Nothing on this device was changed.')
}

// ---- The password reset link opens the app with a token in the address, which is moved out of sight at once.

let reset: { token?: string; problem?: boolean } | null = null
export function captureResetLink() {
  if (!cloudEnabled) return
  const params = new URLSearchParams(location.search)
  const token = params.get('token')
  if (!token && !params.get('error')) return
  reset = token ? { token } : { problem: true }
  history.replaceState(null, '', `${location.pathname}#/account/reset`)
}
export const takeResetLink = () => reset
export const clearResetLink = () => void (reset = null)
