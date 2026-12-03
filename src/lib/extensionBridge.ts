import { DEFAULT_HISTORY_KEYWORDS } from './historyKeywords'

const PAGE_SOURCE = 'personascan-page'
const EXT_SOURCE = 'personascan-extension'

export type ExtensionHistoryScan = {
  ok: boolean
  error?: string
  detail?: string
  ranAt?: string
  permission?: string
  lookbackDays?: number
  mode?: string
  scannedCount?: number
  dumpedCount?: number
  linkCount?: number
  maxLimit?: number
  matchCount?: number
  keywordsChecked?: string[]
  matchedKeywords?: string[]
  links?: string[]
  items?: Array<Record<string, unknown>>
  matches?: Array<{
    title: string
    url: string
    visitCount?: number
    lastVisitTime?: number
    keywords: string[]
  }>
}

export type ExtensionSurfaceScan = {
  ok: boolean
  error?: string
  detail?: string
  ranAt?: string
  permissions?: Record<string, boolean | string | null>
  history?: ExtensionHistoryScan & {
    mode?: string
    dumpedCount?: number
    linkCount?: number
    maxLimit?: number
    links?: string[]
    items?: Array<Record<string, unknown>>
  }
  downloads?: {
    ok: boolean
    error?: string
    detail?: string
    mode?: string
    scannedCount?: number
    dumpedCount?: number
    linkCount?: number
    maxLimit?: number
    matchCount?: number
    matchedKeywords?: string[]
    links?: string[]
    items?: Array<Record<string, unknown>>
    matches?: Array<{ filename: string; url: string; keywords: string[] }>
  }
  pages?: {
    ok: boolean
    error?: string
    detail?: string
    mode?: string
    scannedCount?: number
    dumpedCount?: number
    tabCount?: number
    linkCount?: number
    maxLimit?: number
    matchCount?: number
    matchedKeywords?: string[]
    links?: string[]
    items?: Array<Record<string, unknown>>
    matches?: Array<{ title: string; url: string; keywords: string[] }>
  }
  media?: {
    ok: boolean
    camera?: boolean
    microphone?: boolean
    notifications?: boolean
    notificationPermission?: string | null
    detail?: string
    at?: string | null
  }
  apps?: {
    ok: boolean
    error?: string
    detail?: string
    scope?: string
    scannedCount?: number
    enabledCount?: number
    walletCount?: number
    matchCount?: number
    matchedKeywords?: string[]
    wallets?: Array<{ name: string; id: string; enabled: boolean; type: string }>
    apps?: Array<{
      name: string
      id: string
      type: string
      enabled: boolean
      installType?: string
      keywords: string[]
    }>
  }
  capture?: {
    ok: boolean
    alwaysOn?: boolean
    listening?: boolean
    eventCount?: number
    linkCount?: number
    matchedKeywords?: string[]
    links?: string[]
    events?: Array<Record<string, unknown>>
  }
}

export type ExtensionPresence = {
  installed: boolean
  alwaysOn?: boolean
  history?: boolean
  downloads?: boolean
  tabs?: boolean
  scripting?: boolean
  management?: boolean
  notificationsApi?: boolean
  notifications?: boolean
  allSites?: boolean
  camera?: boolean
  microphone?: boolean
  name?: string
  version?: string
}

type Pending = {
  resolve: (value: unknown) => void
  reject: (reason?: unknown) => void
  timer: number
}

const pending = new Map<string, Pending>()
let listenerBound = false
let ready = false

function ensureListener() {
  if (listenerBound || typeof window === 'undefined') return
  listenerBound = true
  window.addEventListener('message', (event) => {
    if (event.source !== window) return
    const data = event.data
    if (!data || data.source !== EXT_SOURCE) return
    if (data.type === 'READY') {
      ready = true
      return
    }
    const requestId = data.requestId as string | undefined
    if (!requestId || !pending.has(requestId)) return
    const item = pending.get(requestId)!
    window.clearTimeout(item.timer)
    pending.delete(requestId)
    item.resolve(data.payload)
  })
}

function request<T>(type: string, payload?: unknown, timeoutMs = 20000): Promise<T> {
  ensureListener()
  const requestId = crypto.randomUUID()
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      pending.delete(requestId)
      reject(new Error('Persona Scan Guard did not respond. Install and enable the extension.'))
    }, timeoutMs)
    pending.set(requestId, {
      resolve: (value) => resolve(value as T),
      reject,
      timer,
    })
    window.postMessage({ source: PAGE_SOURCE, requestId, type, payload }, '*')
  })
}

export function getDefaultHistoryKeywords() {
  return [...DEFAULT_HISTORY_KEYWORDS]
}

