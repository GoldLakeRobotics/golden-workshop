export const MAX_EDGE = 1600
export const TARGET_IMAGE_BYTES = 500 * 1024
/** Hard ceiling accepted from a file; resized images aim for TARGET_IMAGE_BYTES. */
export const MAX_IMAGE_BYTES = 1.5 * 1024 * 1024
export const MAX_SOURCE_BYTES = 25 * 1024 * 1024

export type ImageType = 'image/webp' | 'image/jpeg' | 'image/png'

export function fitWithin(width: number, height: number, edge: number) {
  const scale = Math.min(1, edge / Math.max(width, height))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

/** Identifies an image by its first bytes, not by what it claims to be. */
export function sniffImageType(bytes: ArrayBuffer): ImageType | null {
  const b = new Uint8Array(bytes, 0, Math.min(12, bytes.byteLength))
  const ascii = String.fromCharCode(...b)
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b[0] === 0x89 && ascii.slice(1, 4) === 'PNG') return 'image/png'
  if (ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WEBP') return 'image/webp'
  return null
}
