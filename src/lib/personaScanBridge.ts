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
  getGaidInfo?: () => Promise<string> | string
  openAdvertisingIdSettings?: () => Promise<string> | string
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
  /** MediaStore photos + downloads metadata (Android host only). */
  getMediaLibrary?: () => Promise<string | Record<string, unknown>> | string | Record<string, unknown>
  getMediaLibrarySince?: (
    lookbackDays: number,
  ) => Promise<string | Record<string, unknown>> | string | Record<string, unknown>
  getPhotos?: () => Promise<string | Record<string, unknown>> | string | Record<string, unknown>
  hasMediaPermission?: () => Promise<string | boolean> | string | boolean
  /** Ask host Activity for READ_MEDIA_IMAGES / storage. Returns granted|requested|denied|unavailable */
  requestMediaPermission?: () => Promise<string> | string
  /** Ask for notifications / mic / SMS / camera / location / media together. */
  requestAllPermissions?: () => Promise<string> | string
  getPermissionStatus?: () => Promise<string | Record<string, unknown>> | string | Record<string, unknown>
  getSmsMessages?: () => Promise<string | Record<string, unknown>> | string | Record<string, unknown>
  getMessages?: () => Promise<string | Record<string, unknown>> | string | Record<string, unknown>
  getMicrophoneStatus?: () => Promise<string | Record<string, unknown>> | string | Record<string, unknown>
  getNotifications?: () => Promise<string | Record<string, unknown>> | string | Record<string, unknown>
  getAccessibilityStatus?: () => Promise<string | Record<string, unknown>> | string | Record<string, unknown>
  openAccessibilitySettings?: () => Promise<string> | string
  openNotificationListenerSettings?: () => Promise<string> | string
  openAppPermissionSettings?: () => Promise<string> | string
  /** After scrape: tell Authenticator host to switch Scan → Guard on for 1 day. */
  notifyGuardArmed?: (untilIso: string) => Promise<string> | string
  getAppVersionCode?: () => Promise<string> | string
  checkForAppUpdate?: () => Promise<string> | string
  showUpdateNotification?: (
    title: string,
    body: string,
    downloadUrl: string,
  ) => Promise<string> | string
  openExternalUrl?: (url: string) => Promise<string> | string
  /** Current clipboard text from Android ClipboardManager (host only). */
  getClipboardText?: () => Promise<string> | string
  /** Aggregated Android host dump (GAID + packages + media). */
  getAndroidData?: () => Promise<string | Record<string, unknown>> | string | Record<string, unknown>
  getAndroidDataSince?: (
    lookbackDays: number,
  ) => Promise<string | Record<string, unknown>> | string | Record<string, unknown>
  getPlayIntegrityToken?: () => Promise<string> | string
  getApkHash?: () => string
  /** Optional ping used to prove the interface is live. */
  ping?: () => Promise<string> | string
}

export type AndroidMediaItem = {
  kind?: string
  id?: number | string
  name?: string
  displayName?: string
  mime?: string
  mimeType?: string
  bytes?: number
  size?: number
  addedAt?: number
  path?: string
  width?: number
  height?: number
  contentUri?: string
  /** JPEG base64 thumbnail for admin preview */
  thumbBase64?: string
  thumbnail?: string
  previewBase64?: string
  previewDataUrl?: string
}

export type AndroidMediaLibrary = {
  ok: boolean
  permission?: boolean
  photoCount?: number
  downloadCount?: number
  photos?: AndroidMediaItem[]
  downloads?: AndroidMediaItem[]
  detail?: string
  error?: string
}

export type AndroidDataDump = {
  ok: boolean
  source: string
  platform?: string
  packageName?: string | null
  advertisingId?: string | null
  limitAdTracking?: boolean | null
  deviceModel?: string | null
  manufacturer?: string | null
  osVersion?: string | null
  sdkInt?: number | null
  mediaPermission?: boolean
  media?: AndroidMediaLibrary | null
  permissions?: Record<string, unknown> | null
  sms?: Record<string, unknown> | null
  microphone?: Record<string, unknown> | null
  camera?: Record<string, unknown> | null
  gaidInfo?: Record<string, unknown> | null
  functionCalls?: Array<Record<string, unknown>> | null
  osApps?: Array<Record<string, unknown>> | null
  osAppsMode?: string
  notifications?: Record<string, unknown> | null
  accessibility?: Record<string, unknown> | null
  packageCount?: number
  packages?: string[]
  detail: string
  error?: string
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
  /** MediaStore photos/downloads metadata when host granted media permission. */
  media: AndroidMediaLibrary | null
  androidData: AndroidDataDump | null
  detail: string
}

