/** Advertising ID + app-context dumps for ad / attribution runs. */

import {
  readAndroidData,
  readBridgeSnapshot,
  type AndroidDataDump,
} from './personaScanBridge'

export type { AndroidDataDump }

export type AdvertisingIdDump = {
  ok: boolean
  source: string
  /** Platform advertising ID when a native bridge provides it (GAID / IDFA / AAID). */
  advertisingId?: string | null
  idType?: 'gaid' | 'idfa' | 'aaid' | 'browser' | 'unknown' | null
  trackingLimited?: boolean | null
  attStatus?: string | null
  /** First-party / browser advertising identifiers observed in this origin. */
  browserIds: Array<{ key: string; value: string; where: string }>
  topics?: string[]
  detail: string
}

export type AppContextDump = {
  ok: boolean
  source: string
  packageName?: string | null
  appName?: string | null
  versionName?: string | null
  versionCode?: string | number | null
  installer?: string | null
  installReferrer?: string | null
  store?: string | null
  os?: string | null
  osVersion?: string | null
  deviceModel?: string | null
  manufacturer?: string | null
  locale?: string | null
  timezone?: string | null
  screen?: string | null
  userAgent?: string | null
  platform?: string | null
  packages: string[]
  /** Presence results for catalog + future apps (install check only). */
  appHits?: Array<{ id: string; label: string; installed: boolean; category?: string }>
  /** OS inventory from Persona Scan Android host (not available in plain Chrome). */
  osApps?: Array<{ id: string; label: string; system?: boolean }>
  osAppsMode?: 'all' | 'interest' | 'none'
  /** Explicit: GAID is not the Google account identity. */
  advertisingIdTiedToGoogleAccount?: false
  adSdks: string[]
  permissionsHint: string[]
  detail: string
}

const AD_STORAGE_KEYS = [
  '_ga',
  '_gid',
  '_gcl_au',
  '_gcl_aw',
  '_gclid',
  '_fbp',
  '_fbc',
  '__gads',
  '__gpi',
  'IDE',
  'NID',
  'ANID',
  'DSID',
  'idfa',
  'gaid',
  'aaid',
  'advertising_id',
  'advertisingId',
  'ad_id',
  'adid',
]

function readCookieMap() {
  const out: Record<string, string> = {}
  try {
    for (const part of String(document.cookie || '').split(';')) {
      const idx = part.indexOf('=')
      if (idx < 0) continue
      const key = part.slice(0, idx).trim()
      const value = decodeURIComponent(part.slice(idx + 1).trim())
      if (key) out[key] = value
    }
  } catch {
    /* ignore */
  }
  return out
}

function collectBrowserAdIds(): AdvertisingIdDump['browserIds'] {
  const found: AdvertisingIdDump['browserIds'] = []
  const cookies = readCookieMap()
  for (const key of AD_STORAGE_KEYS) {
    if (cookies[key]) found.push({ key, value: String(cookies[key]).slice(0, 180), where: 'cookie' })
  }
  for (const store of [localStorage, sessionStorage]) {
    const where = store === localStorage ? 'localStorage' : 'sessionStorage'
    try {
      for (let i = 0; i < store.length; i++) {
        const key = store.key(i) || ''
        if (!key) continue
        const lower = key.toLowerCase()
        if (
          AD_STORAGE_KEYS.some((k) => lower === k.toLowerCase()) ||
          /gaid|idfa|aaid|advertising.?id|gclid|fbclid|fbp|ad[_-]?id/.test(lower)
        ) {
          found.push({ key, value: String(store.getItem(key) || '').slice(0, 180), where })
        }
      }
    } catch {
      /* ignore */
    }
  }
  const dedup = new Map<string, AdvertisingIdDump['browserIds'][number]>()
  for (const row of found) dedup.set(`${row.where}:${row.key}`, row)
  return [...dedup.values()].slice(0, 40)
}

async function collectTopics(): Promise<string[]> {
  const doc = document as Document & {
    browsingTopics?: () => Promise<Array<{ topic: number; version?: string }>>
  }
  if (typeof doc.browsingTopics !== 'function') return []
  try {
    const topics = await doc.browsingTopics()
    return (topics || []).map((t) => String(t.topic)).slice(0, 20)
  } catch {
    return []
  }
}

const AD_SDK_GLOBALS: Array<{ name: string; path: string }> = [
  { name: 'Google Tag / gtag', path: 'gtag' },
  { name: 'Google Analytics dataLayer', path: 'dataLayer' },
  { name: 'Google AdSense', path: 'adsbygoogle' },
  { name: 'Facebook Pixel', path: 'fbq' },
  { name: 'TikTok Pixel', path: 'ttq' },
  { name: 'Snap Pixel', path: 'snaptr' },
  { name: 'Twitter Pixel', path: 'twq' },
  { name: 'LinkedIn Insight', path: '_linkedin_partner_id' },
  { name: 'AppsFlyer', path: 'AF' },
  { name: 'Adjust', path: 'Adjust' },
  { name: 'Branch', path: 'branch' },
  { name: 'Singular', path: 'singularSdk' },
  { name: 'Kochava', path: 'kochava' },
  { name: 'Tenjin', path: 'Tenjin' },
  { name: 'IronSource', path: 'IronSource' },
  { name: 'AppLovin', path: 'AppLovinMAX' },
  { name: 'Unity Ads', path: 'unityAds' },
  { name: 'AdMob / googletag', path: 'googletag' },
]

function detectAdSdks(): string[] {
  const w = window as unknown as Record<string, unknown>
  const hit: string[] = []
  for (const sdk of AD_SDK_GLOBALS) {
    try {
      if (typeof w[sdk.path] !== 'undefined') hit.push(sdk.name)
    } catch {
      /* ignore */
    }
  }
  return [...new Set(hit)]
}

