import { Link } from 'react-router'
import { APP_NAME, ORGANISATION } from '../app/config'

export function Home() {
  return (
    <>
      <h1 className="page-title">{APP_NAME}</h1>
      <p>Free, open-source combat robot engineering and management from {ORGANISATION}.</p>
      <p className="mt-3 text-muted">
        This is an early development build. Robot projects are not available yet, so there is no project data to save.
      </p>
      <p className="mt-3 text-muted">
        The app runs entirely in your browser, with no account or tracking. Theme and version details are in{' '}
        <Link className="link" to="/settings">
          Settings
        </Link>
        .
      </p>
    </>
  )
}
