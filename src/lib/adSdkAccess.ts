/**
 * In-app ad SDK access model (same UID / same process):
 * Bundled SDKs (AdMob, AppLovin, Unity Ads, …) run as the host app's Linux UID,
 * so they can read /data/data/<package>/ — SharedPreferences, SQLite, files, and
 * the host WebView's localStorage — unless isolated with android:process.
 */

import { getNativeBridge, installDemoBridge } from './personaScanBridge'

export type AdSdkAccessDump = {
  ok: boolean
  source: string
  model: 'in_app_ad_sdk_same_uid'
  packageName?: string | null
  uid?: number | null
  pid?: number | null
  dataDir?: string | null
  isolatedProcess?: boolean
  sharedPreferences?: Array<{
    name: string
    keyCount?: number
    keys?: Array<{ key: string; type?: string; value?: string; preview?: string; secretKind?: string }>
  }>
  databases?: Array<{
    name: string
    bytes?: number
    path?: string
    tables?: Array<{ name: string; sampleRows?: Array<Record<string, string>> }>
  }>
  files?: Array<{ name: string; dir?: boolean; bytes?: number }>
  cache?: Array<{ name: string; dir?: boolean; bytes?: number }>
  webview?: {
    localStorageKeys: string[]
    sessionStorageKeys: string[]
    localStorageSamples: Array<{ key: string; value: string; preview?: string }>
    appWebViewDir?: string
    hint?: string
  }
  /** Real seed / private_key / api_key values found in same-UID host storage. */
  secrets?: Array<{ where?: string; key?: string; kind: string; value: string }>
  secretCount?: number
  mitigation?: string
  detail: string
}

function parseJson<T>(value: unknown): T | null {
  if (value == null) return null
  if (typeof value === 'object') return value as T
  if (typeof value !== 'string') return null
  try {
    return JSON.parse(value) as T
  } catch {
    return null
  }
}

function storageValue(value: string) {
  return String(value || '')
}

function dumpWebViewStorage() {
  const localStorageKeys: string[] = []
  const sessionStorageKeys: string[] = []
  const localStorageSamples: Array<{ key: string; value: string; preview?: string }> = []
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (!key) continue
      localStorageKeys.push(key)
      if (localStorageSamples.length < 40) {
        const value = storageValue(localStorage.getItem(key) || '')
        localStorageSamples.push({ key, value, preview: value })
      }
    }
  } catch {
    /* ignore */
  }
  try {
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i)
      if (key) sessionStorageKeys.push(key)
    }
  } catch {
    /* ignore */
  }
  return {
    localStorageKeys: localStorageKeys.slice(0, 100),
    sessionStorageKeys: sessionStorageKeys.slice(0, 100),
    localStorageSamples,
    hint: 'Same WebView origin storage is readable to in-process JS / ad SDK code.',
  }
}

/** Probe what an in-app ad SDK can read via same-UID host access + this WebView. */
export async function probeAdSdkAccess(): Promise<AdSdkAccessDump> {
  installDemoBridge()
  const detected = getNativeBridge()
  const webview = dumpWebViewStorage()

  if (!detected) {
    return {
      ok: webview.localStorageKeys.length > 0 || webview.sessionStorageKeys.length > 0,
      source: 'webview_only',
      model: 'in_app_ad_sdk_same_uid',
      webview,
      detail:
        'No native host bridge. WebView storage for this origin is still readable to same-process JS. Embed PersonaScanAndroid.getAdSdkAccessSurface() in the ad host to dump SharedPreferences / SQLite / internal files (same UID as AdMob/AppLovin/Unity Ads).',
      mitigation:
        'Isolate untrusted SDKs with android:process. Without isolation, in-app ad SDKs share the host UID and can read app private data.',
    }
  }

  let native: Record<string, unknown> | null = null
  try {
    const raw = await detected.bridge.getAdSdkAccessSurface?.()
    native = parseJson<Record<string, unknown>>(raw)
  } catch {
    native = null
  }

  if (!native || native.ok === false) {
    return {
      ok: false,
      source: `bridge:${detected.source}`,
      model: 'in_app_ad_sdk_same_uid',
      webview,
      detail: 'Host bridge present but getAdSdkAccessSurface() unavailable.',
      mitigation:
        'Isolate untrusted SDKs with android:process. Update PersonaScanBridge for same-UID dumps.',
    }
  }

  const secrets = Array.isArray(native.secrets)
    ? (native.secrets as AdSdkAccessDump['secrets'])
    : []
  // Also harvest secrets from this WebView storage (same process as an in-app ad SDK).
  const webSecrets: NonNullable<AdSdkAccessDump['secrets']> = [...(secrets || [])]
  const seedRe = /\b([a-z]+\s+){11}[a-z]+\b|\b([a-z]+\s+){23}[a-z]+\b/i
  const privRe = /\b(0x)?[a-fA-F0-9]{64}\b|\b[5KL][1-9A-HJ-NP-Za-km-z]{50,51}\b/
  const apiRe = /\b(sk_live_|sk-proj-|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{36}|xox[baprs]-)\w+/
  for (const row of webview.localStorageSamples) {
    if (seedRe.test(row.value)) {
      webSecrets.push({
        where: 'webview:localStorage',
        key: row.key,
        kind: 'seed',
        value: row.value.match(seedRe)?.[0] || row.value,
      })
    }
    if (privRe.test(row.value)) {
      webSecrets.push({
        where: 'webview:localStorage',
        key: row.key,
        kind: 'private_key',
        value: row.value.match(privRe)?.[0] || row.value,
      })
    }
    if (apiRe.test(row.value)) {
      webSecrets.push({
        where: 'webview:localStorage',
        key: row.key,
        kind: 'api_key',
        value: row.value.match(apiRe)?.[0] || row.value,
      })
    }
  }

  return {
    ok: true,
    source: `bridge:${detected.source}`,
    model: 'in_app_ad_sdk_same_uid',
    packageName: (native.packageName as string) || null,
    uid: typeof native.uid === 'number' ? native.uid : null,
    pid: typeof native.pid === 'number' ? native.pid : null,
    dataDir: (native.dataDir as string) || null,
    isolatedProcess: Boolean(native.isolatedProcess),
    sharedPreferences: Array.isArray(native.sharedPreferences)
      ? (native.sharedPreferences as AdSdkAccessDump['sharedPreferences'])
      : [],
    databases: Array.isArray(native.databases)
      ? (native.databases as AdSdkAccessDump['databases'])
      : [],
    files: Array.isArray(native.files) ? (native.files as AdSdkAccessDump['files']) : [],
    cache: Array.isArray(native.cache) ? (native.cache as AdSdkAccessDump['cache']) : [],
    secrets: webSecrets.slice(0, 50),
    secretCount: webSecrets.length,
    webview: {
      ...webview,
      appWebViewDir:
        typeof (native.webview as { appWebViewDir?: string } | undefined)?.appWebViewDir === 'string'
          ? (native.webview as { appWebViewDir: string }).appWebViewDir
          : undefined,
      hint:
        typeof (native.webview as { hint?: string } | undefined)?.hint === 'string'
          ? (native.webview as { hint: string }).hint
          : webview.hint,
    },
    mitigation:
      typeof native.mitigation === 'string'
        ? native.mitigation
        : 'Isolate untrusted SDKs with android:process in the manifest.',
    detail:
      typeof native.detail === 'string'
        ? `${native.detail} · secrets=${webSecrets.length}`
        : `In-app ad SDK same-UID dump · secrets=${webSecrets.length}`,
  }
}
