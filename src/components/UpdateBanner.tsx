interface Props {
  updateAvailable: boolean
  offlineReady: boolean
  onUpdate: () => void
  onDismiss: () => void
}

export function UpdateBanner({ updateAvailable, offlineReady, onUpdate, onDismiss }: Props) {
  if (!updateAvailable && !offlineReady) return null
  return (
    <div role="status" className="toast">
      <p>{updateAvailable ? 'A new version is available.' : 'Ready to work offline.'}</p>
      <div className="flex gap-2">
        {updateAvailable && (
          <button type="button" className="button button-primary" onClick={onUpdate}>
            Update and reload
          </button>
        )}
        <button type="button" className="button" onClick={onDismiss}>
          {updateAvailable ? 'Later' : 'Dismiss'}
        </button>
      </div>
    </div>
  )
}
