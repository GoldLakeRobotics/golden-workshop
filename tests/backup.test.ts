// @vitest-environment node
import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it } from 'vitest'
import { exportWorkspace, restoreWorkspace, SafetyCopyError, snapshotToBackup, takeSnapshot } from '../src/data/backup'
import { createDb, openDb, type WorkshopDb } from '../src/data/db'
import type { StoredImage } from '../src/data/images'
import { deleteRobotForever, duplicateRobot, setCover, trashRobot, updateRobot } from '../src/data/robots'
import { backupFileName, BackupError, needsBackupReminder, parseBackup, toBase64, type BackupFile } from '../src/domain/backup'
import { newLine } from '../src/domain/bom'
import { fitWithin, sniffImageType } from '../src/domain/image'
import { V2_ROBOT } from './fixtures-v2'

const opened: WorkshopDb[] = []
let names = 0
async function open() {
  const db = createDb(`backup-${++names}`)
  opened.push(db)
  await openDb(db)
  return db
}
afterEach(() => opened.splice(0).forEach((db) => db.close()))

const png = (fill: number) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, fill, 0, 255, fill]).buffer
const image = (id: string, fill = 7): StoredImage => ({
  id, type: 'image/png', bytes: png(fill), width: 2, height: 2, createdAt: '2026-12-04T00:00:00.000Z', updatedAt: '2026-12-04T00:00:00.000Z',
})
const settings = {
  id: 'app' as const, robotMassUnit: 'lb' as const, partMassUnit: 'oz' as const, currency: 'GBP',
  weightClasses: [{ id: 'own', name: 'Plant', limitKg: 1.5 }],
}

async function populated() {
  const db = await open()
  await db.settings.add(settings)
  await db.robots.bulkAdd([V2_ROBOT, { ...V2_ROBOT, id: 'second', name: 'Trashed', deletedAt: '2026-12-04T00:00:00.000Z' }])
  await setCover(V2_ROBOT.id, image('cover'), db)
  return db
}

const contents = async (db: WorkshopDb) => ({
  robots: await db.robots.orderBy('id').toArray(),
  settings: (await db.settings.toArray()).map((row) => ({ ...row, lastBackupAt: undefined })),
  images: await db.images.orderBy('id').toArray(),
})
const text = (file: unknown) => JSON.stringify(file)

describe('round trip', () => {
  it('export, clear and restore reproduces every record and image byte', async () => {
    const source = await populated()
    const before = await contents(source)
    const file = parseBackup(text(await exportWorkspace('dark', source)))
    expect(file.data.theme).toBe('dark')

    const empty = await open()
    await restoreWorkspace(file, 'system', { backedUpAt: file.exportedAt }, empty)
    expect(await contents(empty)).toEqual(before)
    expect(new Uint8Array((await empty.images.get('cover'))!.bytes)).toEqual(new Uint8Array(png(7)))
    expect((await empty.settings.get('app'))!.lastBackupAt).toBe(file.exportedAt)
    expect(await empty.snapshots.count()).toBe(0)
  })

  it('handles an empty workspace', async () => {
    const file = parseBackup(text(await exportWorkspace('system', await open())))
    const db = await populated()
    await restoreWorkspace(file, 'light', {}, db)
    expect(await db.robots.count()).toBe(0)
    // The replaced data, including its image, is still in the safety copy.
    expect(await db.images.count()).toBe(1)
  })
})

