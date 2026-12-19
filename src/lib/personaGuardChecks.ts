import { applyVpn, fetchVpnCatalog, loadVpnState } from './personaGuardVpn'

export type GuardOptionId =
  | 'integrity'
  | 'apps'
  | 'permissions'
  | 'overlays'
  | 'accessibility'
  | 'network'
  | 'installers'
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
    detail: 'Looks for debugger, emulator, and tamper signals on this device.',
    defaultOn: true,
  },
  {
    id: 'apps',
    label: 'App surface',
    detail: 'Inventories installed apps and flags unknown or sideloaded packages.',
    defaultOn: true,
  },
  {
    id: 'permissions',
    label: 'Permission drift',
    detail: 'Watches camera, mic, location, and notification grants for sudden changes.',
    defaultOn: true,
  },
  {
    id: 'overlays',
    label: 'Overlay watch',
    detail: 'Flags apps that can draw over other windows.',
    defaultOn: true,
  },
  {
    id: 'accessibility',
    label: 'Accessibility watch',
    detail: 'Lists enabled accessibility services that can read the screen.',
    defaultOn: true,
  },
  {
    id: 'network',
    label: 'Network posture',
    detail: 'Checks connection type, VPN hints, and whether the link looks intercepted.',
    defaultOn: true,
  },
  {
    id: 'installers',
    label: 'Installer source',
    detail: 'Notes whether this app and nearby packages came from a trusted store.',
    defaultOn: true,
  },
  {
    id: 'clipboard',
    label: 'Clipboard hygiene',
    detail: 'Warns if the clip looks like a seed, private key, or payment address.',
    defaultOn: true,
  },
  {
    id: 'cryptoWatch',
    label: 'Watch list',
    detail: 'Watch up to 3 EVM addresses with portfolio and history.',
    paid: true,
    defaultOn: false,
  },
  {
    id: 'cryptoAddresses',
    label: 'Threat scan',
    detail: 'Scan a watched address for threat flags.',
    paid: true,
    defaultOn: false,
  },
  {
    id: 'cryptoWallets',
    label: 'Name search',
    detail: 'Look up ENS, contract name, or token name for an address.',
    paid: true,
    defaultOn: false,
  },
  {
    id: 'vpn',
    label: 'VPN',
    detail: 'Route traffic through a selected country when a Guard server is live.',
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

async function queryPermission(name: string): Promise<PermissionState | 'unsupported'> {
  try {
    if (!navigator.permissions?.query) return 'unsupported'
    const row = await navigator.permissions.query({ name } as PermissionDescriptor)
    return row.state
  } catch {
    return 'unsupported'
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

  if (options.apps) {
    const brands = (
      navigator as Navigator & { userAgentData?: { brands?: Array<{ brand: string; version: string }>; mobile?: boolean } }
    ).userAgentData
    if (brands?.brands?.length) {
      lines.push(
        makeLog(
          'ok',
          `Browser surface · ${brands.brands.map((row) => `${row.brand} ${row.version}`).join(', ')}${
            brands.mobile ? ' · mobile' : ''
          }`,
        ),
      )
    } else {
      lines.push(makeLog('info', `Browser surface · ${ua.slice(0, 90)}`))
    }
    try {
      const devices = await navigator.mediaDevices?.enumerateDevices?.()
      const cams = devices?.filter((row) => row.kind === 'videoinput').length || 0
      const mics = devices?.filter((row) => row.kind === 'audioinput').length || 0
      lines.push(makeLog('ok', `Media devices visible · cameras ${cams} · microphones ${mics}`))
    } catch {
      lines.push(makeLog('warn', 'Media device list is blocked until camera or mic access is granted.'))
    }
  }

  if (options.permissions) {
    const names = ['camera', 'microphone', 'geolocation', 'notifications', 'clipboard-read']
    for (const name of names) {
      const state = await queryPermission(name)
      lines.push(
        makeLog(
          state === 'granted' ? 'ok' : state === 'denied' ? 'warn' : 'info',
          `Permission ${name}: ${state}`,
        ),
      )
    }
  }

  if (options.overlays) {
    lines.push(
      makeLog(
        'ok',
        document.fullscreenElement ? 'A fullscreen overlay is active in this page.' : 'No page fullscreen overlay is active.',
      ),
    )
  }

  if (options.accessibility) {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const contrast = window.matchMedia?.('(prefers-contrast: more)').matches
    lines.push(
      makeLog(
        'info',
        `Accessibility prefs · reduced motion ${reduce ? 'on' : 'off'} · more contrast ${contrast ? 'on' : 'off'}`,
      ),
    )
  }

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

  if (options.installers) {
    const standalone =
      window.matchMedia?.('(display-mode: standalone)').matches ||
      Boolean((navigator as Navigator & { standalone?: boolean }).standalone)
    lines.push(
      makeLog('info', standalone ? 'Running as an installed app surface.' : 'Running inside the browser host.'),
    )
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
      const tor = await fetch('https://check.torproject.org/api/ip', { cache: 'no-store' }).then((res) => res.json())
      const isTor = Boolean(tor?.IsTor)
      lines.push(
        makeLog(
          isTor ? 'ok' : 'warn',
          isTor
            ? `Tor exit confirmed · ${tor.IP || 'unknown'}`
            : `Tor add-on on · this device is not exiting through Tor · ${tor.IP || 'unknown'}`,
        ),
      )
    } catch (err) {
      lines.push(makeLog('warn', `Tor add-on on · live check failed · ${err instanceof Error ? err.message : 'error'}`))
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
    lines.push(makeLog('warn', 'Blockchain Services add-on is locked. Activate it to run live chain checks.'))
  } else {
    if (!watch.length) {
      lines.push(makeLog('info', 'Blockchain Services active. Add a watch-list address to pull a live portfolio.'))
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
