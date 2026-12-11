// The cloud workspace: Neon holds the only copy, the app keeps what it has fetched in memory (specification section 23).
// Nothing here is written to the device. Every change is sent with the version the person saw, so a newer change made
// elsewhere is reported, never overwritten; and input that has not been saved is kept until it has.
import { useSyncExternalStore } from 'react'
import { z } from 'zod'
import { copyName, robotInputSchema, robotSchema, type Robot, type RobotInput } from '../domain/robot'
import { defaultSettings, type Settings } from '../domain/settings'
import { getAccountState, refreshAccount, setSignInGuard, subscribeAccount } from './account'
import { readIdentity } from './accountDb'
import { authed } from './api'
import { cloudEnabled } from './config'
import { AccountError } from './errors'

export type SaveState = 'unsaved' | 'saving' | 'failed' | 'conflict'
/** A robot as the screens see it: the stored record with any unsaved input laid over it. */
export type CloudRobot = Robot & { version: number; save?: SaveState; saveError?: string }
type Fields = Partial<Omit<Robot, 'id' | 'createdAt' | 'updatedAt' | 'coverImageId'>>

interface Pending {
  changes: Fields
  /** The version the person was looking at when they started typing. */
  base: number
  state: SaveState
  error?: string
  /** The stored record, when a save was refused because it had changed. */
  latest?: CloudRobot
  /** The person chose Save mine over it, and the record had changed once more. */
  again?: boolean
  firstAt: number
}

export interface CloudSnapshot {
  phase: 'idle' | 'loading' | 'ready' | 'unavailable'
  problem: string
  workspaceId: string | null
  robots: CloudRobot[]
  settings: Settings | null
  connection: 'online' | 'disconnected'
  sessionEnded: boolean
  /** Records with input that is not yet saved. */
  unsaved: number
  lastSavedAt: string | null
}

/** A save was refused because the record changed since the person saw it. */
export class ConflictError extends AccountError {
  latest: CloudRobot
  constructor(message: string, latest: CloudRobot) {
    super('VERSION_CONFLICT', message)
    this.latest = latest
  }
}

const storedRobot = robotSchema.extend({ version: z.int().positive() })
const parse = (raw: unknown): CloudRobot => storedRobot.parse(raw)
const settingsRecord = z.object({ currency: z.string(), weightClasses: z.array(z.object({ id: z.string(), name: z.string(), limitKg: z.number() })), version: z.int() })
const unitPrefs = z.object({ robotMassUnit: z.string(), partMassUnit: z.string(), lengthUnit: z.string() }).partial()

const DEBOUNCE_MS = 1500
const MAX_WAIT_MS = 10_000
const SESSION_CODES = ['SESSION_ENDED', 'UNAUTHORIZED', 'SIGN_IN_REQUIRED']
const OFFLINE_MESSAGE = 'You are disconnected. Cloud projects cannot be edited until the connection returns.'

// ---- State. Only emit() publishes it.
let phase: CloudSnapshot['phase'] = 'idle'
let problem = ''
let workspaceId: string | null = null
let connection: CloudSnapshot['connection'] = 'online'
let sessionEnded = false
let lastSavedAt: string | null = null
let settings: Settings | null = null
let settingsVersion = 0
let owner: string | null = null
const server = new Map<string, CloudRobot>()
const pending = new Map<string, Pending>()
const chains = new Map<string, Promise<unknown>>()
const own = new Map<string, Set<number>>()
const madeHere = new Map<string, number>()
const timers = new Map<string, number>()
let refreshing: Promise<void> | null = null
let refreshedAt = 0

/** The BOM store (src/cloud/bom.ts) joins in here, so one connection, one session and one unsaved count serve both. */
export interface CloudHooks {
  unsaved: () => number
  flush: () => Promise<unknown>
  retry: () => void
  /** Signing out or switching person: everything held in memory goes. */
  reset: () => void
  /** Unsaved input is dropped but what was fetched stays. */
  discard: () => void
  robotRemoved: (id: string) => void
}
const hooks: CloudHooks[] = []
export const joinCloud = (hook: CloudHooks) => void hooks.push(hook)
const unsavedCount = () => pending.size + hooks.reduce((n, h) => n + h.unsaved(), 0)

const listeners = new Set<() => void>()
let snapshot: CloudSnapshot = build()

