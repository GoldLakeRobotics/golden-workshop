import { useEffect, useState, type ReactNode } from 'react'
import { db, NewerDataError, openDb } from '../data/db'

/** Nothing reads or writes until the database is open. Problems are explained, never "fixed" by resetting. */
export function DbGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<'opening' | 'ready' | { problem: string }>('opening')

  useEffect(() => {
    db.on('blocked', () => setState({ problem: 'Close other Golden Workshop tabs so your data can be upgraded.' }))
    // Another tab is upgrading: let it, and ask for a reload here.
    db.on('versionchange', () => {
      db.close()
      setState({ problem: 'Golden Workshop was updated in another tab. Reload this page to continue.' })
    })
    openDb(db).then(
      () => setState('ready'),
      (error: unknown) =>
        setState({
          problem:
            error instanceof NewerDataError
              ? `${error.message} Reload and accept the update. Your data has not been changed.`
              : 'This browser would not open local storage. Private browsing or blocked site data can cause this. Your data has not been changed.',
        }),
    )
  }, [])

  if (state === 'ready') return children
  if (state === 'opening') return <p className="text-muted">Loading…</p>
  return (
    <div role="alert" className="notice">
      <p>{state.problem}</p>
      <button type="button" className="button" onClick={() => location.reload()}>
        Reload
      </button>
    </div>
  )
}
