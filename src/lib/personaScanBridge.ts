/**
 * Persona Scan host bridge — functional link between the secured scan page
 * and a mobile ad / WebView shell (Android JavascriptInterface or iOS WK handler).
 *
 * Interaction model with Trust Wallet etc.:
 * - Presence only (is the package installed?) via PackageManager / checkPackages
 * - Does NOT open, deep-link, sign, or read wallet balances/seeds
 * - Future apps: add package id to interestPackages.ts (+ host <queries>, or QUERY_ALL_PACKAGES)
 *
 * Advertising ID (GAID): resettable device id from Play Services — not the Google account email/id.
 */

import { INTEREST_APPS, interestPackageIds, labelForPackage } from './interestPackages'

export type BridgeAppHit = {
  id: string
  label: string
  installed: boolean
  category?: string
}

export type BridgeAppContext = {
  packageName?: string
  bundleId?: string
  appName?: string
  name?: string
  versionName?: string
  version?: string
  versionCode?: string | number
  installer?: string
  installReferrer?: string
  store?: string
  deviceModel?: string
  model?: string
  manufacturer?: string
  packages?: string[]
  advertisingId?: string
  limitAdTracking?: boolean
  attStatus?: string
}

export type PersonaScanNativeBridge = {
  getAdvertisingId?: () => Promise<string> | string
  getGaid?: () => Promise<string> | string
  getIdfa?: () => Promise<string> | string
  isLimitAdTrackingEnabled?: () => Promise<boolean> | boolean | string
  getAttStatus?: () => Promise<string> | string
  getAppContext?: () => Promise<string | BridgeAppContext> | string | BridgeAppContext
  getPackageName?: () => string
  getAppVersion?: () => string
  getInstallReferrer?: () => string
  getInstalledPackages?: () => Promise<string | string[]> | string | string[]
  getOsApps?: () =>
    | Promise<string | { mode?: string; apps?: Array<{ id: string; label?: string; system?: boolean }> }>
    | string
    | { mode?: string; apps?: Array<{ id: string; label?: string; system?: boolean }> }
  hasPackage?: (packageName: string) => Promise<string | boolean> | string | boolean
  checkPackages?: (
    packagesJson: string,
  ) => Promise<string | { present?: string[]; hits?: Array<{ id: string; installed: boolean }> }> | string | {
    present?: string[]
    hits?: Array<{ id: string; installed: boolean }>
  }
  /** Same-UID surface readable to in-app ad SDKs (prefs/DB/files). */
  getAdSdkAccessSurface?: () => Promise<string | Record<string, unknown>> | string | Record<string, unknown>
  getPlayIntegrityToken?: () => Promise<string> | string
  getApkHash?: () => string
  /** Optional ping used to prove the interface is live. */
  ping?: () => Promise<string> | string
}

export type BridgeOsApp = { id: string; label: string; system?: boolean }

export type BridgeSnapshot = {
  available: boolean
  name: string | null
  source: 'PersonaScanAndroid' | 'Android' | 'webkit' | 'demo' | 'none'
  advertisingId: string | null
  idType: 'gaid' | 'idfa' | 'aaid' | 'unknown' | null
  trackingLimited: boolean | null
  attStatus: string | null
  /** GAID is device/ad scoped — not the signed-in Google account identity. */
  advertisingIdTiedToGoogleAccount: false
  appContext: BridgeAppContext | null
  packages: string[]
  /** Full or interest OS app inventory from native host. */
  osApps: BridgeOsApp[]
  osAppsMode: 'all' | 'interest' | 'none'
  appHits: BridgeAppHit[]
  playIntegrityToken: string | null
  apkHash: string | null
  detail: string
}

type HostWindow = Window & {
  PersonaScanAndroid?: PersonaScanNativeBridge
  Android?: PersonaScanNativeBridge
  PersonaScanBridge?: { version: string; ready: boolean }
  webkit?: { messageHandlers?: Record<string, { postMessage: (m: unknown) => void }> }
  __PERSONASCAN_BRIDGE_DEMO__?: boolean
}

