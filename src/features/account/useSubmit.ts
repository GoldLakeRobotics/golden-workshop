import { useState } from 'react'
import { messageOf } from '../../cloud/errors'

/** Runs a form's request, keeps it from being sent twice, and keeps the error in view. */
export function useSubmit() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function run(work: () => Promise<void>): Promise<boolean> {
    setBusy(true)
    setError('')
    try {
      await work()
      return true
    } catch (cause) {
      setError(messageOf(cause))
      return false
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, run, fail: setError }
}
