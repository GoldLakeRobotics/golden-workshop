import { copyName, robotInputSchema, robotSchema, type Robot, type RobotInput } from '../domain/robot'
import { db as appDb, type WorkshopDb } from './db'
import { removeUnusedImages, type StoredImage } from './images'

const now = () => new Date().toISOString()

export async function createRobot(input: RobotInput, db: WorkshopDb = appDb): Promise<string> {
  const time = now()
  const robot = robotSchema.parse({
    ...robotInputSchema.parse(input),
    id: crypto.randomUUID(),
    notes: '',
    coverImageId: null,
    createdAt: time,
    updatedAt: time,
    archivedAt: null,
    deletedAt: null,
  })
  await db.robots.add(robot)
  return robot.id
}

type Changes = Partial<Omit<Robot, 'id' | 'createdAt' | 'updatedAt'>>

/** Validates the whole resulting record before writing it. */
export async function updateRobot(id: string, changes: Changes, db: WorkshopDb = appDb): Promise<void> {
  await db.transaction('rw', db.robots, async () => {
    const current = await db.robots.get(id)
    if (!current) throw new Error('This robot no longer exists.')
    await db.robots.put(robotSchema.parse({ ...current, ...changes, updatedAt: now() }))
  })
}

export const archiveRobot = (id: string, archived: boolean, db?: WorkshopDb) =>
  updateRobot(id, { archivedAt: archived ? now() : null }, db)
export const trashRobot = (id: string, db?: WorkshopDb) => updateRobot(id, { deletedAt: now() }, db)
export const restoreRobot = (id: string, db?: WorkshopDb) => updateRobot(id, { deletedAt: null }, db)

/** Only a robot already in Trash can be removed for good. */
export async function deleteRobotForever(id: string, db: WorkshopDb = appDb): Promise<void> {
  await db.transaction('rw', db.robots, db.images, db.snapshots, async () => {
    if (!(await db.robots.get(id))?.deletedAt) return
    await db.robots.delete(id)
    await removeUnusedImages(db)
  })
}

/** An independent copy with a new ID, never archived or trashed. */
export async function duplicateRobot(id: string, db: WorkshopDb = appDb): Promise<string> {
  return db.transaction('rw', db.robots, async () => {
    const source = await db.robots.get(id)
    if (!source) throw new Error('This robot no longer exists.')
    const names = (await db.robots.toArray()).map((r) => r.name)
    const time = now()
    const copy: Robot = {
      ...structuredClone(source),
      id: crypto.randomUUID(),
      name: copyName(source.name, names),
      createdAt: time,
      updatedAt: time,
      archivedAt: null,
      deletedAt: null,
    }
    await db.robots.add(copy)
    return copy.id
  })
}

/** Sets or clears a robot's cover. Images are never edited in place, so copies can share one. */
export async function setCover(id: string, image: StoredImage | null, db: WorkshopDb = appDb): Promise<void> {
  await db.transaction('rw', db.robots, db.images, db.snapshots, async () => {
    if (image) await db.images.add(image)
    await updateRobot(id, { coverImageId: image?.id ?? null }, db)
    await removeUnusedImages(db)
  })
}