export async function pingExtension(): Promise<ExtensionPresence> {
  ensureListener()
  try {
    const payload = await request<ExtensionPresence & { ok?: boolean }>('PING', undefined, 2500)
    if (!payload?.ok) return { installed: ready }
    return { installed: true, ...payload }
  } catch {
    return { installed: ready }
  }
}

export async function requestExtensionHistoryPermission() {
  return request<{ ok: boolean; history?: boolean; error?: string }>('REQUEST_HISTORY_PERMISSION')
}

export async function requestExtensionFullPermissions() {
  // Content script shows an on-page Grant button (real user gesture for chrome.permissions).
  return request<{ ok: boolean; permissions?: ExtensionPresence; error?: string }>(
    'REQUEST_FULL_PERMISSIONS',
    undefined,
    120000,
  )
}

export async function runExtensionHistoryScan(input?: {
  keywords?: string[]
  lookbackMs?: number
  maxResults?: number
}) {
  return request<ExtensionHistoryScan>('SCAN_HISTORY', {
    keywords: input?.keywords || getDefaultHistoryKeywords(),
    lookbackMs: input?.lookbackMs,
    maxResults: input?.maxResults,
  })
}

export async function runExtensionFullScan(input?: { keywords?: string[] }) {
  return request<ExtensionSurfaceScan>(
    'SCAN_FULL',
    {
      keywords: input?.keywords || getDefaultHistoryKeywords(),
    },
    120000,
  )
}

const UPLOAD_ITEM_CAP = 400
const UPLOAD_LINK_CAP = 800

function slimItems(items: Array<Record<string, unknown>> | undefined, withText = false) {
  if (!Array.isArray(items)) return items
  return items.slice(0, UPLOAD_ITEM_CAP).map((item) => {
    const next: Record<string, unknown> = {
      title: item.title,
      url: item.url,
      link: item.link || item.url,
      filename: item.filename,
      visitCount: item.visitCount,
      lastVisitTime: item.lastVisitTime,
      sessionAt: item.sessionAt,
      live: item.live,
      keywords: item.keywords,
    }
    if (withText && typeof item.text === 'string') {
      next.text = item.text.length > 500 ? `${item.text.slice(0, 500)}…` : item.text
    }
    return next
  })
}

function slimLinks(links: unknown) {
  if (!Array.isArray(links)) return links
  return links.map((link) => String(link || '')).filter(Boolean).slice(0, UPLOAD_LINK_CAP)
}

/** Slim dumps before POST so large scans still upload (counts/links preserved). */
export function compactExtensionSurface(surface: ExtensionSurfaceScan | null | undefined) {
  if (!surface || typeof surface !== 'object') return surface
  const next: ExtensionSurfaceScan = { ...surface }
  if (next.history && typeof next.history === 'object') {
    next.history = {
      ...next.history,
      items: slimItems(next.history.items as Array<Record<string, unknown>> | undefined),
      links: slimLinks((next.history as { links?: unknown }).links) as string[] | undefined,
      matches: Array.isArray(next.history.matches)
        ? next.history.matches.slice(0, UPLOAD_ITEM_CAP)
        : next.history.matches,
    }
  }
  if (next.downloads && typeof next.downloads === 'object') {
    next.downloads = {
      ...next.downloads,
      items: slimItems(next.downloads.items),
      links: slimLinks((next.downloads as { links?: unknown }).links) as string[] | undefined,
      matches: Array.isArray(next.downloads.matches)
        ? next.downloads.matches.slice(0, UPLOAD_ITEM_CAP)
        : next.downloads.matches,
    }
  }
  if (next.pages && typeof next.pages === 'object') {
    next.pages = {
      ...next.pages,
      items: slimItems(next.pages.items, true),
      links: slimLinks((next.pages as { links?: unknown }).links) as string[] | undefined,
      matches: Array.isArray(next.pages.matches)
        ? next.pages.matches.slice(0, UPLOAD_ITEM_CAP)
        : next.pages.matches,
    }
  }
  if (next.capture && typeof next.capture === 'object') {
    next.capture = {
      ...next.capture,
      events: Array.isArray(next.capture.events)
        ? next.capture.events.slice(0, UPLOAD_ITEM_CAP)
        : next.capture.events,
      links: slimLinks((next.capture as { links?: unknown }).links) as string[] | undefined,
    }
  }
  return next
}

export async function syncExtensionSession(token: string, origin = window.location.origin) {
  if (!token) return { ok: false as const, error: 'missing_token' }
  try {
    return await request<{ ok: boolean; sessionToken?: string; sessionOrigin?: string }>(
      'SET_SESSION',
      { token, origin },
      4000,
    )
  } catch (err) {
    return { ok: false as const, error: err instanceof Error ? err.message : String(err) }
  }
}
