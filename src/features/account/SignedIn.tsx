import { useState, type FormEvent } from 'react'
import { refreshAccount, saveDisplayName, signOut, type AccountState } from '../../cloud/account'
import { discardUnsaved, flushAll, hasUnsaved } from '../../cloud/workspace'
import { DeleteAccountDialog } from './DeleteAccountDialog'
import { useSubmit } from './useSubmit'

type Signed = Extract<AccountState, { kind: 'signed-in' }>

export const STATUS_TEXT: Record<Signed['status'], { label: string; detail: string }> = {
  pending: {
    label: 'Waiting for approval',
    detail: 'New accounts are approved by hand during the beta. Until yours is approved, everything on this device works as before.',
  },
  active: { label: 'Active', detail: 'Your account is approved.' },
  blocked: { label: 'Blocked', detail: 'This account has been blocked. Contact Gold Lake Robotics if you think that is a mistake.' },
  deleted: { label: 'Being deleted', detail: 'Your account and its data are being deleted. This normally finishes within a day. Nothing on this device is affected.' },
}

function NameForm({ current }: { current: string | null }) {
  const [name, setName] = useState(current ?? '')
  const { busy, error, run } = useSubmit()
  const [saved, setSaved] = useState(false)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    setSaved(false)
    void run(async () => {
      await saveDisplayName(name.trim() || null)
      setSaved(true)
    })
  }
  return (
    <form onSubmit={submit} className="max-w-sm">
      <div className="field">
        <label htmlFor="display-name">Name</label>
        <input id="display-name" className="input" autoComplete="name" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      {error && (
        <p role="alert" className="error mb-3">
          {error}
        </p>
      )}
      <div className="flex items-center gap-3">
        <button type="submit" className="button" disabled={busy || name.trim() === (current ?? '')}>
          {busy ? 'Saving…' : 'Save name'}
        </button>
        {saved && !error && <span role="status" className="text-muted">Saved.</span>}
      </div>
    </form>
  )
}

export function SignedIn({ account }: { account: Signed }) {
  const [deleting, setDeleting] = useState(false)
  const [checking, setChecking] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const status = STATUS_TEXT[account.status]
  const when = account.checkedAt ? new Date(account.checkedAt).toLocaleString() : null
  return (
    <>
      <section aria-labelledby="who" className="mb-5">
        <h2 id="who" className="section-title">
          You
        </h2>
        <dl className="grid max-w-md grid-cols-[7rem_1fr] gap-y-1">
          <dt className="text-muted">Name</dt>
          <dd>{account.displayName ?? account.identity.name ?? '—'}</dd>
          <dt className="text-muted">Email</dt>
          <dd className="break-all">{account.identity.email}</dd>
          <dt className="text-muted">Status</dt>
          <dd>
            <strong>{status.label}</strong>
          </dd>
        </dl>
        <p className={account.status === 'blocked' ? 'error mt-2' : 'mt-2 text-muted'}>{status.detail}</p>
      </section>

      <section className="section" aria-labelledby="connection">
        <h2 id="connection" className="section-title">
          Connection
        </h2>
        {account.online ? (
          <p>Connected. Your account was checked just now.</p>
        ) : (
          <>
            <p role="status">Offline. You are seeing what this device last knew{when ? ` (checked ${when})` : ''}. Everything on this device keeps working.</p>
            <button
              type="button"
              className="button mt-2"
              disabled={checking}
              onClick={() => {
                setChecking(true)
                void refreshAccount().finally(() => setChecking(false))
              }}
            >
              {checking ? 'Trying…' : 'Try again'}
            </button>
          </>
        )}
      </section>

      <section className="section" aria-labelledby="your-robots">
        <h2 id="your-robots" className="section-title">
          Your robots
        </h2>
        {account.status === 'active' ? (
          <p>
            Your robots are kept in My workshop, in your account, and are saved as you work. The robots in this browser stay on this device; nothing was uploaded
            when you signed in. Open Robots with My workshop selected to copy them across if you want to.
          </p>
        ) : (
          <p>Your robots, notes and images are stored in this browser only. Signing in has not uploaded anything, and nothing will be uploaded unless you choose to.</p>
        )}
      </section>

      {account.status === 'active' && (
        <section className="section" aria-labelledby="profile">
          <h2 id="profile" className="section-title">
            Profile
          </h2>
          <NameForm current={account.displayName} />
        </section>
      )}

      <section className="section" aria-labelledby="leave">
        <h2 id="leave" className="section-title">
          Sign out or delete
        </h2>
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            className="button"
            onClick={async () => {
              await flushAll()
              // Whatever could not be saved is lost with the sign-out, so ask first.
              if (hasUnsaved() && !window.confirm('Some changes in My workshop are not saved yet and will be lost if you sign out. Sign out anyway?')) return
              discardUnsaved()
              setLeaving(true)
              await signOut()
            }}
            disabled={leaving}
          >
            Sign out
          </button>
          {account.status !== 'deleted' && (
            <button type="button" className="button" onClick={() => setDeleting(true)}>
              Delete my account…
            </button>
          )}
        </div>
        <p className="mt-2 text-muted">Signing out removes what this device stored for your account. It does not touch the robots you have here.</p>
      </section>

      {deleting && <DeleteAccountDialog onClose={() => setDeleting(false)} />}
    </>
  )
}