function overlay(record: CloudRobot): CloudRobot {
  const p = pending.get(record.id)
  return p ? { ...record, ...p.changes, save: p.state, saveError: p.error } : record
}
function build(): CloudSnapshot {
  return {
    phase, problem, workspaceId, settings, connection, sessionEnded, lastSavedAt,
    robots: [...server.values()].map(overlay),
    unsaved: unsavedCount(),
  }
}
function emit() {
  snapshot = build()
  listeners.forEach((listener) => listener())
}
export { emit as emitCloud }
export const getCloud = () => snapshot
export const subscribeCloud = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
export const useCloud = () => useSyncExternalStore(subscribeCloud, getCloud)
export const hasUnsaved = () => unsavedCount() > 0

// ---- Talking to the service.
const offline = () => new AccountError('OFFLINE', OFFLINE_MESSAGE)

/** Records what a failure says about the connection and the session, then passes it on. */
type CallOptions = NonNullable<Parameters<typeof authed>[1]>
export async function api<T>(path: string, options: CallOptions = {}): Promise<T> {
  try {
    const result = await authed<T>(path, options)
    if (connection !== 'online' || sessionEnded) {
      connection = 'online'
      sessionEnded = false
      emit()
    }
    return result
  } catch (error) {
    if (error instanceof AccountError) {
      if (error.code === 'OFFLINE' && connection !== 'disconnected') {
        connection = 'disconnected'
        emit()
      } else if (SESSION_CODES.includes(error.code)) {
        sessionEnded = true
        emit()
        void refreshAccount()
      }
    }
    throw error
  }
}

export function writable() {
  if (connection === 'disconnected') throw offline()
  if (!workspaceId) throw new AccountError('OFFLINE', 'The cloud workspace is not open.')
  return workspaceId
}
export const canEdit = (s: CloudSnapshot) => s.phase === 'ready' && s.connection === 'online' && !s.sessionEnded

export function reasonFor(error: unknown): string {
  if (error instanceof AccountError && SESSION_CODES.includes(error.code)) return 'Your session has ended. Sign in again and this will be saved.'
  return error instanceof Error ? error.message : 'Not saved.'
}

// ---- Loading and refreshing.
function settingsFrom(record: z.infer<typeof settingsRecord>, preferences: unknown): Settings {
  const units = unitPrefs.safeParse(preferences)
  return { ...defaultSettings(navigator.language), ...(units.success ? units.data : {}), currency: record.currency, weightClasses: record.weightClasses } as Settings
}

export async function refresh(): Promise<void> {
  if (!cloudEnabled) return
  refreshing ??= doRefresh().finally(() => (refreshing = null))
  return refreshing
}

async function doRefresh() {
  const started = Date.now()
  if (phase !== 'ready') {
    phase = 'loading'
    problem = ''
    emit()
  }
  try {
    const { workspaces } = await api<{ workspaces: { id: string; kind: string }[] }>('/v1/workspaces')
    const home = workspaces.find((w) => w.kind === 'personal') ?? workspaces[0]
    if (!home) throw new AccountError('NOT_FOUND', 'Your workspace is not ready yet. Try again in a moment.')
    const [robots, settingsRaw, me] = await Promise.all([
      api<{ robots: unknown[] }>(`/v1/workspaces/${home.id}/robots`),
      api<unknown>(`/v1/workspaces/${home.id}/settings`),
      api<{ preferences: unknown }>('/v1/me'),
    ])
    workspaceId = home.id
    const fetched = new Map(robots.robots.map(parse).map((r) => [r.id, r]))
    // A refresh that was already under way when something was saved here must not put back older data, or drop new robots.
    for (const [id, record] of fetched) {
      const current = server.get(id)
      if (!current || record.version >= current.version) server.set(id, record)
    }
    for (const id of [...server.keys()]) if (!fetched.has(id) && (madeHere.get(id) ?? 0) < started) server.delete(id)
    const record = settingsRecord.parse(settingsRaw)
    if (record.version >= settingsVersion) {
      settingsVersion = record.version
      settings = settingsFrom(record, me.preferences)
    }
    phase = 'ready'
    problem = ''
    refreshedAt = Date.now()
  } catch (error) {
    if (phase !== 'ready') {
      phase = 'unavailable'
      problem = error instanceof AccountError && error.code === 'OFFLINE' ? OFFLINE_MESSAGE.replace('edited', 'opened') : reasonFor(error)
    }
  }
  emit()
}

/** A save by the BOM store counts as the workspace's last save. */
export function markSaved() {
  lastSavedAt = new Date().toISOString()
}

