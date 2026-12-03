import { Link } from 'react-router'

export function NotFound() {
  return (
    <>
      <h1 className="page-title">Page not found</h1>
      <Link className="link" to="/">
        Go to the home page
      </Link>
    </>
  )
}
