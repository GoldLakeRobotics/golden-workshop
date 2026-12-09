import { useState } from 'react'
import { Link } from 'react-router'
import { clearResetLink, takeResetLink } from '../../cloud/account'
import { cloudEnabled } from '../../cloud/config'
import { ResetForm } from './forms'

/** Where the link in the password reset email lands. */
export function ResetPage() {
  // The link is read once; reloading this page asks for a new one.
  const [link] = useState(takeResetLink)
  const [done, setDone] = useState(false)
  return (
    <>
      <h1 className="page-title">Choose a new password</h1>
      {!cloudEnabled ? (
        <p>Accounts are not available in this copy of Golden Workshop.</p>
      ) : done ? (
        <p role="status">
          Your password has been changed. <Link to="/account" className="link">Sign in with the new password</Link>.
        </p>
      ) : link?.token ? (
        <ResetForm
          token={link.token}
          onDone={() => {
            clearResetLink()
            setDone(true)
          }}
        />
      ) : (
        <p>
          This reset link has expired, was already used, or did not open properly. <Link to="/account" className="link">Ask for a new link</Link> (choose Forgot your password).
        </p>
      )}
    </>
  )
}