export function resetCloud() {
  for (const timer of timers.values()) window.clearTimeout(timer)
  timers.clear(); chains.clear(); own.clear(); madeHere.clear(); server.clear(); pending.clear(); pictures.clear()
  phase = 'idle'; problem = ''; workspaceId = null; settings = null; settingsVersion = 0
  connection = 'online'; sessionEnded = false; lastSavedAt = null; refreshedAt = 0
  hooks.forEach((h) => h.reset())
  emit()
}

// ---- Saving. Requests for one record go one at a time, in order.
function enqueue<T>(key: string, work: () => Promise<T>): Promise<T> {
  const next = (chains.get(key) ?? Promise.resolve()).then(work, work)
  chains.set(key, next.catch(() => undefined))
  return next
}

/** Versions this tab produced itself are not other people's changes. */
function effectiveBase(id: string, base: number): number {
  const mine = own.get(id)
  let version = base
  while (mine?.has(version + 1)) version++
  return version
}

function store(record: CloudRobot) {
  const current = server.get(record.id)
  if (!current || record.version >= current.version) server.set(record.id, record)
}

async function patch(id: string, changes: Fields, base: number): Promise<CloudRobot> {
  const ws = writable()
  try {
    return saved(await api(`/v1/workspaces/${ws}/robots/${id}`, { method: 'PATCH', body: { version: effectiveBase(id, base), changes } }))
  } catch (error) {
    throw asConflict(error, 'robot')
  }
}

/** Takes in the record a change of ours produced. */
function saved(raw: unknown): CloudRobot {
  const record = parse(raw)
  const mine = own.get(record.id) ?? new Set<number>()
  mine.add(record.version)
  own.set(record.id, mine)
  store(record)
  lastSavedAt = new Date().toISOString()
  return record
}

function asConflict(error: unknown, what: string): unknown {
  if (error instanceof AccountError && error.code === 'VERSION_CONFLICT') {
    const current = (error.data as { current?: unknown } | null)?.current
    const latest = what === 'robot' ? storedRobot.safeParse(current) : null
    if (latest?.success) {
      store(latest.data)
      return new ConflictError(error.message, latest.data)
    }
  }
  return error
}

/** Saves now and tells the caller how it went: for buttons and forms, which keep their own input until it works. */
export function save(id: string, changes: Fields, base?: number): Promise<CloudRobot> {
  return enqueue(id, async () => {
    const current = server.get(id)
    if (!current) throw new AccountError('NOT_FOUND', 'This robot no longer exists.')
    const record = await patch(id, changes, base ?? current.version)
    emit()
    return record
  }).catch((error) => {
    emit()
    throw error
  })
}

/** Input that saves by itself (notes). It is kept here, so leaving the page or a failed save never loses it. */
export function edit(id: string, changes: Fields) {
  const record = server.get(id)
  if (!record || !canEdit(snapshot)) return
  let p = pending.get(id)
  if (!p) {
    p = { changes: {}, base: record.version, state: 'unsaved', firstAt: Date.now() }
    pending.set(id, p)
  }
  Object.assign(p.changes, changes)
  if (p.state === 'failed') p.state = 'unsaved'
  emit()
  if (p.state === 'conflict') return
  window.clearTimeout(timers.get(id))
  timers.set(id, window.setTimeout(() => void flush(id), Math.max(0, Math.min(DEBOUNCE_MS, p.firstAt + MAX_WAIT_MS - Date.now()))))
}

export function flush(id: string): Promise<void> {
  window.clearTimeout(timers.get(id))
  timers.delete(id)
  return enqueue(id, async () => {
    const p = pending.get(id)
    if (!p || p.state === 'conflict' || p.state === 'saving') return
    const sent = { ...p.changes }
    p.state = 'saving'
    p.error = undefined
    emit()
    try {
      const record = await patch(id, sent, p.base)
      const now = pending.get(id)
      if (!now) return emit() // the person chose Use the latest while this was being sent
      now.again = false
      // Whatever was typed while this was in flight stays pending; what was sent is done.
      for (const key of Object.keys(sent) as (keyof Fields)[]) if (now.changes[key] === sent[key]) delete now.changes[key]
      now.base = record.version
      now.firstAt = Date.now()
      if (Object.keys(now.changes).length) {
        now.state = 'unsaved'
        emit()
        void flush(id)
      } else {
        pending.delete(id)
        emit()
      }
    } catch (error) {
      if (error instanceof ConflictError) {
        p.state = 'conflict'
        p.latest = error.latest
        p.error = p.again ? 'This robot changed again before your edit could be saved. Nothing was overwritten. Choose again.' : error.message
      } else {
        p.state = 'failed'
        p.error = reasonFor(error)
      }
      emit()
    }
  })
}

