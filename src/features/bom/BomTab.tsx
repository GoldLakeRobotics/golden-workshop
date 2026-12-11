// The BOM tab: a compact table that is edited in place (specification section 6).
import { Fragment, useEffect, useMemo, useReducer, useRef, useState, type KeyboardEvent } from 'react'
import { createLines, deleteLine, dismissNotice, editLine, editLines, loadBom, saveMineOverLine, takeLatestLine, useBom, type BomRow, type LineChanges } from '../../cloud/bom'
import { retryAll } from '../../cloud/workspace'
import { MAX_DEPTH, MAX_LINES, Tree, copySubtree, newLine, positionBetween, rollUp, tooClose, type BomLine } from '../../domain/bom'
import type { Robot } from '../../domain/robot'
import type { Settings } from '../../domain/settings'
import { DetailsDialog } from './DetailsDialog'
import { Row, COLUMN_COUNT, hideOnPhone } from './Row'
import { Summary } from './Summary'
import { AddInput } from './AddInput'

interface Undo {
  label: string
  run: () => void
}
// Kept for the session, per robot, so switching tabs does not lose what can still be undone.
const stacks = new Map<string, Undo[]>()
const UNDO_LIMIT = 30

export function BomTab({ robot, settings, canEdit }: { robot: Robot; settings: Settings; canEdit: boolean }) {
  const view = useBom(robot.id)
  const [, bump] = useReducer((n: number) => n + 1, 0)
  const [selected, setSelected] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [adding, setAdding] = useState<string | undefined>(undefined) // the parent a sub-line is being added to
  const [details, setDetails] = useState<string | null>(null)
  const [countOptional, setCountOptional] = useState(false)
  const stack = stacks.get(robot.id) ?? []
  stacks.set(robot.id, stack)

  useEffect(() => {
    void loadBom(robot.id)
  }, [robot.id])

  const lines = view.lines
  const tree = useMemo(() => new Tree(lines), [lines])
  const { results } = useMemo(() => rollUp(lines, { countOptional }), [lines, countOptional])
  const rows = useMemo(() => {
    const out: { line: BomRow; depth: number }[] = []
    const visit = (parent: string | null, depth: number) => {
      for (const child of tree.children(parent)) {
        out.push({ line: child as BomRow, depth })
        if (!collapsed.has(child.id)) visit(child.id, depth + 1)
      }
    }
    visit(null, 0)
    return out
  }, [tree, collapsed])

  const editable = canEdit && view.phase === 'ready'
  const current = selected ? tree.byId.get(selected) : undefined
  const push = (label: string, run: () => void) => {
    stack.push({ label, run })
    if (stack.length > UNDO_LIMIT) stack.shift()
    bump()
  }
  const undo = () => {
    stack.pop()?.run()
    bump()
  }

  // ---- Actions. Each one records how to take it back.
  const change = (line: BomLine, changes: LineChanges, label = `change to ${line.name}`) => {
    const before: Record<string, unknown> = {}
    for (const key of Object.keys(changes)) before[key] = line[key as keyof BomLine]
    editLine(robot.id, line.id, changes)
    push(label, () => editLine(robot.id, line.id, before as LineChanges))
  }
  const lastPosition = (parentId: string | null) => {
    const siblings = tree.children(parentId)
    return siblings.length ? siblings[siblings.length - 1]!.position + 1 : 1
  }
  /** Returns a message when the line cannot be added. */
  const add = (name: string, parentId: string | null): string => {
    if (lines.length >= MAX_LINES) return `This robot already has the maximum of ${MAX_LINES.toLocaleString('en')} lines.`
    const parent = parentId ? tree.byId.get(parentId) : undefined
    if (parentId && (!parent || tree.depth(parent) >= MAX_DEPTH)) return `Lines can be nested at most ${MAX_DEPTH} levels deep.`
    const line = newLine(robot.id, name, parentId, lastPosition(parentId))
    void createLines(robot.id, [line]).catch(() => undefined)
    if (parent && parent.kind !== 'assembly') editLine(robot.id, parent.id, { kind: 'assembly' })
    push(`add ${name}`, () => void deleteLine(robot.id, line.id))
    setSelected(line.id)
    return ''
  }
  const duplicate = (line: BomLine) => {
    const siblings = tree.children(line.parentId)
    const next = siblings[siblings.indexOf(line) + 1]
    const copy = copySubtree(tree, line.id, line.parentId, positionBetween(line.position, next?.position))
    if (lines.length + copy.length > MAX_LINES) return
    void createLines(robot.id, copy).catch(() => undefined)
    push(`duplicate ${line.name}`, () => void deleteLine(robot.id, copy[0]!.id))
    setSelected(copy[0]!.id)
  }
  const remove = (line: BomLine) => {
    const gone = tree.subtree(line.id)
    if (gone.length > 1 && !window.confirm(`Delete “${line.name}” and its ${gone.length - 1} sub-line${gone.length > 2 ? 's' : ''}? You can undo this.`)) return
    const snapshot = gone.map((l) => ({ ...l }))
    void deleteLine(robot.id, line.id)
    push(`delete ${line.name}`, () => void createLines(robot.id, snapshot).catch(() => undefined))
    setSelected(null)
  }
  /** Puts a line at `index` among the siblings of `parentId`, renumbering them when there is no room left between two positions. */
  const place = (line: BomLine, parentId: string | null, index: number, label: string, extra: LineChanges = {}) => {
    const others = tree.children(parentId).filter((l) => l.id !== line.id)
    const before = others[index - 1]
    const after = others[index]
    const position = positionBetween(before?.position, after?.position)
    if ((before && tooClose(before.position, position)) || (after && tooClose(after.position, position))) {
      const order = [...others.slice(0, index), line, ...others.slice(index)]
      const previous = order.map((l) => ({ id: l.id, changes: { position: l.position, ...(l.id === line.id ? { parentId: line.parentId } : {}) } }))
      editLines(robot.id, order.map((l, i) => ({ id: l.id, changes: { position: i + 1, ...(l.id === line.id ? { parentId, ...extra } : {}) } })))
      push(label, () => editLines(robot.id, previous))
    } else {
      const previous: Record<string, unknown> = { parentId: line.parentId, position: line.position }
      for (const key of Object.keys(extra)) previous[key] = line[key as keyof BomLine]
      editLine(robot.id, line.id, { parentId, position, ...extra })
      push(label, () => editLine(robot.id, line.id, previous as LineChanges))
    }
  }
  const above = (line: BomLine) => {
    const siblings = tree.children(line.parentId)
    return siblings[siblings.indexOf(line) - 1]
  }
  const canIndent = (line?: BomLine) => {
    const target = line && above(line)
    return !!line && !!target && tree.canMoveUnder(line, target.id)
  }
  const move = (line: BomLine, by: -1 | 1) => {
    const siblings = tree.children(line.parentId)
    const at = siblings.indexOf(line)
    if (at + by >= 0 && at + by < siblings.length) place(line, line.parentId, at + by, `move ${line.name}`)
  }
  const indent = (line: BomLine) => {
    const target = above(line)
    if (!target || !tree.canMoveUnder(line, target.id)) return
    setCollapsed((c) => new Set([...c].filter((id) => id !== target.id)))
    place(line, target.id, tree.children(target.id).length, `indent ${line.name}`)
    if (target.kind !== 'assembly') editLine(robot.id, target.id, { kind: 'assembly' })
  }
  const outdent = (line: BomLine) => {
    const parent = tree.parentOf(line)
    if (parent) place(line, parent.parentId, tree.children(parent.parentId).indexOf(parent) + 1, `outdent ${line.name}`)
  }

  const onKeyDown = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement
    if (!editable || !e.altKey || !e.shiftKey || !current) return
    const act = { ArrowUp: () => move(current, -1), ArrowDown: () => move(current, 1), ArrowRight: () => indent(current), ArrowLeft: () => outdent(current) }[e.key]
    if (!act) return
    e.preventDefault()
    const column = target instanceof HTMLInputElement ? target.dataset.cell?.split(':')[1] : undefined
    act()
    // The row moves in the table: keep the person in the same cell of it.
    if (column !== undefined) window.setTimeout(() => document.querySelector<HTMLInputElement>(`tr[data-line="${current.id}"] [data-cell$=":${column}"]`)?.focus(), 0)
  }

  // Ctrl+Z works wherever the person is on this tab, also after a button they pressed has been disabled.
  const root = useRef<HTMLDivElement>(null)
  const latest = useRef({ ready: false, undo: () => {} })
  useEffect(() => {
    latest.current = { ready: editable && stack.length > 0, undo }
  })
  useEffect(() => {
    const onZ = (e: globalThis.KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'z' || !latest.current.ready) return
      const target = e.target as HTMLElement
      if (target.closest?.('dialog')) return
      // While typing into a field, Ctrl+Z undoes that text, as it does everywhere else.
      if (target instanceof HTMLInputElement && target.dataset.dirty === 'true') return
      if ((target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) && !root.current?.contains(target)) return
      e.preventDefault()
      latest.current.undo()
    }
    document.addEventListener('keydown', onZ)
    return () => document.removeEventListener('keydown', onZ)
  }, [])

  if (view.phase === 'idle' || view.phase === 'loading') return <p className="text-muted">Loading the BOM…</p>
  if (view.phase === 'unavailable')
    return (
      <div className="notice">
        <p>The BOM could not be opened. {view.problem}</p>
        <button type="button" className="button" onClick={() => void loadBom(robot.id)}>
          Try again
        </button>
      </div>
    )

  const detailsLine = details ? tree.byId.get(details) : undefined
  const { partMassUnit, currency } = settings
  const last = stack[stack.length - 1]
  const parents = lines.filter((l) => tree.children(l.id).length)

  return (
    <div ref={root} onKeyDown={onKeyDown}>
      {view.notice && (
        <div role="alert" className="notice">
          <p>{view.notice}</p>
          <button type="button" className="button" onClick={dismissNotice}>
            Dismiss
          </button>
        </div>
      )}
      <div className="mb-2 flex flex-wrap items-center gap-1.5" role="toolbar" aria-label="Edit the selected line">
        <button type="button" className="tool" disabled={!editable || !current} onClick={() => current && setAdding(current.id)}>
          Add sub-line
        </button>
        <button type="button" className="tool" disabled={!editable || !current} onClick={() => current && duplicate(current)}>
          Duplicate line
        </button>
        <button type="button" className="tool" disabled={!editable || !current} onClick={() => current && move(current, -1)}>
          Move up
        </button>
        <button type="button" className="tool" disabled={!editable || !current} onClick={() => current && move(current, 1)}>
          Move down
        </button>
        <button type="button" className="tool" disabled={!editable || !canIndent(current)} onClick={() => current && indent(current)}>
          Indent
        </button>
        <button type="button" className="tool" disabled={!editable || !current?.parentId} onClick={() => current && outdent(current)}>
          Outdent
        </button>
        <button type="button" className="tool" disabled={!editable || !current} onClick={() => current && remove(current)}>
          Delete line
        </button>
        <button type="button" className="tool" disabled={!editable || !last} onClick={undo}>
          {last ? `Undo ${last.label}` : 'Undo'}
        </button>
        {parents.length > 0 && (
          <button type="button" className="tool" onClick={() => setCollapsed(collapsed.size ? new Set() : new Set(parents.map((l) => l.id)))}>
            {collapsed.size ? 'Expand all' : 'Collapse all'}
          </button>
        )}
        {lines.some((l) => l.optional) && (
          <label className="ml-1 flex items-center gap-1.5 text-xs">
            <input type="checkbox" checked={countOptional} onChange={(e) => setCountOptional(e.target.checked)} /> Count all optional lines
          </label>
        )}
      </div>

      <div className="overflow-x-auto">
        <table className="grid-table" aria-label={`BOM of ${robot.name}`}>
          <thead>
            <tr>
              <th scope="col" className="min-w-40">Part</th>
              <th scope="col" className="w-16 text-right">Qty</th>
              <th scope="col" className={`w-16 text-right ${hideOnPhone}`}>Spare</th>
              <th scope="col" className={`w-24 text-right ${hideOnPhone}`}>Weight each ({partMassUnit})</th>
              <th scope="col" className={`w-24 text-right ${hideOnPhone}`}>Measured ({partMassUnit})</th>
              <th scope="col" className={`w-24 text-right ${hideOnPhone}`}>Cost each ({currency})</th>
              <th scope="col" className={`w-24 text-right ${hideOnPhone}`}>Paid ({currency})</th>
              <th scope="col" className="w-24 text-right">Line weight ({partMassUnit})</th>
              <th scope="col" className="w-28 text-right">Line cost</th>
              <th scope="col" className="w-16">
                <span className="sr-only">Details</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={COLUMN_COUNT} className="px-2 py-3 text-muted">
                  No lines yet. Type a part name below and press Enter.
                </td>
              </tr>
            )}
            {rows.map(({ line, depth }, index) => (
              <Fragment key={line.id}>
                <Row
                  line={line}
                  depth={depth}
                  index={index}
                  result={results.get(line.id)}
                  hasChildren={tree.children(line.id).length > 0}
                  open={!collapsed.has(line.id)}
                  selected={selected === line.id}
                  editable={editable}
                  partUnit={partMassUnit}
                  currency={currency}
                  change={change}
                  onSelect={() => setSelected(line.id)}
                  onDetails={() => setDetails(line.id)}
                  onToggle={() => setCollapsed((c) => new Set(collapsed.has(line.id) ? [...c].filter((id) => id !== line.id) : [...c, line.id]))}
                />
                {(line.save === 'failed' || line.save === 'conflict') && (
                  <tr>
                    <td colSpan={COLUMN_COUNT} className="px-2 py-1.5">
                      <span role="alert" className="error">
                        {line.save === 'conflict' ? `“${line.name}” was changed on another device or tab. ${line.saveError ?? ''}` : `“${line.name}” is not saved: ${line.saveError ?? ''}`}
                      </span>{' '}
                      {line.save === 'conflict' ? (
                        <>
                          <button type="button" className="tool" onClick={() => takeLatestLine(robot.id, line.id)}>
                            Use the latest
                          </button>{' '}
                          <button type="button" className="tool" onClick={() => saveMineOverLine(robot.id, line.id)}>
                            Save mine instead
                          </button>
                        </>
                      ) : (
                        <>
                          <button type="button" className="tool" onClick={retryAll}>
                            Try again
                          </button>{' '}
                          {line.version > 0 && (
                            <button type="button" className="tool" onClick={() => takeLatestLine(robot.id, line.id)}>
                              Discard my change
                            </button>
                          )}
                        </>
                      )}
                    </td>
                  </tr>
                )}
                {adding === line.id && (
                  <tr>
                    <td colSpan={COLUMN_COUNT}>
                      <div style={{ paddingLeft: `${(depth + 1) * 16 + 24}px` }}>
                        <AddInput
                          autoFocus
                          label={`Add a sub-line to ${line.name}`}
                          placeholder="Sub-line name, then Enter"
                          onAdd={(name) => {
                            setCollapsed((c) => new Set([...c].filter((id) => id !== line.id)))
                            return add(name, line.id)
                          }}
                          onCancel={() => setAdding(undefined)}
                        />
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
            <tr>
              <td colSpan={COLUMN_COUNT}>
                <div className="pl-6">
                  <AddInput
                    label="Add a line"
                    placeholder={editable ? 'Add a part: type its name, then Enter' : ''}
                    disabled={!editable}
                    onAdd={(name) => add(name, null)}
                    onFocus={() => setSelected(null)}
                  />
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="mt-1 text-xs text-muted">
        Enter and the up and down arrows move between cells. Alt+Shift+arrows move or indent the selected line. Ctrl+Z undoes. Weights are in {partMassUnit}; a unit can be typed, for example 12 oz.
        {lines.length >= MAX_LINES * 0.9 && ` ${lines.length} of ${MAX_LINES} lines used.`}
      </p>
      <Summary robot={robot} lines={lines} settings={settings} countOptional={countOptional} sticky />
      {detailsLine && (
        <DetailsDialog
          key={detailsLine.id}
          line={detailsLine}
          settings={settings}
          canEdit={editable}
          onClose={() => setDetails(null)}
          onSave={(changes) => change(detailsLine, changes, `details of ${detailsLine.name}`)}
        />
      )}
    </div>
  )
}
