// One interface for both kinds of workspace, so the screens do not care where the robots are kept (specification section 23).
import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useSyncExternalStore } from 'react'
import { useAccount } from '../../cloud/account'
import { cloudEnabled } from '../../cloud/config'
import { copyBom } from '../../cloud/bom'
import * as cloud from '../../cloud/workspace'
import * as device from '../../data/robots'
import { db } from '../../data/db'
import { readSettings, saveSettings as saveDeviceSettings } from '../../data/settings'
import type { Robot, RobotInput } from '../../domain/robot'
import type { Settings } from '../../domain/settings'

export type Mode = 'device' | 'cloud'
export type RobotRow = Robot & { version?: number; save?: cloud.SaveState; saveError?: string }
export type Changes = Partial<Omit<Robot, 'id' | 'createdAt' | 'updatedAt' | 'coverImageId'>>

// The choice is remembered per account (not part of any backup).
const key = (userId: string) => `golden-workshop.workspace.${userId}`
const listeners = new Set<() => void>()
const read = (userId: string): Mode => (localStorage.getItem(key(userId)) === 'device' ? 'device' : 'cloud')
export function setMode(userId: string, mode: Mode) {
  localStorage.setItem(key(userId), mode)
  listeners.forEach((l) => l())
}

/** The signed-in person whose cloud workspace may be used, or null. */
export function useCloudUser(): string | null {
  const account = useAccount()
  if (!cloudEnabled) return null
  if (account.kind === 'signed-in') return account.status === 'active' ? account.identity.id : null
  if (account.kind === 'session-ended') return account.identity.id
  return null
}

export function useMode(): Mode {
  const user = useCloudUser()
  const stored = useSyncExternalStore(
    (l) => (listeners.add(l), () => void listeners.delete(l)),
    () => (user ? read(user) : 'device'),
  )
  return user ? stored : 'device'
}

export interface Workspace {
  mode: Mode
  /** Robots and settings are loaded. */
  ready: boolean
  /** Why the cloud workspace cannot be shown, if it cannot. */
  unavailable: string
  robots: RobotRow[] | undefined
  settings: Settings | undefined
  canEdit: boolean
  create: (input: RobotInput) => Promise<string>
  /** `base` is the version the person was looking at; it is only meaningful in the cloud. */
  update: (id: string, changes: Changes, base?: number) => Promise<unknown>
  archive: (id: string, archived: boolean) => Promise<unknown>
  trash: (id: string) => Promise<unknown>
  restore: (id: string) => Promise<unknown>
  duplicate: (id: string) => Promise<string>
  deleteForever: (id: string) => Promise<unknown>
  saveSettings: (changes: Partial<Settings>) => Promise<unknown>
}

const now = () => new Date().toISOString()

export function useWorkspace(): Workspace {
  const mode = useMode()
  const remote = cloud.useCloud()
  const deviceRobots = useLiveQuery(() => db.robots.toArray(), [])
  const deviceSettings = useLiveQuery(() => readSettings(), [])

  if (mode === 'device') {
    return {
      mode, ready: !!deviceRobots && !!deviceSettings, unavailable: '', robots: deviceRobots, settings: deviceSettings, canEdit: true,
      create: (input) => device.createRobot(input),
      update: (id, changes) => device.updateRobot(id, changes),
      archive: (id, archived) => device.archiveRobot(id, archived),
      trash: (id) => device.trashRobot(id),
      restore: (id) => device.restoreRobot(id),
      duplicate: (id) => device.duplicateRobot(id),
      deleteForever: (id) => device.deleteRobotForever(id),
      saveSettings: (changes) => saveDeviceSettings(changes),
    }
  }
  const ready = remote.phase === 'ready'
  return {
    mode, ready, unavailable: remote.phase === 'unavailable' ? remote.problem : '', robots: ready ? remote.robots : undefined,
    settings: remote.settings ?? undefined, canEdit: cloud.canEdit(remote),
    create: (input) => cloud.createRobot(input),
    update: (id, changes, base) => cloud.save(id, changes, base),
    archive: (id, archived) => cloud.save(id, { archivedAt: archived ? now() : null }),
    trash: (id) => cloud.save(id, { deletedAt: now() }),
    restore: (id) => cloud.save(id, { deletedAt: null }),
    duplicate: async (id) => {
      const copy = await cloud.duplicateRobot(id)
      try {
        await copyBom(id, copy)
      } catch (error) {
        throw new Error(`The copy was made without its BOM. ${cloud.reasonFor(error)}`, { cause: error })
      }
      return copy
    },
    deleteForever: (id) => cloud.deleteRobotForever(id),
    saveSettings: (changes) => cloud.saveSettings(changes),
  }
}

/** Loads the cloud workspace when it is the one in use. Mounted once, in the shell. */
export function useCloudLoader() {
  const mode = useMode()
  const account = useAccount()
  const { phase } = cloud.useCloud()
  const ready = account.kind === 'signed-in' && account.status === 'active'
  useEffect(() => {
    cloud.startCloud()
    if (mode === 'cloud' && ready && phase === 'idle') void cloud.refresh()
  }, [mode, ready, phase])
}
