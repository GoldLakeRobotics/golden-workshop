import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { Link, NavLink, useNavigate, useParams } from 'react-router'
import { Dialog } from '../../components/Dialog'
import { useAction } from '../../components/useAction'
import { db } from '../../data/db'
import { archiveRobot, duplicateRobot, restoreRobot, trashRobot, updateRobot } from '../../data/robots'
import { useSettings } from '../../data/settings'
import { formatMoney } from '../../domain/money'
import { isHttpUrl, STATUS_LABELS, type Robot } from '../../domain/robot'
import type { Settings } from '../../domain/settings'
import { formatQuantity } from '../../domain/units'
import { className } from './classes'
import { CoverDialog, CoverImage } from './cover'
import { Notes } from './Notes'
import { RobotForm } from './RobotForm'

/** Read-only headlines. Totals join it when the BOM exists (SPECIFICATION.md section 11). */
function Overview({ robot, settings }: { robot: Robot; settings: Settings }) {
  const rows: [string, string][] = [
    ['Weight class', className(robot.weightClassId, settings.weightClasses)],
    ['Weight limit', formatQuantity(robot.weightLimitKg, settings.robotMassUnit)],
    ['Budget', robot.budget ? formatMoney(robot.budget) : 'Not set'],
    ['Status', STATUS_LABELS[robot.status]],
  ]
  return (
    <>
      {robot.coverImageId && (
        <CoverImage imageId={robot.coverImageId} alt={`Cover of ${robot.name}`} className="mb-4 h-auto max-h-72 w-auto max-w-full rounded" />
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
    </>
  )
}

export function Workspace({ tab }: { tab: 'overview' | 'notes' }) {
  const { id = '' } = useParams()
  // null = no such robot; undefined = still loading.
  const robot = useLiveQuery(async () => (await db.robots.get(id)) ?? null, [id])
  const settings = useSettings()
  const [editing, setEditing] = useState(false)
  const [covering, setCovering] = useState(false)
  const navigate = useNavigate()
  const { run, alert } = useAction()

  if (robot === undefined || !settings || (robot && robot.id !== id)) return <p className="text-muted">Loading…</p>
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
            <button type="button" className="button" onClick={() => setEditing(true)}>
              Edit
            </button>
            <button type="button" className="button" onClick={() => setCovering(true)}>
              Image
            </button>
            <button type="button" className="button" onClick={() => run(async () => navigate(`/robots/${await duplicateRobot(robot.id)}`))}>
              Duplicate
            </button>
            <button type="button" className="button" onClick={() => run(() => archiveRobot(robot.id, !robot.archivedAt))}>
              {robot.archivedAt ? 'Unarchive' : 'Archive'}
            </button>
            <button type="button" className="button" onClick={() => run(() => trashRobot(robot.id))}>
              Move to Trash
            </button>
          </div>
        )}
      </div>
      {alert}

      {robot.deletedAt ? (
        <div className="notice">
          <p>This robot is in Trash.</p>
          <button type="button" className="button button-primary" onClick={() => run(() => restoreRobot(robot.id))}>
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
            <NavLink className="tab" to={`/robots/${robot.id}/notes`}>
              Notes
            </NavLink>
          </nav>
          {tab === 'notes' ? <Notes key={robot.id} robotId={robot.id} saved={robot.notes} /> : <Overview robot={robot} settings={settings} />}
        </>
      )}

      {covering && <CoverDialog robot={robot} onClose={() => setCovering(false)} />}

      {editing && (
        <Dialog title="Edit robot" onClose={() => setEditing(false)}>
          <RobotForm
            initial={robot}
            settings={settings}
            submitLabel="Save"
            expanded
            onCancel={() => setEditing(false)}
            onSubmit={async (input) => {
              await updateRobot(robot.id, input)
              setEditing(false)
            }}
          />
        </Dialog>
      )}
    </>
  )
}