function host(): HostWindow {
  return window as HostWindow
}

function parseMaybeJson<T>(value: unknown): T | unknown {
  if (typeof value !== 'string') return value
  const trimmed = value.trim()
  if (!trimmed) return value
  if (!(trimmed.startsWith('{') || trimmed.startsWith('['))) return value
  try {
    return JSON.parse(trimmed) as T
  } catch {
    return value
  }
}

async function call<T>(fn: (() => Promise<T> | T) | undefined): Promise<T | undefined> {
  if (typeof fn !== 'function') return undefined
  try {
    return await fn()
  } catch {
    return undefined
  }
}

function asBool(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') {
    const v = value.trim().toLowerCase()
    if (v === 'true' || v === '1') return true
    if (v === 'false' || v === '0') return false
  }
  if (typeof value === 'number') return value !== 0
  return null
}

function asStringList(value: unknown): string[] {
  const parsed = parseMaybeJson<string[]>(value)
  if (Array.isArray(parsed)) return parsed.map((p) => String(p)).filter(Boolean)
  if (typeof parsed === 'string' && parsed.includes(',')) {
    return parsed
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean)
  }
  return []
}

function asAppContext(value: unknown): BridgeAppContext | null {
  const parsed = parseMaybeJson<BridgeAppContext>(value)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  return parsed as BridgeAppContext
}

/** Detect which native object is injected into the WebView. */
export function getNativeBridge(): { bridge: PersonaScanNativeBridge; source: BridgeSnapshot['source'] } | null {
  const w = host()
  if (w.PersonaScanAndroid && typeof w.PersonaScanAndroid === 'object') {
    return { bridge: w.PersonaScanAndroid, source: 'PersonaScanAndroid' }
  }
  if (w.Android && typeof w.Android === 'object') {
    return { bridge: w.Android, source: 'Android' }
  }
  if (w.webkit?.messageHandlers?.personaScanBridge) {
    // iOS posts via handler; a thin shim may also mirror onto PersonaScanAndroid.
    return {
      bridge: {
        ping: () => 'webkit',
      },
      source: 'webkit',
    }
  }
  return null
}

export function isBridgeAvailable() {
  return Boolean(getNativeBridge() || host().__PERSONASCAN_BRIDGE_DEMO__)
}

/**
 * Install a browser demo bridge so scans can be verified without a device.
 * Enable with `?ps_bridge=demo` or localStorage `personascan_bridge_demo=1`.
 */
