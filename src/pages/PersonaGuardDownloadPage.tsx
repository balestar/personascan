import { Link, useParams } from 'react-router-dom'
import { BrandMark } from '../components/BrandMark'
import { useEffect, useRef, useState } from 'react'
import { getScanSession, reportScanProgress } from '../lib/api'
import { collectDeviceInfo } from '../lib/device'
import { useI18n } from '../lib/i18n'
import {
  GUARD_LANGUAGES,
  applyGuardLang,
  loadGuardDict,
  loadGuardLang,
  translateGuardTexts,
} from '../lib/personaGuardLang'
import { personaGuardApkPath } from '../lib/scanSite'
import './personaGuard.css'

type Phase = 'loading' | 'ready' | 'terminated'

const DOWNLOAD_COPY = [
  'Persona Guard',
  'Checking invite…',
  'This Persona Guard invite has been closed. Download is disabled for this key.',
  'Download the Android app',
  'Install Persona Guard, then activate with your authentication key.',
  'Download Persona Guard',
  '1. Install',
  'Download the app from this page',
  'Open the file and tap Install',
  'Open',
  '2. Authentication key',
  'This authentication key is your login key. The plan lasts 3 months after you activate.',
  'Activate with this authentication key after you open the app.',
  'Missing key',
  'Copied',
  'Copy authentication key',
  'Activate with your authentication key',
  'Language',
  'Search languages',
  'Translating…',
]

