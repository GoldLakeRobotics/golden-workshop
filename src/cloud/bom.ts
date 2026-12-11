// BOM lines in the cloud workspace (specification sections 6 and 23). Like the robots, Neon holds the only copy and the
// app keeps what it fetched in memory. A change shows at once and is sent in the background, one robot at a time and in
// order, with the version the person saw; a newer change made elsewhere is reported, never overwritten.
import { useSyncExternalStore } from 'react'
import { z } from 'zod'
import { Tree, lineSchema, MAX_PER_REQUEST, copySubtree, type BomLine, type LineInput } from '../domain/bom'
import { AccountError } from './errors'
import { api, canEdit, emitCloud, getCloud, joinCloud, markSaved, patiently, reasonFor, writable } from './workspace'

export type LineSave = 'saving' | 'unsaved' | 'failed' | 'conflict'
/** A line as the screens see it: the stored record with any unsaved input laid over it. */
export type BomRow = BomLine & { version: number; save?: LineSave; saveError?: string; latest?: BomRow }
export type LineChanges = Partial<LineInput> & { parentId?: string | null; position?: number }

const stored = lineSchema.extend({ version: z.int().positive() })
type Stored = z.infer<typeof stored>
const parse = (raw: unknown): Stored => stored.parse(raw)

interface Pending {
  changes: LineChanges
  /** The version the person was looking at. */
  base: number
  state: LineSave
  error?: string
  latest?: Stored
  /** The person chose Save mine over it, and the line had changed once more. */
  again?: boolean
}
interface Creating {
  state: 'saving' | 'failed'
  error?: string
}
interface Robot {
  phase: 'loading' | 'ready' | 'unavailable'
  problem: string
  lines: Map<string, Stored>
  startedAt: number
}

const robots = new Map<string, Robot>()
const pending = new Map<string, Pending>()
const creating = new Map<string, Creating>()
const removing = new Set<string>()
/** The version a line reached when its creation was confirmed, for a delete that follows straight away. */
const confirmed = new Map<string, number>()
const madeHere = new Map<string, number>()
const chains = new Map<string, Promise<unknown>>()
let notice = ''

export interface BomView {
  phase: Robot['phase'] | 'idle'
  problem: string
  lines: BomRow[]
  notice: string
}
const views = new Map<string, BomView>()
const IDLE: BomView = { phase: 'idle', problem: '', lines: [], notice: '' }
const listeners = new Set<() => void>()
let version = 0

const overlay = (line: Stored): BomRow => {
  const p = pending.get(line.id)
  const c = creating.get(line.id)
  const base: BomRow = p ? { ...line, ...p.changes, save: p.state, saveError: p.error, latest: p.latest } : line
  return c ? { ...base, save: c.state === 'failed' ? 'failed' : 'saving', saveError: c.error } : base
}

function emit(touched?: string) {
  for (const id of touched ? [touched] : [...robots.keys()]) {
    const robot = robots.get(id)
    views.set(id, robot ? { phase: robot.phase, problem: robot.problem, notice, lines: [...robot.lines.values()].map(overlay) } : IDLE)
  }
  version++
  listeners.forEach((l) => l())
  emitCloud()
}
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}

/** The lines of one robot, loading them when first asked. */
export function useBom(robotId: string): BomView {
  useSyncExternalStore(subscribe, () => version)
  return views.get(robotId) ?? IDLE
}
export const dismissNotice = () => {
  notice = ''
  emit()
}
const tell = (message: string) => {
  notice = message
  emit()
}

// ---- One request at a time per robot, in the order the person made the changes.
function enqueue<T>(robotId: string, work: () => Promise<T>): Promise<T> {
  const next = (chains.get(robotId) ?? Promise.resolve()).then(work, work)
  chains.set(robotId, next.catch(() => undefined))
  return next
}
const path = (ws: string, robotId: string) => `/v1/workspaces/${ws}/robots/${robotId}/bom`

const conflictOf = (error: unknown): Stored | null => {
  if (error instanceof AccountError && error.code === 'VERSION_CONFLICT') {
    const current = stored.safeParse((error.data as { current?: unknown } | null)?.current)
    if (current.success) return current.data
  }
  return null
}

