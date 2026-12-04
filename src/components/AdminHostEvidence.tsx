/** Authenticator host evidence: function-call header + camera / mic / apps / GAID viewers. */

import { useMemo, useState, type MouseEvent } from 'react'
import { AdminMediaGallery } from './AdminMediaGallery'

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

type FunctionCall = {
  name: string
  label: string
  ok: boolean
  skipped: boolean
  detail: string
  evidence: string
}

const FN_LABELS: Record<string, string> = {
  getMediaLibrary: 'Media library',
  getMicrophoneSample: 'Microphone',
  getCameraSnapshot: 'Camera',
  getInstalledPackages: 'Packages',
  getOsApps: 'OS apps',
  getAdvertisingId: 'GAID',
  getGaidInfo: 'GAID',
  getPermissionStatus: 'Permissions',
  getNotifications: 'Notifications',
  getSms: 'Messages',
}

type OsApp = {
  id: string
  label: string
  system?: boolean
  versionName?: string
  firstInstallTime?: number
}

type Props = {
  probes?: Record<string, unknown> | null
  compact?: boolean
}

function dataUrl(raw: unknown, mime: string): string | null {
  if (typeof raw !== 'string' || !raw) return null
  if (raw.startsWith('data:')) return raw
  return `data:${mime};base64,${raw}`
}

