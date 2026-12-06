import { Link } from 'react-router'
import { MOVED_TO } from '../app/config'

/** The address to move to, if this is not already it. Only http(s) addresses count. */
export function movedTarget(target: string, here: string): URL | null {
  try {
    const url = new URL(target)
    return /^https?:$/.test(url.protocol) && url.origin !== here ? url : null
  } catch {
    return null
  }
}

/** Shown on the old address while people move their data. Nothing here is deleted or changed. */
export function MovedNotice({ target = MOVED_TO, here = window.location.origin }: { target?: string; here?: string }) {
  const url = movedTarget(target, here)
  if (!url) return null
  return (
    <div role="status" className="mb-4 rounded border border-gold bg-panel p-3">
      <p className="font-medium">Golden Workshop has moved to {url.host}.</p>
      <p className="mt-1">
        Your robots are stored in this browser, on this address, and are still here. To move them, download a backup in{' '}
        <Link to="/settings" className="underline">Settings</Link>, then open the new address and restore the file in its Settings.
      </p>
      <p className="mt-2">
        <a href={url.href} className="button button-primary" rel="noopener">Open {url.host}</a>
      </p>
    </div>
  )
}
