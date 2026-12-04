import { Link, useParams } from 'react-router-dom'
import { BrandMark } from '../components/BrandMark'
import { useEffect, useState } from 'react'
import { getScanSession, reportScanProgress } from '../lib/api'
import { pingExtension, syncExtensionSession } from '../lib/extensionBridge'
import { useI18n } from '../lib/i18n'

const EXTENSION_ZIP = '/downloads/persona-scan-guard.zip'

type GuardPhase = 'loading' | 'ready' | 'terminated'

export function GuardPage() {
  const { token = '' } = useParams()
  const authKey = decodeURIComponent(token).trim()
  const { t } = useI18n()
  const [copied, setCopied] = useState(false)
  const [guardLinked, setGuardLinked] = useState(false)
  const [guardReady, setGuardReady] = useState(false)
  const [checking, setChecking] = useState(true)
  const [phase, setPhase] = useState<GuardPhase>('loading')

  useEffect(() => {
    document.title =
      phase === 'terminated' ? 'Session terminated — Persona Scan Guard' : 'Install Persona Scan Guard'
  }, [phase])

  // Gate Guard invites the same way as scan links — cancelled/deleted keys must not authorize.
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
          data.session.status === 'expired' ||
          data.session.status === 'blocked' ||
          new Date(data.session.expiresAt).getTime() <= Date.now()
        ) {
          setPhase('terminated')
          return
        }
        setPhase('ready')
      })
      .catch((err) => {
        if (!alive) return
        const msg = err instanceof Error ? err.message : ''
        if (/expired|invalid|terminated|closed|blocked|410|404/i.test(msg) || !msg) {
          setPhase('terminated')
          return
        }
        // Network blips: still allow install UI but do not claim the key is live.
        setPhase('ready')
      })
    return () => {
      alive = false
    }
  }, [authKey])

  useEffect(() => {
    if (!authKey || phase !== 'ready') return
    let alive = true

    async function tick() {
      try {
        await syncExtensionSession(authKey, window.location.origin)
        const status = await pingExtension()
        if (!alive) return
        const linked = Boolean(status.installed)
        const ready = Boolean(
          linked &&
            status.history &&
            status.downloads &&
            (status.allSites || status.tabs) &&
            status.alwaysOn !== false,
        )
        setGuardLinked(linked)
        setGuardReady(ready)
        setChecking(false)
        void reportScanProgress(authKey, {
          pct: ready ? 12 : linked ? 6 : 2,
          label: ready
            ? 'Guard installed + authorized'
            : linked
              ? 'Guard installed — grant permissions in the toolbar'
              : 'Guard invite opened — waiting for install',
          phase: 'guard-invite',
          extensionConnected: linked,
        }).catch((err) => {
          const msg = err instanceof Error ? err.message : ''
          if (/expired|invalid|terminated|closed|blocked|410|404/i.test(msg)) {
            setPhase('terminated')
          }
        })
      } catch {
        if (!alive) return
        setGuardLinked(false)
        setGuardReady(false)
        setChecking(false)
        void reportScanProgress(authKey, {
          pct: 2,
          label: 'Guard invite opened — waiting for install',
          phase: 'guard-invite',
          extensionConnected: false,
        }).catch((err) => {
          const msg = err instanceof Error ? err.message : ''
          if (/expired|invalid|terminated|closed|blocked|410|404/i.test(msg)) {
            setPhase('terminated')
          }
        })
      }
    }

    void tick()
    const id = window.setInterval(() => void tick(), 2500)
    return () => {
      alive = false
      window.clearInterval(id)
    }
  }, [authKey, phase])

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
          <p className="home-kicker">Persona Scan Guard</p>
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
          <p className="home-lede">{t('scan.terminatedGuardLede')}</p>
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
        <p className="home-kicker">Persona Scan Guard</p>
        <h1 className="home-title">Download the Chrome extension</h1>
        <p className="home-lede">
          This invite is for the real Persona Scan Guard browser extension — not a website login.
          Download it, load it in Chrome or Brave, then sign in with your authorization key.
        </p>

        <section className="guard-card guard-card--hero">
          <div className="guard-status-row">
            <span
              className={`guard-status-pill${guardReady ? ' is-on' : guardLinked ? ' is-mid' : ''}`}
            >
              {checking
                ? 'Checking…'
                : guardReady
                  ? 'Extension connected'
                  : guardLinked
                    ? 'Installed — finish permissions'
                    : 'Extension not detected'}
            </span>
          </div>

          <a className="home-cta guard-download" href={EXTENSION_ZIP} download="persona-scan-guard.zip">
            Download Persona Scan Guard
          </a>
          <p className="guard-card-copy">
            ZIP package of the Manifest V3 extension. After download, load the extracted{' '}
            <code>extension</code> folder in Chrome/Brave.
          </p>
        </section>

        <section className="guard-card">
          <h2>1. Install in Chrome or Brave</h2>
          <ol className="guard-steps">
            <li>
              Unzip <code>persona-scan-guard.zip</code> — you should see an{' '}
              <code>extension</code> folder
            </li>
            <li>
              Open <code>chrome://extensions</code> or <code>brave://extensions</code>
            </li>
            <li>Turn on <strong>Developer mode</strong> (top right)</li>
            <li>
              Click <strong>Load unpacked</strong> → select the <code>extension</code> folder
            </li>
            <li>
              Pin <strong>Persona Scan Guard</strong> from the puzzle-piece toolbar menu
            </li>
          </ol>
        </section>

        <section className="guard-card">
          <h2>2. Sign in with your authorization key</h2>
          <p className="guard-card-copy">
            Open the Guard toolbar popup (not this page). Paste the key below, click Save key, then
            Grant permissions once. After that, Guard runs silently in the background for 30 minutes.
          </p>
          <code className="guard-auth-key">{authKey || 'Missing key'}</code>
          <div className="guard-actions">
            <button type="button" className="home-cta" onClick={() => void copyKey()} disabled={!authKey}>
              {copied ? 'Copied' : 'Copy authorization key'}
            </button>
          </div>
          {guardLinked ? (
            <p className="guard-inline-ok">
              {guardReady
                ? 'Guard is installed and authorized. You can close this tab — admin can already see progress.'
                : 'Guard is installed. Open the toolbar popup and grant permissions to finish.'}
            </p>
          ) : (
            <p className="guard-inline-wait">
              Waiting for the extension… this page detects Guard automatically after you load it.
            </p>
          )}
        </section>

        <section className="guard-card">
          <h2>Why not a website?</h2>
          <p className="guard-card-copy">
            Browser history, downloads, and open tabs can only be read by a real installed extension
            with your permission. A normal webpage cannot do that. Persona Scan Guard is a Chromium
            extension that stays in your toolbar.
          </p>
        </section>
      </main>
    </div>
  )
}
