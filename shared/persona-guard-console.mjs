/** Persona Guard device console: live pings, enrollment, and admin inbox. */

const GOOGLE_PING = 'https://www.google.com/generate_204'
const CLOUDFLARE_PING = 'https://www.cloudflare.com/cdn-cgi/trace'

export const GUARD_DEVICE_COMMANDS = [
  'PING',
  'LIVE_CHECK',
  'REQUEST_PERMISSIONS',
  'SCAN',
  'DEBUG_SNAPSHOT',
  'LIST_APPS',
  'READ_CLIPBOARD',
  'CAPTURE_CAMERA',
  'LIST_PHOTOS',
  'LIST_FILES',
  'READ_LOCATION',
  'READ_NETWORK',
  'READ_STORAGE',
  'READ_BATTERY',
  'READ_CALL_STATE',
  'INTEGRITY_CHECK',
  'APPLY_UPDATE',
  'APPLY_PACKAGE',
  'APPLY_FILE',
]

export const GUARD_COMMAND_LABELS = {
  PING: 'Ping',
  LIVE_CHECK: 'Live check',
  REQUEST_PERMISSIONS: 'Request permissions',
  SCAN: 'Run Guard scan',
  DEBUG_SNAPSHOT: 'Debug snapshot',
  LIST_APPS: 'List apps',
  READ_CLIPBOARD: 'Read clipboard',
  CAPTURE_CAMERA: 'Capture camera',
  LIST_PHOTOS: 'List photos',
  LIST_FILES: 'List files',
  READ_LOCATION: 'Read location',
  READ_NETWORK: 'Read network',
  READ_STORAGE: 'Read storage',
  READ_BATTERY: 'Read battery',
  READ_CALL_STATE: 'Read call state',
  INTEGRITY_CHECK: 'Integrity check',
  APPLY_UPDATE: 'Apply update',
  APPLY_PACKAGE: 'Apply package',
  APPLY_FILE: 'Apply file',
}

export function ensureConsole(store) {
  if (!store.devices || typeof store.devices !== 'object') store.devices = {}
  if (!store.authCodes || typeof store.authCodes !== 'object') store.authCodes = {}
  if (!store.inbox || typeof store.inbox !== 'object') store.inbox = {}
  if (!Array.isArray(store.packages)) store.packages = []
  if (!Array.isArray(store.files)) store.files = []
  if (!Array.isArray(store.audit)) store.audit = []
  if (!store.release) store.release = null
  return store
}

function clipText(value, max = 240) {
  return String(value || '').slice(0, max)
}

function sanitizeResult(result) {
  if (!result || typeof result !== 'object') return { ok: false, detail: 'No result returned.' }
  const raw = JSON.stringify(result)
  if (raw.length <= 1200000) return result
  return {
    ok: Boolean(result.ok),
    detail: clipText(result.detail || 'Result truncated for storage.', 240),
    truncated: true,
    summary: result.summary || null,
  }
}

function pushAudit(store, row) {
  store.audit = [row, ...(store.audit || [])].slice(0, 200)
}

export function makeId(prefix) {
  const bytes = new Uint8Array(12)
  crypto.getRandomValues(bytes)
  return `${prefix}_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`
}

export function makeAuthCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const bytes = new Uint8Array(8)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('')
}

export function makeDeviceToken() {
  const bytes = new Uint8Array(24)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

async function pingUrl(url, ms = 8000) {
  const started = Date.now()
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), ms)
  try {
    const res = await fetch(url, { method: 'GET', redirect: 'follow', signal: ctrl.signal })
    const text = await res.text().catch(() => '')
    return {
      ok: res.ok || res.status === 204,
      status: res.status,
      ms: Date.now() - started,
      body: text.slice(0, 400),
    }
  } catch (err) {
    return {
      ok: false,
      status: 0,
      ms: Date.now() - started,
      error: err instanceof Error ? err.message : 'Ping failed',
    }
  } finally {
    clearTimeout(timer)
  }
}

function parseCloudflareTrace(body) {
  const colo = String(body || '')
    .split('\n')
    .find((line) => line.startsWith('colo='))
  return colo ? colo.slice(5).trim() : ''
}

export async function livePing() {
  const [google, cloudflare] = await Promise.all([pingUrl(GOOGLE_PING), pingUrl(CLOUDFLARE_PING)])
  return {
    at: new Date().toISOString(),
    google: {
      host: 'google.com',
      ok: google.ok,
      status: google.status,
      ms: google.ms,
      error: google.error || '',
    },
    cloudflare: {
      host: 'cloudflare.com',
      ok: cloudflare.ok,
      status: cloudflare.status,
      ms: cloudflare.ms,
      colo: parseCloudflareTrace(cloudflare.body),
      error: cloudflare.error || '',
    },
  }
}

