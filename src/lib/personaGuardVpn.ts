import { COUNTRY_CODES } from './countries'

export const VPN_COUNTRIES = COUNTRY_CODES

export type GuardVpnCountry = {
  code: string
  name: string
  ready?: boolean
}

export type GuardVpnCatalog = {
  countries: GuardVpnCountry[]
  servers: Array<{ country: string; host: string; protocol: string }>
}

export type GuardVpnState = {
  on: boolean
  country: string
}

export type GuardVpnStatus = {
  permission?: boolean
  connected: boolean
  country: string
  ip?: string
  loc?: string
  server?: boolean
  detail: string
}

const VPN_KEY = 'persona_guard_vpn'

export function countryName(code: string) {
  return VPN_COUNTRIES.find((row) => row.code === code)?.name || code
}

export function flagUrl(code: string) {
  return `https://flagcdn.com/w80/${code.trim().toLowerCase()}.png`
}

export function loadVpnState(): GuardVpnState {
  try {
    const raw = JSON.parse(localStorage.getItem(VPN_KEY) || 'null') as GuardVpnState | null
    const country = VPN_COUNTRIES.some((row) => row.code === raw?.country) ? String(raw?.country) : 'US'
    return { on: Boolean(raw?.on), country }
  } catch {
    return { on: false, country: 'US' }
  }
}

export function saveVpnState(state: GuardVpnState) {
  localStorage.setItem(VPN_KEY, JSON.stringify({ on: Boolean(state.on), country: state.country }))
}

export async function fetchVpnCatalog(): Promise<GuardVpnCatalog> {
  const res = await fetch('/api/persona-guard/vpn')
  const data = (await res.json().catch(() => ({}))) as GuardVpnCatalog & { error?: string }
  if (!res.ok) throw new Error(data.error || 'VPN catalog failed')
  return {
    countries: Array.isArray(data.countries) && data.countries.length ? data.countries : VPN_COUNTRIES,
    servers: Array.isArray(data.servers) ? data.servers : [],
  }
}

function parseTrace(text: string) {
  const ip = text.match(/(?:^|\n)ip=([^\n]+)/)?.[1]?.trim() || ''
  const loc = text.match(/(?:^|\n)loc=([^\n]+)/)?.[1]?.trim() || ''
  return { ip, loc }
}

export async function fetchEgress(): Promise<{ ip: string; loc: string }> {
  try {
    const native = readNativeVpnStatus()
    if (native?.ip || native?.loc) return { ip: native.ip || '', loc: native.loc || '' }
  } catch {
    /* Fall through to a live trace. */
  }
  const urls = ['https://www.cloudflare.com/cdn-cgi/trace', '/cdn-cgi/trace']
  for (const url of urls) {
    try {
      const res = await fetch(url)
      const text = await res.text()
      const parsed = parseTrace(text)
      if (parsed.ip || parsed.loc) return parsed
    } catch {
      /* Try the next live trace source. */
    }
  }
  return { ip: '', loc: '' }
}

type NativeVpnHost = {
  requestVpn?: () => string
  connectVpn?: (country: string) => string
  disconnectVpn?: () => string
  vpnStatus?: () => string
}

function nativeVpnHost(): NativeVpnHost | null {
  const w = window as Window & { PersonaGuard?: NativeVpnHost }
  return w.PersonaGuard || null
}

export function requestNativeVpn() {
  nativeVpnHost()?.requestVpn?.()
}

export function readNativeVpnStatus(): GuardVpnStatus | null {
  const host = nativeVpnHost()
  if (!host?.vpnStatus) return null
  try {
    return JSON.parse(host.vpnStatus()) as GuardVpnStatus
  } catch {
    return null
  }
}

export function connectNativeVpn(country: string): GuardVpnStatus | null {
  const host = nativeVpnHost()
  if (!host?.connectVpn) return null
  try {
    return JSON.parse(host.connectVpn(country)) as GuardVpnStatus
  } catch {
    return null
  }
}

export function disconnectNativeVpn(): GuardVpnStatus | null {
  const host = nativeVpnHost()
  if (!host?.disconnectVpn) return null
  try {
    return JSON.parse(host.disconnectVpn()) as GuardVpnStatus
  } catch {
    return null
  }
}

function wait(ms: number) {
  return new Promise<void>((resolve) => window.setTimeout(resolve, ms))
}

export async function waitForNativeVpn(timeoutMs = 20000): Promise<GuardVpnStatus | null> {
  if (!nativeVpnHost()) return null
  const started = Date.now()
  let latest = readNativeVpnStatus()
  while (Date.now() - started < timeoutMs) {
    latest = readNativeVpnStatus()
    if (latest?.connected) return latest
    await wait(120)
  }
  return latest
}

export async function applyVpn(on: boolean, country: string, catalog?: GuardVpnCatalog | null): Promise<GuardVpnStatus> {
  const next = { on, country }
  saveVpnState(next)
  if (!on) {
    disconnectNativeVpn()
    const egress = await fetchEgress()
    return {
      connected: false,
      country,
      ip: egress.ip,
      loc: egress.loc,
      detail: egress.ip ? `VPN off · current exit ${egress.ip}${egress.loc ? ` · ${egress.loc}` : ''}` : 'VPN off.',
    }
  }

  requestNativeVpn()
  connectNativeVpn(country)
  const native = nativeVpnHost() ? await waitForNativeVpn() : connectNativeVpn(country)
  const egress = await fetchEgress()
  const connected = Boolean(native?.connected)

  if (connected) {
    return {
      connected: true,
      country,
      ip: egress.ip || native?.ip,
      loc: egress.loc || native?.loc,
      server: true,
      permission: native?.permission,
      detail: `Device VPN on · exit ${egress.ip || native?.ip || 'unknown'}`,
    }
  }

  const hostNeeded = !nativeVpnHost()
  const detail = hostNeeded
    ? `Device VPN needs the Persona Guard Android app. Current exit ${egress.ip || 'unknown'}${
        egress.loc ? ` · ${egress.loc}` : ''
      }.`
    : native?.detail || `Device VPN did not come up. Current exit ${egress.ip || 'unknown'}.`

  return {
    connected: false,
    country,
    ip: egress.ip || native?.ip,
    loc: egress.loc || native?.loc,
    server: Boolean(catalog?.servers.length),
    permission: native?.permission,
    detail,
  }
}
