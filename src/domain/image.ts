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

/** The largest cover that may be stored, in either workspace (specification section 25). */
export const MAX_COVER_BYTES = TARGET_IMAGE_BYTES

/**
 * The size of a still WebP picture, read from its own bytes, or null if the file is not one. Used by the app and by the
 * server, which never believes what an upload says about itself.
 */
export function webpSize(buffer: ArrayBuffer): { width: number; height: number } | null {
  if (buffer.byteLength < 30) return null
  const b = new Uint8Array(buffer)
  const view = new DataView(buffer)
  const text = (at: number) => String.fromCharCode(...b.subarray(at, at + 4))
  if (text(0) !== 'RIFF' || text(8) !== 'WEBP' || view.getUint32(4, true) + 8 !== b.length) return null
  const u24 = (at: number) => b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16)
  let width = 0
  let height = 0
  const chunk = text(12)
  if (chunk === 'VP8 ' && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) {
    width = view.getUint16(26, true) & 0x3fff
    height = view.getUint16(28, true) & 0x3fff
  } else if (chunk === 'VP8L' && b[20] === 0x2f) {
    const bits = view.getUint32(21, true)
    width = (bits & 0x3fff) + 1
    height = ((bits >>> 14) & 0x3fff) + 1
  } else if (chunk === 'VP8X' && !(b[20]! & 0x02)) {
    // 0x02 is animation: a cover is one still picture.
    width = u24(24) + 1
    height = u24(27) + 1
  }
  return width > 0 && height > 0 ? { width, height } : null
}
