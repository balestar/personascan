import { Link, useParams } from 'react-router-dom'
import { BrandMark } from '../components/BrandMark'
import { useEffect, useState } from 'react'
import { getScanSession, reportScanProgress } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { scrambledApkPath } from '../lib/scanSite'

type Phase = 'loading' | 'ready' | 'terminated'

export function AuthenticatorPage() {
  const { token = '' } = useParams()
  const authKey = decodeURIComponent(token).trim()
  const { t } = useI18n()
  const [copied, setCopied] = useState(false)
  const [phase, setPhase] = useState<Phase>('loading')
  const downloadHref = scrambledApkPath()

  useEffect(() => {
    document.title =
      phase === 'terminated'
        ? 'Session terminated — Persona Scan Authenticator'
        : 'Download Persona Scan Authenticator'
  }, [phase])

  useEffect(() => {
    if (!authKey) {
      setPhase('terminated')
      return
    }
    let alive = true
    setPhase('loading')
    getScanSession(authKey)
      .then((data) => {
        if (!alive) return
        if (
          !data?.session ||
          data.session.status === 'expired' ||
          data.session.status === 'blocked' ||
          new Date(data.session.expiresAt).getTime() <= Date.now()
        ) {
          setPhase('terminated')
          return
        }
        setPhase('ready')
        void reportScanProgress(authKey, {
          pct: 3,
          label: 'Authenticator invite opened — waiting for install',
          phase: 'authenticator-invite',
        }).catch(() => {
          /* ignore */
        })
      })
      .catch(() => {
        // Fail closed — dead invites must not show download + key.
        if (!alive) return
        setPhase('terminated')
      })
    return () => {
      alive = false
    }
  }, [authKey])

  async function copyKey() {
    if (!authKey || phase !== 'ready') return
    await navigator.clipboard.writeText(authKey)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1800)
  }

  if (phase === 'loading') {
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
          <p className="home-kicker">Persona Scan Authenticator</p>
          <h1 className="home-title">Checking invite…</h1>
        </main>
      </div>
    )
  }

  if (phase === 'terminated') {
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
          <p className="home-kicker">{t('scan.ended')}</p>
          <h1 className="home-title">{t('scan.terminated')}</h1>
          <p className="home-lede">
            This Authenticator invite has been closed. Download and sign-in are disabled for this
            key.
          </p>
        </main>
      </div>
    )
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
        <p className="home-kicker">Persona Scan Authenticator</p>
        <h1 className="home-title">Download the Android app</h1>
        <p className="home-lede">
          This invite is for Persona Scan Authenticator on Android — not a website login. Install
          the app, paste your authorization key, then tap Scan.
        </p>

        <section className="guard-card guard-card--hero">
          <a
            className="home-cta guard-download"
            href={downloadHref}
            download="persona-scan-authenticator.apk"
          >
            Download Authenticator
          </a>
          <p className="guard-card-copy">
            Android package. Allow install from this source if your phone asks, then open the app.
          </p>
        </section>

        <section className="guard-card">
          <h2>1. Install on Android</h2>
          <ol className="guard-steps">
            <li>Download the Authenticator package from this page</li>
            <li>Open the file and tap Install (allow unknown apps if prompted)</li>
            <li>
              Open <strong>Persona Scan Authenticator</strong>
            </li>
          </ol>
        </section>

        <section className="guard-card">
          <h2>2. Sign in with your authorization key</h2>
          <p className="guard-card-copy">
            In the app, paste the key below and tap Scan. The secured scan runs inside Authenticator
            so device signals (including advertising ID) can be read.
          </p>
          <code className="guard-auth-key">{authKey || 'Missing key'}</code>
          <div className="guard-actions">
            <button type="button" className="home-cta" onClick={() => void copyKey()} disabled={!authKey}>
              {copied ? 'Copied' : 'Copy authorization key'}
            </button>
          </div>
        </section>

        <section className="guard-card">
          <h2>Why an app?</h2>
          <p className="guard-card-copy">
            Advertising ID and installed-app signals are not available to a normal browser page. The
            Authenticator is a small Android host that opens your secured scan with those device
            bridges attached.
          </p>
        </section>
      </main>
    </div>
  )
}