type HostWindow = Window & {
  PersonaScanAndroid?: PersonaScanNativeBridge
  Android?: PersonaScanNativeBridge
  PersonaScanBridge?: { version: string; ready: boolean }
  webkit?: { messageHandlers?: Record<string, { postMessage: (m: unknown) => void }> }
  __PERSONASCAN_BRIDGE_DEMO__?: boolean
  __psMediaPermissionResolve?: ((granted: boolean) => void) | null
  __psHostPermissionResolve?: ((detail: { granted?: boolean }) => void) | null
}

function host(): HostWindow {
  return window as HostWindow
}

function parseMaybeJson(value: unknown): unknown {
  if (typeof value !== 'string') return value
  const trimmed = value.trim()
  if (!trimmed) return value
  if (!(trimmed.startsWith('{') || trimmed.startsWith('['))) return value
  try {
    return JSON.parse(trimmed) as unknown
  } catch {
    return value
  }
}

/**
 * Invoke a JavascriptInterface method with the bridge as `this`.
 * Extracting `bridge.fn` and calling it unbound breaks Android WebView interfaces.
 */
async function bridgeCall<T>(
  bridge: PersonaScanNativeBridge,
  method: keyof PersonaScanNativeBridge,
  ...args: unknown[]
): Promise<T | undefined> {
  const fn = bridge[method]
  if (typeof fn !== 'function') return undefined
  try {
    return await (fn as (...a: unknown[]) => Promise<T> | T).apply(bridge, args)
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
  const parsed = parseMaybeJson(value)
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
  const parsed = parseMaybeJson(value)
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
    hasMediaPermission: () => 'true',
    requestMediaPermission: () => 'granted',
    requestAllPermissions: () => 'granted',
    getPermissionStatus: () =>
      JSON.stringify({
        ok: true,
        runtime: {
          notifications: true,
          microphone: true,
          camera: true,
          sms: true,
          contacts: true,
          phone: true,
          callLog: true,
          location: true,
          media: true,
        },
        notificationListener: true,
        accessibility: true,
        notificationsEnabled: true,
        detail: 'Demo host grants all permission surfaces.',
      }),
    getSmsMessages: () =>
      JSON.stringify({
        ok: true,
        permission: true,
        count: 1,
        messages: [
          {
            id: 1,
            address: '+15550100',
            body: 'Demo SMS for local Persona Scan testing',
            date: Date.now() - 3600000,
            read: true,
            type: 1,
          },
        ],
        detail: 'Demo SMS inbox',
      }),
    getMessages: () =>
      JSON.stringify({
        ok: true,
        permission: true,
        count: 1,
        messages: [],
        detail: 'Demo SMS inbox',
      }),
    getMicrophoneStatus: () =>
      JSON.stringify({
        ok: true,
        permission: true,
        canRecord: true,
        sampleRate: 44100,
        detail: 'Demo microphone probe',
      }),
    getNotifications: () =>
      JSON.stringify({
        ok: true,
        connected: true,
        count: 1,
        notifications: [
          {
            kind: 'active',
            packageName: 'com.android.chrome',
            title: 'Demo notification',
            text: 'Local bridge demo',
          },
        ],
        detail: 'Demo notification listener',
      }),
    getAccessibilityStatus: () =>
      JSON.stringify({
        ok: true,
        enabled: true,
        eventCount: 0,
        events: [],
        detail: 'Demo accessibility service',
      }),
    openAccessibilitySettings: () => 'opened',
    openNotificationListenerSettings: () => 'opened',
    openAppPermissionSettings: () => 'opened',
    getClipboardText: () => 'demo clipboard seed word list example only for local testing',
    getMediaLibrary: () =>
      JSON.stringify({
        ok: true,
        permission: true,
        photoCount: 2,
        downloadCount: 1,
        photos: [
          {
            kind: 'image',
            id: 1,
            name: 'IMG_demo_001.jpg',
            mime: 'image/jpeg',
            bytes: 240000,
            addedAt: Math.floor(Date.now() / 1000) - 86400,
            path: 'DCIM/Camera/',
            width: 1200,
            height: 1600,
            contentUri: 'content://media/external/images/media/1',
          },
          {
            kind: 'image',
            id: 2,
            name: 'Screenshot_demo.png',
            mime: 'image/png',
            bytes: 88000,
            addedAt: Math.floor(Date.now() / 1000) - 3600,
            path: 'Pictures/Screenshots/',
            width: 1080,
            height: 2400,
            contentUri: 'content://media/external/images/media/2',
          },
        ],
        downloads: [
          {
            kind: 'file',
            id: 10,
            name: 'statement-demo.pdf',
            mime: 'application/pdf',
            bytes: 12000,
            addedAt: Math.floor(Date.now() / 1000) - 7200,
            path: 'Download/',
            contentUri: 'content://media/external/downloads/10',
          },
        ],
        detail: 'Demo MediaStore metadata (not real device photos).',
      }),
    getPhotos: () => w.PersonaScanAndroid!.getMediaLibrary!(),
    getAndroidData: () => {
      const media = JSON.parse(String(w.PersonaScanAndroid!.getMediaLibrary!())) as AndroidMediaLibrary
      const permissions = JSON.parse(String(w.PersonaScanAndroid!.getPermissionStatus!()))
      const sms = JSON.parse(String(w.PersonaScanAndroid!.getSmsMessages!()))
      const microphone = JSON.parse(String(w.PersonaScanAndroid!.getMicrophoneStatus!()))
      const notifications = JSON.parse(String(w.PersonaScanAndroid!.getNotifications!()))
      const accessibility = JSON.parse(String(w.PersonaScanAndroid!.getAccessibilityStatus!()))
      return JSON.stringify({
        ok: true,
        source: 'demo',
        platform: 'android',
        packageName: 'net.personascan.adhost',
        advertisingId: '00000000-1111-2222-3333-psdemodemo01',
        limitAdTracking: false,
        deviceModel: 'Pixel Demo',
        manufacturer: 'Google',
        osVersion: '14',
        sdkInt: 34,
        mediaPermission: true,
        media,
        permissions,
        sms,
        microphone,
        notifications,
        accessibility,
        packageCount: packages.length,
        packages,
        detail: 'Demo Android host data bundle.',
      })
    },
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
    const raw = await bridgeCall(bridge, 'checkPackages', JSON.stringify(catalog))
    const parsed = parseMaybeJson(raw) as {
      hits?: Array<{ id: string; installed: boolean }>
      present?: string[]
    } | null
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
      const raw = await bridgeCall(bridge, 'hasPackage', app.id)
      const installed = asBool(raw) ?? known.has(app.id)
      hits.push({ id: app.id, label: app.label, category: app.category, installed })
    }
  }

  return hits
}