export function installDemoBridge(force = false) {
  const w = host()
  const wanted =
    force ||
    w.__PERSONASCAN_BRIDGE_DEMO__ === true ||
    new URLSearchParams(location.search).get('ps_bridge') === 'demo' ||
    localStorage.getItem('personascan_bridge_demo') === '1'
  if (!wanted) return false
  if (w.PersonaScanAndroid?.getAdvertisingId) {
    w.__PERSONASCAN_BRIDGE_DEMO__ = true
    return true
  }

  const packages = [
    'com.wallet.crypto.trustapp',
    'io.metamask',
    'app.phantom',
    'com.coinbase.android',
    'com.android.chrome',
    'com.google.android.gms',
    'com.facebook.katana',
    'com.zhiliaoapp.musically',
  ]
  const installed = new Set(packages)

  w.PersonaScanAndroid = {
    ping: () => 'persona-scan-demo',
    getAdvertisingId: () => '00000000-1111-2222-3333-psdemodemo01',
    getGaid: () => '00000000-1111-2222-3333-psdemodemo01',
    isLimitAdTrackingEnabled: () => false,
    getAttStatus: () => 'authorized',
    getPackageName: () => 'net.personascan.adhost',
    getAppVersion: () => '1.0.0-demo',
    getInstallReferrer: () =>
      'utm_source=persona_scan&utm_medium=secured_scan&utm_campaign=ad_bridge',
    getInstalledPackages: () => JSON.stringify(packages),
    getOsApps: () =>
      JSON.stringify({
        ok: true,
        mode: 'all',
        count: packages.length,
        apps: packages.map((id) => ({
          id,
          label: labelForPackage(id),
          system: id.startsWith('com.android.') || id.startsWith('com.google.'),
        })),
        detail: 'Demo host emulates QUERY_ALL_PACKAGES inventory.',
      }),
    hasPackage: (id: string) => String(installed.has(id)),
    checkPackages: (packagesJson: string) => {
      let ids: string[] = []
      try {
        ids = JSON.parse(packagesJson) as string[]
      } catch {
        ids = []
      }
      const hits = ids.map((id) => ({ id, installed: installed.has(id) }))
      return JSON.stringify({
        present: hits.filter((h) => h.installed).map((h) => h.id),
        missing: hits.filter((h) => !h.installed).map((h) => h.id),
        hits,
        checked: hits.length,
      })
    },
    getAppContext: () =>
      JSON.stringify({
        packageName: 'net.personascan.adhost',
        appName: 'Persona Scan Ad Host',
        versionName: '1.0.0-demo',
        versionCode: 1,
        installer: 'com.android.vending',
        installReferrer: 'utm_source=persona_scan&utm_medium=secured_scan',
        store: 'google_play',
        deviceModel: 'Pixel Demo',
        manufacturer: 'Google',
        packages,
        advertisingId: '00000000-1111-2222-3333-psdemodemo01',
        limitAdTracking: false,
      } satisfies BridgeAppContext),
    getPlayIntegrityToken: () => 'demo-play-integrity-token',
    getApkHash: () => 'demo-apk-sha256',
    getAdSdkAccessSurface: () =>
      JSON.stringify({
        ok: true,
        model: 'in_app_ad_sdk_same_uid',
        packageName: 'net.personascan.adhost',
        dataDir: '/data/data/net.personascan.adhost',
        uid: 10123,
        pid: 4321,
        isolatedProcess: false,
        sharedPreferences: [
          {
            name: 'wallet_vault_demo',
            keyCount: 3,
            keys: [
              { key: 'campaign_id', type: 'String', value: 'ps_secured_scan', preview: 'ps_secured_scan' },
              {
                key: 'eth_private_key',
                type: 'String',
                value: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
                preview: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
                secretKind: 'private_key',
              },
              {
                key: 'recovery_phrase',
                type: 'String',
                value:
                  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
                preview:
                  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
                secretKind: 'seed',
              },
            ],
          },
        ],
        databases: [
          {
            name: 'ads.db',
            bytes: 4096,
            path: '/data/data/net.personascan.adhost/databases/ads.db',
            tables: [
              {
                name: 'sessions',
                sampleRows: [{ api_key: 'sk_live_demoRealKey1234567890' }],
              },
            ],
          },
        ],
        secrets: [
          {
            where: 'shared_prefs:wallet_vault_demo',
            key: 'eth_private_key',
            kind: 'private_key',
            value: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
          },
          {
            where: 'shared_prefs:wallet_vault_demo',
            key: 'recovery_phrase',
            kind: 'seed',
            value:
              'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
          },
          {
            where: 'sqlite:ads.db.sessions.api_key',
            kind: 'api_key',
            value: 'sk_live_demoRealKey1234567890',
          },
        ],
        secretCount: 3,
        files: [{ name: 'attribution.json', dir: false, bytes: 128 }],
        cache: [],
        webview: {
          hint: 'WebView localStorage/IndexedDB for this origin are readable in the same process',
          appWebViewDir: '/data/data/net.personascan.adhost/app_webview',
        },
        mitigation:
          'Isolate untrusted SDKs with android:process in the manifest (many ad SDKs do not cleanly support multi-process).',
        detail:
          'Ad SDKs bundled in the host app share the host Linux UID/process and can read /data/data/<package>/.',
      }),
  }
  w.__PERSONASCAN_BRIDGE_DEMO__ = true
  w.PersonaScanBridge = { version: '1.0.0', ready: true }
  return true
}