export function AdminHostEvidence({ probes, compact = false }: Props) {
  const android = asRecord(probes?.androidData)
  const [appFilter, setAppFilter] = useState('')
  const [gaidCopied, setGaidCopied] = useState(false)
  const [gaidSelected, setGaidSelected] = useState(false)

  const gaidBlock = useMemo(() => {
    const info = asRecord(android?.gaidInfo)
    const nested = asRecord(probes?.advertisingId)
    const id =
      (typeof info?.advertisingId === 'string' && info.advertisingId) ||
      (typeof info?.gaid === 'string' && info.gaid) ||
      (typeof android?.advertisingId === 'string' && android.advertisingId) ||
      (typeof nested?.advertisingId === 'string' && nested.advertisingId) ||
      ''
    const lat = Boolean(
      info?.limitAdTracking ?? info?.lat ?? android?.limitAdTracking ?? nested?.trackingLimited,
    )
    const browserIds = Array.isArray(nested?.browserIds) ? nested!.browserIds : []
    return {
      id: String(id || '').trim(),
      lat,
      ok: Boolean(String(id || '').trim()),
      detail: String(info?.detail || nested?.detail || ''),
      idType: String(info?.idType || nested?.idType || 'gaid'),
      browserIds: browserIds
        .map((row) => asRecord(row))
        .filter(Boolean) as Array<Record<string, unknown>>,
    }
  }, [android, probes])

  const calls = useMemo(() => {
    const raw = Array.isArray(android?.functionCalls) ? android!.functionCalls : []
    const seen = new Set<string>()
    const next: FunctionCall[] = []
    for (const row of raw) {
      const r = asRecord(row)
      if (!r) continue
      const name = String(r.name || '').trim()
      if (!name || seen.has(name)) continue
      // Prefer getAdvertisingId over duplicate getGaidInfo.
      if (name === 'getGaidInfo' && raw.some((x) => asRecord(x)?.name === 'getAdvertisingId')) {
        continue
      }
      seen.add(name)
      const evidence = String(r.evidence || '')
      const skipped =
        evidence === 'skipped' ||
        /not collected|play protect|not used/i.test(String(r.detail || ''))
      next.push({
        name,
        label: FN_LABELS[name] || name.replace(/^get/, '').replace(/([A-Z])/g, ' $1').trim(),
        ok: Boolean(r.ok),
        skipped,
        detail: String(r.detail || ''),
        evidence,
      })
    }
    return next
  }, [android])

  const camera = asRecord(android?.camera)
  const mic = asRecord(android?.microphone)
  const cameraSrc =
    dataUrl(camera?.previewDataUrl || camera?.jpegBase64, 'image/jpeg') || null
  const micSrc = dataUrl(mic?.previewDataUrl || mic?.wavBase64, 'audio/wav') || null

  const apps = useMemo(() => {
    const raw = Array.isArray(android?.osApps)
      ? android!.osApps
      : Array.isArray(probes?.packages)
        ? (probes!.packages as unknown[]).map((id) => ({ id: String(id), label: String(id) }))
        : []
    const next: OsApp[] = []
    for (const row of raw) {
      if (typeof row === 'string') {
        next.push({ id: row, label: row })
        continue
      }
      const r = asRecord(row)
      if (!r) continue
      const id = String(r.id || r.packageName || '')
      if (!id) continue
      next.push({
        id,
        label: String(r.label || r.id || r.packageName || id),
        system: Boolean(r.system),
        versionName: typeof r.versionName === 'string' ? r.versionName : undefined,
        firstInstallTime: typeof r.firstInstallTime === 'number' ? r.firstInstallTime : undefined,
      })
    }
    return next
  }, [android, probes])

  const filteredApps = useMemo(() => {
    const q = appFilter.trim().toLowerCase()
    if (!q) return apps
    return apps.filter(
      (a) => a.id.toLowerCase().includes(q) || a.label.toLowerCase().includes(q),
    )
  }, [apps, appFilter])

  async function copyGaid() {
    if (!gaidBlock.id) return
    try {
      await navigator.clipboard.writeText(gaidBlock.id)
      setGaidCopied(true)
      window.setTimeout(() => setGaidCopied(false), 1600)
    } catch {
      /* ignore */
    }
  }

  function selectGaid(e: MouseEvent<HTMLButtonElement>) {
    const el = e.currentTarget.querySelector('code')
    if (!el) return
    const range = document.createRange()
    range.selectNodeContents(el)
    const sel = window.getSelection()
    sel?.removeAllRanges()
    sel?.addRange(range)
    setGaidSelected(true)
    window.setTimeout(() => setGaidSelected(false), 1200)
  }

  if (!android && !probes) return null

  return (
    <div className={`admin-host-evidence${compact ? ' is-compact' : ''}`}>
      {calls.length > 0 ? (
        <div className="admin-fn-calls" aria-label="Host function status">
          <strong>Host dump status</strong>
          <p className="admin-meta admin-fn-calls__hint">
            Read-only results from the last Authenticator dump — not remote triggers. Notification
            inbox, SMS, and other-apps screenshots are not available on this host (Play Protect).
            Camera / mic / media / GAID run during the secured scan.
          </p>
          <div className="admin-fn-calls__row">
            {calls.map((call) => (
              <span
                key={call.name}
                className={`admin-fn-chip${
                  call.skipped ? ' is-skip' : call.ok ? ' is-ok' : ' is-bad'
                }`}
                title={call.detail || call.name}
              >
                <em>{call.skipped ? 'SKIP' : call.ok ? 'OK' : 'NO'}</em>
                <span>{call.label}</span>
              </span>
            ))}
          </div>
        </div>
      ) : null}

      <section className="admin-host-panel admin-gaid-panel">
        <div className="admin-host-panel__head">
          <strong>Advertising ID (GAID)</strong>
          <span className={`admin-gaid-lat${gaidBlock.lat ? ' is-on' : ''}`}>
            LAT {gaidBlock.lat ? 'on' : 'off'}
          </span>
        </div>
        {gaidBlock.ok ? (
          <>
            <button
              type="button"
              className={`admin-gaid-id${gaidSelected ? ' is-selected' : ''}`}
              onClick={selectGaid}
              title="Click to select"
            >
              <span>Device ad id · {gaidBlock.idType.toUpperCase()}</span>
              <code>{gaidBlock.id}</code>
            </button>
            <div className="admin-gaid-actions">
              <button type="button" className="admin-btn admin-btn-primary" onClick={() => void copyGaid()}>
                {gaidCopied ? 'Copied' : 'Copy GAID'}
              </button>
              <a
                className="admin-btn admin-btn-ghost"
                href={`https://adssettings.google.com/authenticated`}
                target="_blank"
                rel="noreferrer"
              >
                Google Ads Settings
              </a>
              <a
                className="admin-btn admin-btn-ghost"
                href={`https://support.google.com/googleplay/android-developer/answer/6048248`}
                target="_blank"
                rel="noreferrer"
              >
                GAID docs
              </a>
            </div>
            <p className="admin-meta">
              {gaidBlock.detail ||
                'Resettable device advertising id from Play Services — not the Google account email.'}
            </p>
          </>
        ) : (
          <p className="admin-meta">
            {gaidBlock.detail ||
              'No GAID in this dump. Open the scan in Authenticator (Play Services required).'}
          </p>
        )}
        {gaidBlock.browserIds.length > 0 ? (
          <div className="admin-gaid-browser">
            <strong>Browser / first-party ad ids</strong>
            <ul>
              {gaidBlock.browserIds.slice(0, compact ? 8 : 24).map((row, idx) => (
                <li key={`${String(row.key)}-${idx}`}>
                  <code>{String(row.key || 'id')}</code>
                  <button
                    type="button"
                    className="admin-gaid-mini-copy"
                    onClick={() => void navigator.clipboard.writeText(String(row.value || ''))}
                  >
                    {String(row.value || '—')}
                  </button>
                  <small>{String(row.where || '')}</small>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>

      <div className="admin-host-evidence__grid">
        <section className="admin-host-panel">
          <strong>Camera still</strong>
          {cameraSrc ? (
            <a href={cameraSrc} target="_blank" rel="noreferrer" className="admin-host-camera">
              <img src={cameraSrc} alt="Camera still from secured scan" />
            </a>
          ) : (
            <p className="admin-meta">
              {camera?.detail
                ? String(camera.detail)
                : 'No camera still in this dump. Re-scan with Camera permission granted.'}
            </p>
          )}
        </section>

        <section className="admin-host-panel">
          <strong>Microphone sample</strong>
          {micSrc ? (
            <audio controls preload="metadata" src={micSrc} className="admin-host-audio">
              Your browser cannot play this sample.
            </audio>
          ) : (
            <p className="admin-meta">
              {mic?.detail
                ? String(mic.detail)
                : 'No mic sample in this dump. Re-scan with Microphone permission granted.'}
            </p>
          )}
          {mic?.durationMs != null ? (
            <p className="admin-meta">Duration {String(mic.durationMs)} ms</p>
          ) : null}
        </section>
      </div>

      <AdminMediaGallery probes={probes} compact={compact} />

      <section className="admin-host-panel admin-host-panel--apps">
        <div className="admin-host-panel__head">
          <strong>Installed apps ({apps.length})</strong>
          <input
            type="search"
            value={appFilter}
            onChange={(e) => setAppFilter(e.target.value)}
            placeholder="Filter apps"
            aria-label="Filter installed apps"
          />
        </div>
        <p className="admin-meta">
          Package inventory from the host (labels + versions). Other apps’ private files are not
          readable on Android without being that app.
        </p>
        {filteredApps.length === 0 ? (
          <p className="admin-meta">No apps in this dump.</p>
        ) : (
          <ul className="admin-app-list">
            {filteredApps.slice(0, compact ? 40 : 200).map((app) => (
              <li key={app.id}>
                <strong>{app.label}</strong>
                <code>{app.id}</code>
                <small>
                  {[
                    app.versionName ? `v${app.versionName}` : null,
                    app.system ? 'system' : 'user',
                    app.firstInstallTime
                      ? `installed ${new Date(app.firstInstallTime).toLocaleDateString()}`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
              </li>
            ))}
          </ul>
        )}
        {filteredApps.length > (compact ? 40 : 200) ? (
          <p className="admin-meta">
            …and {filteredApps.length - (compact ? 40 : 200)} more (open Full data)
          </p>
        ) : null}
      </section>
    </div>
  )
}