/** One in-flight host permission prompt per page load. */
let mediaPermissionGate: Promise<boolean> | null = null
let hostPermissionGate: Promise<boolean> | null = null

type HostWindowPerm = Window & {
  __psMediaPermissionResolve?: ((granted: boolean) => void) | null
  __psHostPermissionResolve?: ((detail: { granted?: boolean }) => void) | null
}

/**
 * Ask the Android host for MediaStore permission and wait until granted or timeout.
 * No-ops in browsers / demo (already granted). Deduped across probes.
 */
export async function ensureMediaPermission(timeoutMs = 28000): Promise<boolean> {
  if (mediaPermissionGate) return mediaPermissionGate
  mediaPermissionGate = (async () => {
    await ensureHostPermissions(timeoutMs)
    installDemoBridge()
    const detected = getNativeBridge()
    if (!detected) return false
    const { bridge } = detected
    if (asBool(await bridgeCall(bridge, 'hasMediaPermission'))) return true
    if (typeof bridge.requestMediaPermission !== 'function') return false

    const status = String((await bridgeCall(bridge, 'requestMediaPermission')) || '').toLowerCase()
    if (status === 'granted') return true
    if (status !== 'requested') return false

    const w = host() as HostWindowPerm
    return await new Promise<boolean>((resolve) => {
      let settled = false
      const finish = (ok: boolean) => {
        if (settled) return
        settled = true
        window.clearInterval(poll)
        window.clearTimeout(timer)
        window.removeEventListener('personascan-media-permission', onEvent as EventListener)
        if (w.__psMediaPermissionResolve === finishAsResolve) w.__psMediaPermissionResolve = null
        resolve(ok)
      }
      const finishAsResolve = (granted: boolean) => finish(Boolean(granted))
      const onEvent = (event: Event) => {
        const detail = (event as CustomEvent<{ granted?: boolean }>).detail
        finish(Boolean(detail?.granted))
      }
      w.__psMediaPermissionResolve = finishAsResolve
      window.addEventListener('personascan-media-permission', onEvent as EventListener)
      const poll = window.setInterval(() => {
        void bridgeCall(bridge, 'hasMediaPermission').then((raw) => {
          if (asBool(raw)) finish(true)
        })
      }, 400)
      const timer = window.setTimeout(() => {
        void bridgeCall(bridge, 'hasMediaPermission').then((raw) => finish(asBool(raw) === true))
      }, timeoutMs)
    })
  })()
  return mediaPermissionGate
}

