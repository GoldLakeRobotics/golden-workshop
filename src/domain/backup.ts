// The .gworkshop file format (SPECIFICATION.md section 13). Pure: parsing and checking only.
import { z } from 'zod'
import { MAX_DEPTH, MAX_LINES, Tree, lineSchema, type BomLine } from './bom'
import { MAX_IMAGE_BYTES, sniffImageType } from './image'
import { robotSchema } from './robot'
import { LENGTH_UNITS, MASS_UNITS } from './units'

export const BACKUP_FORMAT = 'golden-workshop/workspace'
/** Raise this when the shape changes, and convert older files in parseBackup. Version 2 added BOM lines. */
export const BACKUP_VERSION = 2
export const MAX_BACKUP_BYTES = 256 * 1024 * 1024

const weightClassSchema = z.strictObject({ id: z.string().min(1), name: z.string().min(1), limitKg: z.number().positive() })

export const backupSettingsSchema = z.strictObject({
  robotMassUnit: z.enum(MASS_UNITS).optional(),
  partMassUnit: z.enum(MASS_UNITS).optional(),
  lengthUnit: z.enum(LENGTH_UNITS).optional(),
  currency: z.string().regex(/^[A-Z]{3}$/).optional(),
  weightClasses: z.array(weightClassSchema).optional(),
})
export type BackupSettings = z.infer<typeof backupSettingsSchema>

const imageSchema = z.strictObject({
  id: z.string().min(1),
  type: z.enum(['image/webp', 'image/jpeg', 'image/png']),
  width: z.int().positive(),
  height: z.int().positive(),
  createdAt: z.string(),
  updatedAt: z.string(),
  data: z.base64(),
})

const fileSchema = z.strictObject({
  format: z.literal(BACKUP_FORMAT),
  // Files from version 1 have no BOM lines and open as before.
  formatVersion: z.union([z.literal(1), z.literal(2)]),
  appVersion: z.string(),
  exportedAt: z.iso.datetime(),
  data: z.strictObject({
    robots: z.array(robotSchema.strict()),
    settings: backupSettingsSchema,
    theme: z.enum(['system', 'light', 'dark']),
    images: z.array(imageSchema),
    bomItems: z.array(lineSchema.strict()).default([]),
  }),
})
export type BackupFile = z.infer<typeof fileSchema>

export class BackupError extends Error {}

export function toBase64(bytes: ArrayBuffer): string {
  const view = new Uint8Array(bytes)
  let text = ''
  for (let i = 0; i < view.length; i += 0x8000) text += String.fromCharCode(...view.subarray(i, i + 0x8000))
  return btoa(text)
}

export function fromBase64(data: string): ArrayBuffer {
  const text = atob(data)
  const view = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) view[i] = text.charCodeAt(i)
  return view.buffer
}

/** Every line belongs to a robot of the file, hangs from a line of the same robot, and nothing loops or runs too deep. */
function checkLines(lines: BomLine[], robotIds: Set<string>) {
  const byRobot = new Map<string, BomLine[]>()
  for (const line of lines) {
    if (!robotIds.has(line.robotId)) throw new BackupError(`The BOM line “${line.name}” belongs to a robot that is not in the backup.`)
    byRobot.set(line.robotId, [...(byRobot.get(line.robotId) ?? []), line])
  }
  for (const list of byRobot.values()) {
    if (list.length > MAX_LINES) throw new BackupError(`A robot in the backup has more than ${MAX_LINES} BOM lines.`)
    const ids = new Set(list.map((l) => l.id))
    const stray = list.find((l) => l.parentId !== null && !ids.has(l.parentId))
    if (stray) throw new BackupError(`The BOM line “${stray.name}” hangs from a line that is not in the backup.`)
    const tree = new Tree(list)
    if (tree.children(null).reduce((n, root) => n + tree.subtree(root.id).length, 0) !== list.length) throw new BackupError('The BOM lines in the backup contain a loop.')
    if (list.some((l) => tree.depth(l) > MAX_DEPTH)) throw new BackupError(`The backup nests BOM lines more than ${MAX_DEPTH} levels deep.`)
  }
}

const duplicates = (ids: string[]) => [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))]

/** Checks everything before anything is written. Throws BackupError with a message for the user. */
export function parseBackup(text: string): BackupFile {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new BackupError('This file is damaged or is not a backup: it could not be read.')
  }
  const envelope = raw as { format?: unknown; formatVersion?: unknown } | null
  if (typeof envelope !== 'object' || envelope?.format !== BACKUP_FORMAT)
    throw new BackupError('This is not a Golden Workshop workspace backup.')
  if (typeof envelope.formatVersion === 'number' && envelope.formatVersion > BACKUP_VERSION)
    throw new BackupError('This backup was made by a newer version of Golden Workshop. Update the app, then try again.')
  if (envelope.formatVersion !== 1 && envelope.formatVersion !== 2) throw new BackupError('This backup version is not supported.')

  const parsed = fileSchema.safeParse(raw)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!
    throw new BackupError(`The backup is incomplete or invalid at “${issue.path.join('.')}”: ${issue.message}`)
  }
  const { robots, settings, images, bomItems } = parsed.data.data

  for (const [kind, ids] of [
    ['robot', robots.map((r) => r.id)],
    ['image', images.map((i) => i.id)],
    ['BOM line', bomItems.map((l) => l.id)],
    ['weight class', (settings.weightClasses ?? []).map((c) => c.id)],
  ] as const) {
    const repeated = duplicates(ids)
    if (repeated.length) throw new BackupError(`The backup repeats a ${kind} ID: ${repeated.slice(0, 5).join(', ')}`)
  }

  const imageIds = new Set(images.map((i) => i.id))
  const orphan = robots.find((r) => r.coverImageId !== null && !imageIds.has(r.coverImageId))
  if (orphan) throw new BackupError(`The cover image for “${orphan.name}” is missing from the backup.`)

  checkLines(bomItems, new Set(robots.map((r) => r.id)))

  for (const image of images) {
    const bytes = fromBase64(image.data)
    if (bytes.byteLength > MAX_IMAGE_BYTES || sniffImageType(bytes) !== image.type)
      throw new BackupError('The backup contains a damaged or oversized image.')
  }
  return parsed.data
}

export function backupFileName(date: Date, label = 'backup'): string {
  const two = (n: number) => String(n).padStart(2, '0')
  const day = `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`
  return `golden-workshop-${label}-${day}-${two(date.getHours())}${two(date.getMinutes())}.gworkshop`
}

const REMIND_AFTER_MS = 7 * 24 * 60 * 60 * 1000

/** Gentle: only when there is something to lose, and a week has passed with unsaved changes. */
export function needsBackupReminder(lastBackupAt: string | null, robotUpdates: string[], now = Date.now()): boolean {
  if (robotUpdates.length === 0) return false
  if (lastBackupAt === null) return true
  return now - Date.parse(lastBackupAt) >= REMIND_AFTER_MS && robotUpdates.some((u) => u > lastBackupAt)
}

export function describeAge(iso: string, now = Date.now()): string {
  const days = Math.floor((now - Date.parse(iso)) / (24 * 60 * 60 * 1000))
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`
}
