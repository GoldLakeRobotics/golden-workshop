import { Bot, Menu, Settings, X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Link, Outlet, useLocation } from 'react-router'
import { AccountStatus } from '../features/account/AccountStatus'
import { CloudBar, WorkspaceSwitcher } from '../features/workspace/CloudBar'
import { useCloudLoader } from '../features/workspace/useWorkspace'
import { Logo } from '../components/Logo'
import { UpdateNotice } from '../components/UpdateNotice'
import { DbGate } from './DbGate'

// Only finished pages are listed (SPECIFICATION.md section 3).
const NAV = [
  { to: '/', label: 'Robots', icon: Bot },
  { to: '/settings', label: 'Settings', icon: Settings },
]

function Navigation() {
  const { pathname } = useLocation()
  // A robot's workspace belongs to Robots.
  const current = pathname.startsWith('/robots/') ? '/' : pathname
  return (
    <nav aria-label="Main">
      <ul className="space-y-0.5">
        {NAV.map(({ to, label, icon: Icon }) => (
          <li key={to}>
            <Link to={to} className="nav-link" aria-current={to === current ? 'page' : undefined}>
              <Icon aria-hidden size={16} />
              {label}
            </Link>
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
  useCloudLoader()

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
          <WorkspaceSwitcher />
          <Navigation />
          <AccountStatus />
        </div>
      </dialog>

      <aside className="hidden w-56 shrink-0 border-r border-line bg-panel p-3 md:block">
        <div className="mb-4 px-1">
          <Logo />
        </div>
        <WorkspaceSwitcher />
        <Navigation />
        <AccountStatus />
      </aside>

      <main ref={main} tabIndex={-1} className="min-w-0 flex-1 px-4 py-5 outline-none md:px-8">
        <div className="max-w-3xl">
          <DbGate>
            <CloudBar />
            <Outlet />
          </DbGate>
        </div>
      </main>

      <UpdateNotice />
    </div>
  )
}