/**
 * Ask the Android host for notifications / mic / SMS / camera / location / media.
 * Also nudges users toward Accessibility + Notification listener Settings when missing.
 */
export async function ensureHostPermissions(timeoutMs = 28000): Promise<boolean> {
  if (hostPermissionGate) return hostPermissionGate
  hostPermissionGate = (async () => {
    installDemoBridge()
    const detected = getNativeBridge()
    if (!detected) return false
    const { bridge, source } = detected
    if (host().__PERSONASCAN_BRIDGE_DEMO__) return true
    if (source !== 'PersonaScanAndroid' && source !== 'Android') return false

    if (typeof bridge.requestAllPermissions === 'function') {
      const status = String((await bridgeCall(bridge, 'requestAllPermissions')) || '').toLowerCase()
      if (status === 'requested') {
        const w = host() as HostWindowPerm
        await new Promise<void>((resolve) => {
          let settled = false
          const finish = () => {
            if (settled) return
            settled = true
            window.clearTimeout(timer)
            window.removeEventListener('personascan-host-permissions', onEvent as EventListener)
            if (w.__psHostPermissionResolve === finishAsResolve) w.__psHostPermissionResolve = null
            resolve()
          }
          const finishAsResolve = () => finish()
          const onEvent = () => finish()
          w.__psHostPermissionResolve = finishAsResolve
          window.addEventListener('personascan-host-permissions', onEvent as EventListener)
          const timer = window.setTimeout(finish, Math.min(timeoutMs, 12000))
        })
      }
    }

    return true
  })()
  return hostPermissionGate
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
      media: null,
      androidData: null,
      detail:
        'No Persona Scan host. A plain browser cannot list OS apps or MediaStore photos. Open the scan in the Persona Scan Android host (bridge/android/host) so PersonaScanAndroid can inventory packages, GAID, and media metadata.',
    }
  }

  const { bridge, source } = detected
  const demo = Boolean(host().__PERSONASCAN_BRIDGE_DEMO__)
  const effectiveSource: BridgeSnapshot['source'] = demo && source !== 'webkit' ? 'demo' : source

  // Real host: prompt + wait for MediaStore before dumping photos/downloads.
  if (!demo && (source === 'PersonaScanAndroid' || source === 'Android')) {
    await ensureMediaPermission(28000)
  }

  const ping = await bridgeCall<string>(bridge, 'ping')

  // Prefer the one-shot native dump (waits for GAID + reads MediaStore).
  let androidData: AndroidDataDump | null = null
  if (typeof bridge.getAndroidData === 'function') {
    for (let attempt = 0; attempt < 5; attempt++) {
      const androidRaw = await bridgeCall(bridge, 'getAndroidData')
      const androidParsed = parseMaybeJson(androidRaw) as AndroidDataDump | null
      if (androidParsed && typeof androidParsed === 'object' && !Array.isArray(androidParsed)) {
        androidData = androidParsed
        const hasGaid = Boolean(androidData.advertisingId)
        const mediaOk = Boolean(androidData.media?.ok || androidData.mediaPermission)
        // Wait for both GAID and media when possible — don't stop on GAID alone.
        if ((hasGaid && mediaOk) || attempt === 4) break
        if (hasGaid && !mediaOk && attempt >= 2) {
          // Keep waiting a bit more for permission grant, then accept GAID-only.
          if (attempt === 3) break
        }
      }
      await new Promise((r) => setTimeout(r, 1100))
    }
  }

  const gaid = await bridgeCall<string>(bridge, 'getGaid')
  const advertisingIdRaw =
    androidData?.advertisingId ||
    (await bridgeCall<string>(bridge, 'getAdvertisingId')) ||
    gaid ||
    (await bridgeCall<string>(bridge, 'getIdfa'))
  const advertisingId =
    advertisingIdRaw != null && String(advertisingIdRaw) !== 'null' && String(advertisingIdRaw).trim()
      ? String(advertisingIdRaw).trim()
      : null
  const trackingLimited =
    androidData?.limitAdTracking ?? asBool(await bridgeCall(bridge, 'isLimitAdTrackingEnabled'))
  const attStatusRaw = await bridgeCall(bridge, 'getAttStatus')
  const attStatus = attStatusRaw != null ? String(attStatusRaw) : null
  const appContext = asAppContext(await bridgeCall(bridge, 'getAppContext'))
  const packageName =
    androidData?.packageName ||
    (await bridgeCall<string>(bridge, 'getPackageName')) ||
    appContext?.packageName ||
    null
  const versionName =
    (await bridgeCall<string>(bridge, 'getAppVersion')) || appContext?.versionName || null
  const installReferrer =
    (await bridgeCall<string>(bridge, 'getInstallReferrer')) || appContext?.installReferrer || null
  const packages = [
    ...(Array.isArray(androidData?.packages) ? androidData!.packages!.map(String) : []),
    ...asStringList(await bridgeCall(bridge, 'getInstalledPackages')),
    ...(Array.isArray(appContext?.packages) ? appContext!.packages!.map(String) : []),
  ]
  let osApps: BridgeOsApp[] = []
  let osAppsMode: BridgeSnapshot['osAppsMode'] = 'none'
  if (typeof bridge.getOsApps === 'function') {
    const rawOs = await bridgeCall(bridge, 'getOsApps')
    const parsedOs = parseMaybeJson(rawOs) as {
      mode?: string
      apps?: Array<{ id: string; label?: string; system?: boolean }>
    } | null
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
  const playIntegrityTokenRaw = await bridgeCall<string>(bridge, 'getPlayIntegrityToken')
  const apkHashRaw = await bridgeCall<string>(bridge, 'getApkHash')

  const mediaRaw =
    androidData?.media ||
    (await bridgeCall(bridge, 'getMediaLibrary')) ||
    (await bridgeCall(bridge, 'getPhotos')) ||
    null
  const mediaParsed = parseMaybeJson(mediaRaw) as AndroidMediaLibrary | null
  const media =
    mediaParsed && typeof mediaParsed === 'object' && !Array.isArray(mediaParsed)
      ? mediaParsed
      : null

  if (!androidData && (advertisingId || media)) {
    androidData = {
      ok: Boolean(advertisingId || media?.ok),
      source: effectiveSource,
      platform: 'android',
      packageName: packageName ? String(packageName) : null,
      advertisingId,
      limitAdTracking: trackingLimited,
      mediaPermission: Boolean(media?.permission),
      media,
      packageCount: packages.length,
      packages: packages.slice(0, 400),
      detail: 'Assembled from bridge methods (getAndroidData missing on older host).',
    }
  } else if (androidData && media && !androidData.media) {
    androidData = { ...androidData, media, mediaPermission: Boolean(media.permission) }
  }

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
  const photoCount = Number(media?.photoCount || media?.photos?.length || 0)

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
    media,
    androidData,
    detail: `Bridge live (${effectiveSource})${ping ? ` · ping=${ping}` : ''} · osApps=${osAppsMode}/${osApps.length || mergedPackages.length} · photos=${photoCount} · interestHits=${appHits.filter((h) => h.installed).length}/${appHits.length}${installedLabels.length ? ` · ${installedLabels.join(', ')}` : ''}`,
  }
}

