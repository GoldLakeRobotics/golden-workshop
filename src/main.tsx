import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './app/App'
import { captureResetLink, startAccount } from './cloud/account'
import './styles/index.css'

// A password reset link arrives with a token in the address; take it before the router reads the address.
captureResetLink()
startAccount()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
