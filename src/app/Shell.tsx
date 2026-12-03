import { House, Menu, Settings, X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router'
import { Logo } from '../components/Logo'
import { UpdateNotice } from '../components/UpdateNotice'

// Only finished pages are listed (SPECIFICATION.md section 3).
const NAV = [
  { to: '/', label: 'Home', icon: House },
  { to: '/settings', label: 'Settings', icon: Settings },
]

function Navigation() {
  return (
    <nav aria-label="Main">
      <ul className="space-y-0.5">
        {NAV.map(({ to, label, icon: Icon }) => (
          <li key={to}>
            <NavLink to={to} end={to === '/'} className="nav-link">
              <Icon aria-hidden size={16} />
              {label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  )
}

export function Shell() {
  const drawer = useRef<HTMLDialogElement>(null)
  const main = useRef<HTMLElement>(null)
  const { pathname } = useLocation()

  useEffect(() => drawer.current?.close(), [pathname])

  return (
    <div className="min-h-dvh md:flex">
      {/* A button, not a "#main" link: the URL hash belongs to the router. */}
      <button type="button" className="skip-link" onClick={() => main.current?.focus()}>
        Skip to content
      </button>

      <header className="flex items-center justify-between border-b border-line bg-panel px-4 py-2 md:hidden">
        <Logo />
        <button type="button" className="icon-button" aria-label="Open menu" onClick={() => drawer.current?.showModal()}>
          <Menu aria-hidden size={20} />
        </button>
      </header>

      <dialog
        ref={drawer}
        aria-label="Menu"
        className="drawer"
        onClick={(event) => event.target === event.currentTarget && drawer.current?.close()}
      >
        <div className="h-full p-3">
          <div className="mb-3 flex items-center justify-between">
            <Logo />
            <button type="button" className="icon-button" aria-label="Close menu" onClick={() => drawer.current?.close()}>
              <X aria-hidden size={20} />
            </button>
          </div>
          <Navigation />
        </div>
      </dialog>

      <aside className="hidden w-56 shrink-0 border-r border-line bg-panel p-3 md:block">
        <div className="mb-4 px-1">
          <Logo />
        </div>
        <Navigation />
      </aside>

      <main ref={main} tabIndex={-1} className="min-w-0 flex-1 px-4 py-5 outline-none md:px-8">
        <div className="max-w-3xl">
          <Outlet />
        </div>
      </main>

      <UpdateNotice />
    </div>
  )
}
