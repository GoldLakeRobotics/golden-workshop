import { HashRouter, Route, Routes } from 'react-router'
import { AccountPage } from '../features/account/AccountPage'
import { ResetPage } from '../features/account/ResetPage'
import { RobotsPage } from '../features/robots/RobotsPage'
import { Workspace } from '../features/robots/Workspace'
import { NotFound } from '../pages/NotFound'
import { Settings } from '../pages/Settings'
import { Shell } from './Shell'
import { useTheme } from './theme'

export function App() {
  const [theme, setTheme] = useTheme()
  return (
    <HashRouter>
      <Routes>
        <Route element={<Shell />}>
          <Route index element={<RobotsPage />} />
          <Route path="robots/:id" element={<Workspace tab="overview" />} />
          <Route path="robots/:id/notes" element={<Workspace tab="notes" />} />
          <Route path="robots/:id/bom" element={<Workspace tab="bom" />} />
          <Route path="account" element={<AccountPage />} />
          <Route path="account/reset" element={<ResetPage />} />
          <Route path="settings" element={<Settings theme={theme} onThemeChange={setTheme} />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </HashRouter>
  )
}