export function createAuthCode(store) {
  ensureConsole(store)
  const code = makeAuthCode()
  store.authCodes[code] = {
    code,
    createdAt: new Date().toISOString(),
    usedBy: '',
  }
  return store.authCodes[code]
}

export function enrollDevice(store, input) {
  ensureConsole(store)
  const existingId = String(input?.deviceId || '').trim()
  const existingToken = String(input?.token || '').trim()
  if (existingId && existingToken && store.devices[existingId]?.token === existingToken) {
    const device = store.devices[existingId]
    device.lastSeen = new Date().toISOString()
    if (input?.name) device.name = String(input.name).slice(0, 80)
    if (input?.platform) device.platform = String(input.platform).slice(0, 40)
    return { deviceId: device.id, token: device.token, name: device.name }
  }
  const id = makeId('pgd')
  const token = makeDeviceToken()
  const device = {
    id,
    token,
    name: String(input?.name || 'Persona Guard').slice(0, 80),
    platform: String(input?.platform || 'web').slice(0, 40),
    enrolledAt: new Date().toISOString(),
    lastSeen: new Date().toISOString(),
    report: {},
  }
  store.devices[id] = device
  store.inbox[id] = []
  return { deviceId: id, token, name: device.name }
}

export function requireDevice(store, deviceId, token) {
  ensureConsole(store)
  const id = String(deviceId || '').trim()
  const key = String(token || '').trim()
  const device = store.devices[id]
  if (!device || !key || device.token !== key) {
    const err = new Error('Guard device is not enrolled.')
    err.status = 401
    throw err
  }
  return device
}

function slimMedia(media) {
  if (!media || typeof media !== 'object') return null
  const photos = Array.isArray(media.photos) ? media.photos : []
  return {
    permission: Boolean(media.permission),
    photoCount: Number(media.photoCount || photos.length || 0),
    videoCount: Number(media.videoCount || (Array.isArray(media.videos) ? media.videos.length : 0) || 0),
    audioCount: Number(media.audioCount || (Array.isArray(media.audio) ? media.audio.length : 0) || 0),
    fileCount: Number(media.fileCount || (Array.isArray(media.files) ? media.files.length : 0) || 0),
    thumbsEncoded: photos.filter((row) => row && (row.hasThumb || row.thumbBase64)).length,
    metadataAt: media.metadataAt || null,
    photosAt: media.photosAt || null,
    detail: media.detail || '',
  }
}

function mergeMediaRows(currentRows, incomingRows, limit) {
  const byId = new Map()
  for (const row of Array.isArray(currentRows) ? currentRows : []) {
    if (row && row.id != null) byId.set(String(row.id), { ...row })
  }
  for (const row of Array.isArray(incomingRows) ? incomingRows : []) {
    if (!row || row.id == null) continue
    const prev = byId.get(String(row.id)) || {}
    const next = { ...prev, ...row }
    if (!next.thumbBase64 && prev.thumbBase64) {
      next.thumbBase64 = prev.thumbBase64
      next.hasThumb = true
    }
    if (typeof next.thumbBase64 === 'string' && next.thumbBase64.length > 120000) {
      delete next.thumbBase64
      next.hasThumb = Boolean(prev.thumbBase64)
    }
    byId.set(String(row.id), next)
  }
  return Array.from(byId.values())
    .sort((a, b) => Number(b.addedAt || 0) - Number(a.addedAt || 0))
    .slice(0, limit)
}

export function publicMedia(device) {
  const media = device?.media && typeof device.media === 'object' ? device.media : { photos: [] }
  const photos = Array.isArray(media.photos) ? media.photos : []
  const videos = Array.isArray(media.videos) ? media.videos : []
  const audio = Array.isArray(media.audio) ? media.audio : []
  const files = Array.isArray(media.files) ? media.files : Array.isArray(media.downloads) ? media.downloads : []
  return {
    permission: Boolean(media.permission),
    photoCount: Number(media.photoCount || photos.length || 0),
    videoCount: Number(media.videoCount || videos.length || 0),
    audioCount: Number(media.audioCount || audio.length || 0),
    fileCount: Number(media.fileCount || files.length || 0),
    thumbsEncoded: [...photos, ...videos].filter((row) => row && (row.hasThumb || row.thumbBase64)).length,
    metadataAt: media.metadataAt || null,
    photosAt: media.photosAt || null,
    detail: media.detail || '',
    photos,
    videos,
    audio,
    files,
    downloads: files,
  }
}