export const flushAll = () => Promise.all([...[...pending.keys()].map(flush), ...hooks.map((h) => h.flush())]).then(() => undefined)

/** Sends again what failed: after signing in again, when the connection returns, or on request. */
export function retryAll() {
  hooks.forEach((h) => h.retry())
  for (const [id, p] of pending) {
    if (p.state === 'failed') {
      p.state = 'unsaved'
      p.error = undefined
      void flush(id)
    }
  }
}

/** Drops everything unsaved: used when signing out or switching person after the warning. */
export function discardUnsaved() {
  for (const timer of timers.values()) window.clearTimeout(timer)
  timers.clear()
  pending.clear()
  hooks.forEach((h) => h.discard())
  emit()
}

/** Drops the person's unsaved edit and shows the stored record. */
export function takeLatest(id: string) {
  pending.delete(id)
  emit()
}

/** Sends the person's edit again, conditioned on the latest version: if that moved again, they are asked again. */
export function saveMineOverIt(id: string) {
  const p = pending.get(id)
  if (!p?.latest) return
  p.base = p.latest.version
  p.latest = undefined
  p.again = true
  p.state = 'unsaved'
  p.error = undefined
  void flush(id)
}

// ---- Cover images. Bytes are kept in memory only, like everything else here; an image never changes once stored.
const pictures = new Map<string, Promise<ArrayBuffer>>()
const RETRY_MS = 15_000

/** Many pictures in a row (a backup, a copy) can meet the request limit: wait and carry on. */
export async function patiently<T>(call: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await call()
    } catch (error) {
      if (attempt > 4 || !(error instanceof AccountError) || error.code !== 'RATE_LIMITED') throw error
      await new Promise((resolve) => window.setTimeout(resolve, RETRY_MS))
    }
  }
}

export function coverBytes(imageId: string): Promise<ArrayBuffer> {
  const known = pictures.get(imageId)
  if (known) return known
  const loading = patiently(() => api<ArrayBuffer>(`/v1/workspaces/${workspaceId}/images/${imageId}`, { binary: true }))
  pictures.set(imageId, loading)
  loading.catch(() => pictures.delete(imageId))
  return loading
}

/** The same image id sent twice counts once, so pressing Save again after a lost answer is safe. */
export function uploadCover(id: string, image: { id: string; bytes: ArrayBuffer }): Promise<void> {
  return changeCover(id, (ws, version) =>
    patiently(() => api(`/v1/workspaces/${ws}/robots/${id}/cover?version=${version}&image=${image.id}`, { method: 'PUT', webp: image.bytes })),
  ).then(() => void pictures.set(image.id, Promise.resolve(image.bytes)))
}

export const removeCover = (id: string): Promise<void> =>
  changeCover(id, (ws, version) => api(`/v1/workspaces/${ws}/robots/${id}/cover?version=${version}`, { method: 'DELETE' }))

function changeCover(id: string, send: (ws: string, version: number) => Promise<unknown>): Promise<void> {
  return enqueue(id, async () => {
    const ws = writable()
    const record = server.get(id)
    if (!record) throw new AccountError('NOT_FOUND', 'This robot no longer exists.')
    try {
      saved(await send(ws, effectiveBase(id, record.version)))
    } catch (error) {
      throw asConflict(error, 'robot')
    } finally {
      emit()
    }
  })
}

// ---- Robots.
export async function createRobot(input: RobotInput, id: string = crypto.randomUUID(), notes = ''): Promise<string> {
  const ws = writable()
  const body = { id, ...robotInputSchema.parse(input), ...(notes && { notes }) }
  madeHere.set(id, Date.now())
  const record = parse(await api(`/v1/workspaces/${ws}/robots`, { method: 'POST', body }))
  store(record)
  lastSavedAt = new Date().toISOString()
  emit()
  return id
}

export async function duplicateRobot(id: string): Promise<string> {
  const source = snapshot.robots.find((r) => r.id === id)
  if (!source) throw new AccountError('NOT_FOUND', 'This robot no longer exists.')
  const { name, description, weightClassId, weightLimitKg, budget, status, cadUrl, notes } = source
  const names = snapshot.robots.map((r) => r.name)
  const copy = await createRobot({ name: copyName(name, names), description, weightClassId, weightLimitKg, budget, status, cadUrl }, undefined, notes)
  if (source.coverImageId) {
    try {
      await uploadCover(copy, { id: crypto.randomUUID(), bytes: await coverBytes(source.coverImageId) })
    } catch (error) {
      throw new AccountError('REFUSED', `The copy was made without its picture. ${reasonFor(error)}`)
    }
  }
  return copy
}