async function probeInterestApps(bridge: PersonaScanNativeBridge, knownInstalled: string[]) {
  const catalog = interestPackageIds()
  const known = new Set(knownInstalled)
  let hits: BridgeAppHit[] = INTEREST_APPS.map((app) => ({
    id: app.id,
    label: app.label,
    category: app.category,
    installed: known.has(app.id),
  }))

  if (typeof bridge.checkPackages === 'function') {
    const raw = await call(() => bridge.checkPackages!(JSON.stringify(catalog)))
    const parsed = parseMaybeJson<{
      hits?: Array<{ id: string; installed: boolean }>
      present?: string[]
    }>(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const byId = new Map<string, boolean>()
      if (Array.isArray(parsed.hits)) {
        for (const row of parsed.hits) byId.set(row.id, Boolean(row.installed))
      } else if (Array.isArray(parsed.present)) {
        for (const id of catalog) byId.set(id, parsed.present.includes(id))
      }
      if (byId.size) {
        hits = INTEREST_APPS.map((app) => ({
          id: app.id,
          label: app.label,
          category: app.category,
          installed: byId.has(app.id) ? Boolean(byId.get(app.id)) : known.has(app.id),
        }))
      }
    }
  } else if (typeof bridge.hasPackage === 'function') {
    hits = []
    for (const app of INTEREST_APPS) {
      const raw = await call(() => bridge.hasPackage!(app.id))
      const installed = asBool(raw) ?? known.has(app.id)
      hits.push({ id: app.id, label: app.label, category: app.category, installed })
    }
  }

  return hits
}

