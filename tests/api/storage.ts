// A bucket in memory that can be made to fail, and the smallest files that pass for WebP pictures.
import type { Storage } from '../../functions/api/storage.ts'

export function memoryStorage() {
  const objects = new Map<string, ArrayBuffer>()
  const state = {
    objects,
    failPut: false,
    failRemove: false,
    /** Runs after an object is written and before the upload carries on: for changes that arrive in between. */
    afterPut: null as null | (() => Promise<void>),
  }
  const storage: Storage = {
    async put(key, bytes) {
      if (state.failPut) throw new Error('put failed')
      objects.set(key, bytes.slice(0))
      await state.afterPut?.()
    },
    async get(key) {
      return objects.get(key) ?? null
    },
    async remove(key) {
      if (state.failRemove) throw new Error('remove failed')
      objects.delete(key)
    },
  }
  return Object.assign(state, { storage })
}

/** A WebP header claiming the given size, padded to `length` bytes. Only the header is ever read. */
export function webp(width = 4, height = 3, length = 64): ArrayBuffer {
  const bytes = new Uint8Array(length)
  const view = new DataView(bytes.buffer)
  const text = (at: number, value: string) => bytes.set([...value].map((c) => c.charCodeAt(0)), at)
  text(0, 'RIFF')
  view.setUint32(4, length - 8, true)
  text(8, 'WEBP')
  text(12, 'VP8L')
  view.setUint32(16, length - 20, true)
  bytes[20] = 0x2f
  view.setUint32(21, ((width - 1) | ((height - 1) << 14)) >>> 0, true)
  return bytes.buffer
}
