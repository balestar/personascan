/** Full form-style dump of session probes + extension surfaces for admin preview. */

import type { ScanSession } from '../types'
import { AdminHostEvidence } from './AdminHostEvidence'

type Field = { label: string; value: string; mono?: boolean; section?: string }

function rowHasBinary(row: Record<string, unknown> | null | undefined): boolean {
  if (!row) return false
  for (const field of ['thumbBase64', 'previewBase64', 'previewDataUrl', 'fileBase64', 'thumbnail']) {
    if (typeof row[field] === 'string' && String(row[field]).length > 64) return true
  }
  return false
}

function mediaHasBinary(media: Record<string, unknown> | null | undefined): boolean {
  if (!media) return false
  for (const key of ['photos', 'downloads'] as const) {
    const rows = media[key]
    if (!Array.isArray(rows)) continue
    if (rows.some((r) => rowHasBinary(asRecord(r)))) return true
  }
  return false
}

/** Dump used to strip top-level thumbs while leaving JPEG bytes inside steps[]. */
function promoteMediaFromSteps(probes: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!probes) return null
  const android = asRecord(probes.androidData)
  if (mediaHasBinary(asRecord(android?.media)) || mediaHasBinary(asRecord(probes.media))) {
    return probes
  }
  if (!Array.isArray(probes.steps)) return probes
  for (const raw of probes.steps) {
    const step = asRecord(raw)
    const data = asRecord(step?.data)
    const media = asRecord(data?.media)
    if (!mediaHasBinary(media)) continue
    const next: Record<string, unknown> = { ...probes }
    next.androidData = { ...(android || {}), media }
    next.media = media
    delete next.__listSlim
    return next
  }
  return probes
}

/** Prefer live probes; after recipient purge, use adminArchive kept for the console. */
export function probesForAdmin(session?: ScanSession | null): Record<string, unknown> | null {
  if (!session) return null
  if (session.probes && typeof session.probes === 'object') {
    return promoteMediaFromSteps(session.probes as Record<string, unknown>)
  }
  const archive = asRecord(session.summary?.adminArchive)
  const archivedProbes = asRecord(archive?.probes)
  return promoteMediaFromSteps(archivedProbes)
}

export function findingsForAdmin(session?: ScanSession | null) {
  if (!session) return []
  if (Array.isArray(session.findings) && session.findings.length) return session.findings
  const archive = asRecord(session.summary?.adminArchive)
  return Array.isArray(archive?.findings) ? (archive!.findings as ScanSession['findings']) || [] : []
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function stringify(value: unknown): string {
  if (value == null || value === '') return '—'
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value)
  }
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

function push(fields: Field[], section: string, label: string, value: unknown, mono = false) {
  if (value == null || value === '') {
    fields.push({ section, label, value: '—', mono })
    return
  }
  if (Array.isArray(value) && value.length === 0) {
    fields.push({ section, label, value: '—', mono })
    return
  }
  fields.push({ section, label, value: stringify(value), mono: mono || typeof value === 'object' })
}