export function deleteRobotForever(id: string): Promise<void> {
  return enqueue(id, async () => {
    const ws = writable()
    const record = server.get(id)
    if (!record) return
    try {
      await api(`/v1/workspaces/${ws}/robots/${id}?version=${effectiveBase(id, record.version)}`, { method: 'DELETE' })
    } catch (error) {
      emit()
      throw asConflict(error, 'robot')
    }
    server.delete(id)
    pending.delete(id)
    hooks.forEach((h) => h.robotRemoved(id))
    emit()
  })
}

// ---- Settings.
export function saveSettings(changes: Partial<Settings>): Promise<void> {
  return enqueue('settings', async () => {
    const ws = writable()
    const { robotMassUnit, partMassUnit, lengthUnit, ...workspace } = changes
    const units = Object.fromEntries(Object.entries({ robotMassUnit, partMassUnit, lengthUnit }).filter(([, v]) => v !== undefined))
    if (Object.keys(units).length) await api('/v1/me', { method: 'PATCH', body: { preferences: units } })
    if (Object.keys(workspace).length) {
      try {
        const record = settingsRecord.parse(await api(`/v1/workspaces/${ws}/settings`, { method: 'PATCH', body: { version: settingsVersion, changes: workspace } }))
        settingsVersion = record.version
      } catch (error) {
        if (error instanceof AccountError && error.code === 'VERSION_CONFLICT') {
          await doRefresh()
          throw new AccountError('VERSION_CONFLICT', 'These settings were changed on another device. They have been reloaded; check them and try again.')
        }
        throw error
      }
    }
    settings = { ...(settings as Settings), ...changes }
    lastSavedAt = new Date().toISOString()
    emit()
  })
}

// ---- Copying robots in from the device or a backup file (specification section 24).
export interface ImportResult {
  copied: number
  skipped: string[]
}
export async function importRobots(robots: Robot[], options: { settings?: Partial<Settings> } = {}): Promise<ImportResult> {
  const ws = writable()
  const body = {
    robots: robots.map(({ id, name, description, weightClassId, weightLimitKg, budget, status, cadUrl, notes, archivedAt, deletedAt }) => ({
      id, name, description, weightClassId, weightLimitKg, budget, status, cadUrl, notes, archivedAt, deletedAt,
    })),
    ...(options.settings && {
      settings: {
        currency: options.settings.currency,
        weightClasses: options.settings.weightClasses,
        units: Object.fromEntries(
          (['robotMassUnit', 'partMassUnit', 'lengthUnit'] as const).flatMap((k) => (options.settings![k] ? [[k, options.settings![k]]] : [])),
        ),
      },
    }),
  }
  const result = await api<ImportResult>(`/v1/workspaces/${ws}/import`, { method: 'POST', body })
  await doRefresh()
  return result
}

// ---- Connection, focus and leaving.
let started = false
export function startCloud() {
  if (!cloudEnabled || started) return
  started = true
  setSignInGuard((email) => {
    const known = readIdentity()
    if (unsavedCount() > 0 && known && known.email.toLowerCase() !== email.toLowerCase())
      throw new AccountError('REFUSED', `Some changes in My workshop are not saved yet. Sign in as ${known.email} to save them, or discard them first.`)
  })
  subscribeAccount(() => {
    const account = getAccountState()
    if (account.kind === 'signed-out') return resetCloud()
    if (account.kind === 'session-ended') {
      if (!sessionEnded) {
        sessionEnded = true
        emit()
      }
      return
    }
    if (account.kind === 'signed-in') {
      // Someone else signing in on this device never sees the first person's records.
      if (owner && owner !== account.identity.id) resetCloud()
      owner = account.identity.id
      if (sessionEnded) {
        sessionEnded = false
        emit()
        retryAll()
        void refresh()
      }
    }
  })
  const reconnect = () => {
    if (phase === 'idle') return
    connection = 'online'
    emit()
    void refresh().then(retryAll)
  }
  window.addEventListener('online', reconnect)
  window.addEventListener('offline', () => {
    connection = 'disconnected'
    emit()
  })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void flushAll()
    else if (phase === 'ready' && Date.now() - refreshedAt > 60_000) void refresh()
  })
  window.addEventListener('pagehide', () => void flushAll())
  window.addEventListener('beforeunload', (event) => {
    if (unsavedCount() > 0) event.preventDefault()
  })
}

/** For the Try again button. */
export async function reconnect() {
  connection = 'online'
  emit()
  await refresh()
  retryAll()
}
