import { useLiveQuery } from 'dexie-react-hooks'
import { Archive, ArchiveRestore, Copy, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { useState, type ComponentType } from 'react'
import { Link, useNavigate } from 'react-router'
import { Dialog } from '../../components/Dialog'
import { useAction } from '../../components/useAction'
import { db } from '../../data/db'
import { archiveRobot, createRobot, deleteRobotForever, duplicateRobot, restoreRobot, trashRobot } from '../../data/robots'
import { useSettings } from '../../data/settings'
import { EMPTY_ROBOT, STATUS_LABELS, type Robot } from '../../domain/robot'
import { formatQuantity } from '../../domain/units'
import { BackupReminder } from '../backup/BackupReminder'
import { className } from './classes'
import { CoverImage } from './cover'
import { RobotForm } from './RobotForm'

type View = 'active' | 'archived' | 'trash'
const VIEWS: { id: View; label: string; empty: string }[] = [
  { id: 'active', label: 'Active', empty: 'No robots yet. Create one to get started.' },
  { id: 'archived', label: 'Archived', empty: 'Nothing is archived.' },
  { id: 'trash', label: 'Trash', empty: 'Trash is empty.' },
]
const viewOf = (r: Robot): View => (r.deletedAt ? 'trash' : r.archivedAt ? 'archived' : 'active')

function RowButton({ label, icon: Icon, onClick }: { label: string; icon: ComponentType<{ size?: number }>; onClick: () => void }) {
  return (
    <button type="button" className="icon-button" aria-label={label} title={label} onClick={onClick}>
      <Icon size={16} />
    </button>
  )
}

export function RobotsPage() {
  const robots = useLiveQuery(() => db.robots.toArray(), [])
  const settings = useSettings()
  const [view, setView] = useState<View>('active')
  const [creating, setCreating] = useState(false)
  const [doomed, setDoomed] = useState<Robot | null>(null)
  const navigate = useNavigate()
  const { run, alert } = useAction()

  if (!robots || !settings) return <p className="text-muted">Loading…</p>
  const shown = robots.filter((r) => viewOf(r) === view).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))

  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h1 className="page-title mb-0">Robots</h1>
        <button type="button" className="button button-primary flex items-center gap-1" onClick={() => setCreating(true)}>
          <Plus aria-hidden size={16} /> New robot
        </button>
      </div>
      {alert}
      <BackupReminder />

      <div className="tabs" role="group" aria-label="Show">
        {VIEWS.map(({ id, label }) => (
          <button key={id} type="button" className="tab" aria-pressed={view === id} onClick={() => setView(id)}>
            {label} ({robots.filter((r) => viewOf(r) === id).length})
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <p className="py-4 text-muted">{VIEWS.find((v) => v.id === view)!.empty}</p>
      ) : (
        <ul>
          {shown.map((r) => (
            <li key={r.id} className="flex items-center gap-2 border-b border-line py-1.5">
              {r.coverImageId && <CoverImage imageId={r.coverImageId} alt="" className="size-10 shrink-0 rounded object-cover" />}
              <div className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-3">
                <Link to={`/robots/${r.id}`} className="link block truncate font-semibold sm:flex-1">
                  {r.name}
                </Link>
                <span className="block text-muted sm:w-52 sm:truncate">{className(r.weightClassId, settings.weightClasses)}</span>
                <span className="mr-3 text-muted sm:mr-0 sm:w-24">{formatQuantity(r.weightLimitKg, settings.robotMassUnit)}</span>
                <span className="text-muted sm:w-20">{STATUS_LABELS[r.status]}</span>
              </div>
              <div className="flex shrink-0">
                {view === 'trash' ? (
                  <>
                    <RowButton label={`Restore ${r.name}`} icon={RotateCcw} onClick={() => run(() => restoreRobot(r.id))} />
                    <RowButton label={`Delete ${r.name} permanently`} icon={Trash2} onClick={() => setDoomed(r)} />
                  </>
                ) : (
                  <>
                    <RowButton label={`Duplicate ${r.name}`} icon={Copy} onClick={() => run(() => duplicateRobot(r.id))} />
                    <RowButton
                      label={`${r.archivedAt ? 'Unarchive' : 'Archive'} ${r.name}`}
                      icon={r.archivedAt ? ArchiveRestore : Archive}
                      onClick={() => run(() => archiveRobot(r.id, !r.archivedAt))}
                    />
                    <RowButton label={`Move ${r.name} to Trash`} icon={Trash2} onClick={() => run(() => trashRobot(r.id))} />
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {creating && (
        <Dialog title="New robot" onClose={() => setCreating(false)}>
          <RobotForm
            initial={{ ...EMPTY_ROBOT, weightClassId: 'beetle', weightLimitKg: 1.36077711 }}
            settings={settings}
            submitLabel="Create"
            expanded={false}
            onCancel={() => setCreating(false)}
            onSubmit={async (input) => navigate(`/robots/${await createRobot(input)}`)}
          />
        </Dialog>
      )}

      {doomed && (
        <Dialog title="Delete permanently?" onClose={() => setDoomed(null)}>
          <p className="mb-4">“{doomed.name}”, its notes and cover image will be removed. This cannot be undone, unless an earlier backup or safety copy includes it.</p>
          <div className="flex justify-end gap-2">
            <button type="button" className="button" autoFocus onClick={() => setDoomed(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="button button-primary"
              onClick={async () => {
                if (await run(() => deleteRobotForever(doomed.id))) setDoomed(null)
              }}
            >
              Delete permanently
            </button>
          </div>
        </Dialog>
      )}
    </>
  )
}
