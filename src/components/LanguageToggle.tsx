import { useI18n } from '../lib/i18n'

type Props = {
  variant?: 'home' | 'admin' | 'vault'
}

export function LanguageToggle({ variant = 'home' }: Props) {
  const { lang, toggle, t } = useI18n()
  const next = lang === 'en' ? 'de' : 'en'

  return (
    <button
      type="button"
      className={`lang-toggle lang-toggle--${variant}`}
      onClick={toggle}
      aria-label={lang === 'en' ? t('lang.switchToDe') : t('lang.switchToEn')}
      title={lang === 'en' ? t('lang.switchToDe') : t('lang.switchToEn')}
    >
      <span className={lang === 'en' ? 'is-active' : ''}>{t('lang.en')}</span>
      <span className="lang-toggle-sep" aria-hidden>
        /
      </span>
      <span className={lang === 'de' ? 'is-active' : ''}>{t('lang.de')}</span>
      <span className="lang-toggle-hint">{next === 'de' ? 'Deutsch' : 'English'}</span>
    </button>
  )
}