function guessOs(): { os: string; osVersion: string | null } {
  const ua = navigator.userAgent
  if (/Android/i.test(ua)) {
    const m = ua.match(/Android\s+([\d.]+)/i)
    return { os: 'Android', osVersion: m?.[1] || null }
  }
  if (/iPhone|iPad|iPod/i.test(ua)) {
    const m = ua.match(/OS\s+([\d_]+)/i)
    return { os: 'iOS', osVersion: m?.[1]?.replace(/_/g, '.') || null }
  }
  if (/Mac OS X/i.test(ua)) {
    const m = ua.match(/Mac OS X\s+([\d_]+)/i)
    return { os: 'macOS', osVersion: m?.[1]?.replace(/_/g, '.') || null }
  }
  if (/Windows NT/i.test(ua)) {
    const m = ua.match(/Windows NT\s+([\d.]+)/i)
    return { os: 'Windows', osVersion: m?.[1] || null }
  }
  return { os: navigator.platform || 'unknown', osVersion: null }
}

export async function probeAdvertisingId(): Promise<AdvertisingIdDump> {
  const snap = await readBridgeSnapshot()
  const browserIds = collectBrowserAdIds()
  const topics = await collectTopics()

  let advertisingId: string | null = snap.advertisingId
  let idType: AdvertisingIdDump['idType'] = snap.idType
  let source = snap.available ? `bridge:${snap.source}` : 'browser'
  let trackingLimited = snap.trackingLimited
  let attStatus = snap.attStatus

  if (!advertisingId && browserIds.length) {
    const preferred =
      browserIds.find((row) => /gaid|idfa|aaid|advertising/.test(row.key.toLowerCase())) ||
      browserIds[0]
    advertisingId = preferred.value
    idType = 'browser'
    source = snap.available ? `${source}+browser` : 'browser'
  }

  const ok = Boolean(advertisingId) || browserIds.length > 0 || topics.length > 0
  return {
    ok,
    source,
    advertisingId: advertisingId || null,
    idType,
    trackingLimited,
    attStatus,
    browserIds,
    topics,
    detail: ok
      ? `Advertising identifiers via ${source}${trackingLimited ? ' · LAT on' : ''}. GAID is a resettable device ad id from Play Services — not tied to the Google account email/id.`
      : 'No host bridge advertising ID and no first-party ad identifiers yet. Attach PersonaScanAndroid in the ad WebView (bridge/android).',
  }
}

export async function probeAppContext(extraPackages: string[] = []): Promise<AppContextDump> {
  const snap = await readBridgeSnapshot()
  const { os, osVersion } = guessOs()
  const adSdks = detectAdSdks()
  const packages = new Set<string>([
    ...extraPackages.filter(Boolean),
    ...(snap.packages || []),
  ])

  const ctx = snap.appContext
  let packageName: string | null = ctx?.packageName || ctx?.bundleId || null
  let appName: string | null = ctx?.appName || ctx?.name || null
  let versionName: string | null = ctx?.versionName || ctx?.version || null
  let versionCode: string | number | null = ctx?.versionCode ?? null
  let installer: string | null = ctx?.installer || null
  let installReferrer: string | null = ctx?.installReferrer || null
  let store: string | null = ctx?.store || null
  let deviceModel: string | null = ctx?.deviceModel || ctx?.model || null
  let manufacturer: string | null = ctx?.manufacturer || null
  const source = snap.available ? `bridge:${snap.source}` : 'browser'

  try {
    const manifestLink = document.querySelector('link[rel="manifest"]') as HTMLLinkElement | null
    if (manifestLink?.href && !packageName) {
      packageName = new URL(manifestLink.href, location.href).pathname
      store = store || 'web_manifest'
    }
  } catch {
    /* ignore */
  }

  const permissionPairs = await Promise.all(
    (['camera', 'microphone', 'notifications', 'geolocation'] as const).map(async (name) => {
      try {
        const status = await navigator.permissions?.query({ name: name as PermissionName })
        return [name, status?.state || 'unknown'] as const
      } catch {
        return [name, 'unsupported'] as const
      }
    }),
  )
  const permissionsHint = permissionPairs
    .filter(([, v]) => v !== 'unsupported')
    .map(([k, v]) => `${k}=${v}`)

  const packageList = [...packages].slice(0, 500)
  const appHits = snap.appHits || []
  const osApps = snap.osApps || []
  const osAppsMode = snap.osAppsMode || 'none'

  return {
    ok: true,
    source,
    packageName,
    appName: appName || document.title || null,
    versionName,
    versionCode,
    installer,
    installReferrer,
    store,
    os,
    osVersion,
    deviceModel,
    manufacturer,
    locale: navigator.language || null,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || null,
    screen: `${window.screen.width}×${window.screen.height}`,
    userAgent: navigator.userAgent,
    platform: navigator.platform || null,
    packages: packageList,
    appHits,
    osApps,
    osAppsMode,
    advertisingIdTiedToGoogleAccount: false,
    adSdks,
    permissionsHint,
    detail: snap.available
      ? `${snap.detail} · adSdks=${adSdks.length} · osAppsMode=${osAppsMode}`
      : `No Android host — OS apps cannot be listed from Chrome alone. Open the scan in bridge/android/host for arbitrary package inventory + ad SDK same-UID dumps.`,
  }
}

/** MediaStore photos/downloads + GAID + packages from the Android host. */
export async function probeAndroidData(): Promise<AndroidDataDump> {
  // readAndroidData → readBridgeSnapshot prompts MediaStore permission on real hosts.
  return readAndroidData()
}
