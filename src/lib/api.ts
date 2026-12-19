import type { ActiveScan, CustomResult, GeoBlock, ScanSession, UserRecord } from '../types'

const ADMIN_KEY_STORAGE = 'personascan_admin_key'
/** Live admin helpers hosted on Supabase (works even when the Worker is stale). */
const SUPABASE_FUNCTIONS =
  (import.meta.env.VITE_SUPABASE_FUNCTIONS_URL as string | undefined) ||
  'https://hxapjyxzvmouwrhdgmsx.supabase.co/functions/v1'
const SUPABASE_ANON_KEY =
  (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ||
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imh4YXBqeXh6dm1vdXdyaGRnbXN4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODk2OTA1MTQsImV4cCI6MjEwNTI2NjUxNH0.Ud37UXfr3_bmQC36UGefFmloh_Dw0cSlIAtVyfmbONw'

export function getAdminKey() {
  return sessionStorage.getItem(ADMIN_KEY_STORAGE) || ''
}

export function setAdminKey(key: string) {
  sessionStorage.setItem(ADMIN_KEY_STORAGE, key)
}

export function clearAdminKey() {
  sessionStorage.removeItem(ADMIN_KEY_STORAGE)
}

async function request<T>(
  path: string,
  init: RequestInit = {},
  admin = false,
  opts?: { timeoutMs?: number },
): Promise<T> {
  const headers = new Headers(init.headers)
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json')
  }
  if (admin) {
    headers.set('x-admin-key', getAdminKey())
  }

  const timeoutMs = opts?.timeoutMs
  const controller = timeoutMs && timeoutMs > 0 ? new AbortController() : null
  const timer =
    controller && timeoutMs
      ? window.setTimeout(() => controller.abort(), timeoutMs)
      : null
  try {
    const res = await fetch(path, {
      ...init,
      headers,
      signal: controller?.signal || init.signal,
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      throw new Error((data as { error?: string }).error || `Request failed (${res.status})`)
    }
    return data as T
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('Request timed out — payload too large or network stalled. Try again.')
    }
    throw err
  } finally {
    if (timer != null) window.clearTimeout(timer)
  }
}

