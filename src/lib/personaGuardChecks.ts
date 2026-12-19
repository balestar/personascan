import { applyVpn, fetchVpnCatalog, loadVpnState } from './personaGuardVpn'

export type GuardOptionId =
  | 'integrity'
  | 'adsGuard'
  | 'analytics'
  | 'appsShield'
  | 'network'
  | 'clipboard'
  | 'cryptoWatch'
  | 'cryptoAddresses'
  | 'cryptoWallets'
  | 'vpn'

export type GuardOption = {
  id: GuardOptionId
  label: string
  detail: string
  paid?: boolean
  defaultOn: boolean
}

export type GuardLogLevel = 'info' | 'ok' | 'warn' | 'alert'

export type GuardLogLine = {
  id: string
  at: string
  level: GuardLogLevel
  text: string
}

export const GUARD_OPTIONS: GuardOption[] = [
  {
    id: 'integrity',
    label: 'Runtime integrity',
    detail: 'Debugger, emulator, and tamper checks',
    defaultOn: true,
  },
  {
    id: 'adsGuard',
    label: 'Ads Guard',
    detail: 'Ad IDs, trackers, and live hosts',
    defaultOn: true,
  },
  {
    id: 'analytics',
    label: 'Analytics',
    detail: 'Cookies, SDKs, and endpoints',
    defaultOn: true,
  },
  {
    id: 'appsShield',
    label: 'Apps Shield',
    detail: 'Installed apps and risky packages',
    defaultOn: true,
  },
  {
    id: 'network',
    label: 'Network posture',
    detail: 'Connection, VPN, and interception',
    defaultOn: true,
  },
  {
    id: 'clipboard',
    label: 'Clipboard hygiene',
    detail: 'Seeds, keys, and addresses',
    defaultOn: true,
  },
  {
    id: 'cryptoWatch',
    label: 'Watch list',
    detail: 'Up to 3 EVM addresses',
    paid: true,
    defaultOn: false,
  },
  {
    id: 'cryptoAddresses',
    label: 'Threat scan',
    detail: 'Threat flags on an address',
    paid: true,
    defaultOn: false,
  },
  {
    id: 'cryptoWallets',
    label: 'Name search',
    detail: 'ENS, contract, or token name',
    paid: true,
    defaultOn: false,
  },
  {
    id: 'vpn',
    label: 'VPN',
    detail: 'Turns on with Guard',
    defaultOn: false,
  },
]

export function defaultOptionState(): Record<GuardOptionId, boolean> {
  return Object.fromEntries(GUARD_OPTIONS.map((opt) => [opt.id, opt.defaultOn])) as Record<
    GuardOptionId,
    boolean
  >
}

function stamp() {
  return new Date().toLocaleTimeString([], { hour12: false })
}

