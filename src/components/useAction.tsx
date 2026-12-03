import { useState } from 'react'

/** Runs a write and keeps its error visible, so a failed save is never silent. */
export function useAction() {
  const [error, setError] = useState('')
  const run = async (action: () => Promise<unknown>): Promise<boolean> => {
    try {
      await action()
      setError('')
      return true
    } catch (cause) {
      setError(
        cause instanceof Error && cause.name === 'QuotaExceededError'
          ? 'Not saved: this browser has run out of storage space.'
          : `Not saved: ${cause instanceof Error ? cause.message : 'unknown error'}`,
      )
      return false
    }
  }
  const alert = error && (
    <p role="alert" className="error mb-3">
      {error}
    </p>
  )
  return { run, alert }
}