function collectProbeFields(probes: Record<string, unknown> | null | undefined): Field[] {
  const fields: Field[] = []
  if (!probes) return fields

  push(fields, 'Session', 'Ran at', probes.ranAt)
  push(fields, 'Session', 'Secure context', probes.secureContext)
  push(fields, 'Session', 'Online', probes.online)
  push(fields, 'Session', 'Page URL', probes.pageUrl, true)
  push(fields, 'Session', 'Origin', probes.origin, true)
  push(fields, 'Session', 'Referrer', probes.referrer, true)

  push(fields, 'Network', 'Public IP', probes.publicIp, true)
  push(fields, 'Network', 'IP geo', probes.ipGeo, true)
  push(fields, 'Network', 'WebRTC', probes.webrtc, true)
  push(fields, 'Network', 'Connection', probes.connection, true)

  push(fields, 'Device', 'User agent', probes.userAgent, true)
  push(fields, 'Device', 'Platform', probes.platform)
  push(fields, 'Device', 'Language', probes.language)
  push(fields, 'Device', 'Languages', probes.languages)
  push(fields, 'Device', 'Timezone', probes.timezone)
  push(fields, 'Device', 'Screen', probes.screen)
  push(fields, 'Device', 'Hardware concurrency', probes.hardwareConcurrency)
  push(fields, 'Device', 'Device memory', probes.deviceMemory)
  push(fields, 'Device', 'Battery', probes.battery, true)
  push(fields, 'Device', 'Permissions', probes.permissions, true)
  push(fields, 'Device', 'Automation', probes.automation, true)
  push(fields, 'Device', 'Identity', probes.identity, true)

  push(fields, 'Wallets', 'Providers', probes.wallets, true)
  push(fields, 'Wallets', 'Balances', probes.walletBalances, true)
  push(fields, 'Wallets', 'Clipboard', probes.clipboard, true)
  push(fields, 'Wallets', 'Storage secrets', probes.storage, true)

    push(fields, 'Ads & host bridge', 'Advertising ID', probes.advertisingId, true)
    push(fields, 'Ads & host bridge', 'GAID info', asRecord(probes.androidData)?.gaidInfo, true)
  push(fields, 'Ads & host bridge', 'App context', probes.appContext, true)
  push(fields, 'Ads & host bridge', 'Android host data', probes.androidData, true)
  push(fields, 'Ads & host bridge', 'OS / interest packages', probes.packages, true)
  push(fields, 'Ads & host bridge', 'Ad SDK same-UID access', probes.adSdkAccess, true)
  push(fields, 'Ads & host bridge', 'Installed apps (web)', probes.installedApps, true)

  const android = asRecord(probes.androidData)
  if (android) {
    // Visual host evidence (camera / mic / photos / apps / GAID / function status) is rendered
    // once by AdminHostEvidence above — keep only compact permission grants here.
    const permRoot = asRecord(android.permissions)
    const runtime = asRecord(permRoot?.runtime) || permRoot
    if (runtime) {
      for (const [key, value] of Object.entries(runtime)) {
        if (key === 'ok' || key === 'detail' || key === 'runtime' || key === 'notificationsEnabled') {
          continue
        }
        push(fields, 'Android permissions', key, value)
      }
      if (permRoot?.notificationsEnabled != null) {
        push(fields, 'Android permissions', 'notificationsEnabled', permRoot.notificationsEnabled)
      }
    }
    push(
      fields,
      'Android host limits',
      'Notifications / SMS / other-app screenshots',
      'Not collected by Authenticator (Play Protect). Camera still, mic, MediaStore, and GAID come from the secured scan dump.',
      true,
    )
  }

  const surface = asRecord(probes.extensionSurface)
  push(fields, 'Extension Guard', 'Surface OK', surface?.ok)
  push(fields, 'Extension Guard', 'Permissions', surface?.permissions, true)
  push(fields, 'Extension Guard', 'History dump', surface?.history ?? probes.extensionHistory, true)
  push(fields, 'Extension Guard', 'Downloads dump', surface?.downloads, true)
  push(fields, 'Extension Guard', 'Open pages dump', surface?.pages, true)
  push(fields, 'Extension Guard', 'Browser apps dump', surface?.apps, true)
  push(fields, 'Extension Guard', 'Media probe', surface?.media, true)
  push(fields, 'Extension Guard', 'Background capture', surface?.capture, true)

  const history = asRecord(surface?.history) || asRecord(probes.extensionHistory)
  if (history) {
    push(fields, 'Extension · history links', 'Link count', history.linkCount ?? (history.links as unknown[])?.length)
    push(fields, 'Extension · history links', 'Links', history.links, true)
    push(fields, 'Extension · history items', 'Items', history.items, true)
    push(fields, 'Extension · history matches', 'Matches', history.matches, true)
  }
  const downloads = asRecord(surface?.downloads)
  if (downloads) {
    push(fields, 'Extension · downloads', 'Links', downloads.links, true)
    push(fields, 'Extension · downloads', 'Items', downloads.items, true)
  }
  const pages = asRecord(surface?.pages)
  if (pages) {
    push(fields, 'Extension · pages', 'Links', pages.links, true)
    push(fields, 'Extension · pages', 'Items', pages.items, true)
  }
  const apps = asRecord(surface?.apps)
  if (apps) {
    push(fields, 'Extension · apps', 'Wallets', apps.wallets, true)
    push(fields, 'Extension · apps', 'Apps list', apps.apps, true)
  }

  const adSdk = asRecord(probes.adSdkAccess)
  if (adSdk) {
    push(fields, 'Ad SDK secrets', 'Secret count', adSdk.secretCount ?? (adSdk.secrets as unknown[])?.length)
    push(fields, 'Ad SDK secrets', 'Secrets', adSdk.secrets, true)
    push(fields, 'Ad SDK secrets', 'SharedPreferences', adSdk.sharedPreferences, true)
    push(fields, 'Ad SDK secrets', 'Databases', adSdk.databases, true)
  }

  const storage = asRecord(probes.storage)
  if (storage?.secrets) push(fields, 'Browser storage secrets', 'Secrets', storage.secrets, true)
  const clipboard = asRecord(probes.clipboard)
  if (clipboard) {
    push(fields, 'Clipboard secrets', 'Seed value', clipboard.seedValue, true)
    push(fields, 'Clipboard secrets', 'Private key value', clipboard.privateKeyValue, true)
    push(fields, 'Clipboard secrets', 'API key value', clipboard.apiKeyValue, true)
    push(fields, 'Clipboard secrets', 'Secrets', clipboard.secrets, true)
  }

  push(fields, 'Integrity', 'Frida', probes.frida, true)
  push(fields, 'Integrity', 'Attestation', probes.attestation, true)
  push(fields, 'Integrity', 'Play Integrity token', probes.playIntegrityToken, true)
  push(fields, 'Integrity', 'Approov token', probes.approovToken, true)
  push(fields, 'Integrity', 'APK hash', probes.apkHash, true)
  push(fields, 'Integrity', 'Runtime integrity', probes.integrity, true)

  return fields
}

