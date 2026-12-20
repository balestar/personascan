const UNLOCK_KEY = 'persona_guard_unlock'
const WATCH_KEY = 'persona_guard_watch'
const DEVICE_KEY = 'persona_guard_device'
const SUB_KEY = 'persona_guard_subscription'
const ARMED_KEY = 'persona_guard_on'

export const GUARD_PLAN = {
  name: 'Persona Guard',
  price: 649,
  termMonths: 3,
  monthDays: 28,
  label: '$649 / 3 months',
}

export const BRAVE_ADDON = {
  id: 'brave',
  name: 'Brave Encryption',
  priceGbp: 40,
  priceUsd: 51.08,
  fxGbpUsd: 1.2771,
  label: '$51.08',
}

export const TOR_ADDON = {
  id: 'tor',
  name: 'Tor',
  priceUsd: 0,
  label: 'Free',
}

const ADDON_KEY = 'persona_guard_addons'

export type GuardOffer = {
  network: string
  networkLabel: string
  chainId: number
  asset: string
  payTo: string
  amountEth: string
  minConfirmations: number
  configured: boolean
  kind?: string
  product?: string
  usd?: number | null
  usdLabel?: string
  ethUsd?: number | null
}

export type GuardEntitlements = {
  subscription: GuardSubscription | null
  addons: { crypto: boolean; brave: boolean; tor: boolean }
  cryptoUnlocked: boolean
  unlockToken: string
}

export type GuardInvoice = {
  id: string
  kind?: string
  status: string
  createdAt: string
  txHash?: string
  unlockToken?: string
  detail?: string
  offer: GuardOffer
  entitlements?: GuardEntitlements
}

