import { reconnect } from '../../cloud/workspace'
import { setMode, useCloudUser } from './useWorkspace'

/** The cloud workspace could not be opened; the device workspace is one click away. */
export function Unavailable({ message }: { message: string }) {
  const user = useCloudUser()
  return (
    <div role="alert" className="notice">
      <p>My workshop is not available right now. {message}</p>
      <span className="flex gap-2">
        <button type="button" className="button button-primary" onClick={() => void reconnect()}>
          Try again
        </button>
        {user && (
          <button type="button" className="button" onClick={() => setMode(user, 'device')}>
            Use This device
          </button>
        )}
      </span>
    </div>
  )
}