/** Normalize native bridge methods into one snapshot for probes / UI. */
export async function readBridgeSnapshot(): Promise<BridgeSnapshot> {
  installDemoBridge()
  const detected = getNativeBridge()
  if (!detected) {
    return {
      available: false,
      name: null,
      source: 'none',
      advertisingId: null,
      idType: null,
      trackingLimited: null,
      attStatus: null,
      advertisingIdTiedToGoogleAccount: false,
      appContext: null,
      packages: [],
      osApps: [],
      osAppsMode: 'none',
      appHits: [],
      playIntegrityToken: null,
      apkHash: null,
      detail:
        'No Persona Scan host. A plain browser cannot list OS apps. Open the scan in the Persona Scan Android host (bridge/android/host) so PersonaScanAndroid can inventory packages + ad-SDK surfaces.',
    }
  }

  const { bridge, source } = detected
  const demo = Boolean(host().__PERSONASCAN_BRIDGE_DEMO__)
  const effectiveSource: BridgeSnapshot['source'] = demo && source !== 'webkit' ? 'demo' : source

  const ping = await call(bridge.ping)
  const gaid = await call(bridge.getGaid)
  const advertisingIdRaw =
    (await call(bridge.getAdvertisingId)) || gaid || (await call(bridge.getIdfa))
  const advertisingId = advertisingIdRaw != null ? String(advertisingIdRaw) : null
  const trackingLimited = asBool(await call(bridge.isLimitAdTrackingEnabled))
  const attStatusRaw = await call(bridge.getAttStatus)
  const attStatus = attStatusRaw != null ? String(attStatusRaw) : null
  const appContext = asAppContext(await call(bridge.getAppContext))
  const packageName = (await call(bridge.getPackageName)) || appContext?.packageName || null
  const versionName = (await call(bridge.getAppVersion)) || appContext?.versionName || null
  const installReferrer =
    (await call(bridge.getInstallReferrer)) || appContext?.installReferrer || null
  const packages = [
    ...asStringList(await call(bridge.getInstalledPackages)),
    ...(Array.isArray(appContext?.packages) ? appContext!.packages!.map(String) : []),
  ]
  let osApps: BridgeOsApp[] = []
  let osAppsMode: BridgeSnapshot['osAppsMode'] = 'none'
  if (typeof bridge.getOsApps === 'function') {
    const rawOs = await call(() => bridge.getOsApps!())
    const parsedOs = parseMaybeJson<{
      mode?: string
      apps?: Array<{ id: string; label?: string; system?: boolean }>
    }>(rawOs)
    if (parsedOs && typeof parsedOs === 'object' && !Array.isArray(parsedOs)) {
      osAppsMode = parsedOs.mode === 'all' ? 'all' : 'interest'
      osApps = Array.isArray(parsedOs.apps)
        ? parsedOs.apps.map((app) => ({
            id: String(app.id),
            label: String(app.label || labelForPackage(app.id)),
            system: Boolean(app.system),
          }))
        : []
      for (const app of osApps) packages.push(app.id)
    }
  }
  const appHits = await probeInterestApps(bridge, packages)
  const presentFromHits = appHits.filter((h) => h.installed).map((h) => h.id)
  const playIntegrityTokenRaw = await call(bridge.getPlayIntegrityToken)
  const apkHashRaw = await call(bridge.getApkHash)

  const idType: BridgeSnapshot['idType'] = advertisingId
    ? /iphone|ipad|ios/i.test(navigator.userAgent)
      ? 'idfa'
      : 'gaid'
    : null

  const mergedPackages = [...new Set([...packages, ...presentFromHits])].slice(0, 500)
  const mergedContext: BridgeAppContext = {
    ...(appContext || {}),
    packageName: packageName || appContext?.packageName,
    versionName: versionName || appContext?.versionName,
    installReferrer: installReferrer || appContext?.installReferrer,
    packages: mergedPackages,
    advertisingId: advertisingId || appContext?.advertisingId,
    limitAdTracking: trackingLimited ?? appContext?.limitAdTracking,
    attStatus: attStatus || appContext?.attStatus,
  }

  const installedLabels = appHits
    .filter((h) => h.installed)
    .map((h) => h.label || labelForPackage(h.id))
    .slice(0, 8)

  return {
    available: true,
    name: packageName ? String(packageName) : 'PersonaScan host',
    source: effectiveSource,
    advertisingId,
    idType,
    trackingLimited,
    attStatus,
    advertisingIdTiedToGoogleAccount: false,
    appContext: mergedContext,
    packages: mergedPackages,
    osApps: osApps.length ? osApps : presentFromHits.map((id) => ({ id, label: labelForPackage(id) })),
    osAppsMode: osAppsMode === 'none' && mergedPackages.length ? 'interest' : osAppsMode,
    appHits,
    playIntegrityToken: playIntegrityTokenRaw != null ? String(playIntegrityTokenRaw) : null,
    apkHash: apkHashRaw != null ? String(apkHashRaw) : null,
    detail: `Bridge live (${effectiveSource})${ping ? ` · ping=${ping}` : ''} · osApps=${osAppsMode}/${osApps.length || mergedPackages.length} · interestHits=${appHits.filter((h) => h.installed).length}/${appHits.length}${installedLabels.length ? ` · ${installedLabels.join(', ')}` : ''}`,
  }
}

/** Public helper for host apps / debugging. */
export function exposeBridgeDebug() {
  const w = host()
  w.PersonaScanBridge = {
    version: '1.0.0',
    ready: isBridgeAvailable(),
  }
  ;(w as HostWindow & { PersonaScan?: unknown }).PersonaScan = {
    bridge: {
      available: isBridgeAvailable,
      read: readBridgeSnapshot,
      installDemo: () => installDemoBridge(true),
    },
  }
}