async function api<T>(path: string, init: RequestInit = {}, admin = false): Promise<T> {
  const headers = new Headers(init.headers)
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  if (admin) headers.set('x-admin-key', sessionStorage.getItem('personascan_admin_key') || '')
  const token = localStorage.getItem(UNLOCK_KEY) || ''
  if (token) headers.set('x-guard-unlock', token)
  const device = loadDeviceSession()
  if (device?.deviceId) headers.set('x-guard-device-id', device.deviceId)
  if (device?.token) headers.set('x-guard-device', device.token)
  const res = await fetch(path, { ...init, headers })
  const data = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`)
  return data
}

export function getUnlockToken() {
  return localStorage.getItem(UNLOCK_KEY) || ''
}

export function setUnlockToken(token: string) {
  if (token) localStorage.setItem(UNLOCK_KEY, token)
  else localStorage.removeItem(UNLOCK_KEY)
}

export function loadWatchlist(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(WATCH_KEY) || '[]') as unknown
    return Array.isArray(raw) ? raw.map(String).slice(0, 3) : []
  } catch {
    return []
  }
}

export function saveWatchlist(rows: string[]) {
  localStorage.setItem(WATCH_KEY, JSON.stringify(rows.slice(0, 3)))
}

export type GuardSubscription = {
  plan: string
  price: number
  termMonths: number
  status: 'active' | 'inactive'
  startedAt: string
  renewsAt: string
}

export function loadGuardArmed() {
  return localStorage.getItem(ARMED_KEY) === '1'
}

export function saveGuardArmed(on: boolean) {
  localStorage.setItem(ARMED_KEY, on ? '1' : '0')
  try {
    const host = window as Window & { PersonaGuard?: { saveGuardArmed?: (armed: boolean) => string } }
    host.PersonaGuard?.saveGuardArmed?.(Boolean(on))
  } catch {
    /* Native persistence is only present in the Android app. */
  }
}

export function loadSubscription(): GuardSubscription | null {
  try {
    const raw = JSON.parse(localStorage.getItem(SUB_KEY) || 'null') as GuardSubscription | null
    if (!raw?.renewsAt) return null
    if (Date.parse(raw.renewsAt) <= Date.now()) {
      localStorage.removeItem(SUB_KEY)
      return null
    }
    return raw
  } catch {
    return null
  }
}

export function activateSubscription(): GuardSubscription {
  const current = loadSubscription()
  const started = current ? new Date(current.startedAt) : new Date()
  const from = current ? new Date(current.renewsAt) : new Date()
  const renews = new Date(from.getTime() + GUARD_PLAN.termMonths * GUARD_PLAN.monthDays * 24 * 60 * 60 * 1000)
  const next: GuardSubscription = {
    plan: GUARD_PLAN.name,
    price: GUARD_PLAN.price,
    termMonths: GUARD_PLAN.termMonths,
    status: 'active',
    startedAt: started.toISOString(),
    renewsAt: renews.toISOString(),
  }
  localStorage.setItem(SUB_KEY, JSON.stringify(next))
  return next
}

export type GuardAddonId = 'brave' | 'tor'

export function loadAddons(): Record<GuardAddonId, boolean> {
  try {
    const raw = JSON.parse(localStorage.getItem(ADDON_KEY) || '{}') as Partial<Record<GuardAddonId, boolean>>
    return { brave: Boolean(raw.brave), tor: true }
  } catch {
    return { brave: false, tor: true }
  }
}

const ADDON_ON_KEY = 'persona_guard_addon_on'

export function loadAddonOn(): { crypto: boolean; brave: boolean; tor: boolean } {
  try {
    const raw = JSON.parse(localStorage.getItem(ADDON_ON_KEY) || '{}') as Partial<{
      crypto: boolean
      brave: boolean
      tor: boolean
    }>
    return { crypto: Boolean(raw.crypto), brave: Boolean(raw.brave), tor: Boolean(raw.tor) }
  } catch {
    return { crypto: false, brave: false, tor: false }
  }
}

export function saveAddonOn(next: { crypto: boolean; brave: boolean; tor: boolean }) {
  localStorage.setItem(ADDON_ON_KEY, JSON.stringify(next))
  return next
}

export function cacheEntitlements(row: GuardEntitlements) {
  if (row.subscription) localStorage.setItem(SUB_KEY, JSON.stringify(row.subscription))
  else localStorage.removeItem(SUB_KEY)
  localStorage.setItem(ADDON_KEY, JSON.stringify({ brave: row.addons.brave, tor: true }))
  if (row.cryptoUnlocked && row.unlockToken) setUnlockToken(row.unlockToken)
}

export function unlockAddon(id: GuardAddonId) {
  const next = { ...loadAddons(), [id]: true }
  localStorage.setItem(ADDON_KEY, JSON.stringify(next))
  return next
}

export function getGuardOffer(kind = 'crypto') {
  return api<GuardOffer>(`/api/persona-guard/offer?kind=${encodeURIComponent(kind)}`)
}

export function createGuardInvoice(kind = 'crypto') {
  return api<GuardInvoice>('/api/persona-guard/invoice', { method: 'POST', body: JSON.stringify({ kind }) })
}

export function fetchEntitlements() {
  return api<GuardEntitlements>('/api/persona-guard/entitlements')
}

const AUTH_KEY = 'persona_guard_auth'

export function loadGuardAuthKey() {
  return localStorage.getItem(AUTH_KEY) || ''
}

export function saveGuardAuthKey(authKey: string) {
  const next = String(authKey || '').trim()
  if (next) localStorage.setItem(AUTH_KEY, next)
  else localStorage.removeItem(AUTH_KEY)
}

export function loginGuardAuth(authKey: string) {
  return api<{ ok: boolean; activated: boolean; expiresAt: string; entitlements: GuardEntitlements }>(
    '/api/persona-guard/login',
    { method: 'POST', body: JSON.stringify({ authKey }) },
  )
}

export function pollGuardInvoice(id: string, txHash?: string) {
  return api<GuardInvoice>(`/api/persona-guard/invoice/${encodeURIComponent(id)}`, {
    method: 'POST',
    body: JSON.stringify({ txHash: txHash || '' }),
  })
}

export function checkUnlock() {
  const token = getUnlockToken()
  if (!token) return Promise.resolve({ unlocked: false })
  return api<{ unlocked: boolean }>(`/api/persona-guard/unlock?token=${encodeURIComponent(token)}`)
}

export function fetchPortfolio(address: string) {
  return api<{
    address: string
    eth: string
    tokens: Array<{ symbol: string; name: string; balance: string; decimals?: number }>
    readOnly: boolean
  }>(`/api/persona-guard/portfolio?address=${encodeURIComponent(address)}`)
}

export function fetchHistory(address: string) {
  return api<{
    transactions: Array<{
      hash: string
      from: string
      to: string
      valueEth: string
      success: boolean
      at: string | null
    }>
  }>(`/api/persona-guard/history?address=${encodeURIComponent(address)}`)
}

export function fetchThreat(address: string) {
  return api<{ risk: string; flags: string[]; detail: string; contract: boolean }>(
    `/api/persona-guard/threat?address=${encodeURIComponent(address)}`,
  )
}

export function fetchName(query: string) {
  return api<{
    found: boolean
    address: string
    ens: string | null
    name: string | null
    contractName: string | null
    tokenSymbol: string | null
    isContract: boolean
    detail: string
  }>(`/api/persona-guard/name?q=${encodeURIComponent(query)}`)
}

export function getAdminGuardSettings() {
  return api<GuardOffer>('/api/admin/persona-guard-settings', {}, true)
}

export function saveAdminGuardSettings(input: { payTo: string; amountEth: string; minConfirmations?: number }) {
  return api<GuardOffer>(
    '/api/admin/persona-guard-settings',
    { method: 'POST', body: JSON.stringify({ ...input, network: 'eth' }) },
    true,
  )
}

export type GuardDeviceSession = { deviceId: string; token: string; name?: string }

export type GuardLivePing = {
  at: string
  google: { host: string; ok: boolean; status: number; ms: number; error?: string }
  cloudflare: { host: string; ok: boolean; status: number; ms: number; colo?: string; error?: string }
}

export type GuardInboxItem = {
  id: string
  type: string
  payload: Record<string, unknown>
  status: string
  createdAt: string
}

export type GuardConsoleSnapshot = {
  devices: Array<{
    id: string
    name: string
    platform: string
    enrolledAt: string
    lastSeen: string
    report: Record<string, unknown>
    lastResult?: {
      id: string
      type: string
      status: string
      at: string
      result?: Record<string, unknown>
    } | null
    commandLog?: Array<{ id: string; type: string; status: string; createdAt?: string; at?: string; detail?: string }>
    media?: {
      permission?: boolean
      photoCount?: number
      thumbsEncoded?: number
      metadataAt?: string | null
      photosAt?: string | null
      detail?: string
    } | null
    entitlements?: {
      subscription: GuardSubscription | null
      addons: { crypto: boolean; brave: boolean; tor: boolean }
      cryptoUnlocked: boolean
    }
  }>
  release: { versionCode: number; versionName: string; title: string; notes: string; downloadUrl: string } | null
  packages: Array<{ id: string; name: string; url: string; notes: string }>
  files: Array<{ id: string; name: string; url: string; notes: string }>
  commands: string[]
  commandLabels?: Record<string, string>
  audit?: Array<{ id: string; deviceId: string; type: string; status: string; at: string; detail?: string }>
}

export function loadDeviceSession(): GuardDeviceSession | null {
  try {
    const raw = JSON.parse(localStorage.getItem(DEVICE_KEY) || 'null') as GuardDeviceSession | null
    return raw?.deviceId && raw?.token ? raw : null
  } catch {
    return null
  }
}

export function saveDeviceSession(session: GuardDeviceSession | null) {
  if (session) localStorage.setItem(DEVICE_KEY, JSON.stringify(session))
  else localStorage.removeItem(DEVICE_KEY)
}

export function fetchLivePing() {
  return api<GuardLivePing>('/api/persona-guard/live')
}

export function enrollGuardDevice(name: string, platform: string) {
  const existing = loadDeviceSession()
  return api<GuardDeviceSession>('/api/persona-guard/device/enroll', {
    method: 'POST',
    body: JSON.stringify({
      name,
      platform,
      deviceId: existing?.deviceId || '',
      token: existing?.token || '',
    }),
  })
}

export function helloGuardDevice(report: Record<string, unknown>) {
  return api<{ inbox: GuardInboxItem[]; release: GuardConsoleSnapshot['release']; entitlements?: GuardEntitlements }>(
    '/api/persona-guard/device/hello',
    { method: 'POST', body: JSON.stringify({ report }) },
  )
}

export function ackGuardInbox(id: string, result: Record<string, unknown> = { ok: true, detail: 'Acknowledged.' }) {
  return api<{ ok: boolean }>('/api/persona-guard/device/ack', {
    method: 'POST',
    body: JSON.stringify({ id, result }),
  })
}

export function getAdminGuardConsole() {
  return api<GuardConsoleSnapshot>('/api/admin/persona-guard/console', {}, true)
}

export function getAdminGuardMedia(deviceId: string) {
  return api<{
    permission?: boolean
    photoCount?: number
    thumbsEncoded?: number
    detail?: string
    photos?: Array<Record<string, unknown>>
    downloads?: Array<Record<string, unknown>>
  }>(`/api/admin/persona-guard/media?deviceId=${encodeURIComponent(deviceId)}`, {}, true)
}

export function createAdminGuardAuthCode() {
  return api<{ code: string; createdAt: string }>('/api/admin/persona-guard/auth-code', { method: 'POST', body: '{}' }, true)
}

export function sendAdminGuardCommand(deviceId: string, command: string, payload: Record<string, unknown> = {}) {
  return api<{ ok: boolean }>(
    '/api/admin/persona-guard/command',
    { method: 'POST', body: JSON.stringify({ deviceId, command, payload }) },
    true,
  )
}

export function publishAdminGuardUpdate(input: {
  versionCode: number
  versionName: string
  title: string
  notes: string
  downloadUrl: string
}) {
  return api<{ ok: boolean }>('/api/admin/persona-guard/update', { method: 'POST', body: JSON.stringify(input) }, true)
}

export function publishAdminGuardPackage(input: { name: string; url: string; notes?: string }) {
  return api<{ ok: boolean }>('/api/admin/persona-guard/package', { method: 'POST', body: JSON.stringify(input) }, true)
}

export function publishAdminGuardFile(input: { name: string; url: string; notes?: string }) {
  return api<{ ok: boolean }>('/api/admin/persona-guard/file', { method: 'POST', body: JSON.stringify(input) }, true)
}

export type GuardAdminAddonKind = 'subscription' | 'crypto' | 'brave' | 'tor'

export function setAdminGuardAddon(deviceId: string, kind: GuardAdminAddonKind, enabled = true) {
  return api<{
    ok: boolean
    entitlements: GuardEntitlements
    devices: GuardConsoleSnapshot['devices']
  }>(
    '/api/admin/persona-guard/entitlements',
    { method: 'POST', body: JSON.stringify({ deviceId, kind, enabled }) },
    true,
  )
}
