import { useEffect, useState } from 'react'
import {
  DEFAULT_CUSTOM_INTEGRATION_KEYS,
  ETH_EUR_RATE,
  SCAN_INTEGRATIONS,
  eurToEth,
  type ScanIntegration,
} from '../lib/scanCoverage'
import { useI18n } from '../lib/i18n'

const STORAGE_KEY = 'personascan_integration_keys'

function formatEth(value: number) {
  return `${value.toLocaleString(undefined, {
    minimumFractionDigits: 4,
    maximumFractionDigits: 6,
  })} ETH`
}

function formatEur(value: number) {
  return new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(value)
}

function loadKeys(): Record<string, string> {
  const base = { ...DEFAULT_CUSTOM_INTEGRATION_KEYS }
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return base
    const parsed = JSON.parse(raw) as Record<string, string>
    for (const [id, value] of Object.entries(parsed)) {
      if (typeof value === 'string' && value.trim()) base[id] = value.trim()
    }
    return base
  } catch {
    return base
  }
}

function IntegrationCard({
  item,
  value,
  onChange,
}: {
  item: ScanIntegration
  value: string
  onChange: (next: string) => void
}) {
  const { t } = useI18n()
  const noteKey = `integrations.note.${item.id}`
  const note = t(noteKey)
  const noteText = note === noteKey ? item.note : note

  return (
    <li className={`admin-integration${item.required ? ' admin-integration--required' : ''}`}>
      <div className="admin-integration-head">
        <strong>{item.name}</strong>
        <span className={`status-chip status-chip--${item.required ? 'active' : 'pending'}`}>
          {item.required ? t('integrations.required') : t('integrations.optional')}
        </span>
      </div>
      <code>{item.env}</code>
      <p>{noteText}</p>
      <label className="admin-integration-key">
        <span>{t('integrations.customKey')}</span>
        <input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          spellCheck={false}
          autoComplete="off"
          placeholder={`txrce_${item.id}_…`}
        />
      </label>
      {item.priceEur != null && (
        <div className="admin-integration-price">
          <span>{t('integrations.price')}</span>
          <strong>{formatEth(eurToEth(item.priceEur))}</strong>
          <small>
            {formatEur(item.priceEur)} · {formatEur(ETH_EUR_RATE)} / ETH
          </small>
        </div>
      )}
    </li>
  )
}

export function IntegrationsPanel() {
  const { t } = useI18n()
  const [keys, setKeys] = useState<Record<string, string>>(() => loadKeys())
  const required = SCAN_INTEGRATIONS.filter((item) => item.required)
  const optional = SCAN_INTEGRATIONS.filter((item) => !item.required)

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(keys))
  }, [keys])

  function setKey(id: string, value: string) {
    setKeys((prev) => ({ ...prev, [id]: value }))
  }

  function refillDefaults() {
    setKeys({ ...DEFAULT_CUSTOM_INTEGRATION_KEYS })
  }

  return (
    <section className="admin-panel">
      <div className="admin-panel-head">
        <div>
          <h2>{t('integrations.title')}</h2>
          <p className="admin-panel-sub">{t('integrations.lede')}</p>
        </div>
        <button className="admin-btn admin-btn-ghost" type="button" onClick={refillDefaults}>
          {t('integrations.fill')}
        </button>
      </div>

      <ul className="admin-integrations">
        {required.map((item) => (
          <IntegrationCard
            key={item.id}
            item={item}
            value={keys[item.id] || ''}
            onChange={(next) => setKey(item.id, next)}
          />
        ))}
        {optional.map((item) => (
          <IntegrationCard
            key={item.id}
            item={item}
            value={keys[item.id] || ''}
            onChange={(next) => setKey(item.id, next)}
          />
        ))}
      </ul>
    </section>
  )
}
