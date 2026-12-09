import { CircleUser } from 'lucide-react'
import { Link, useLocation } from 'react-router'
import { useAccount, type AccountState } from '../../cloud/account'

/** Two short lines for the sidebar: who this device is working as, and how it is connected. */
export function summarise(account: AccountState): { title: string; detail: string } | null {
  switch (account.kind) {
    case 'off':
      return null
    case 'checking':
      return { title: account.identity?.email ?? 'Account', detail: 'Checking…' }
    case 'signed-out':
      return { title: 'Not signed in', detail: 'Using this device only' }
    case 'session-ended':
      return { title: account.identity.email, detail: 'Signed out. Sign in again' }
    case 'signed-in': {
      const title = account.displayName || account.identity.name || account.identity.email
      if (!account.online) return { title, detail: 'Offline' }
      const detail = { pending: 'Waiting for approval', active: 'Connected', blocked: 'Blocked', deleted: 'Being deleted' }[account.status]
      return { title, detail }
    }
  }
}

export function AccountStatus() {
  const summary = summarise(useAccount())
  const { pathname } = useLocation()
  if (!summary) return null
  return (
    <Link to="/account" className="nav-link mt-4" aria-current={pathname.startsWith('/account') ? 'page' : undefined}>
      <CircleUser aria-hidden size={16} className="shrink-0" />
      <span className="min-w-0">
        <span className="block truncate font-medium">{summary.title}</span>
        <span className="block truncate text-xs text-muted">{summary.detail}</span>
      </span>
    </Link>
  )
}