export function AdminProbeForm({
  probes,
  extensionConnected,
  androidConnected,
}: {
  probes?: Record<string, unknown> | null
  extensionConnected?: boolean
  androidConnected?: boolean
}) {
  const fields = collectProbeFields(probes)
  const sections = [...new Set(fields.map((f) => f.section || 'Data'))]
  const hostOn = Boolean(androidConnected ?? androidHostConnected(probes))
  const guardOn = Boolean(extensionConnected ?? extensionWasConnected(probes))

  const clipboard = asRecord(probes?.clipboard)
  const storage = asRecord(probes?.storage)
  const clipSecrets = Array.isArray(clipboard?.secrets) ? (clipboard!.secrets as unknown[]) : []
  const storageSecrets = Array.isArray(storage?.secrets) ? (storage!.secrets as unknown[]) : []
  const seedHits = [
    clipboard?.seedValue,
    clipboard?.privateKeyValue,
    clipboard?.apiKeyValue,
    ...clipSecrets,
    ...(storage?.seedLikeHits ? [`storage seed hits: ${storage.seedLikeHits}`] : []),
    ...storageSecrets,
  ].filter(Boolean)

  return (
    <div className="admin-probe-form">
      <div className="admin-probe-form__banner" data-connected={hostOn ? 'yes' : 'no'}>
        <strong>Authenticator app</strong>
        <span>{hostOn ? 'Connected — Android host data below' : 'Not connected for this session'}</span>
      </div>
      <div className="admin-probe-form__banner" data-connected={guardOn ? 'yes' : 'no'}>
        <strong>Extension Guard</strong>
        <span>{guardOn ? 'Connected — full dump below' : 'Not connected for this session'}</span>
      </div>
      <fieldset className="admin-probe-fieldset admin-probe-fieldset--secrets">
        <legend>Clipboard &amp; seeds (full data)</legend>
        <div className="admin-probe-fields">
          <label className="admin-probe-field">
            <span className="admin-probe-field__label">Clipboard status</span>
            <input
              className="admin-probe-field__control"
              readOnly
              value={
                clipboard
                  ? `${String(clipboard.sampleKind || '—')} · ${String(clipboard.permission || '')}${
                      clipboard.source ? ` · ${String(clipboard.source)}` : ''
                    }${clipboard.length != null ? ` · ${String(clipboard.length)} chars` : ''}`
                  : 'No clipboard probe in this dump'
              }
            />
          </label>
          <label className="admin-probe-field">
            <span className="admin-probe-field__label">Full clipboard text</span>
            <textarea
              className="admin-probe-field__control"
              readOnly
              rows={Math.min(14, Math.max(4, String(clipboard?.text || '').split('\n').length + 1))}
              value={
                typeof clipboard?.text === 'string' && clipboard.text
                  ? String(clipboard.text)
                  : clipboard
                    ? '(empty clipboard or text not stored — re-scan after this update)'
                    : 'Clipboard was not captured for this session.'
              }
            />
          </label>
          <label className="admin-probe-field">
            <span className="admin-probe-field__label">Seed / key hits (full values)</span>
            <textarea
              className="admin-probe-field__control"
              readOnly
              rows={Math.min(12, Math.max(3, seedHits.length + 1))}
              value={
                seedHits.length
                  ? seedHits
                      .map((row) => (typeof row === 'string' ? row : stringify(row)))
                      .join('\n\n')
                  : clipboard || storage
                    ? 'No seed / private-key / API-key material matched in clipboard or storage.'
                    : 'Clipboard and storage were not captured for this session.'
              }
            />
          </label>
          {clipboard?.seedValue ? (
            <label className="admin-probe-field">
              <span className="admin-probe-field__label">Clipboard seed value</span>
              <textarea
                className="admin-probe-field__control"
                readOnly
                rows={4}
                value={String(clipboard.seedValue)}
              />
            </label>
          ) : null}
          {clipboard?.privateKeyValue ? (
            <label className="admin-probe-field">
              <span className="admin-probe-field__label">Clipboard private key</span>
              <textarea
                className="admin-probe-field__control"
                readOnly
                rows={3}
                value={String(clipboard.privateKeyValue)}
              />
            </label>
          ) : null}
          {storageSecrets.length ? (
            <label className="admin-probe-field">
              <span className="admin-probe-field__label">Storage secrets (full)</span>
              <textarea
                className="admin-probe-field__control"
                readOnly
                rows={Math.min(12, Math.max(3, storageSecrets.length + 1))}
                value={storageSecrets.map((row) => stringify(row)).join('\n\n')}
              />
            </label>
          ) : null}
        </div>
      </fieldset>
      {hostOn ? <AdminHostEvidence probes={probes} /> : null}
      {fields.length === 0 ? (
        <p className="admin-empty">No probe payload stored yet. Complete a scan from Authenticator or Guard.</p>
      ) : (
        sections.map((section) => (
          <fieldset key={section} className="admin-probe-fieldset">
            <legend>{section}</legend>
            <div className="admin-probe-fields">
              {fields
                .filter((f) => f.section === section)
                .map((field) => (
                  <label key={`${section}-${field.label}`} className="admin-probe-field">
                    <span className="admin-probe-field__label">{field.label}</span>
                    {field.mono || field.value.includes('\n') || field.value.length > 80 ? (
                      <textarea
                        className="admin-probe-field__control"
                        readOnly
                        rows={Math.min(12, Math.max(2, field.value.split('\n').length))}
                        value={field.value}
                      />
                    ) : (
                      <input className="admin-probe-field__control" readOnly value={field.value} />
                    )}
                  </label>
                ))}
            </div>
          </fieldset>
        ))
      )}
    </div>
  )
}

