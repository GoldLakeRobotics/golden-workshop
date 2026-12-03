import { useRegisterSW } from 'virtual:pwa-register/react'
import { flushPendingSaves } from '../data/pendingSaves'
import { UpdateBanner } from './UpdateBanner'

/** Connects the service worker to the banner. Never reloads without a click. */
export function UpdateNotice() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    offlineReady: [offlineReady, setOfflineReady],
    updateServiceWorker,
  } = useRegisterSW()

  return (
    <UpdateBanner
      updateAvailable={needRefresh}
      offlineReady={offlineReady}
      onUpdate={() => void flushPendingSaves().then(() => updateServiceWorker(true))}
      onDismiss={() => {
        setNeedRefresh(false)
        setOfflineReady(false)
      }}
    />
  )
}
