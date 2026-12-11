import { useState } from 'react'
import { Link, NavLink, useNavigate, useParams } from 'react-router'
import { Dialog } from '../../components/Dialog'
import { useAction } from '../../components/useAction'
import { ConflictError } from '../../cloud/workspace'
import { formatMoney } from '../../domain/money'
import { isHttpUrl, STATUS_LABELS, type Robot, type RobotInput } from '../../domain/robot'
import type { Settings } from '../../domain/settings'
import { formatQuantity } from '../../domain/units'
import { className } from './classes'
import { CoverImage } from '../images/Picture'
import { CoverDialog } from './cover'
import { Unavailable } from '../workspace/Unavailable'
import { useWorkspace, type RobotRow } from '../workspace/useWorkspace'
import { CloudNotes, Notes } from './Notes'
import { BomHeadlines } from '../bom/Headlines'
import { BomTab } from '../bom/BomTab'
import { RobotForm } from './RobotForm'

/** Read-only headlines. Totals join it when the BOM exists (SPECIFICATION.md section 11). */
function Overview({ robot, settings, cloud }: { robot: Robot; settings: Settings; cloud: boolean }) {
  const rows: [string, string][] = [
    ['Weight class', className(robot.weightClassId, settings.weightClasses)],
    ['Weight limit', formatQuantity(robot.weightLimitKg, settings.robotMassUnit)],
    ['Budget', robot.budget ? formatMoney(robot.budget) : 'Not set'],
    ['Status', STATUS_LABELS[robot.status]],
  ]
  return (
    <>
      {robot.coverImageId && (
        <CoverImage cloud={cloud} imageId={robot.coverImageId} alt={`Cover of ${robot.name}`} className="mb-4 h-auto max-h-72 w-auto max-w-full rounded" />
      )}
      <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1.5">
        {rows.map(([term, value]) => (
          <div key={term} className="contents">
            <dt className="text-muted">{term}</dt>
            <dd>{value}</dd>
          </div>
        ))}
        {isHttpUrl(robot.cadUrl) && (
          <div className="contents">
            <dt className="text-muted">CAD</dt>
            <dd className="min-w-0 break-all">
              <a className="link" href={robot.cadUrl} target="_blank" rel="noreferrer">
                {robot.cadUrl}
              </a>
            </dd>
          </div>
        )}
      </dl>
      {robot.description && <p className="mt-4 whitespace-pre-wrap">{robot.description}</p>}
      {cloud && settings && <BomHeadlines robot={robot} settings={settings} />}
    </>
  )
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
function changedFields(before: Robot, input: RobotInput): Partial<RobotInput> {
  return Object.fromEntries(Object.entries(input).filter(([key, value]) => !same(value, before[key as keyof Robot])))
}

export function Workspace({ tab }: { tab: 'overview' | 'notes' | 'bom' }) {
  const { id = '' } = useParams()
  const ws = useWorkspace()
  const { settings, canEdit } = ws
  // null = no such robot; undefined = still loading.
  const robot: RobotRow | null | undefined = ws.robots ? (ws.robots.find((r) => r.id === id) ?? null) : undefined
  // The version the person was looking at when they opened the form, and what they typed if it has since changed.
  const [editing, setEditing] = useState<{ base?: number; initial: RobotRow } | null>(null)
  const [conflict, setConflict] = useState<{ input: RobotInput; latest: RobotRow; again: boolean } | null>(null)
  const [covering, setCovering] = useState(false)
  const navigate = useNavigate()
  const { run, alert } = useAction()

  if (ws.unavailable) return <Unavailable message={ws.unavailable} />
  if (robot === undefined || !settings) return <p className="text-muted">Loading…</p>
  if (!robot)
    return (
      <>
        <h1 className="page-title">Robot not found</h1>
        <Link className="link" to="/">
          Back to robots
        </Link>
      </>
    )

  return (
    <>
      <Link className="link text-xs" to="/">
        ← Robots
      </Link>
      <div className="mt-1 mb-3 flex flex-wrap items-center justify-between gap-2">
        <h1 className="page-title mb-0 min-w-0 break-words">{robot.name}</h1>
        {!robot.deletedAt && (
          <div className="flex flex-wrap gap-2">
            <button type="button" className="button" disabled={!canEdit} onClick={() => setEditing({ base: robot.version, initial: robot })}>
              Edit
            </button>
            <button type="button" className="button" disabled={!canEdit} onClick={() => setCovering(true)}>
              Image
            </button>
            <button type="button" className="button" disabled={!canEdit} onClick={() => run(async () => navigate(`/robots/${await ws.duplicate(robot.id)}`))}>
              Duplicate
            </button>
            <button type="button" className="button" disabled={!canEdit} onClick={() => run(() => ws.archive(robot.id, !robot.archivedAt))}>
              {robot.archivedAt ? 'Unarchive' : 'Archive'}
            </button>
            <button type="button" className="button" disabled={!canEdit} onClick={() => run(() => ws.trash(robot.id))}>
              Move to Trash
            </button>
          </div>
        )}
      </div>
      {alert}

      {robot.deletedAt ? (
        <div className="notice">
          <p>This robot is in Trash.</p>
          <button type="button" className="button button-primary" disabled={!canEdit} onClick={() => run(() => ws.restore(robot.id))}>
            Restore
          </button>
        </div>
      ) : (
        <>
          {robot.archivedAt && <p className="notice">This robot is archived.</p>}
          <nav className="tabs" aria-label="Robot sections">
            <NavLink className="tab" to={`/robots/${robot.id}`} end>
              Overview
            </NavLink>
            <NavLink className="tab" to={`/robots/${robot.id}/bom`}>
              BOM
            </NavLink>
            <NavLink className="tab" to={`/robots/${robot.id}/notes`}>
              Notes
            </NavLink>
          </nav>
          {tab === 'bom' ? (
            ws.mode === 'cloud' ? (
              <BomTab key={robot.id} robot={robot} settings={settings} canEdit={canEdit} />
            ) : (
              <p className="notice">The BOM is part of My workshop, which is stored in your account. Choose My workshop in the Workspace list in the sidebar to use it. Robots on this device keep their notes and details as before.</p>
            )
          ) : tab === 'notes' ? (
            ws.mode === 'cloud' ? <CloudNotes key={robot.id} robot={robot} /> : <Notes key={robot.id} robotId={robot.id} saved={robot.notes} />
          ) : <Overview robot={robot} settings={settings} cloud={ws.mode === 'cloud'} />}
        </>
      )}

      {covering && <CoverDialog robot={robot} cloud={ws.mode === 'cloud'} canEdit={canEdit} onClose={() => setCovering(false)} />}

      {editing && (
        <Dialog title="Edit robot" onClose={() => (setEditing(null), setConflict(null))}>
          {conflict && (
            <div role="alert" className="notice">
              <p>
                {conflict.again
                  ? 'This robot changed again before your edit could be saved. Nothing was overwritten. Choose again.'
                  : 'This robot was changed on another device or tab.'}{' '}
                Your input below is kept.
              </p>
              <span className="flex gap-2">
                <button type="button" className="button" onClick={() => (setEditing(null), setConflict(null))}>
                  Use the latest
                </button>
                <button
                  type="button"
                  className="button button-primary"
                  onClick={async () => {
                    // The latest version is sent, so the server checks it again.
                    try {
                      await ws.update(robot.id, conflict.input, conflict.latest.version)
                      setEditing(null)
                      setConflict(null)
                    } catch (error) {
                      if (error instanceof ConflictError) setConflict({ input: conflict.input, latest: error.latest, again: true })
                      else await run(() => Promise.reject(error))
                    }
                  }}
                >
                  Save mine over it
                </button>
              </span>
            </div>
          )}
          <RobotForm
            initial={editing.initial}
            settings={settings}
            submitLabel="Save"
            expanded
            onCancel={() => (setEditing(null), setConflict(null))}
            onSubmit={async (input) => {
              // In the cloud only what the person changed is sent, so a field changed elsewhere is not overwritten by an untouched one.
              const changes = ws.mode === 'cloud' ? changedFields(editing.initial, input) : input
              try {
                if (Object.keys(changes).length) await ws.update(robot.id, changes, editing.base)
              } catch (error) {
                if (error instanceof ConflictError) setConflict({ input: changes as RobotInput, latest: error.latest, again: false })
                throw error
              }
              setEditing(null)
            }}
          />
        </Dialog>
      )}
    </>
  )
}
