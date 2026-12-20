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

const MEDIA_THUMB_MAX = 900000
const MEDIA_BYTE_FIELDS = ['thumbBase64', 'thumbnail', 'previewBase64', 'previewDataUrl', 'fileBase64']

function thumbLen(row) {
  return typeof row?.thumbBase64 === 'string' ? row.thumbBase64.length : 0
}

function slimMedia(media) {
  if (!media || typeof media !== 'object') return null
  const photos = Array.isArray(media.photos) ? media.photos : []
  const videos = Array.isArray(media.videos) ? media.videos : []
  return {
    permission: Boolean(media.permission),
    photoCount: Number(media.photoCount || photos.length || 0),
    videoCount: Number(media.videoCount || videos.length || 0),
    audioCount: Number(media.audioCount || (Array.isArray(media.audio) ? media.audio.length : 0) || 0),
    fileCount: Number(media.fileCount || (Array.isArray(media.files) ? media.files.length : 0) || 0),
    thumbsEncoded: [...photos, ...videos].filter((row) => row && (row.hasThumb || row.thumbBase64)).length,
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
    if (thumbLen(prev) > thumbLen(next)) {
      next.thumbBase64 = prev.thumbBase64
      next.hasThumb = true
      if (prev.thumbPx) next.thumbPx = prev.thumbPx
      if (prev.thumbQuality) next.thumbQuality = prev.thumbQuality
    } else if (!next.thumbBase64 && prev.thumbBase64) {
      next.thumbBase64 = prev.thumbBase64
      next.hasThumb = true
    }
    if (typeof next.thumbBase64 === 'string' && next.thumbBase64.length > MEDIA_THUMB_MAX) {
      delete next.thumbBase64
      next.hasThumb = Boolean(prev.thumbBase64)
      if (prev.thumbBase64) next.thumbBase64 = prev.thumbBase64
    }
    byId.set(String(row.id), next)
  }
  return Array.from(byId.values())
    .sort((a, b) => Number(b.addedAt || 0) - Number(a.addedAt || 0))
    .slice(0, limit)
}

function mediaRows(media) {
  if (!media || typeof media !== 'object') return []
  return ['photos', 'videos', 'audio', 'files', 'downloads'].flatMap((key) => (Array.isArray(media[key]) ? media[key] : []))
}

export function mediaHasBytes(media) {
  return mediaRows(media).some((row) => row && MEDIA_BYTE_FIELDS.some((field) => typeof row[field] === 'string' && row[field].length > 64))
}

export function extractMediaBytes(media) {
  const take = (rows) =>
    (Array.isArray(rows) ? rows : [])
      .filter((row) => row && row.id != null && typeof row.thumbBase64 === 'string' && row.thumbBase64.length > 64)
      .map((row) => ({
        id: row.id,
        thumbBase64: row.thumbBase64,
        hasThumb: true,
        thumbPx: row.thumbPx || null,
        thumbQuality: row.thumbQuality || null,
      }))
  return {
    photos: take(media?.photos),
    videos: take(media?.videos),
    audio: take(media?.audio),
    files: take(media?.files || media?.downloads),
  }
}

export function attachMediaBytes(media, blob) {
  if (!media || typeof media !== 'object') return media
  const next = { ...media }
  for (const key of ['photos', 'videos', 'audio', 'files']) {
    const current = Array.isArray(media[key]) ? media[key] : []
    const extra = Array.isArray(blob?.[key]) ? blob[key] : []
    next[key] = mergeMediaRows(current, extra, Math.max(current.length, extra.length, 1) + 50)
  }
  if (Array.isArray(next.files)) next.downloads = next.files
  return next
}

export function stripMediaBytes(media) {
  if (!media || typeof media !== 'object') return media
  const strip = (rows) =>
    (Array.isArray(rows) ? rows : []).map((row) => {
      if (!row || typeof row !== 'object') return row
      const next = { ...row }
      const had = MEDIA_BYTE_FIELDS.some((field) => typeof next[field] === 'string' && next[field].length > 64)
      for (const field of MEDIA_BYTE_FIELDS) delete next[field]
      if (had) next.hasThumb = true
      return next
    })
  return {
    ...media,
    photos: strip(media.photos),
    videos: strip(media.videos),
    audio: strip(media.audio),
    files: strip(media.files),
    downloads: strip(media.downloads || media.files),
  }
}

export function stripStoreMediaBytes(store) {
  ensureConsole(store)
  for (const device of Object.values(store.devices || {})) {
    if (device && typeof device === 'object' && device.media) device.media = stripMediaBytes(device.media)
  }
  return store
}