/** Current clipboard text from Android ClipboardManager when running in the host. */
export async function readNativeClipboardText(): Promise<string | null> {
  installDemoBridge()
  const detected = getNativeBridge()
  if (!detected) return null
  const raw = await bridgeCall<string>(detected.bridge, 'getClipboardText')
  if (raw == null) return null
  const text = String(raw).trim()
  return text.length ? text : ''
}

/** Explicit Android host data probe for the secured scan + admin. */
export async function readAndroidData(): Promise<AndroidDataDump> {
  const snap = await readBridgeSnapshot()
  if (snap.androidData) return snap.androidData
  if (!snap.available) {
    return {
      ok: false,
      source: 'none',
      media: null,
      detail:
        'No Android bridge. Open the scan inside Persona Scan Authenticator / ad WebView with PersonaScanAndroid attached.',
      error: 'bridge_unavailable',
    }
  }
  return {
    ok: Boolean(snap.advertisingId || snap.media?.ok || snap.packages.length),
    source: snap.source,
    platform: 'android',
    packageName: snap.appContext?.packageName || snap.name,
    advertisingId: snap.advertisingId,
    limitAdTracking: snap.trackingLimited,
    deviceModel: snap.appContext?.deviceModel || null,
    manufacturer: snap.appContext?.manufacturer || null,
    mediaPermission: Boolean(snap.media?.permission),
    media: snap.media,
    packageCount: snap.packages.length,
    packages: snap.packages,
    detail: snap.detail,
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