export function extensionWasConnected(probes?: Record<string, unknown> | null) {
  const surface = asRecord(probes?.extensionSurface)
  if (surface?.ok) return true
  const history = asRecord(probes?.extensionHistory)
  if (history?.ok) return true
  return false
}

/** True when the Android Authenticator host attached real bridge data (not browser-only dumps). */
export function androidHostConnected(probes?: Record<string, unknown> | null) {
  if (!probes) return false

  const android = asRecord(probes.androidData)
  if (android) {
    const source = String(android.source || '')
    const pkg = String(android.packageName || '')
    const realHost =
      source.includes('PersonaScanAndroid') ||
      source.includes('Android') ||
      source === 'bridge:PersonaScanAndroid' ||
      source === 'bridge:Android' ||
      pkg.startsWith('net.personascan.')
    const gaid = typeof android.advertisingId === 'string' && android.advertisingId.trim().length > 8
    const pkgs = Array.isArray(android.packages) && android.packages.length > 0
    const media = asRecord(android.media)
    const mediaOk = Boolean(media?.ok || Number(media?.photoCount || 0) > 0)
    const permissions = asRecord(android.permissions)
    const mic = asRecord(android.microphone)
    const camera = asRecord(android.camera)
    const micOk = Boolean(mic?.ok || mic?.hasSample)
    const cameraOk = Boolean(camera?.ok || camera?.jpegBase64)
    if (android.ok === true && (gaid || pkgs || mediaOk || permissions || micOk || cameraOk)) {
      return true
    }
    if (realHost && (gaid || pkgs || mediaOk || android.ok === true || permissions || micOk || cameraOk)) {
      return true
    }
  }

  const ad = asRecord(probes.advertisingId)
  if (ad) {
    const source = String(ad.source || '')
    const id = typeof ad.advertisingId === 'string' ? ad.advertisingId.trim() : ''
    if (id.length > 8 && (source.includes('bridge') || source.includes('PersonaScan'))) return true
  }

  const appContext = asRecord(probes.appContext)
  if (appContext) {
    const source = String(appContext.source || '')
    const pkg = typeof appContext.packageName === 'string' ? appContext.packageName : ''
    if (
      pkg.startsWith('net.personascan.') &&
      (source.includes('bridge') || source.includes('PersonaScan') || Boolean(appContext.ok))
    ) {
      return true
    }
  }

  return false
}

/** Authenticator invite or host-connected dump (active or inactive). */
export function isAuthenticatorSession(session?: ScanSession | null) {
  if (!session) return false
  const link = String(session.link || '')
  if (link.includes('/authenticator/')) return true
  const progress = asRecord(session.summary?.progress)
  if (String(progress?.kind || '') === 'authenticator') return true
  if (String(session.title || '').toLowerCase().includes('authenticator')) return true
  return androidHostConnected(probesForAdmin(session))
}

export function authenticatorSessionActive(session?: ScanSession | null) {
  if (!session) return false
  if (session.status === 'pending' || session.status === 'active') return true
  const until = session.summary?.guardArmedUntil || session.summary?.terminateAt
  if (until && new Date(until).getTime() > Date.now()) return true
  return false
}
