import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { LanguageProvider } from './lib/i18n'
import { exposeBridgeDebug, installDemoBridge } from './lib/personaScanBridge'
import './index.css'

installDemoBridge()
exposeBridgeDebug()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <LanguageProvider>
      <App />
    </LanguageProvider>
  </StrictMode>,
)
