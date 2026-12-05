import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it } from 'vitest'
import { createDb, MIGRATIONS, NewerDataError, openDb, type Migration, type WorkshopDb } from '../src/data/db'
import { archiveRobot, createRobot, deleteRobotForever, duplicateRobot, restoreRobot, trashRobot, updateRobot } from '../src/data/robots'
import { readSettings, saveSettings } from '../src/data/settings'
import { EMPTY_ROBOT, robotSchema } from '../src/domain/robot'
import { V1_ROBOT, V1_SETTINGS } from './fixtures-v1'
import { V2_ROBOT } from './fixtures-v2'

const opened: WorkshopDb[] = []
let names = 0
async function open(name = `test-${++names}`, migrations = MIGRATIONS) {
  const db = createDb(name, migrations)
  opened.push(db)
  await openDb(db, migrations)
  return db
}
afterEach(() => opened.splice(0).forEach((db) => db.close()))

async function seedV1(name: string) {
  const db = await open(name, MIGRATIONS.slice(0, 1))
  await db.table('robots').add(V1_ROBOT)
  await db.settings.add(V1_SETTINGS)
  db.close()
}

describe('robots', () => {
  const input = { ...EMPTY_ROBOT, name: ' Bob ' }

  it('creates, edits and persists across a reopen', async () => {
    const db = await open('persist')
    const id = await createRobot(input, db)
    await updateRobot(id, { notes: 'hello', status: 'ready' }, db)
    db.close()
    const again = await open('persist')
    expect(await again.robots.get(id)).toMatchObject({ name: 'Bob', notes: 'hello', status: 'ready' })
  })

  it('writes nothing for an invalid change', async () => {
    const db = await open()
    const id = await createRobot(input, db)
    await expect(updateRobot(id, { weightLimitKg: -1 }, db)).rejects.toThrow()
    await expect(createRobot({ ...input, name: '' }, db)).rejects.toThrow()
    expect(await db.robots.count()).toBe(1)
    expect((await db.robots.get(id))!.weightLimitKg).toBeNull()
  })

  it('duplicates independently', async () => {
    const db = await open()
    await db.robots.add(V2_ROBOT)
    await archiveRobot(V1_ROBOT.id, true, db)
    const copyId = await duplicateRobot(V1_ROBOT.id, db)
    await updateRobot(copyId, { budget: { minor: 1, currency: 'USD' } }, db)
    const copy = (await db.robots.get(copyId))!
    expect(copy).toMatchObject({ name: 'Fixture Bot (copy)', notes: V1_ROBOT.notes, archivedAt: null })
    expect((await db.robots.get(V1_ROBOT.id))!.budget).toEqual(V1_ROBOT.budget)
  })

  it('deletes permanently only from Trash', async () => {
    const db = await open()
    const id = await createRobot(input, db)
    await deleteRobotForever(id, db)
    expect(await db.robots.count()).toBe(1)
    await trashRobot(id, db)
    await restoreRobot(id, db)
    expect((await db.robots.get(id))!.deletedAt).toBeNull()
    await trashRobot(id, db)
    await deleteRobotForever(id, db)
    expect(await db.robots.count()).toBe(0)
  })
})

describe('settings', () => {
  it('keeps individual choices and fills the rest with defaults', async () => {
    const db = await open()
    await saveSettings({ partMassUnit: 'oz' }, db)
    await saveSettings({ currency: 'SEK' }, db)
    expect(await readSettings(db)).toMatchObject({ partMassUnit: 'oz', currency: 'SEK', weightClasses: [] })
  })
})

describe('migrations', () => {
  const next = MIGRATIONS.at(-1)!.version + 1

  it('upgrades version 1 data, keeping a copy of it', async () => {
    await seedV1('fixture')
    const db = await open('fixture')
    expect(await db.robots.toArray()).toEqual([{ ...V1_ROBOT, coverImageId: null }])
    expect(await db.settings.toArray()).toEqual([V1_SETTINGS])
    const [copy] = await db.snapshots.toArray()
    expect(copy).toMatchObject({ reason: 'upgrade', schemaVersion: 1, robots: [V1_ROBOT] })
    expect(await db.snapshots.count()).toBe(1)
  })

  it('runs an upgrade and keeps every record', async () => {
    await seedV1('upgrade')
    const added: Migration = {
      version: next,
      stores: { robots: 'id, status' },
      upgrade: (tx) => tx.table('robots').toCollection().modify({ extra: true }).then(() => {}),
    }
    const db = await open('upgrade', [...MIGRATIONS, added])
    expect(await db.robots.where('status').equals('building').toArray()).toEqual([{ ...V1_ROBOT, coverImageId: null, extra: true }])
  })

  it('leaves old data intact when an upgrade fails', async () => {
    await seedV1('failure')
    const broken: Migration = {
      version: next,
      stores: {},
      upgrade: async (tx) => {
        await tx.table('robots').clear()
        throw new Error('boom')
      },
    }
    await expect(open('failure', [...MIGRATIONS, broken])).rejects.toThrow()
    // Nothing from any step of the failed upgrade is kept, including its safety copy.
    const db = await open('failure', MIGRATIONS.slice(0, 1))
    expect(await db.table('robots').toArray()).toEqual([V1_ROBOT])
  })

  it('opens version 2 data unchanged', async () => {
    const first = await open('v2')
    await first.robots.add(V2_ROBOT)
    first.close()
    const db = await open('v2')
    expect(await db.robots.toArray()).toEqual([V2_ROBOT])
    expect(robotSchema.parse(V2_ROBOT)).toEqual(V2_ROBOT)
    expect(await db.snapshots.count()).toBe(0)
  })

  it('refuses data from a newer version without changing it', async () => {
    const newer = [...MIGRATIONS, { version: next, stores: { extra: 'id' } }]
    const db = await open('newer', newer)
    await db.robots.add(V2_ROBOT)
    db.close()
    await expect(open('newer')).rejects.toThrow(NewerDataError)
    expect(await (await open('newer', newer)).robots.count()).toBe(1)
  })
})