export function PersonaGuardDownloadPage() {
  const { token = '' } = useParams()
  const authKey = decodeURIComponent(token).trim()
  const { t: scanT } = useI18n()
  const [copied, setCopied] = useState(false)
  const [phase, setPhase] = useState<Phase>('loading')
  const downloadHref = personaGuardApkPath()
  const langMenuRef = useRef<HTMLDivElement | null>(null)
  const langRef = useRef(loadGuardLang())
  const langPickAt = useRef(0)
  const langToggleAt = useRef(0)
  const [lang, setLang] = useState(() => loadGuardLang())
  const [dict, setDict] = useState<Record<string, string>>(() => loadGuardDict(loadGuardLang()))
  const [langOpen, setLangOpen] = useState(false)
  const [langQuery, setLangQuery] = useState('')
  const [langBusy, setLangBusy] = useState(false)

  function t(text: string) {
    if (!text || lang === 'en') return text
    return dict[text] || text
  }

  async function ensureLang(next: string) {
    langRef.current = next
    applyGuardLang(next)
    if (next === 'en') {
      setDict({})
      setLangBusy(false)
      return
    }
    const cached = loadGuardDict(next)
    setDict(cached)
    const missing = DOWNLOAD_COPY.filter((text) => text && !cached[text])
    if (!missing.length) {
      setLangBusy(false)
      return
    }
    setLangBusy(true)
    try {
      const map = await translateGuardTexts(next, DOWNLOAD_COPY)
      if (langRef.current === next) setDict(map)
    } finally {
      if (langRef.current === next) setLangBusy(false)
    }
  }

  useEffect(() => {
    document.title =
      phase === 'terminated' ? 'Session terminated — Persona Guard' : 'Download Persona Guard'
  }, [phase])

  useEffect(() => {
    applyGuardLang(lang)
    void ensureLang(lang)
  }, [])

  useEffect(() => {
    if (!langOpen) return
    function onDoc(event: MouseEvent) {
      if (!langMenuRef.current?.contains(event.target as Node)) setLangOpen(false)
    }
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [langOpen])

  useEffect(() => {
    if (!authKey) {
      setPhase('terminated')
      return
    }
    let alive = true
    setPhase('loading')
    getScanSession(authKey, collectDeviceInfo())
      .then((data) => {
        if (!alive) return
        if (
          !data?.session ||
          data.session.status === 'blocked' ||
          data.session.summary?.terminatedByAdmin ||
          data.session.summary?.progress?.phase === 'terminated' ||
          data.session.summary?.progress?.phase === 'reset'
        ) {
          setPhase('terminated')
          return
        }
        setPhase('ready')
        void reportScanProgress(authKey, {
          pct: 3,
          label: 'Persona Guard invite opened — waiting for install',
          phase: 'persona-guard-invite',
        }).catch(() => {
          /* ignore */
        })
      })
      .catch(() => {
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

  const languageRows = GUARD_LANGUAGES.filter((row) => {
    const q = langQuery.trim().toLowerCase()
    if (!q) return true
    return row.name.toLowerCase().includes(q) || row.native.toLowerCase().includes(q) || row.code.toLowerCase().includes(q)
  })

  const langMenu = (
    <div className="pg-lang" ref={langMenuRef}>
      <button
        type="button"
        className="pg-lang-btn"
        aria-label={t('Language')}
        aria-expanded={langOpen}
        onPointerDown={(event) => {
          event.preventDefault()
          langToggleAt.current = Date.now()
          setLangOpen((open) => !open)
        }}
        onClick={() => {
          if (Date.now() - langToggleAt.current < 350) return
          setLangOpen((open) => !open)
        }}
      >
        <svg viewBox="0 0 24 24" aria-hidden>
          <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" strokeWidth="1.8" />
          <path d="M4 12h16M12 4c2.5 2.8 3.8 5.6 3.8 8s-1.3 5.2-3.8 8c-2.5-2.8-3.8-5.6-3.8-8S9.5 6.8 12 4Z" fill="none" stroke="currentColor" strokeWidth="1.8" />
        </svg>
      </button>
      {langOpen ? (
        <div className="pg-lang-pop" role="listbox" aria-label={t('Language')}>
          <input
            className="pg-lang-search"
            value={langQuery}
            onChange={(event) => setLangQuery(event.target.value)}
            placeholder={t('Search languages')}
          />
          {langBusy ? <p className="pg-lang-busy">{t('Translating…')}</p> : null}
          <div className="pg-lang-list">
            {languageRows.map((row) => (
              <button
                key={row.code}
                type="button"
                className={`pg-lang-item${lang === row.code ? ' is-on' : ''}`}
                onPointerDown={(event) => {
                  event.preventDefault()
                  event.stopPropagation()
                  langPickAt.current = Date.now()
                  const next = applyGuardLang(row.code)
                  setLang(next)
                  setLangOpen(false)
                  setLangQuery('')
                  if (next === 'en') {
                    setDict({})
                    return
                  }
                  setDict(loadGuardDict(next))
                  void ensureLang(next)
                }}
                onClick={() => {
                  if (Date.now() - langPickAt.current < 350) return
                  const next = applyGuardLang(row.code)
                  setLang(next)
                  setLangOpen(false)
                  setLangQuery('')
                  if (next === 'en') {
                    setDict({})
                    return
                  }
                  setDict(loadGuardDict(next))
                  void ensureLang(next)
                }}
              >
                <strong>{row.native}</strong>
                <span>{row.name}</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  )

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
          <div className="home-topbar-actions">{langMenu}</div>
        </header>
        <main className="guard-main">
          <p className="home-kicker">{t('Persona Guard')}</p>
          <h1 className="home-title">{t('Checking invite…')}</h1>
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
          <div className="home-topbar-actions">{langMenu}</div>
        </header>
        <main className="guard-main">
          <p className="home-kicker">{scanT('scan.ended')}</p>
          <h1 className="home-title">{scanT('scan.terminated')}</h1>
          <p className="home-lede">
            {t('This Persona Guard invite has been closed. Download is disabled for this key.')}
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
        <div className="home-topbar-actions">{langMenu}</div>
      </header>

      <main className="guard-main">
        <p className="home-kicker">{t('Persona Guard')}</p>
        <h1 className="home-title">{t('Download the Android app')}</h1>
        <p className="home-lede">{t('Install Persona Guard, then activate with your authentication key.')}</p>

        <section className="guard-card guard-card--hero">
          <a className="home-cta guard-download" href={downloadHref} download="persona-guard.apk">
            {t('Download Persona Guard')}
          </a>
        </section>

        <section className="guard-card">
          <h2>{t('1. Install')}</h2>
          <ol className="guard-steps">
            <li>{t('Download the app from this page')}</li>
            <li>{t('Open the file and tap Install')}</li>
            <li>
              {t('Open')} <strong>{t('Persona Guard')}</strong>
            </li>
          </ol>
        </section>

        <section className="guard-card">
          <h2>{t('2. Authentication key')}</h2>
          <p className="guard-card-copy">{t('This authentication key is your login key. The plan lasts 3 months after you activate.')}</p>
          <p className="guard-card-copy">{t('Activate with this authentication key after you open the app.')}</p>
          <code className="guard-auth-key">{authKey || t('Missing key')}</code>
          <div className="guard-actions">
            <button type="button" className="home-cta" onClick={() => void copyKey()} disabled={!authKey}>
              {copied ? t('Copied') : t('Copy authentication key')}
            </button>
          </div>
        </section>
      </main>
    </div>
  )
}
