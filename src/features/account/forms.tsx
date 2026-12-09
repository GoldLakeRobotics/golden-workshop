import { useId, useState, type FormEvent, type ReactNode } from 'react'
import { requestPasswordReset, resendCode, resetPassword, signIn, signUp, verifyEmail } from '../../cloud/account'
import { AccountError } from '../../cloud/errors'
import { useSubmit } from './useSubmit'

export const MIN_PASSWORD = 10

function Field({ label, hint, children }: { label: string; hint?: string; children: (props: { id: string; 'aria-describedby'?: string }) => ReactNode }) {
  const id = useId()
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children({ id, 'aria-describedby': hint ? `${id}-hint` : undefined })}
      {hint && (
        <span id={`${id}-hint`} className="text-muted">
          {hint}
        </span>
      )}
    </div>
  )
}

function Problem({ message }: { message: string }) {
  return message ? (
    <p role="alert" className="error mb-3">
      {message}
    </p>
  ) : null
}

interface Common {
  email: string
  onEmail: (email: string) => void
}

export function SignInForm({ email, onEmail, onNeedsCode, onForgot, onCreate }: Common & { onNeedsCode: () => void; onForgot: () => void; onCreate?: () => void }) {
  const [password, setPassword] = useState('')
  const { busy, error, run } = useSubmit()
  const submit = (event: FormEvent) => {
    event.preventDefault()
    void run(async () => {
      try {
        await signIn(email.trim(), password)
      } catch (cause) {
        if (cause instanceof AccountError && cause.code === 'EMAIL_NOT_VERIFIED') return onNeedsCode()
        throw cause
      }
    })
  }
  return (
    <form onSubmit={submit} noValidate>
      <Field label="Email">{(p) => <input {...p} className="input" type="email" autoComplete="email" required value={email} onChange={(e) => onEmail(e.target.value)} />}</Field>
      <Field label="Password">{(p) => <input {...p} className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
      <Problem message={error} />
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className="button button-primary" disabled={busy || !email.trim() || !password}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        <button type="button" className="link" onClick={onForgot}>
          Forgot your password?
        </button>
        {onCreate && (
          <button type="button" className="link" onClick={onCreate}>
            Create an account
          </button>
        )}
      </div>
    </form>
  )
}

export function CreateForm({ email, onEmail, onNeedsCode }: Common & { onNeedsCode: () => void }) {
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const { busy, error, run, fail } = useSubmit()
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (password.length < MIN_PASSWORD) return fail(`Choose a password of at least ${MIN_PASSWORD} characters.`)
    void run(async () => {
      if (!(await signUp(email.trim(), password, name.trim()))) onNeedsCode()
    })
  }
  return (
    <form onSubmit={submit} noValidate>
      <Field label="Your name">{(p) => <input {...p} className="input" autoComplete="name" required value={name} onChange={(e) => setName(e.target.value)} />}</Field>
      <Field label="Email">{(p) => <input {...p} className="input" type="email" autoComplete="email" required value={email} onChange={(e) => onEmail(e.target.value)} />}</Field>
      <Field label="Password" hint={`At least ${MIN_PASSWORD} characters.`}>
        {(p) => <input {...p} className="input" type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} />}
      </Field>
      <Problem message={error} />
      <button type="submit" className="button button-primary" disabled={busy || !name.trim() || !email.trim() || !password}>
        {busy ? 'Creating…' : 'Create account'}
      </button>
      <p className="mt-3 text-muted">We will email you a code to confirm your address. New accounts are approved by hand during the beta.</p>
    </form>
  )
}

export function CodeForm({ email, onSignedIn, onBack }: { email: string; onSignedIn: (signedIn: boolean) => void; onBack: () => void }) {
  const [code, setCode] = useState('')
  const [sent, setSent] = useState(false)
  const { busy, error, run } = useSubmit()
  const submit = (event: FormEvent) => {
    event.preventDefault()
    void run(async () => onSignedIn(await verifyEmail(email.trim(), code.trim())))
  }
  return (
    <form onSubmit={submit} noValidate>
      <p className="mb-3">
        We sent a code to <strong>{email}</strong>. Enter it here to confirm your address. It can take a minute to arrive; look in your junk folder too.
      </p>
      <Field label="Code">
        {(p) => <input {...p} className="input" inputMode="numeric" autoComplete="one-time-code" required value={code} onChange={(e) => setCode(e.target.value)} />}
      </Field>
      <Problem message={error} />
      {sent && !error && <p role="status" className="mb-3 text-muted">A new code is on its way.</p>}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className="button button-primary" disabled={busy || !code.trim()}>
          {busy ? 'Checking…' : 'Confirm'}
        </button>
        <button type="button" className="link" disabled={busy} onClick={() => void run(async () => { await resendCode(email.trim()); setSent(true) })}>
          Send a new code
        </button>
        <button type="button" className="link" onClick={onBack}>
          Use a different email
        </button>
      </div>
    </form>
  )
}

export function ForgotForm({ email, onEmail, onBack }: Common & { onBack: () => void }) {
  const [sent, setSent] = useState(false)
  const { busy, error, run } = useSubmit()
  if (sent) {
    return (
      <>
        <p role="status" className="mb-3">
          If there is an account for <strong>{email}</strong>, we have emailed it a link to choose a new password. The link works once and expires after a while.
        </p>
        <button type="button" className="link" onClick={onBack}>
          Back to sign in
        </button>
      </>
    )
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    void run(async () => {
      await requestPasswordReset(email.trim())
      setSent(true)
    })
  }
  return (
    <form onSubmit={submit} noValidate>
      <p className="mb-3">Enter your email and we will send you a link to choose a new password.</p>
      <Field label="Email">{(p) => <input {...p} className="input" type="email" autoComplete="email" required value={email} onChange={(e) => onEmail(e.target.value)} />}</Field>
      <Problem message={error} />
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className="button button-primary" disabled={busy || !email.trim()}>
          {busy ? 'Sending…' : 'Send the link'}
        </button>
        <button type="button" className="link" onClick={onBack}>
          Back to sign in
        </button>
      </div>
    </form>
  )
}

export function ResetForm({ token, onDone }: { token: string; onDone: () => void }) {
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const { busy, error, run, fail } = useSubmit()
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (password.length < MIN_PASSWORD) return fail(`Choose a password of at least ${MIN_PASSWORD} characters.`)
    if (password !== again) return fail('The two passwords are not the same.')
    void run(async () => {
      await resetPassword(token, password)
      onDone()
    })
  }
  return (
    <form onSubmit={submit} noValidate>
      <Field label="New password" hint={`At least ${MIN_PASSWORD} characters.`}>
        {(p) => <input {...p} className="input" type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} />}
      </Field>
      <Field label="Repeat the new password">
        {(p) => <input {...p} className="input" type="password" autoComplete="new-password" required value={again} onChange={(e) => setAgain(e.target.value)} />}
      </Field>
      <Problem message={error} />
      <button type="submit" className="button button-primary" disabled={busy || !password || !again}>
        {busy ? 'Saving…' : 'Save new password'}
      </button>
    </form>
  )
}
