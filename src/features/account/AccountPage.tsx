import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { dismissEndedSession, refreshAccount, useAccount } from '../../cloud/account'
import { CodeForm, CreateForm, ForgotForm, SignInForm } from './forms'
import { SignedIn } from './SignedIn'

type Step = 'sign-in' | 'create' | 'code' | 'forgot'

const TAB: Record<'sign-in' | 'create', string> = { 'sign-in': 'Sign in', create: 'Create account' }

function SignedOut({ notice, endedEmail }: { notice?: string; endedEmail?: string }) {
  const [step, setStep] = useState<Step>('sign-in')
  const [email, setEmail] = useState(endedEmail ?? '')
  const [confirmed, setConfirmed] = useState(false)
  const tabbed = step === 'sign-in' || step === 'create'
  return (
    <>
      {notice && (
        <p role="status" className="notice">
          {notice}
        </p>
      )}
      {endedEmail && (
        <p role="status" className="notice">
          You have been signed out of {endedEmail}. Sign in again to carry on. Your robots on this device are untouched.
        </p>
      )}
      {confirmed && step === 'sign-in' && (
        <p role="status" className="notice">
          Your email is confirmed. Sign in to continue.
        </p>
      )}
      {tabbed && (
        <div className="tabs" role="group" aria-label="Sign in or create an account">
          {(['sign-in', 'create'] as const).map((value) => (
            <button key={value} type="button" className="tab" aria-pressed={step === value} onClick={() => setStep(value)}>
              {TAB[value]}
            </button>
          ))}
        </div>
      )}
      {step === 'sign-in' && <SignInForm email={email} onEmail={setEmail} onNeedsCode={() => setStep('code')} onForgot={() => setStep('forgot')} />}
      {step === 'create' && <CreateForm email={email} onEmail={setEmail} onNeedsCode={() => setStep('code')} />}
      {step === 'code' && (
        <CodeForm
          email={email}
          onSignedIn={(signedIn) => {
            if (!signedIn) {
              setConfirmed(true)
              setStep('sign-in')
            }
          }}
          onBack={() => setStep('create')}
        />
      )}
      {step === 'forgot' && <ForgotForm email={email} onEmail={setEmail} onBack={() => setStep('sign-in')} />}
      <p className="mt-5 text-muted">
        You do not need an account to use Golden Workshop. Without one, everything stays in this browser. Signing in never uploads anything you have here; you choose
        what to copy to your account, later.
      </p>
      {endedEmail && (
        <p className="mt-3">
          <button type="button" className="link" onClick={() => void dismissEndedSession()}>
            Stop using this account on this device
          </button>
        </p>
      )}
    </>
  )
}

export function AccountPage() {
  const account = useAccount()
  // Someone who signed in on another device, or before this one was cleared, is recognised here.
  useEffect(() => {
    if (account.kind === 'signed-out') void refreshAccount()
    // Only once, when the page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <>
      <h1 className="page-title">Account</h1>
      {account.kind === 'off' && (
        <p>
          Accounts are not available in this copy of Golden Workshop. Everything works on this device. <Link to="/settings" className="link">Settings</Link> has your backups.
        </p>
      )}
      {account.kind === 'checking' && <p className="text-muted">Checking your account…</p>}
      {account.kind === 'signed-out' && <SignedOut notice={account.notice} />}
      {account.kind === 'session-ended' && <SignedOut endedEmail={account.identity.email} />}
      {account.kind === 'signed-in' && <SignedIn account={account} />}
    </>
  )
}
