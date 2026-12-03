// Editors with delayed autosave register here so an app update can save them before reloading.
const flushers = new Set<() => Promise<void>>()

export function registerPendingSave(flush: () => Promise<void>): () => void {
  flushers.add(flush)
  return () => flushers.delete(flush)
}

export async function flushPendingSaves(): Promise<void> {
  await Promise.all([...flushers].map((flush) => flush()))
}
