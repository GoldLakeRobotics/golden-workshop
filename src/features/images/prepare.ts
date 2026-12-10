// Turns whatever the person chose into a cover that may be stored: WebP, at most 500 KB and 1600 × 1600, same shape
// (specification section 25). Re-encoding also drops photo metadata.
import type { StoredImage } from '../../data/images'
import { fitWithin, MAX_COVER_BYTES, MAX_EDGE, MAX_SOURCE_BYTES, webpSize } from '../../domain/image'

async function encodeWebp(canvas: HTMLCanvasElement, quality: number): Promise<ArrayBuffer> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', quality))
  if (blob?.type === 'image/webp') return blob.arrayBuffer()
  // Some browsers (Safari) cannot write WebP and hand back PNG. Load an encoder, only when it is needed.
  const { default: encode } = await import('@jsquash/webp/encode')
  const pixels = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
  return encode(pixels, { quality: Math.round(quality * 100) })
}

const stored = (bytes: ArrayBuffer, size: { width: number; height: number }): StoredImage => {
  const time = new Date().toISOString()
  return { id: crypto.randomUUID(), type: 'image/webp', bytes, ...size, createdAt: time, updatedAt: time }
}

export async function prepareCover(file: Blob): Promise<StoredImage> {
  if (file.size > MAX_SOURCE_BYTES) throw new Error('Choose an image smaller than 25 MB.')
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => {
    throw new Error('That file is not an image this browser can read.')
  })
  const canvas = document.createElement('canvas')
  try {
    // Lower the quality first, then the size, until it fits.
    for (let edge = MAX_EDGE; edge >= 200; edge = Math.round(edge * 0.75)) {
      const { width, height } = fitWithin(bitmap.width, bitmap.height, edge)
      canvas.width = width
      canvas.height = height
      canvas.getContext('2d')!.drawImage(bitmap, 0, 0, width, height)
      for (const quality of [0.85, 0.72, 0.6]) {
        const bytes = await encodeWebp(canvas, quality)
        if (bytes.byteLength <= MAX_COVER_BYTES) return stored(bytes, { width, height })
      }
    }
    throw new Error('That image could not be made small enough.')
  } finally {
    bitmap.close()
  }
}

/** A cover that already meets the rules is used as it is, so copying does not lose quality; anything else is converted. */
export async function asCover(bytes: ArrayBuffer, type: string): Promise<StoredImage> {
  const size = webpSize(bytes)
  if (size && bytes.byteLength <= MAX_COVER_BYTES && Math.max(size.width, size.height) <= MAX_EDGE) return stored(bytes, size)
  return prepareCover(new Blob([bytes], { type }))
}
