import { useState } from 'react'
import { removeCover, uploadCover } from '../../cloud/workspace'
import { Dialog } from '../../components/Dialog'
import { useAction } from '../../components/useAction'
import type { StoredImage } from '../../data/images'
import { setCover } from '../../data/robots'
import type { Robot } from '../../domain/robot'
import { CoverImage, Picture } from '../images/Picture'
import { prepareCover } from '../images/prepare'

/** Choose, look at the result, then save. Nothing is stored or sent before Save. */
export function CoverDialog({ robot, cloud, canEdit, onClose }: { robot: Robot; cloud: boolean; canEdit: boolean; onClose: () => void }) {
  const [draft, setDraft] = useState<StoredImage | null>(null)
  const [busy, setBusy] = useState<'' | 'Resizing…' | 'Saving…' | 'Removing…'>('')
  const [removing, setRemoving] = useState(false)
  const { run, alert } = useAction()
  const work = async (label: typeof busy, action: () => Promise<unknown>) => {
    setBusy(label)
    const ok = await run(action)
    setBusy('')
    return ok
  }

  return (
    <Dialog title="Cover image" onClose={onClose}>
      {alert}
      {draft ? (
        <>
          <Picture bytes={draft.bytes} type={draft.type} width={draft.width} height={draft.height} alt="Preview of the new cover" className="mb-2 h-auto max-h-60 w-auto max-w-full" />
          <p className="mb-3 text-xs text-muted">
            Preview: {draft.width} × {draft.height} pixels, {Math.max(1, Math.round(draft.bytes.byteLength / 1024))} KB.
          </p>
        </>
      ) : (
        robot.coverImageId && <CoverImage cloud={cloud} imageId={robot.coverImageId} alt={`Cover of ${robot.name}`} className="mb-3 h-auto max-h-60 w-auto max-w-full" />
      )}
      <label className="field">
        {robot.coverImageId || draft ? 'Replace image' : 'Choose an image'}
        <input
          type="file"
          className="input"
          accept="image/*"
          disabled={!!busy || !canEdit}
          onChange={async (e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (!file) return
            setRemoving(false)
            setDraft(null)
            await work('Resizing…', async () => setDraft(await prepareCover(file)))
          }}
        />
      </label>
      <p role="status" className="mb-3 text-xs text-muted">
        {busy ||
          (cloud
            ? 'The image is shrunk to a small WebP picture and stored privately in your account.'
            : 'The image is shrunk to a small WebP picture and stored in this browser. It is included in backups.')}
      </p>
      <div className="flex flex-wrap justify-end gap-2">
        {robot.coverImageId && !draft && (
          <button
            type="button"
            className="button"
            disabled={!!busy || !canEdit}
            onClick={async () => {
              if (!removing) return setRemoving(true)
              await work('Removing…', () => (cloud ? removeCover(robot.id) : setCover(robot.id, null)))
              setRemoving(false)
            }}
          >
            {removing ? 'Yes, remove it' : 'Remove image'}
          </button>
        )}
        <button type="button" className="button" onClick={onClose}>
          {draft ? 'Cancel' : 'Done'}
        </button>
        {draft && (
          <button
            type="button"
            className="button button-primary"
            disabled={!!busy || !canEdit}
            onClick={async () => {
              // A failure keeps the preview, so Save can be pressed again with the same picture.
              if (await work('Saving…', () => (cloud ? uploadCover(robot.id, draft) : setCover(robot.id, draft)))) setDraft(null)
            }}
          >
            Save image
          </button>
        )}
      </div>
    </Dialog>
  )
}
