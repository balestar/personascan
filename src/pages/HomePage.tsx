import { Link } from 'react-router-dom'
import { BrandMark } from '../components/BrandMark'
import { LanguageToggle } from '../components/LanguageToggle'
import { useI18n } from '../lib/i18n'

export function HomePage() {
  const { t } = useI18n()

  return (
    <div className="home-page">
      <div className="home-atmosphere" aria-hidden>
        <span className="home-grid" />
        <span className="home-glow" />
      </div>

      <header className="home-topbar">
        <Link to="/" className="home-brand" aria-label="Persona Scan">
          <BrandMark size="sm" />
        </Link>
        <div className="home-topbar-actions">
          <LanguageToggle variant="home" />
          <Link className="home-nav-link" to="/admin">
            {t('home.admin')}
          </Link>
        </div>
      </header>

      <main className="home-hero">
        <p className="home-kicker">{t('home.kicker')}</p>
        <h1 className="home-title">{t('home.title')}</h1>
        <p className="home-lede">{t('home.lede')}</p>
        <Link className="home-cta" to="/admin">
          {t('home.cta')}
        </Link>
        <p className="home-domain">personascan.net</p>
      </main>
    </div>
  )
}
