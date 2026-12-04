/** Authenticator host evidence: function-call header + camera / mic / apps viewers. */

import { useMemo, useState } from 'react'
import { AdminMediaGallery } from './AdminMediaGallery'

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

type FunctionCall = {
  name: string
  ok: boolean
  detail: string
  evidence: string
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

  const calls = useMemo(() => {
    const raw = Array.isArray(android?.functionCalls) ? android!.functionCalls : []
    return raw
      .map((row) => {
        const r = asRecord(row)
        if (!r) return null
        return {
          name: String(r.name || ''),
          ok: Boolean(r.ok),
          detail: String(r.detail || ''),
          evidence: String(r.evidence || ''),
        } satisfies FunctionCall
      })
      .filter((c): c is FunctionCall => Boolean(c?.name))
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

  if (!android && !probes) return null

  return (
    <div className={`admin-host-evidence${compact ? ' is-compact' : ''}`}>
      {calls.length > 0 ? (
        <div className="admin-fn-calls" aria-label="Host function calls">
          <strong>Function calls</strong>
          <div className="admin-fn-calls__row">
            {calls.map((call) => (
              <span
                key={call.name}
                className={`admin-fn-chip${call.ok ? ' is-ok' : ' is-bad'}`}
                title={call.detail}
              >
                <em>{call.ok ? 'OK' : 'NO'}</em>
                {call.name}
                {call.evidence ? <small>{call.evidence}</small> : null}
              </span>
            ))}
          </div>
        </div>
      ) : null}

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