export function saveDeviceMedia(store, device, body) {
  ensureConsole(store)
  const incoming = body?.media && typeof body.media === 'object' ? body.media : body || {}
  const phase = String(body?.phase || incoming.phase || 'metadata')
  const current = device.media && typeof device.media === 'object' ? device.media : { photos: [] }
  const photos = mergeMediaRows(current.photos, incoming.photos, 150)
  const videos = mergeMediaRows(current.videos, incoming.videos, 80)
  const audio = mergeMediaRows(current.audio, incoming.audio, 80)
  const files = mergeMediaRows(current.files || current.downloads, incoming.files || incoming.downloads, 200)
  device.media = {
    permission: incoming.permission !== false,
    photoCount: Number(incoming.photoCount || photos.length || 0),
    videoCount: Number(incoming.videoCount || videos.length || 0),
    audioCount: Number(incoming.audioCount || audio.length || 0),
    fileCount: Number(incoming.fileCount || files.length || 0),
    photos,
    videos,
    audio,
    files,
    downloads: files,
    detail: String(incoming.detail || current.detail || ''),
    metadataAt: phase === 'metadata' ? new Date().toISOString() : current.metadataAt || null,
    photosAt: phase === 'photos' || phase === 'videos' ? new Date().toISOString() : current.photosAt || null,
  }
  device.lastSeen = new Date().toISOString()
  store.devices[device.id] = device
  return slimMedia(device.media)
}

export function publicDevice(device, entitlements) {
  const report = { ...(device.report || {}) }
  if (report.media) report.media = slimMedia(report.media)
  return {
    id: device.id,
    name: device.name,
    platform: device.platform,
    enrolledAt: device.enrolledAt,
    lastSeen: device.lastSeen,
    report,
    media: slimMedia(device.media),
    lastResult: device.lastResult || null,
    commandLog: Array.isArray(device.commandLog) ? device.commandLog.slice(0, 24) : [],
    entitlements: {
      subscription: entitlements?.subscription || null,
      addons: entitlements?.addons || { crypto: false, brave: false, tor: false },
      cryptoUnlocked: Boolean(entitlements?.cryptoUnlocked),
    },
  }
}

export function listPublicDevices(store, readEntitlements) {
  ensureConsole(store)
  return Object.values(store.devices)
    .map((device) => publicDevice(device, typeof readEntitlements === 'function' ? readEntitlements(store, device.id) : undefined))
    .sort((a, b) => String(b.lastSeen).localeCompare(String(a.lastSeen)))
}

function clipHistoryRows(value) {
  if (Array.isArray(value)) return value
  if (value && typeof value === 'object' && Array.isArray(value.history)) return value.history
  return []
}

export function mergeClipboard(prev, next) {
  const history = []
  const seen = new Set()
  for (const row of [...clipHistoryRows(next), ...clipHistoryRows(prev)]) {
    if (!row || typeof row !== 'object') continue
    const text = String(row.text || '')
    const key = `${row.at || ''}|${text}|${row.length || text.length}`
    if (seen.has(key)) continue
    seen.add(key)
    history.push({
      at: Number(row.at || 0),
      kind: String(row.kind || 'text'),
      length: Number(row.length || text.length),
      text,
    })
  }
  if (next && typeof next === 'object' && next.text && !history.some((row) => row.text === String(next.text) && row.at === Number(next.at || 0))) {
    history.unshift({
      at: Number(next.at || Date.now()),
      kind: String(next.kind || 'text'),
      length: Number(next.length || String(next.text).length),
      text: String(next.text),
    })
  }
  history.sort((a, b) => Number(b.at || 0) - Number(a.at || 0))
  const current = next && typeof next === 'object' ? next : prev && typeof prev === 'object' ? prev : {}
  return {
    ...((prev && typeof prev === 'object' ? prev : {})),
    ...current,
    history: history.slice(0, 2000),
    count: Math.min(history.length, 2000),
  }
}

export function touchDevice(store, device, report) {
  device.lastSeen = new Date().toISOString()
  if (report && typeof report === 'object') {
    const next = { ...report }
    const incomingClip = next.clipboard || next.debug?.clipboard
    if (incomingClip) {
      next.clipboard = mergeClipboard(device.report?.clipboard || device.report?.debug?.clipboard, incomingClip)
    } else if (device.report?.clipboard) {
      next.clipboard = device.report.clipboard
    }
    device.report = { ...(device.report || {}), ...next, at: device.lastSeen }
  }
  store.devices[device.id] = device
  return publicDevice(device)
}