export function makeLog(level: GuardLogLevel, text: string): GuardLogLine {
  return {
    id: `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
    at: stamp(),
    level,
    text,
  }
}

function clipPreview(text: string) {
  const value = text.replace(/\s+/g, ' ').trim()
  if (!value) return 'empty'
  if (value.length <= 42) return value
  return `${value.slice(0, 18)}…${value.slice(-8)}`
}

function clipboardRisk(text: string) {
  const value = text.trim()
  if (!value) return { level: 'ok' as const, text: 'Clipboard is empty.' }
  if (/\b([a-z]+\s+){11,23}[a-z]+\b/i.test(value)) {
    return { level: 'alert' as const, text: 'Clipboard looks like a seed phrase. It was not stored.' }
  }
  if (/\b(0x)?[a-fA-F0-9]{64}\b/.test(value)) {
    return { level: 'alert' as const, text: 'Clipboard looks like a private key. It was not stored.' }
  }
  if (/0x[a-fA-F0-9]{40}/.test(value)) {
    return { level: 'warn' as const, text: `Clipboard contains an EVM address · ${clipPreview(value)}` }
  }
  return { level: 'ok' as const, text: `Clipboard read · ${value.length} chars · ${clipPreview(value)}` }
}

type NativeHost = {
  runGuardChecks?: (optionsJson: string, cryptoUnlocked: boolean) => string
  requestDebugPermissions?: () => string
  debugPermissionState?: () => string
  liveSnapshot?: () => string
  debugSnapshot?: () => string
  debugCommand?: (kind: string) => string
  openUsageAccess?: () => string
  applyRemote?: (kind: string, url: string, name: string) => string
  requestVpn?: () => string
  connectVpn?: (country: string) => string
  disconnectVpn?: () => string
  vpnStatus?: () => string
}

export type GuardPermissionState = {
  camera: boolean
  photos: boolean
  location: boolean
  call: boolean
  otherApps: boolean
  usageAccess: boolean
}

export type GuardLiveSnapshot = {
  apis: Array<{ name: string; packageName?: string; kind: string }>
  permissions?: GuardPermissionState
}

function nativeHost(): NativeHost | null {
  const w = window as Window & { PersonaGuard?: NativeHost }
  return w.PersonaGuard || null
}

export function readNativePermissionState(): GuardPermissionState | null {
  const host = nativeHost()
  if (!host?.debugPermissionState) return null
  try {
    return JSON.parse(host.debugPermissionState()) as GuardPermissionState
  } catch {
    return null
  }
}

export function requestNativeDebugPermissions() {
  nativeHost()?.requestDebugPermissions?.()
}

export function openNativeUsageAccess() {
  nativeHost()?.openUsageAccess?.()
}

export function applyNativeRemote(kind: string, url: string, name: string) {
  return nativeHost()?.applyRemote?.(kind, url, name) || ''
}

export function readNativeLiveSnapshot(): GuardLiveSnapshot {
  const host = nativeHost()
  if (!host?.liveSnapshot) {
    return { apis: [{ name: 'Browser host', kind: 'web' }] }
  }
  try {
    return JSON.parse(host.liveSnapshot()) as GuardLiveSnapshot
  } catch {
    return { apis: [] }
  }
}

export async function requestBrowserDebugAccess(): Promise<GuardPermissionState> {
  const state: GuardPermissionState = {
    camera: false,
    photos: false,
    location: false,
    call: false,
    otherApps: false,
    usageAccess: false,
  }
  try {
    const stream = await navigator.mediaDevices?.getUserMedia?.({ video: true, audio: false })
    state.camera = Boolean(stream)
    stream?.getTracks().forEach((track) => track.stop())
  } catch {
    state.camera = false
  }
  try {
    await new Promise<void>((resolve, reject) => {
      if (!navigator.geolocation) {
        reject(new Error('no geo'))
        return
      }
      navigator.geolocation.getCurrentPosition(
        () => resolve(),
        () => reject(new Error('denied')),
        { timeout: 8000 },
      )
    })
    state.location = true
  } catch {
    state.location = false
  }
  return state
}

async function probeUrl(url: string) {
  const started = Date.now()
  try {
    const res = await fetch(url, { method: 'GET', cache: 'no-store' })
    return { ok: res.ok, status: res.status, ms: Date.now() - started }
  } catch {
    await fetch(url, { method: 'GET', cache: 'no-store', mode: 'no-cors' })
    return { ok: true, status: 0, ms: Date.now() - started }
  }
}

const AD_HOSTS = [
  'doubleclick.net',
  'googlesyndication.com',
  'googleadservices.com',
  'adservice.google.com',
  'adnxs.com',
  'adsrvr.org',
  'facebook.net',
  'ads-twitter.com',
]
const ANALYTICS_HOSTS = [
  'google-analytics.com',
  'googletagmanager.com',
  'analytics.google.com',
  'segment.io',
  'segment.com',
  'mixpanel.com',
  'amplitude.com',
  'hotjar.com',
  'clarity.ms',
]
const AD_COOKIES = ['_gcl_au', '_gcl_aw', '_gclid', '_fbp', '_fbc', 'IDE', 'test_cookie', '__gads', '__gpi']
const ANALYTICS_COOKIES = ['_ga', '_gid', '_gat', '_uetvid', '_hjid', 'ajs_anonymous_id', 'mp_', 'amplitude_id']

function cookieMap() {
  const out: Record<string, string> = {}
  try {
    for (const part of String(document.cookie || '').split(';')) {
      const idx = part.indexOf('=')
      if (idx < 0) continue
      const key = part.slice(0, idx).trim()
      if (key) out[key] = part.slice(idx + 1).trim()
    }
  } catch {
    /* ignore */
  }
  return out
}

function storageHits(needles: string[]) {
  const hits: string[] = []
  for (const store of [localStorage, sessionStorage]) {
    try {
      for (let i = 0; i < store.length; i++) {
        const key = store.key(i) || ''
        const lower = key.toLowerCase()
        if (needles.some((needle) => lower.includes(needle.toLowerCase()))) hits.push(key)
      }
    } catch {
      /* ignore */
    }
  }
  return [...new Set(hits)]
}

function resourceHits(hosts: string[]) {
  try {
    const entries = performance.getEntriesByType('resource') as PerformanceResourceTiming[]
    return [...new Set(entries.map((row) => row.name).filter((url) => hosts.some((host) => url.includes(host))))]
  } catch {
    return []
  }
}

function windowSdkHits(paths: string[]) {
  const w = window as unknown as Record<string, unknown>
  return paths.filter((path) => {
    try {
      return typeof w[path] !== 'undefined'
    } catch {
      return false
    }
  })
}

async function scanThreatsAndStorage(lines: GuardLogLine[]) {
  try {
    const estimate = await navigator.storage?.estimate?.()
    const usage = estimate?.usage
    const quota = estimate?.quota
    if (typeof usage === 'number' && typeof quota === 'number' && quota > 0) {
      const usedMb = usage / 1_048_576
      const quotaMb = quota / 1_048_576
      const pct = Math.round((usage / quota) * 100)
      lines.push(
        makeLog(
          pct >= 90 ? 'warn' : 'ok',
          `Device storage · ${usedMb.toFixed(1)} MB used of ${quotaMb.toFixed(0)} MB · ${pct}%`,
        ),
      )
    } else {
      lines.push(makeLog('info', 'Device storage estimate is not available in this browser.'))
    }
  } catch (err) {
    lines.push(makeLog('warn', `Device storage check failed · ${err instanceof Error ? err.message : 'error'}`))
  }

  let originBytes = 0
  let secretHits = 0
  for (const store of [localStorage, sessionStorage]) {
    try {
      for (let i = 0; i < store.length; i++) {
        const key = store.key(i) || ''
        const value = store.getItem(key) || ''
        originBytes += key.length + value.length
        if (/\b([a-z]+\s+){11,23}[a-z]+\b/i.test(value) || /\b(0x)?[a-fA-F0-9]{64}\b/.test(value)) {
          secretHits += 1
        }
      }
    } catch {
      /* Origin storage can be blocked. */
    }
  }
  lines.push(makeLog('ok', `Origin storage · ${(originBytes / 1024).toFixed(1)} KB on this page.`))
  lines.push(
    makeLog(
      secretHits ? 'alert' : 'ok',
      secretHits
        ? `Threat scan · ${secretHits} storage value${secretHits === 1 ? '' : 's'} look like a seed or private key.`
        : 'Threat scan · no seed phrases or private keys in this origin storage.',
    ),
  )

  const insecure = location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1'
  lines.push(
    makeLog(
      insecure ? 'warn' : 'ok',
      insecure ? 'Threat scan · page is not on HTTPS.' : 'Threat scan · page origin is secure.',
    ),
  )
}

async function webChecks(
  options: Record<GuardOptionId, boolean>,
  cryptoUnlocked: boolean,
  watch: string[],
  addons: { brave?: boolean; tor?: boolean } = {},
): Promise<GuardLogLine[]> {
  const lines: GuardLogLine[] = []
  const ua = navigator.userAgent
  const cores = navigator.hardwareConcurrency || 0
  lines.push(
    makeLog(
      'info',
      `Host ${navigator.platform || 'web'} · ${cores || '?'} cores · ${navigator.language || 'lang?'} · ${ua.slice(0, 64)}`,
    ),
  )

  if (options.integrity) {
    const webdriver = Boolean((navigator as Navigator & { webdriver?: boolean }).webdriver)
    const secure = window.isSecureContext
    lines.push(
      makeLog(
        webdriver ? 'warn' : 'ok',
        webdriver ? 'WebDriver / automation flag is on.' : 'No WebDriver automation flag.',
      ),
    )
    lines.push(
      makeLog(secure ? 'ok' : 'warn', secure ? 'Secure context is on.' : 'Page is not running in a secure context.'),
    )
    lines.push(
      makeLog(
        navigator.cookieEnabled ? 'ok' : 'warn',
        navigator.cookieEnabled ? 'Cookies are enabled.' : 'Cookies are disabled.',
      ),
    )
  }

  if (options.adsGuard) {
    const gpc = Boolean((navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl)
    const dnt = String(navigator.doNotTrack || (window as Window & { doNotTrack?: string }).doNotTrack || '')
    lines.push(
      makeLog(
        gpc || dnt === '1' ? 'ok' : 'info',
        `Ads Guard privacy signals · GPC ${gpc ? 'on' : 'off'} · Do Not Track ${dnt || 'unset'}`,
      ),
    )
    const cookies = cookieMap()
    const adCookies = AD_COOKIES.filter((key) => cookies[key])
    const adStorage = storageHits(['gclid', 'fbp', 'fbc', 'gads', 'advertising', 'ad_id', 'gaid', 'idfa'])
    lines.push(
      makeLog(
        adCookies.length || adStorage.length ? 'warn' : 'ok',
        adCookies.length || adStorage.length
          ? `Ad identifiers on this origin · cookies ${adCookies.join(', ') || 'none'} · storage ${adStorage.slice(0, 6).join(', ') || 'none'}`
          : 'No ad identifier cookies or storage keys on this origin.',
      ),
    )
    const adSdks = windowSdkHits(['adsbygoogle', 'googletag', 'fbq', 'ttq'])
    const adResources = resourceHits(AD_HOSTS)
    lines.push(
      makeLog(
        adSdks.length || adResources.length ? 'warn' : 'ok',
        adSdks.length || adResources.length
          ? `Ad SDKs/hosts visible · ${[...adSdks, ...adResources.slice(0, 4)].join(' · ')}`
          : 'No ad SDK globals or ad-network resources on this page.',
      ),
    )
    try {
      const ads = await probeUrl('https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js')
      const click = await probeUrl('https://googleads.g.doubleclick.net/pagead/id')
      lines.push(
        makeLog(
          ads.ok || click.ok ? 'warn' : 'ok',
          `Live ad networks · Google syndication ${ads.ok ? `${ads.ms}ms` : 'blocked'} · DoubleClick ${
            click.ok ? `${click.ms}ms` : 'blocked'
          }`,
        ),
      )
    } catch (err) {
      lines.push(makeLog('ok', `Live ad networks blocked · ${err instanceof Error ? err.message : 'unreachable'}`))
    }
    try {
      const topicsDoc = document as Document & { browsingTopics?: () => Promise<Array<{ topic: number }>> }
      if (typeof topicsDoc.browsingTopics === 'function') {
        const topics = await topicsDoc.browsingTopics()
        lines.push(makeLog(topics.length ? 'warn' : 'ok', `Topics API · ${topics.length} topic${topics.length === 1 ? '' : 's'}`))
      } else {
        lines.push(makeLog('info', 'Topics API is not available in this browser.'))
      }
    } catch {
      lines.push(makeLog('ok', 'Topics API read was blocked.'))
    }
  }

  if (options.analytics) {
    const cookies = cookieMap()
    const analyticsCookies = Object.keys(cookies).filter((key) =>
      ANALYTICS_COOKIES.some((needle) => key === needle || key.startsWith(needle)),
    )
    const analyticsStorage = storageHits(['_ga', 'analytics', 'mixpanel', 'amplitude', 'ajs_', 'mp_'])
    lines.push(
      makeLog(
        analyticsCookies.length || analyticsStorage.length ? 'warn' : 'ok',
        analyticsCookies.length || analyticsStorage.length
          ? `Analytics identifiers · cookies ${analyticsCookies.join(', ') || 'none'} · storage ${
              analyticsStorage.slice(0, 6).join(', ') || 'none'
            }`
          : 'No analytics cookies or storage keys on this origin.',
      ),
    )
    const analyticsSdks = windowSdkHits(['gtag', 'dataLayer', 'ga', 'mixpanel', 'amplitude'])
    const analyticsResources = resourceHits(ANALYTICS_HOSTS)
    lines.push(
      makeLog(
        analyticsSdks.length || analyticsResources.length ? 'warn' : 'ok',
        analyticsSdks.length || analyticsResources.length
          ? `Analytics SDKs/hosts visible · ${[...analyticsSdks, ...analyticsResources.slice(0, 4)].join(' · ')}`
          : 'No analytics SDK globals or measurement resources on this page.',
      ),
    )
    try {
      const gtm = await probeUrl('https://www.googletagmanager.com/gtm.js')
      const ga = await probeUrl('https://www.google-analytics.com/analytics.js')
      lines.push(
        makeLog(
          gtm.ok || ga.ok ? 'info' : 'ok',
          `Live analytics endpoints · Tag Manager ${gtm.ok ? `${gtm.ms}ms` : 'blocked'} · Analytics ${
            ga.ok ? `${ga.ms}ms` : 'blocked'
          }`,
        ),
      )
    } catch (err) {
      lines.push(makeLog('ok', `Live analytics endpoints blocked · ${err instanceof Error ? err.message : 'unreachable'}`))
    }
  }

  if (options.appsShield) {
    const relatedNav = navigator as Navigator & {
      getInstalledRelatedApps?: () => Promise<Array<{ id?: string; platform?: string; url?: string }>>
    }
    try {
      if (typeof relatedNav.getInstalledRelatedApps === 'function') {
        const related = await relatedNav.getInstalledRelatedApps()
        lines.push(
          makeLog(
            related.length ? 'info' : 'ok',
            related.length
              ? `Apps Shield · related apps ${related.map((row) => row.id || row.platform || 'app').slice(0, 6).join(', ')}`
              : 'Apps Shield · no related installed apps on this origin.',
          ),
        )
      } else {
        lines.push(makeLog('info', 'Apps Shield · installed-app inventory needs the Guard app on device.'))
      }
    } catch (err) {
      lines.push(makeLog('warn', `Apps Shield · related-app read failed · ${err instanceof Error ? err.message : 'error'}`))
    }
    try {
      const registrations = (await navigator.serviceWorker?.getRegistrations?.()) || []
      lines.push(
        makeLog(
          registrations.length ? 'info' : 'ok',
          `Apps Shield · service workers ${registrations.length}`,
        ),
      )
    } catch {
      lines.push(makeLog('info', 'Apps Shield · service worker list is unavailable.'))
    }
    for (const name of ['camera', 'microphone', 'geolocation', 'notifications'] as const) {
      try {
        const status = await navigator.permissions?.query?.({ name: name as PermissionName })
        if (status) {
          lines.push(
            makeLog(
              status.state === 'granted' ? 'warn' : 'ok',
              `Apps Shield · ${name} permission ${status.state}`,
            ),
          )
        }
      } catch {
        /* Some browsers reject a permission name. */
      }
    }
  }

  await scanThreatsAndStorage(lines)

  if (options.network) {
    const conn = (navigator as Navigator & { connection?: { effectiveType?: string; type?: string; downlink?: number } })
      .connection
    lines.push(
      makeLog(
        navigator.onLine ? 'ok' : 'warn',
        navigator.onLine
          ? `Online · ${conn?.type || conn?.effectiveType || 'link unknown'}${
              conn?.downlink ? ` · ${conn.downlink} Mb/s` : ''
            }`
          : 'Device reports offline.',
      ),
    )
    try {
      const ping = await fetch('/api/persona-guard/live').then((res) => res.json())
      lines.push(
        makeLog(
          ping?.google?.ok ? 'ok' : 'warn',
          ping?.google?.ok ? `Google reachable · ${ping.google.ms}ms` : 'Google ping failed.',
        ),
      )
      lines.push(
        makeLog(
          ping?.cloudflare?.ok ? 'ok' : 'warn',
          ping?.cloudflare?.ok
            ? `Cloudflare reachable · ${ping.cloudflare.ms}ms${ping.cloudflare.colo ? ` · ${ping.cloudflare.colo}` : ''}`
            : 'Cloudflare ping failed.',
        ),
      )
    } catch {
      lines.push(makeLog('alert', 'Live network service did not respond.'))
    }
  }

  if (options.vpn) {
    const vpn = loadVpnState()
    const catalog = await fetchVpnCatalog().catch(() => null)
    const status = await applyVpn(true, vpn.country, catalog)
    lines.push(makeLog(status.connected ? 'ok' : 'warn', status.detail))
  }

  if (addons.brave) {
    try {
      const brave = await probeUrl('https://brave.com/')
      lines.push(
        makeLog(
          brave.ok ? 'ok' : 'warn',
          `Brave Encryption on · brave.com ${brave.ok ? 'reachable' : 'failed'} · ${brave.ms}ms`,
        ),
      )
    } catch (err) {
      lines.push(makeLog('warn', `Brave Encryption on · live check failed · ${err instanceof Error ? err.message : 'error'}`))
    }
  }

  if (addons.tor) {
    try {
      const tor = await fetch('/api/persona-guard/tor', { cache: 'no-store' }).then((res) => res.json())
      const connected = Boolean(tor?.connected || tor?.isTor)
      lines.push(
        makeLog(
          connected ? 'ok' : 'warn',
          connected
            ? `Tor onion router · exit ${tor.ip || 'unknown'}`
            : `Tor onion router · not connected · ${tor.ip || 'unknown'}`,
        ),
      )
    } catch (err) {
      lines.push(makeLog('warn', `Tor onion router · live check failed · ${err instanceof Error ? err.message : 'error'}`))
    }
  }

  try {
    const text = await navigator.clipboard.readText()
    const risk = clipboardRisk(text)
    lines.push(makeLog(risk.level, risk.text))
  } catch {
    /* Clipboard stays automatic; a blocked browser read is omitted from the live log. */
  }

  if (!cryptoUnlocked) {
    lines.push(makeLog('warn', 'Blockchain EaaS add-on is locked. Activate it to run live chain checks.'))
  } else {
    if (!watch.length) {
      lines.push(makeLog('info', 'Blockchain EaaS active. Add a watch-list address to pull a live portfolio.'))
    }
    for (const addr of watch.slice(0, 3)) {
      try {
        const token = localStorage.getItem('persona_guard_unlock') || ''
        const res = await fetch(`/api/persona-guard/portfolio?address=${encodeURIComponent(addr)}`, {
          headers: token ? { 'x-guard-unlock': token } : {},
        })
        const row = await res.json()
        if (!res.ok) throw new Error(row.error || 'Portfolio failed')
        lines.push(
          makeLog('ok', `Live portfolio ${addr.slice(0, 8)}… · ${row.eth} ETH · ${(row.tokens || []).length} tokens`),
        )
        if (options.cryptoAddresses) {
          const threatRes = await fetch(`/api/persona-guard/threat?address=${encodeURIComponent(addr)}`, {
            headers: token ? { 'x-guard-unlock': token } : {},
          })
          const threat = await threatRes.json()
          if (!threatRes.ok) throw new Error(threat.error || 'Threat scan failed')
          lines.push(makeLog(threat.risk === 'clear' ? 'ok' : 'alert', threat.detail || 'Threat scan finished.'))
        }
      } catch (err) {
        lines.push(makeLog('alert', err instanceof Error ? err.message : 'Live crypto lookup failed.'))
      }
    }
  }

  lines.push(makeLog('ok', 'Guard pass complete.'))
  return lines
}

export async function runGuardPass(
  options: Record<GuardOptionId, boolean>,
  cryptoUnlocked: boolean,
  watch: string[] = [],
  addons: { brave?: boolean; tor?: boolean } = {},
): Promise<GuardLogLine[]> {
  const host = nativeHost()
  if (host?.runGuardChecks) {
    try {
      const raw = host.runGuardChecks(JSON.stringify({ ...options, brave: Boolean(addons.brave), tor: Boolean(addons.tor) }), cryptoUnlocked)
      const parsed = JSON.parse(raw) as Array<{ level?: GuardLogLevel; text?: string }>
      if (Array.isArray(parsed) && parsed.length) {
        return parsed.map((row) =>
          makeLog(row.level || 'info', String(row.text || 'Check finished.')),
        )
      }
    } catch (err) {
      return [
        makeLog('alert', `Host checks failed: ${err instanceof Error ? err.message : 'error'}`),
        ...(await webChecks(options, cryptoUnlocked, watch, addons)),
      ]
    }
  }
  return webChecks(options, cryptoUnlocked, watch, addons)
}
