import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AdminPage } from './pages/AdminPage'
import { AuthenticatorPage } from './pages/AuthenticatorPage'
import { GuardPage } from './pages/GuardPage'
import { HomePage } from './pages/HomePage'
import { PersonaGuardDownloadPage } from './pages/PersonaGuardDownloadPage'
import { PersonaGuardPage } from './pages/PersonaGuardPage'
import { ScanPage } from './pages/ScanPage'

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/admin" element={<AdminPage />} />
        <Route path="/scan" element={<Navigate to="/" replace />} />
        <Route path="/scan/:token" element={<ScanPage />} />
        <Route path="/guard" element={<Navigate to="/" replace />} />
        <Route path="/guard/:token" element={<GuardPage />} />
        <Route path="/authenticator" element={<Navigate to="/" replace />} />
        <Route path="/authenticator/:token" element={<AuthenticatorPage />} />
        <Route path="/persona-guard" element={<PersonaGuardPage />} />
        <Route path="/persona-guard/:token" element={<PersonaGuardDownloadPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  )
}