describe('invalid files', () => {
  const valid = async () => (await exportWorkspace('system', await populated())) as BackupFile
  const rejects = (value: string, message: RegExp) => {
    expect(() => parseBackup(value)).toThrow(BackupError)
    expect(() => parseBackup(value)).toThrow(message)
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the point is to break the shape
  const changed = async (change: (file: any) => void) => {
    const file = structuredClone(await valid())
    change(file)
    return text(file)
  }

  it('rejects damaged and foreign files', async () => {
    rejects('', /damaged/)
    rejects(text(await valid()).slice(0, 80), /damaged/)
    rejects('null', /not a Golden Workshop/)
    rejects('[]', /not a Golden Workshop/)
    rejects('{"format":"golden-calculator"}', /not a Golden Workshop/)
  })

  it('rejects unsupported versions', async () => {
    rejects(await changed((f) => (f.formatVersion = 3)), /newer version/)
    rejects(await changed((f) => (f.formatVersion = 0)), /not supported/)
    rejects(await changed((f) => delete f.formatVersion), /not supported/)
  })

  it('rejects missing, invalid and unknown fields, naming where', async () => {
    rejects(await changed((f) => delete f.data.robots[0].name), /data\.robots\.0\.name/)
    rejects(await changed((f) => delete f.data.images), /data\.images/)
    rejects(await changed((f) => delete f.exportedAt), /exportedAt/)
    rejects(await changed((f) => (f.data.robots[0].weightLimitKg = -1)), /weightLimitKg/)
    rejects(await changed((f) => (f.data.robots[0].cadUrl = 'javascript:alert(1)')), /cadUrl/)
    rejects(await changed((f) => (f.data.robots[0].surprise = 1)), /data\.robots\.0/)
  })

  it('rejects duplicate identifiers and names them', async () => {
    rejects(await changed((f) => f.data.robots.push(f.data.robots[0])), /robot ID: /)
    rejects(await changed((f) => f.data.images.push(f.data.images[0])), /image ID: cover/)
    rejects(await changed((f) => f.data.settings.weightClasses.push(f.data.settings.weightClasses[0])), /weight class ID: own/)
  })

  it('rejects missing or damaged images', async () => {
    rejects(await changed((f) => (f.data.images = [])), /missing from the backup/)
    rejects(await changed((f) => (f.data.images[0].data = '***')), /images\.0\.data/)
    rejects(await changed((f) => (f.data.images[0].data = toBase64(new Uint8Array([1, 2, 3, 4]).buffer))), /damaged or oversized image/)
  })
})

describe('storage failures', () => {
  async function incoming() {
    const other = await open()
    await other.robots.add({ ...V2_ROBOT, id: 'incoming', name: 'Incoming' })
    return parseBackup(text(await exportWorkspace('system', other)))
  }
  const failOn = (db: WorkshopDb, table: 'snapshots' | 'settings') =>
    db.table(table).hook('creating', () => {
      throw new DOMException('full', 'QuotaExceededError')
    })

  it('changes nothing if the safety copy cannot be written', async () => {
    const db = await populated()
    const before = await contents(db)
    failOn(db, 'snapshots')
    await expect(restoreWorkspace(await incoming(), 'system', {}, db)).rejects.toThrow(SafetyCopyError)
    expect(await contents(db)).toEqual(before)
    // Allowed only when the caller says the user already has a download.
    await restoreWorkspace(await incoming(), 'system', { skipSafetyCopy: true }, db)
    expect((await db.robots.toArray()).map((r) => r.name)).toEqual(['Incoming'])
  })

  it('rolls the whole restore back if a write fails part way', async () => {
    const db = await populated()
    const before = await contents(db)
    // Settings are written last, after robots and images.
    failOn(db, 'settings')
    await expect(restoreWorkspace(await incoming(), 'system', {}, db)).rejects.toThrow()
    expect(await contents(db)).toEqual(before)
  })
})

describe('safety copies', () => {
  it('never nest, keep five, and restore with their images', async () => {
    const db = await populated()
    const original = await contents(db)
    for (let i = 0; i < 8; i++) {
      await updateRobot(V2_ROBOT.id, { notes: `round ${i}` }, db)
      await restoreWorkspace(parseBackup(text(await exportWorkspace('system', db))), 'system', {}, db)
    }
    const copies = await db.snapshots.toArray()
    expect(copies).toHaveLength(5)
    for (const copy of copies) expect(Object.keys(copy)).not.toContain('snapshots')
    expect(text(await exportWorkspace('system', db))).not.toContain('"snapshots"')
    expect(await db.images.count()).toBe(1)

    await setCover(V2_ROBOT.id, null, db)
    await takeSnapshot('restore', 'light', db)
    expect(await db.images.count()).toBe(1)
    const oldest = (await db.snapshots.orderBy('createdAt').first())!
    await restoreWorkspace(await snapshotToBackup(oldest, 'system', db), 'system', {}, db)
    expect((await db.robots.get(V2_ROBOT.id))!.coverImageId).toBe('cover')
    expect((await contents(db)).images).toEqual(original.images)
  })

  it('removes images only when nothing refers to them', async () => {
    const db = await open()
    await db.robots.add(V2_ROBOT)
    await setCover(V2_ROBOT.id, image('a'), db)
    const copy = await duplicateRobot(V2_ROBOT.id, db)
    await setCover(V2_ROBOT.id, image('b', 9), db)
    expect(await db.images.count()).toBe(2)
    await trashRobot(copy, db)
    await deleteRobotForever(copy, db)
    expect(await db.images.toCollection().primaryKeys()).toEqual(['b'])
  })
})

describe('helpers', () => {
  it('names files by date', () => {
    expect(backupFileName(new Date(2026, 0, 5, 9, 7))).toBe('golden-workshop-backup-2026-01-05-0907.gworkshop')
  })

  it('reminds gently', () => {
    const now = Date.parse('2026-12-20T00:00:00.000Z')
    const old = '2026-12-01T00:00:00.000Z'
    expect(needsBackupReminder(null, [], now)).toBe(false)
    expect(needsBackupReminder(null, [old], now)).toBe(true)
    expect(needsBackupReminder(old, ['2026-11-30T00:00:00.000Z'], now)).toBe(false)
    expect(needsBackupReminder(old, ['2026-12-02T00:00:00.000Z'], now)).toBe(true)
    expect(needsBackupReminder('2026-12-18T00:00:00.000Z', ['2026-12-19T00:00:00.000Z'], now)).toBe(false)
  })

  it('sizes and identifies images', () => {
    expect(fitWithin(4000, 3000, 1600)).toEqual({ width: 1600, height: 1200 })
    expect(fitWithin(800, 600, 1600)).toEqual({ width: 800, height: 600 })
    expect(sniffImageType(png(1))).toBe('image/png')
    expect(sniffImageType(new ArrayBuffer(2))).toBeNull()
  })
})

describe('BOM lines in a backup (format version 2)', () => {
  const at = (n: number) => ({ ...newLine(V2_ROBOT.id, `Line ${n}`, null, n), id: `line-${n}` })
  const withLines = async (lines: object[], change: (f: { formatVersion?: number; data: { bomItems?: unknown } }) => void = () => undefined) => {
    const file = JSON.parse(text(await exportWorkspace('system', await populated())))
    file.data.bomItems = lines
    change(file)
    return text(file)
  }

  it('is written as version 2, and a device workspace has no lines', async () => {
    const file = await exportWorkspace('system', await populated())
    expect(file.formatVersion).toBe(2)
    expect(file.data.bomItems).toEqual([])
  })

  it('opens a version 1 file, which has no BOM lines', async () => {
    const old = JSON.parse(text(await exportWorkspace('system', await populated())))
    old.formatVersion = 1
    delete old.data.bomItems
    expect(parseBackup(text(old)).data.bomItems).toEqual([])
  })

  it('keeps lines exactly, including nested ones', async () => {
    const parent = at(1)
    const child = { ...at(2), parentId: parent.id, quantity: 2.5, price: { minor: 1999, currency: 'EUR' }, attributes: [{ name: 'KV', type: 'number', value: 1900, unit: '' }] }
    expect(parseBackup(await withLines([parent, child])).data.bomItems).toEqual([parent, child])
  })

  it('rejects lines that point nowhere, repeat, loop or run too deep, naming the problem', async () => {
    const bad = async (lines: object[]) => parseBackup(await withLines(lines))
    await expect(bad([{ ...at(1), robotId: 'nobody' }])).rejects.toThrow(/robot that is not in the backup/)
    await expect(bad([{ ...at(1), parentId: 'missing' }])).rejects.toThrow(/not in the backup/)
    await expect(bad([at(1), at(1)])).rejects.toThrow(/repeats a BOM line ID/)
    await expect(bad([{ ...at(1), parentId: 'line-2' }, { ...at(2), parentId: 'line-1' }])).rejects.toThrow(/loop/)
    const chain = Array.from({ length: 11 }, (_, i) => ({ ...at(i + 1), parentId: i ? `line-${i}` : null }))
    await expect(bad(chain)).rejects.toThrow(/levels deep/)
    await expect(bad([{ ...at(1), quantity: 0 }])).rejects.toThrow(/data\.bomItems\.0\.quantity/)
    await expect(bad([{ ...at(1), extra: true }])).rejects.toThrow(/data\.bomItems/)
  })
})