// ---- Loading.
export async function loadBom(robotId: string): Promise<void> {
  const ws = writableOrNull()
  if (!ws) return
  const startedAt = Date.now()
  let robot = robots.get(robotId)
  if (!robot) {
    robot = { phase: 'loading', problem: '', lines: new Map(), startedAt }
    robots.set(robotId, robot)
    emit(robotId)
  }
  try {
    const { lines } = await api<{ lines: unknown[] }>(path(ws, robotId))
    const fetched = new Map(lines.map(parse).map((l) => [l.id, l]))
    // A fetch that was already under way when something was saved here must not put back older data or drop new lines.
    for (const [id, line] of fetched) {
      const current = robot.lines.get(id)
      if (removing.has(id)) continue
      if (!current || line.version >= current.version) robot.lines.set(id, line)
    }
    for (const id of [...robot.lines.keys()]) {
      if (!fetched.has(id) && !creating.has(id) && (madeHere.get(id) ?? 0) < startedAt) {
        robot.lines.delete(id)
        pending.delete(id)
      }
    }
    robot.phase = 'ready'
    robot.problem = ''
  } catch (error) {
    if (robot.phase !== 'ready') {
      robot.phase = 'unavailable'
      robot.problem = reasonFor(error)
    }
  }
  emit(robotId)
}
const writableOrNull = () => {
  try {
    return writable()
  } catch {
    return null
  }
}

/** The lines of a robot as they are now, fetching them if they have not been (for copies and backups). */
export async function bomLines(robotId: string): Promise<BomRow[]> {
  if (robots.get(robotId)?.phase !== 'ready') {
    robots.delete(robotId)
    await loadBom(robotId)
  }
  const robot = robots.get(robotId)
  if (robot?.phase !== 'ready') throw new AccountError('OFFLINE', robot?.problem || 'The BOM could not be read.')
  return [...robot.lines.values()].map(overlay)
}

// ---- Creating.
const FIELDS = Object.keys(lineSchema.shape).filter((k) => k !== 'robotId')
/** Exactly the fields the service takes: nothing of the store's own bookkeeping (version, save state) goes along. */
function toBody(line: BomLine) {
  return Object.fromEntries(FIELDS.map((k) => [k, line[k as keyof BomLine]]))
}

/** Shows the new lines at once and saves them in the background. Parents must come before their sub-lines. */
export function createLines(robotId: string, lines: BomLine[]): Promise<void> {
  const robot = robots.get(robotId)
  if (!robot || !canEdit(getCloud())) return Promise.reject(new AccountError('OFFLINE', 'The BOM cannot be edited right now.'))
  for (const line of lines) {
    robot.lines.set(line.id, { ...line, version: 0 } as Stored)
    creating.set(line.id, { state: 'saving' })
    madeHere.set(line.id, Date.now())
  }
  emit(robotId)
  return sendCreate(robotId, lines.map((l) => l.id))
}

function sendCreate(robotId: string, ids: string[]): Promise<void> {
  return enqueue(robotId, async () => {
    const robot = robots.get(robotId)
    if (!robot) return
    const lines = ids.map((id) => robot.lines.get(id)).filter((l): l is Stored => !!l && creating.has(l.id))
    if (!lines.length) return
    try {
      const ws = writable()
      for (let i = 0; i < lines.length; i += MAX_PER_REQUEST) {
        const batch = lines.slice(i, i + MAX_PER_REQUEST)
        const answer = await patiently(() => api<{ lines: unknown[] }>(path(ws, robotId), { method: 'POST', body: { lines: batch.map((l) => toBody(l)) } }))
        for (const raw of answer.lines) {
          const line = parse(raw)
          creating.delete(line.id)
          confirmed.set(line.id, line.version)
          // What was typed into the line while it was being created is still pending and goes next.
          const p = pending.get(line.id)
          if (p) p.base = line.version
          if (!removing.has(line.id)) robot.lines.set(line.id, line)
        }
      }
      markSaved()
      emit(robotId)
      void flushRobot(robotId)
    } catch (error) {
      const message = reasonFor(error)
      for (const l of lines) if (creating.has(l.id)) creating.set(l.id, { state: 'failed', error: message })
      emit(robotId)
      throw error
    }
  })
}

// ---- Changing.
/** Sets one or more lines' values now; they save in the background. */
export function editLine(robotId: string, id: string, changes: LineChanges): void {
  editLines(robotId, [{ id, changes }])
}

export function editLines(robotId: string, items: { id: string; changes: LineChanges }[]): void {
  const robot = robots.get(robotId)
  if (!robot || !canEdit(getCloud())) return
  for (const { id, changes } of items) {
    const line = robot.lines.get(id)
    if (!line) continue
    let p = pending.get(id)
    if (!p) {
      p = { changes: {}, base: line.version, state: 'unsaved' }
      pending.set(id, p)
    }
    Object.assign(p.changes, changes)
    if (p.state === 'failed') p.state = 'unsaved'
  }
  emit(robotId)
  void flushRobot(robotId)
}

