import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useRef, useState } from 'react'
import { Dialog } from '../../components/Dialog'
import { useAction } from '../../components/useAction'
import { db } from '../../data/db'
import type { StoredImage } from '../../data/images'
import { setCover } from '../../data/robots'
import { fitWithin, MAX_EDGE, MAX_SOURCE_BYTES, sniffImageType, TARGET_IMAGE_BYTES } from '../../domain/image'
import type { Robot } from '../../domain/robot'

const encode = (canvas: HTMLCanvasElement, type: string, quality: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality))

/** Scales to at most 1600 px and compresses towards 500 KB. Re-encoding also drops photo metadata. */
export async function resizeImage(file: Blob): Promise<StoredImage> {
  if (file.size > MAX_SOURCE_BYTES) throw new Error('Choose an image smaller than 25 MB.')
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => {
    throw new Error('That file is not an image this browser can read.')
  })
  const canvas = document.createElement('canvas')
  try {
    for (let edge = MAX_EDGE; edge >= 200; edge = Math.round(edge * 0.75)) {
      const { width, height } = fitWithin(bitmap.width, bitmap.height, edge)
      canvas.width = width
      canvas.height = height
      const context = canvas.getContext('2d')!
      context.drawImage(bitmap, 0, 0, width, height)
      for (const quality of [0.85, 0.7, 0.55]) {
        let blob = await encode(canvas, 'image/webp', quality)
        // Some browsers cannot write WebP and hand back PNG: use JPEG on a white background instead.
        if (blob?.type !== 'image/webp') {
          context.globalCompositeOperation = 'destination-over'
          context.fillStyle = '#fff'
          context.fillRect(0, 0, width, height)
          context.globalCompositeOperation = 'source-over'
          blob = await encode(canvas, 'image/jpeg', quality)
        }
        if (!blob || blob.size > TARGET_IMAGE_BYTES) continue
        const bytes = await blob.arrayBuffer()
        const time = new Date().toISOString()
        return { id: crypto.randomUUID(), type: sniffImageType(bytes)!, bytes, width, height, createdAt: time, updatedAt: time }
      }
    }
    throw new Error('That image could not be made small enough.')
  } finally {
    bitmap.close()
  }
}

export function CoverImage({ imageId, alt, className }: { imageId: string; alt: string; className: string }) {
  const image = useLiveQuery(() => db.images.get(imageId), [imageId])
  const ref = useRef<HTMLImageElement>(null)
  useEffect(() => {
    if (!image || !ref.current) return
    const url = URL.createObjectURL(new Blob([image.bytes], { type: image.type }))
    ref.current.src = url
    return () => URL.revokeObjectURL(url)
  }, [image])
  return image ? <img ref={ref} alt={alt} width={image.width} height={image.height} className={className} /> : null
}

export function CoverDialog({ robot, onClose }: { robot: Robot; onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  const { run, alert } = useAction()
  return (
    <Dialog title="Cover image" onClose={onClose}>
      {alert}
      {robot.coverImageId && (
        <CoverImage imageId={robot.coverImageId} alt={`Cover of ${robot.name}`} className="mb-3 h-auto max-h-60 w-auto max-w-full" />
      )}
      <label className="field">
        {robot.coverImageId ? 'Replace image' : 'Choose an image'}
        <input
          type="file"
          className="input"
          accept="image/*"
          disabled={busy}
          onChange={async (e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (!file) return
            setBusy(true)
            await run(async () => setCover(robot.id, await resizeImage(file)))
            setBusy(false)
          }}
        />
      </label>
      <p role="status" className="mb-3 text-xs text-muted">
        {busy ? 'Resizing…' : 'The image is shrunk and stored in this browser. It is included in backups.'}
      </p>
      <div className="flex justify-end gap-2">
        {robot.coverImageId && (
          <button type="button" className="button" disabled={busy} onClick={() => run(() => setCover(robot.id, null))}>
            Remove image
          </button>
        )}
        <button type="button" className="button button-primary" onClick={onClose}>
          Done
        </button>
      </div>
    </Dialog>
  )
}