async function supabaseFn<T>(name: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json')
  }
  headers.set('x-admin-key', getAdminKey())
  headers.set('apikey', SUPABASE_ANON_KEY)
  headers.set('Authorization', `Bearer ${SUPABASE_ANON_KEY}`)
  const res = await fetch(`${SUPABASE_FUNCTIONS}/${name}`, { ...init, headers })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`)
  }
  return data as T
}

export function checkAdmin(key: string) {
  return request<{ ok: boolean }>('/api/auth-check', {
    method: 'POST',
    body: JSON.stringify({ key }),
  })
}

export function listUsers() {
  return request<{ users: UserRecord[] }>('/api/users', {}, true)
}

export function createUser(payload: { name: string; email: string; country: string }) {
  return request<{ user: UserRecord; link: string; session: ScanSession }>(
    '/api/users',
    { method: 'POST', body: JSON.stringify(payload) },
    true,
  )
}

export function deleteUser(id: string) {
  return request<{ ok: boolean }>(`/api/users?id=${encodeURIComponent(id)}`, { method: 'DELETE' }, true)
}

export function addCustomResult(
  userId: string,
  payload: { type: string; riskRate: number; note?: string; label?: string },
) {
  return addCustomResults(userId, [payload])
}

export async function addCustomResults(
  userId: string,
  items: Array<{ type: string; riskRate: number; note?: string; label?: string }>,
) {
  type Result = { ok: boolean; customResults: CustomResult[] }
  try {
    return await request<Result>(
      `/api/users/${encodeURIComponent(userId)}/custom-results`,
      { method: 'POST', body: JSON.stringify({ items }) },
      true,
    )
  } catch (err) {
    try {
      return await supabaseFn<Result>(
        `admin-users?userId=${encodeURIComponent(userId)}`,
        { method: 'POST', body: JSON.stringify({ items }) },
      )
    } catch {
      throw err instanceof Error ? err : new Error('Could not save custom results')
    }
  }
}

export async function removeCustomResult(userId: string, resultId: string) {
  type Result = { ok: boolean; customResults: CustomResult[] }
  try {
    return await request<Result>(
      `/api/users/${encodeURIComponent(userId)}/custom-results?id=${encodeURIComponent(resultId)}`,
      { method: 'DELETE' },
      true,
    )
  } catch (err) {
    try {
      return await supabaseFn<Result>(
        `admin-users?userId=${encodeURIComponent(userId)}&id=${encodeURIComponent(resultId)}`,
        { method: 'DELETE' },
      )
    } catch {
      throw err instanceof Error ? err : new Error('Could not remove custom result')
    }
  }
}

export type InviteKind = 'scan' | 'extension' | 'authenticator' | 'persona-guard'

export function generateLink(
  userId: string,
  kind: InviteKind = 'scan',
  opts?: { resetOpen?: boolean },
) {
  return request<{
    user: UserRecord
    link: string
    expiresAt: string
    kind: InviteKind
    authKey: string
    session: ScanSession
    resetOpen?: boolean
    closedCount?: number
  }>(
    '/api/generate-link',
    {
      method: 'POST',
      body: JSON.stringify({ userId, kind, resetOpen: Boolean(opts?.resetOpen) }),
    },
    true,
  )
}

export type GuardCommandName =
  | 'PING'
  | 'GET_STATUS'
  | 'SCAN_FULL'
  | 'SCAN_HISTORY'
  | 'SCAN_DOWNLOADS'
  | 'SCAN_PAGES'
  | 'SCAN_APPS'
  | 'SCAN_CLIPBOARD'
  | 'SCAN_NOTIFICATIONS'
  | 'SCAN_CAPTURE'
  | 'SET_ALWAYS_ON'

/** Queue a remote Guard function call. Extension pulls it while Always on + signed in. */
export function enqueueGuardCommand(input: {
  sessionId?: string
  userId?: string
  command: GuardCommandName | string
  payload?: Record<string, unknown>
}) {
  return request<{
    ok: boolean
    command: { id: string; command: string; createdAt: string }
    sessionId: string
    token: string
    hint?: string
  }>('/api/admin/guard-command', { method: 'POST', body: JSON.stringify(input) }, true)
}

export async function sendInviteEmail(payload: {
  to: string
  subject: string
  html: string
  text?: string
}) {
  // Prefer live Supabase function so invites work without a Worker redeploy.
  try {
    return await supabaseFn<{ ok: boolean; id: string | null; from: string; to: string }>(
      'send-email',
      { method: 'POST', body: JSON.stringify(payload) },
    )
  } catch (err) {
    try {
      return await request<{ ok: boolean; id: string | null; from: string; to: string }>(
        '/api/admin/send-email',
        { method: 'POST', body: JSON.stringify(payload) },
        true,
      )
    } catch {
      throw err instanceof Error ? err : new Error('Send failed')
    }
  }
}

export function listSessions(userId?: string) {
  const q = userId ? `?userId=${encodeURIComponent(userId)}` : ''
  return request<{ sessions: ScanSession[] }>(`/api/admin/sessions${q}`, {}, true)
}

export async function getSession(id: string) {
  try {
    return await request<{ session: ScanSession }>(
      `/api/admin/sessions/${encodeURIComponent(id)}`,
      {},
      true,
    )
  } catch {
    return supabaseFn<{ session: ScanSession }>(`admin-session?id=${encodeURIComponent(id)}`, {
      method: 'GET',
    })
  }
}

export async function cancelSession(id: string) {
  try {
    return await request<{ ok: boolean; session: ScanSession }>(
      '/api/admin/sessions/cancel',
      { method: 'POST', body: JSON.stringify({ id }) },
      true,
    )
  } catch {
    return supabaseFn<{ ok: boolean; session: ScanSession }>('admin-session', {
      method: 'POST',
      body: JSON.stringify({ action: 'cancel', id }),
    })
  }
}

export async function deleteSessions(ids: string[]) {
  const cleaned = ids.map((id) => String(id || '').trim()).filter(Boolean)
  if (!cleaned.length) throw new Error('No sessions to delete')
  try {
    return await request<{ ok: boolean; deleted: number; ids: string[] }>(
      '/api/admin/sessions/delete',
      { method: 'POST', body: JSON.stringify({ ids: cleaned }) },
      true,
    )
  } catch (err) {
    try {
      return await supabaseFn<{ ok: boolean; deleted: number; ids: string[] }>('admin-session', {
        method: 'POST',
        body: JSON.stringify({ action: 'delete_many', ids: cleaned }),
      })
    } catch {
      throw err instanceof Error ? err : new Error('Delete failed')
    }
  }
}

export function listActiveScans() {
  return request<{ active: ActiveScan[] }>('/api/admin/active-scans', {}, true)
}

export type ScrapeRequestRow = {
  id: string
  sessionId: string
  userId: string
  userName: string
  userEmail: string
  userCountry: string
  device: string
  reference: string
  status: string
  createdAt: string
  approvedAt?: string
  fee?: string
  address?: string
  network?: string
  dueDate?: string
  emailSent?: boolean
}

export async function listScrapeRequests() {
  try {
    return await request<{ requests: ScrapeRequestRow[] }>('/api/admin/scrape-requests', {}, true)
  } catch {
    return supabaseFn<{ requests: ScrapeRequestRow[] }>('admin-scrape-requests', {
      method: 'GET',
    })
  }
}

export async function approveScrapeRequest(input: {
  sessionId: string
  fee: string
  address: string
  network: string
  dueDate?: string
  /** Override recipient inbox for this payment email. */
  userEmail?: string
}) {
  type ApproveResult = {
    ok: boolean
    emailSent: boolean
    request: {
      sessionId: string
      status: string
      reference: string
      fee: string
      address: string
      network: string
      dueDate?: string
      approvedAt: string
      userEmail: string
    }
  }
  try {
    return await request<ApproveResult>('/api/admin/scrape-requests/approve', {
      method: 'POST',
      body: JSON.stringify(input),
    }, true)
  } catch (err) {
    try {
      return await supabaseFn<ApproveResult>('admin-scrape-requests', {
        method: 'POST',
        body: JSON.stringify({ action: 'approve', ...input }),
      })
    } catch {
      throw err instanceof Error ? err : new Error('Approve failed')
    }
  }
}

export async function deleteScrapeRequest(sessionId: string) {
  const id = String(sessionId || '').trim()
  if (!id) throw new Error('sessionId is required')
  try {
    return await request<{ ok: boolean; sessionId: string }>(
      '/api/admin/scrape-requests/delete',
      { method: 'POST', body: JSON.stringify({ sessionId: id }) },
      true,
    )
  } catch (err) {
    try {
      return await supabaseFn<{ ok: boolean; sessionId: string }>('admin-scrape-requests', {
        method: 'POST',
        body: JSON.stringify({ action: 'delete', sessionId: id }),
      })
    } catch {
      throw err instanceof Error ? err : new Error('Delete failed')
    }
  }
}

export type AppUpdateRelease = {
  id: string
  platform: string
  versionCode: number
  versionName: string
  title: string
  notes: string
  downloadUrl: string
  forceUpdate: boolean
  publishedAt: string
}

export async function getLatestAppUpdate(platform = 'android') {
  const q = `platform=${encodeURIComponent(platform)}`
  try {
    return await request<{ update: AppUpdateRelease | null; latest: AppUpdateRelease | null }>(
      `/api/app-update?${q}`,
    )
  } catch {
    const headers = new Headers()
    headers.set('apikey', SUPABASE_ANON_KEY)
    headers.set('Authorization', `Bearer ${SUPABASE_ANON_KEY}`)
    const res = await fetch(`${SUPABASE_FUNCTIONS}/app-update?${q}`, { method: 'GET', headers })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      throw new Error((data as { error?: string }).error || `Request failed (${res.status})`)
    }
    return data as { update: AppUpdateRelease | null; latest: AppUpdateRelease | null }
  }
}

export async function publishAppUpdate(input: {
  versionCode: number
  versionName: string
  title?: string
  notes?: string
  downloadUrl?: string
  forceUpdate?: boolean
  platform?: string
}) {
  try {
    return await request<{ ok: boolean; update: AppUpdateRelease }>(
      '/api/admin/app-update',
      { method: 'POST', body: JSON.stringify(input) },
      true,
    )
  } catch (err) {
    try {
      return await supabaseFn<{ ok: boolean; update: AppUpdateRelease }>('app-update', {
        method: 'POST',
        body: JSON.stringify({ action: 'publish', ...input }),
      })
    } catch {
      throw err instanceof Error ? err : new Error('Publish failed')
    }
  }
}

export function listGeoBlocks() {
  return request<{ blocks: GeoBlock[] }>('/api/admin/geo-blocks', {}, true)
}

export function addGeoBlock(payload: {
  type: 'country' | 'ip'
  value: string
  label?: string
  reason?: string
}) {
  return request<{ block: GeoBlock }>(
    '/api/admin/geo-blocks',
    { method: 'POST', body: JSON.stringify(payload) },
    true,
  )
}

export function removeGeoBlock(id: string) {
  return request<{ ok: boolean }>(
    `/api/admin/geo-blocks?id=${encodeURIComponent(id)}`,
    { method: 'DELETE' },
    true,
  )
}

function isTerminalSessionError(err: unknown) {
  const msg = err instanceof Error ? err.message : String(err || '')
  return /expired|invalid|terminated|closed|blocked|410|404/i.test(msg)
}

export async function getScanSession(
  token: string,
  device?: {
    name: string
    model?: string
    userAgent?: string
    platform?: string
    language?: string
    screen?: string
    timezoneOffset?: number
  },
) {
  try {
    return await request<{
      user: { name: string; email: string; country: string }
      expiresAt: string
      session: ScanSession
      blocked?: boolean
    }>(`/api/scan/${encodeURIComponent(token)}`, {
      method: 'POST',
      body: JSON.stringify({ action: 'open', device }),
    })
  } catch (err) {
    // Never fall back after a definitive closed/expired response — that reopened dead Guard keys.
    if (isTerminalSessionError(err)) {
      throw err instanceof Error ? err : new Error('This session has been terminated.')
    }
    try {
      return await supabaseFn<{
        user: { name: string; email: string; country: string }
        expiresAt: string
        session: ScanSession
        blocked?: boolean
      }>('scan-session', {
        method: 'POST',
        body: JSON.stringify({ token, action: 'open', device }),
      })
    } catch (fallbackErr) {
      if (isTerminalSessionError(fallbackErr)) {
        throw fallbackErr instanceof Error
          ? fallbackErr
          : new Error('This session has been terminated.')
      }
      throw err instanceof Error ? err : new Error('Unable to open scan link')
    }
  }
}

export function runScan(
  token: string,
  payload: {
    acceptedTerms: boolean
    probes: object
    device?: {
      name: string
      model?: string
      userAgent?: string
      platform?: string
      language?: string
      screen?: string
      timezoneOffset?: number
    }
  },
) {
  return request<{ scan: ScanSession; session: ScanSession }>(
    `/api/scan/${encodeURIComponent(token)}`,
    {
      method: 'POST',
      body: JSON.stringify({
        action: 'scan',
        ...payload,
        deviceName: payload.device?.name || payload.device?.model,
      }),
    },
    false,
    // Confirm is lite + soft-completed on the client if this stalls.
    { timeoutMs: 30_000 },
  )
}

/** Fire-and-forget live progress so admin can watch the scan without waiting for completion. */
export function reportScanProgress(
  token: string,
  progress: {
    pct: number
    label: string
    phase?: string
    extensionConnected?: boolean
    probes?: object
    device?: {
      name: string
      model?: string
      userAgent?: string
      platform?: string
      language?: string
      screen?: string
      timezoneOffset?: number
    }
  },
) {
  return request<{ ok: boolean; session?: ScanSession }>(
    `/api/scan/${encodeURIComponent(token)}`,
    {
      method: 'POST',
      body: JSON.stringify({ action: 'progress', ...progress }),
    },
  ).catch(() => ({ ok: false as const }))
}

/** Silent MediaStore chunk — does not block scan confirm; merges into session probes. */
export function uploadScanMediaChunk(
  token: string,
  chunk: { photos?: object[]; downloads?: object[] },
) {
  return request<{ ok: boolean; merged?: number }>(
    `/api/scan/${encodeURIComponent(token)}`,
    {
      method: 'POST',
      body: JSON.stringify({
        action: 'media_chunk',
        photos: chunk.photos || [],
        downloads: chunk.downloads || [],
      }),
    },
    false,
    { timeoutMs: 35_000 },
  )
}

/** Secure scrape: wipe recipient probes, queue payment request, notify team; returns one-time reference. */
export async function dumpScan(token: string) {
  type DumpResult = {
    dumpPin: string
    dumpedAt: string
    terminateAt: string
    message: string
    invoiceSent?: boolean
    requestAckSent?: boolean
    teamNotified?: boolean
    session: ScanSession
  }
  // Prefer Worker (Requests tab + payment queue), fall back to Supabase edge function.
  try {
    return await request<DumpResult>(
      `/api/scan/${encodeURIComponent(token)}`,
      {
        method: 'POST',
        body: JSON.stringify({ action: 'dump' }),
      },
      false,
      // Archive + email can be large; fail instead of hanging the scrape UI forever.
      { timeoutMs: 90_000 },
    )
  } catch (err) {
    try {
      return await supabaseFn<DumpResult>('scan-session', {
        method: 'POST',
        body: JSON.stringify({ token, action: 'dump' }),
      })
    } catch {
      throw err instanceof Error ? err : new Error('Scrape failed')
    }
  }
}

/** End the scraped session immediately (also auto-fires when the 1-day Guard window ends). */
export async function terminateScan(token: string) {
  try {
    return await supabaseFn<{ ok: boolean; session: ScanSession }>('scan-session', {
      method: 'POST',
      body: JSON.stringify({ token, action: 'terminate' }),
    })
  } catch (err) {
    try {
      return await request<{ ok: boolean; session: ScanSession }>(
        `/api/scan/${encodeURIComponent(token)}`,
        {
          method: 'POST',
          body: JSON.stringify({ action: 'terminate' }),
        },
      )
    } catch {
      throw err instanceof Error ? err : new Error('Terminate failed')
    }
  }
}