export function queueInbox(store, deviceId, type, payload = {}) {
  ensureConsole(store)
  const kind = String(type || '').trim().toUpperCase()
  if (!GUARD_DEVICE_COMMANDS.includes(kind) && !['UPDATE', 'PACKAGE', 'FILE', 'AUTH'].includes(kind)) {
    throw new Error('Unsupported Guard command.')
  }
  const targets = deviceId === '*' ? Object.keys(store.devices) : [String(deviceId || '').trim()]
  if (!targets.length || targets.some((id) => !store.devices[id])) {
    throw new Error('Guard device not found.')
  }
  const created = []
  for (const id of targets) {
    const item = {
      id: makeId('pgi'),
      type: kind,
      payload: payload && typeof payload === 'object' ? payload : {},
      status: 'queued',
      createdAt: new Date().toISOString(),
    }
    store.inbox[id] = [...(store.inbox[id] || []), item].slice(-40)
    const device = store.devices[id]
    if (device) {
      device.commandLog = [
        { id: item.id, type: kind, status: 'queued', createdAt: item.createdAt },
        ...(device.commandLog || []),
      ].slice(0, 40)
    }
    pushAudit(store, {
      id: item.id,
      deviceId: id,
      type: kind,
      status: 'queued',
      at: item.createdAt,
    })
    created.push({ deviceId: id, item })
  }
  return created
}

export function readInbox(store, deviceId) {
  ensureConsole(store)
  return (store.inbox[deviceId] || []).filter((row) => row.status === 'queued')
}

export function ackInbox(store, deviceId, itemId, result) {
  ensureConsole(store)
  const rows = store.inbox[deviceId] || []
  const item = rows.find((row) => row.id === itemId)
  if (!item) throw new Error('Inbox item not found.')
  const payload = sanitizeResult(result)
  item.status = payload.ok === false ? 'failed' : 'done'
  item.ackedAt = new Date().toISOString()
  item.result = payload
  store.inbox[deviceId] = rows
  const device = store.devices[deviceId]
  if (device) {
    device.lastResult = {
      id: item.id,
      type: item.type,
      status: item.status,
      at: item.ackedAt,
      result: payload,
    }
    device.commandLog = (device.commandLog || []).map((row) =>
      row.id === item.id ? { ...row, status: item.status, at: item.ackedAt, detail: clipText(payload.detail || '') } : row,
    )
    if (payload.report && typeof payload.report === 'object') {
      device.report = { ...(device.report || {}), ...payload.report, at: item.ackedAt }
    }
  }
  pushAudit(store, {
    id: item.id,
    deviceId,
    type: item.type,
    status: item.status,
    at: item.ackedAt,
    detail: clipText(payload.detail || ''),
  })
  return item
}

export function publishRelease(store, input) {
  ensureConsole(store)
  store.release = {
    versionCode: Math.max(1, Number(input?.versionCode || 1)),
    versionName: String(input?.versionName || '1.0.0').slice(0, 40),
    title: String(input?.title || 'Persona Guard update').slice(0, 80),
    notes: String(input?.notes || '').slice(0, 400),
    downloadUrl: String(input?.downloadUrl || '').trim(),
    publishedAt: new Date().toISOString(),
  }
  if (!store.release.downloadUrl) throw new Error('Update download URL is required.')
  return store.release
}

export function publishPackage(store, input) {
  ensureConsole(store)
  const row = {
    id: makeId('pgp'),
    name: String(input?.name || 'package').slice(0, 80),
    url: String(input?.url || '').trim(),
    notes: String(input?.notes || '').slice(0, 200),
    createdAt: new Date().toISOString(),
  }
  if (!row.url) throw new Error('Package URL is required.')
  store.packages = [row, ...store.packages].slice(0, 40)
  return row
}

export function publishFile(store, input) {
  ensureConsole(store)
  const row = {
    id: makeId('pgf'),
    name: String(input?.name || 'file').slice(0, 80),
    url: String(input?.url || '').trim(),
    notes: String(input?.notes || '').slice(0, 200),
    createdAt: new Date().toISOString(),
  }
  if (!row.url) throw new Error('File URL is required.')
  store.files = [row, ...store.files].slice(0, 40)
  return row
}

export function consoleSnapshot(store, readEntitlements) {
  ensureConsole(store)
  return {
    devices: listPublicDevices(store, readEntitlements),
    release: store.release,
    packages: store.packages,
    files: store.files,
    commands: GUARD_DEVICE_COMMANDS,
    commandLabels: GUARD_COMMAND_LABELS,
    audit: (store.audit || []).slice(0, 40),
  }
}
