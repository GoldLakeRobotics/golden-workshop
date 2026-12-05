import type { ImageType } from '../domain/image'
import type { WorkshopDb } from './db'

export interface StoredImage {
  id: string
  type: ImageType
  /** Kept as raw bytes: more dependable than Blobs in IndexedDB across browsers. */
  bytes: ArrayBuffer
  width: number
  height: number
  createdAt: string
  updatedAt: string
}

/** Deletes images that no robot and no safety copy refers to. Call inside a transaction over those tables. */
export async function removeUnusedImages(db: WorkshopDb): Promise<void> {
  const used = new Set<string | null>((await db.robots.toArray()).map((r) => r.coverImageId))
  await db.snapshots.each((s) => s.robots.forEach((r) => used.add(r.coverImageId ?? null)))
  const unused = (await db.images.toCollection().primaryKeys()).filter((id) => !used.has(id))
  await db.images.bulkDelete(unused)
}