/** Sends what is waiting for this robot: one line on its own, or several in one transaction. */
function flushRobot(robotId: string): Promise<void> {
  return enqueue(robotId, async () => {
    const robot = robots.get(robotId)
    if (!robot) return
    // Not those still being created (their own request is ahead in the queue), nor those waiting for a decision.
    const ready = [...robot.lines.keys()].filter((id) => {
      const p = pending.get(id)
      return p && p.state === 'unsaved' && !creating.has(id)
    })
    for (let i = 0; i < ready.length; i += 100) {
      const group = ready.slice(i, i + 100).filter((id) => pending.get(id)?.state === 'unsaved')
      if (!group.length) continue
      const sent = new Map(group.map((id) => [id, { ...pending.get(id)!.changes }]))
      for (const id of group) pending.get(id)!.state = 'saving'
      emit(robotId)
      try {
        const ws = writable()
        const items = group.map((id) => ({ id, version: pending.get(id)!.base, changes: sent.get(id)! }))
        const answer = await patiently(() =>
          group.length === 1
            ? api<unknown>(`${path(ws, robotId)}/${items[0]!.id}`, { method: 'PATCH', body: { version: items[0]!.version, changes: items[0]!.changes } }).then((l) => ({ lines: [l] }))
            : api<{ lines: unknown[] }>(path(ws, robotId), { method: 'PATCH', body: { items } }),
        )
        for (const raw of answer.lines) {
          const line = parse(raw)
          confirmed.set(line.id, line.version)
          // The line was deleted while this was being sent: it stays deleted.
          if (!removing.has(line.id)) robot.lines.set(line.id, line)
          const now = pending.get(line.id)
          if (!now) continue
          const mine = sent.get(line.id)!
          // Whatever was typed while this was in flight stays pending; what was sent is done.
          for (const key of Object.keys(mine) as (keyof LineChanges)[]) if (JSON.stringify(now.changes[key]) === JSON.stringify(mine[key])) delete now.changes[key]
          now.base = line.version
          now.again = false
          if (Object.keys(now.changes).length) now.state = 'unsaved'
          else pending.delete(line.id)
        }
        markSaved()
        emit(robotId)
      } catch (error) {
        const latest = conflictOf(error)
        for (const id of group) {
          const p = pending.get(id)
          if (!p) continue
          if (latest && latest.id === id) {
            p.state = 'conflict'
            p.latest = latest
            p.error = p.again ? 'This line changed again before your edit could be saved. Nothing was overwritten. Choose again.' : (error as AccountError).message
          } else if (latest) p.state = 'unsaved' // another line of the batch decided it; the rest wait for a second try
          else {
            p.state = 'failed'
            p.error = reasonFor(error)
          }
        }
        emit(robotId)
        if (latest && group.some((id) => pending.get(id)?.state === 'unsaved')) void flushRobot(robotId)
      }
    }
    if ([...pending.values()].some((p) => p.state === 'unsaved')) void flushRobot(robotId)
  })
}

/** Drops the person's unsaved edit of a line and shows the stored line (also for a refusal). */
export function takeLatestLine(robotId: string, id: string) {
  const p = pending.get(id)
  const robot = robots.get(robotId)
  if (p?.latest && robot) robot.lines.set(id, p.latest)
  pending.delete(id)
  emit(robotId)
}

/** Sends the person's edit again over the latest version: if that moved again, they are asked again. */
export function saveMineOverLine(robotId: string, id: string) {
  const p = pending.get(id)
  if (!p?.latest) return
  p.base = p.latest.version
  p.latest = undefined
  p.again = true
  p.state = 'unsaved'
  p.error = undefined
  emit(robotId)
  void flushRobot(robotId)
}

