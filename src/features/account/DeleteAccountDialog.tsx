import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { deleteAccount } from '../../cloud/account'
import { Dialog } from '../../components/Dialog'
import { useSubmit } from './useSubmit'

export function DeleteAccountDialog({ onClose }: { onClose: () => void }) {
  const [password, setPassword] = useState('')
  const { busy, error, run } = useSubmit()
  const submit = (event: FormEvent) => {
    event.preventDefault()
    void run(() => deleteAccount(password))
  }
  return (
    <Dialog title="Delete your account?" onClose={onClose}>
      <form onSubmit={submit}>
        <ul className="mb-3 list-disc space-y-1 pl-5">
          <li>Everything stored for your account online is deleted now. This cannot be undone.</li>
          <li>Your sign-in is removed within a day.</li>
          <li>Robots, notes and images in this browser are not affected.</li>
        </ul>
        <p className="mb-3">
          Want a copy first? <Link to="/settings" className="link" onClick={onClose}>Download a backup in Settings</Link>.
        </p>
        <div className="field">
          <label htmlFor="delete-password">Your password, to confirm</label>
          <input id="delete-password" className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        {error && (
          <p role="alert" className="error mb-3">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" className="button" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="button button-danger" disabled={busy || !password}>
            {busy ? 'Deleting…' : 'Delete my account'}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
