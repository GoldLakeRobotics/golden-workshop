import { HashRouter, Route, Routes } from 'react-router'
import { Home } from '../pages/Home'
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
          <Route index element={<Home />} />
          <Route path="settings" element={<Settings theme={theme} onThemeChange={setTheme} />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </HashRouter>
  )
}
