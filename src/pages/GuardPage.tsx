import { Link, useParams } from 'react-router-dom'
import { BrandMark } from '../components/BrandMark'
import { useEffect, useState } from 'react'

export function GuardPage() {
  const { token = '' } = useParams()
  const authKey = decodeURIComponent(token).trim()
  const [copied, setCopied] = useState(false)
  const scanHref = authKey ? `/scan/${encodeURIComponent(authKey)}` : '/'

  useEffect(() => {
    document.title = 'Persona Scan Guard — install & authorize'
  }, [])

  async function copyKey() {
    if (!authKey) return
    await navigator.clipboard.writeText(authKey)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1800)
  }

  return (
    <div className="guard-page">
      <div className="home-atmosphere" aria-hidden>
        <span className="home-grid" />
        <span className="home-glow" />
      </div>

      <header className="home-topbar">
        <Link to="/" className="home-brand" aria-label="Persona Scan">
          <BrandMark size="sm" />
        </Link>
      </header>

      <main className="guard-main">
        <p className="home-kicker">Persona Scan Guard</p>
        <h1 className="home-title">Install Guard, then authorize</h1>
        <p className="home-lede">
          This is the extension invite — not the standard scan-only link. Install Guard, paste your
          authorization key, then continue into the secured scan. The key stays active for 30 days.
        </p>

        <section className="guard-card">
          <h2>Authorization key</h2>
          <p className="guard-card-copy">
            Paste this into Persona Scan Guard. Without it, the extension scan cannot activate.
          </p>
          <code className="guard-auth-key">{authKey || 'Missing key'}</code>
          <div className="guard-actions">
            <button type="button" className="home-cta" onClick={() => void copyKey()} disabled={!authKey}>
              {copied ? 'Copied' : 'Copy authorization key'}
            </button>
            <Link className="guard-secondary" to={scanHref}>
              Continue to secured scan
            </Link>
          </div>
        </section>

        <section className="guard-card">
          <h2>Install steps</h2>
          <ol className="guard-steps">
            <li>Open Chrome or Brave → <code>chrome://extensions</code> / <code>brave://extensions</code></li>
            <li>Enable Developer mode → Load unpacked → select the Persona Scan Guard folder</li>
            <li>Open the Guard toolbar popup → paste the authorization key → Save</li>
            <li>Grant permissions and leave Always on checked</li>
            <li>Continue to the secured scan when ready</li>
          </ol>
        </section>
      </main>
    </div>
  )
}
