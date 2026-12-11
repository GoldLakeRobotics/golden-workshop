import { useEffect } from 'react'
import { Link } from 'react-router'
import { loadBom, useBom } from '../../cloud/bom'
import type { Robot } from '../../domain/robot'
import type { Settings } from '../../domain/settings'
import { Summary } from './Summary'

/** The robot's current weight and cost against its limit and budget, on the Overview. */
export function BomHeadlines({ robot, settings }: { robot: Robot; settings: Settings }) {
  const view = useBom(robot.id)
  useEffect(() => {
    void loadBom(robot.id)
  }, [robot.id])
  if (view.phase !== 'ready') return null
  return (
    <section className="mt-4" aria-labelledby="bom-headlines">
      <h2 id="bom-headlines" className="section-title">
        From the BOM
      </h2>
      {view.lines.length === 0 ? (
        <p className="text-muted">
          No parts yet.{' '}
          <Link className="link" to={`/robots/${robot.id}/bom`}>
            Start the BOM
          </Link>{' '}
          to see this robot&apos;s weight and cost here.
        </p>
      ) : (
        <>
          <Summary robot={robot} lines={view.lines} settings={settings} />
          <Link className="link mt-2 inline-block" to={`/robots/${robot.id}/bom`}>
            Open the BOM
          </Link>
        </>
      )}
    </section>
  )
}
