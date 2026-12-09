import { useState, type FormEvent } from 'react'
import { signIn, signOut, useAccount } from '../../cloud/account'
import { canEdit, discardUnsaved, flushAll, reconnect, refresh, retryAll, useCloud } from '../../cloud/workspace'
import { Dialog } from '../../components/Dialog'
import { useSubmit } from '../account/useSubmit'
import { setMode, useCloudUser, useMode } from './useWorkspace'

/** Sidebar: which workspace is open. Only a signed-in, approved account has a choice. */
export function WorkspaceSwitcher() {
  const user = useCloudUser()
  const mode = useMode()
  if (!user) return null
  return (
    <label className="field mt-4 mb-0">
      Workspace
      <select className="input" value={mode} onChange={(e) => setMode(user, e.target.value === 'device' ? 'device' : 'cloud')}>
        <option value="cloud">My workshop (cloud)</option>
        <option value="device">This device</option>
      </select>
    </label>
  )
}

/** Signing in again keeps everything typed so far; it is sent once the session is back. */
function SignInAgain({ onClose }: { onClose: () => void }) {
  const account = useAccount()
  const { unsaved } = useCloud()
  const [password, setPassword] = useState('')
  const { busy, error, run } = useSubmit()
  const email = 'identity' in account && account.identity ? account.identity.email : ''
  const submit = (event: FormEvent) => {
    event.preventDefault()
    void run(() => signIn(email, password))
  }
  return (
    <Dialog title="Sign in again" onClose={onClose}>
      <p className="mb-3">Your session ended. {unsaved > 0 ? 'What you typed is kept and will be saved as soon as you sign in.' : 'Sign in to keep editing.'}</p>
      <form onSubmit={submit} noValidate>
        <label className="field">
          Email
          <input className="input" type="email" value={email} readOnly />
        </label>
        <label className="field">
          Password
          <input className="input" type="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error && (
          <p role="alert" className="error mb-3">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            className="button"
            onClick={() => {
              if (unsaved > 0 && !window.confirm('Your unsaved changes will be lost. Sign out anyway?')) return
              discardUnsaved()
              void signOut()
            }}
          >
            {unsaved > 0 ? 'Discard changes and sign out' : 'Sign out'}
          </button>
          <button type="submit" className="button button-primary" disabled={busy || !password}>
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

/** Top of the page in a cloud workspace: how saving is going, and the reasons editing is paused. */
export function CloudBar() {
  const mode = useMode()
  const snap = useCloud()
  const [asking, setAsking] = useState(true)
  if (mode !== 'cloud' || snap.phase !== 'ready') return null

  const failed = snap.robots.filter((r) => r.save === 'failed')
  const conflicts = snap.robots.filter((r) => r.save === 'conflict')
  const saving = snap.robots.some((r) => r.save === 'saving')
  let status: string
  if (snap.sessionEnded) status = 'Sign in again to save'
  else if (conflicts.length) status = `Not saved: ${conflicts.length === 1 ? `“${conflicts[0]!.name}”` : `${conflicts.length} robots`} changed elsewhere`
  else if (failed.length) status = `Save failed: ${failed[0]!.saveError ?? 'not saved'}`
  else if (saving) status = 'Saving…'
  else if (snap.unsaved) status = 'Unsaved changes'
  else if (snap.lastSavedAt) status = `Saved at ${new Date(snap.lastSavedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
  else status = 'Up to date'
  const bad = snap.sessionEnded || conflicts.length > 0 || failed.length > 0

  return (
    <>
      {snap.connection === 'disconnected' && (
        <div role="alert" className="notice">
          <p>You are disconnected. Cloud projects cannot be edited until the connection returns.</p>
          <button type="button" className="button button-primary" onClick={() => void reconnect()}>
            Try again
          </button>
        </div>
      )}
      <div className="mb-3 flex flex-wrap items-center gap-3 text-xs text-muted">
        <span role="status" aria-live="polite" className={bad ? 'error' : undefined}>
          {status}
        </span>
        {snap.sessionEnded && (
          <button type="button" className="link" onClick={() => setAsking(true)}>
            Sign in again
          </button>
        )}
        {failed.length > 0 && !snap.sessionEnded && (
          <button type="button" className="link" onClick={retryAll}>
            Try again
          </button>
        )}
        <button type="button" className="link" disabled={!canEdit(snap)} onClick={() => void flushAll().then(refresh)}>
          Refresh
        </button>
      </div>
      {snap.sessionEnded && asking && <SignInAgain onClose={() => setAsking(false)} />}
    </>
  )
}
