/** An error from the account service, already worded for the person using the app. */
export class AccountError extends Error {
  code: string
  /** What the service sent with the error, for example the current record of a version conflict. */
  data: unknown
  constructor(code: string, message: string, data?: unknown) {
    super(message)
    this.name = 'AccountError'
    this.code = code
    this.data = data
  }
}

/** Plain-language messages. Codes come from our own API and from the sign-in service behind it. */
const MESSAGES: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: 'That email and password do not match. Check them and try again, or reset your password.',
  EMAIL_NOT_VERIFIED: 'Please confirm your email address first.',
  USER_ALREADY_EXISTS: 'There is already an account with that email. Try signing in instead.',
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: 'There is already an account with that email. Try signing in instead.',
  PASSWORD_TOO_SHORT: 'Choose a longer password: at least 10 characters.',
  PASSWORD_TOO_LONG: 'That password is too long.',
  VALIDATION_ERROR: 'Check the email address and try again.',
  INVALID_OTP: 'That code is not right. Check it and try again, or ask for a new one.',
  OTP_EXPIRED: 'That code has expired. Ask for a new one.',
  TOO_MANY_ATTEMPTS: 'Too many attempts. Wait a few minutes and try again.',
  INVALID_TOKEN: 'This reset link has expired or was already used. Ask for a new one.',
  RATE_LIMITED: 'Too many attempts. Wait a minute and try again.',
  REGISTRATION_CLOSED: 'New accounts are not being accepted yet. If you already have an account, sign in.',
  PASSWORD_WRONG: 'That password is not right.',
  NOT_APPROVED: 'Your account has not been approved yet.',
  SESSION_ENDED: 'You have been signed out. Sign in again to continue.',
  SIGN_IN_REQUIRED: 'Sign in to continue.',
  OFFLINE: 'Cannot reach the account service. Check your connection and try again.',
  SERVER: 'Something went wrong on our side. Try again in a moment.',
  FORBIDDEN: 'You do not have permission to do that.',
  NOT_FOUND: 'That no longer exists. Refresh and try again.',
  INVALID: 'That could not be saved because something in it is not valid.',
  TOO_LARGE: 'That is too large to save.',
  STORAGE: 'The picture could not be stored. Try again.',
}

const STATUS_FALLBACK: Record<number, string> = { 401: MESSAGES.INVALID_EMAIL_OR_PASSWORD!, 429: MESSAGES.RATE_LIMITED! }

export function toAccountError(status: number, body: unknown): AccountError {
  const data = (body && typeof body === 'object' ? body : {}) as { code?: unknown; error?: unknown; message?: unknown }
  const code = typeof data.code === 'string' ? data.code : 'ERROR'
  // Messages from our own API for refusals (a limit, a rule) are already written for people; others come from the table.
  const ours = code === 'REFUSED' || code === 'LIMIT' || code === 'VERSION_CONFLICT' || code === 'STORAGE'
  const message = (ours && typeof data.error === 'string' && data.error) || MESSAGES[code] || STATUS_FALLBACK[status] || 'Something went wrong. Try again.'
  return new AccountError(code, message, body)
}

export const offlineError = () => new AccountError('OFFLINE', MESSAGES.OFFLINE!)

export function messageOf(error: unknown): string {
  return error instanceof AccountError ? error.message : MESSAGES.SERVER!
}