// ---- Deleting. The line and everything below it go at once; if the service refuses, they come back.
export function deleteLine(robotId: string, id: string): Promise<void> {
  const robot = robots.get(robotId)
  if (!robot || !canEdit(getCloud())) return Promise.reject(new AccountError('OFFLINE', 'The BOM cannot be edited right now.'))
  const gone = new Tree([...robot.lines.values()]).subtree(id) as Stored[]
  if (!gone.length) return Promise.resolve()
  const root = gone[0]!
  for (const l of gone) {
    robot.lines.delete(l.id)
    pending.delete(l.id)
    removing.add(l.id)
  }
  emit(robotId)
  return enqueue(robotId, async () => {
    try {
      const ws = writable()
      // A line still being created has been created by now: the queue keeps the order.
      const version = Math.max(confirmed.get(root.id) ?? 0, root.version) || 1
      await patiently(() => api(`${path(ws, robotId)}/${root.id}?version=${version}`, { method: 'DELETE' }))
      markSaved()
    } catch (error) {
      const latest = conflictOf(error)
      for (const l of gone) robot.lines.set(l.id, l.id === latest?.id ? latest : l)
      tell(latest ? 'This line was changed on another device, so it was not deleted. It is back.' : `The line was not deleted. ${reasonFor(error)}`)
    } finally {
      for (const l of gone) removing.delete(l.id)
      emit(robotId)
    }
  })
}

// ---- Retrying what failed, and the hooks into the workspace.
function retry() {
  for (const [robotId, robot] of robots) {
    const failedCreates = [...creating].filter(([id, c]) => c.state === 'failed' && robot.lines.has(id)).map(([id]) => id)
    if (failedCreates.length) {
      for (const id of failedCreates) creating.set(id, { state: 'saving' })
      emit(robotId)
      void sendCreate(robotId, failedCreates).catch(() => undefined)
    }
    for (const p of pending.values()) if (p.state === 'failed') { p.state = 'unsaved'; p.error = undefined }
    void flushRobot(robotId)
  }
}
export const retryBom = retry

const flush = () => Promise.all([...robots.keys()].map((id) => flushRobot(id))).then(() => undefined)

/** Copies every line of one robot onto another (a duplicate). Sub-lines keep their shape. */
export async function copyBom(fromRobotId: string, toRobotId: string): Promise<number> {
  const ws = writable()
  const lines = await bomLines(fromRobotId)
  const tree = new Tree(lines)
  const copies = tree.children(null).flatMap((root) => copySubtree(tree, root.id, null, root.position)).map((l) => ({ ...l, robotId: toRobotId }))
  for (let i = 0; i < copies.length; i += MAX_PER_REQUEST) {
    await patiently(() => api(path(ws, toRobotId), { method: 'POST', body: { lines: copies.slice(i, i + MAX_PER_REQUEST).map(toBody) } }))
  }
  return copies.length
}

/** Adds lines straight to the service (backups and imports), for robots that were just added. */
export async function addBomLines(lines: BomLine[]): Promise<void> {
  const ws = writable()
  const byRobot = new Map<string, BomLine[]>()
  for (const l of lines) byRobot.set(l.robotId, [...(byRobot.get(l.robotId) ?? []), l])
  for (const [robotId, list] of byRobot) {
    // Parents before their sub-lines, whatever order the file has them in.
    const tree = new Tree(list)
    const ordered = tree.children(null).flatMap((r) => tree.subtree(r.id))
    for (let i = 0; i < ordered.length; i += MAX_PER_REQUEST) {
      await patiently(() => api(path(ws, robotId), { method: 'POST', body: { lines: ordered.slice(i, i + MAX_PER_REQUEST).map(toBody) } }))
    }
  }
}

/** Every line of the workspace, a page at a time. */
export async function allBomLines(): Promise<BomLine[]> {
  const ws = writable()
  const out: BomLine[] = []
  let after = ''
  for (let pages = 0; pages < 1000; pages++) {
    const page = await patiently(() => api<{ lines: unknown[]; next: string | null }>(`/v1/workspaces/${ws}/bom${after}`))
    for (const raw of page.lines) {
      const { version: _v, ...line } = parse(raw)
      void _v
      out.push(line)
    }
    if (!page.next) return out
    after = `?after=${page.next}`
  }
  throw new AccountError('LIMIT', 'There are too many BOM lines to read at once.')
}

joinCloud({
  unsaved: () => pending.size + creating.size + removing.size,
  flush,
  retry,
  reset: () => {
    robots.clear(); pending.clear(); creating.clear(); removing.clear(); madeHere.clear(); chains.clear(); views.clear(); confirmed.clear()
    notice = ''
    version++
    listeners.forEach((l) => l())
  },
  discard: () => {
    pending.clear()
    creating.clear()
    emit()
  },
  robotRemoved: (id) => {
    robots.delete(id)
    views.delete(id)
  },
})

// Coming back to the tab after a while shows what was changed elsewhere.
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return
    for (const [robotId, robot] of robots) if (robot.phase === 'ready') void loadBom(robotId)
  })
}