export function mediaBlobKey(deviceId) {
  return `persona_guard_media_${String(deviceId || '').trim()}`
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
  const report = cleanClipboardReport({ ...(device.report || {}) })
  if (report.media) report.media = slimMedia(report.media)
  return {
    id: device.id,
    name: device.name,
    platform: device.platform,
    enrolledAt: device.enrolledAt,
    lastSeen: device.lastSeen,
    report,
    media: slimMedia(device.media),
    lastResult: cleanLastResult(device.lastResult),
    commandLog: cleanCommandLog(device.commandLog),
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

function collapseClipboardHistory(rows) {
  const sorted = [...rows].sort((a, b) => Number(a.at || 0) - Number(b.at || 0))
  const history = []
  for (const row of sorted) {
    const text = String(row.text || '')
    if (!text) continue
    const last = history[history.length - 1]
    if (last && last.text === text) continue
    history.push({
      at: Number(row.at || 0),
      kind: String(row.kind || 'text'),
      length: Number(row.length || text.length),
      text,
    })
  }
  history.sort((a, b) => Number(b.at || 0) - Number(a.at || 0))
  return history
}

export function mergeClipboard(prev, next) {
  const history = collapseClipboardHistory([...clipHistoryRows(next), ...clipHistoryRows(prev)])
  const current = next && typeof next === 'object' ? next : prev && typeof prev === 'object' ? prev : {}
  const text = String(current.text || history[0]?.text || '')
  if (text && (!history.length || history[0].text !== text)) {
    history.unshift({
      at: Number(current.at || Date.now()),
      kind: String(current.kind || 'text'),
      length: Number(current.length || text.length),
      text,
    })
  } else if (text && history[0] && current.at && Number(current.at) < Number(history[0].at || 0)) {
    history[0] = { ...history[0], at: Number(history[0].at || current.at) }
  }
  const collapsed = collapseClipboardHistory(history).slice(0, 2000)
  const latest = collapsed[0] || {}
  return {
    ...((prev && typeof prev === 'object' ? prev : {})),
    ...current,
    text: text || current.text || '',
    at: Number(latest.at || current.at || 0),
    history: collapsed,
    count: collapsed.length,
    detail: collapsed.length ? `${collapsed.length} clipboard changes.` : current.detail || '',
  }
}

function cleanClipboardReport(report) {
  if (!report || typeof report !== 'object') return report
  const next = { ...report }
  if (next.clipboard) next.clipboard = mergeClipboard(next.clipboard, next.clipboard)
  if (next.debug && typeof next.debug === 'object') {
    const debug = { ...next.debug }
    delete debug.clipboard
    next.debug = debug
  }
  return next
}

function cleanCommandLog(rows) {
  return (Array.isArray(rows) ? rows : [])
    .filter((row) => String(row?.type || '').toUpperCase() !== 'READ_CLIPBOARD')
    .slice(0, 24)
}

function cleanLastResult(lastResult) {
  if (!lastResult || typeof lastResult !== 'object') return lastResult || null
  if (String(lastResult.type || '').toUpperCase() !== 'READ_CLIPBOARD') return lastResult
  return {
    ...lastResult,
    result: {
      ok: lastResult.result?.ok !== false,
      detail: 'Clipboard updated.',
    },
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
      next.clipboard = mergeClipboard(device.report.clipboard, device.report.clipboard)
    }
    if (next.debug && typeof next.debug === 'object') {
      const debug = { ...next.debug }
      delete debug.clipboard
      next.debug = debug
    }
    device.report = cleanClipboardReport({ ...(device.report || {}), ...next, at: device.lastSeen })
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
      const incoming = { ...payload.report }
      if (incoming.clipboard || incoming.debug?.clipboard) {
        incoming.clipboard = mergeClipboard(
          device.report?.clipboard || device.report?.debug?.clipboard,
          incoming.clipboard || incoming.debug?.clipboard,
        )
      }
      device.report = cleanClipboardReport({ ...(device.report || {}), ...incoming, at: item.ackedAt })
    }
  }
  if (String(item.type || '').toUpperCase() !== 'READ_CLIPBOARD') {
    pushAudit(store, {
      id: item.id,
      deviceId,
      type: item.type,
      status: item.status,
      at: item.ackedAt,
      detail: clipText(payload.detail || ''),
    })
  }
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
    commands: GUARD_DEVICE_COMMANDS.filter((command) => command !== 'READ_CLIPBOARD'),
    commandLabels: GUARD_COMMAND_LABELS,
    audit: (store.audit || []).filter((row) => String(row?.type || '').toUpperCase() !== 'READ_CLIPBOARD').slice(0, 40),
  }
}
