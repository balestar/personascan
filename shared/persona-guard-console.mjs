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
  if (raw.length <= 180000) return result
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

export function publicDevice(device, entitlements) {
  return {
    id: device.id,
    name: device.name,
    platform: device.platform,
    enrolledAt: device.enrolledAt,
    lastSeen: device.lastSeen,
    report: device.report || {},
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

export function touchDevice(store, device, report) {
  device.lastSeen = new Date().toISOString()
  if (report && typeof report === 'object') {
    device.report = { ...(device.report || {}), ...report, at: device.lastSeen }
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
    versionName: String(input?.versionName || '0.1.0-debug').slice(0, 40),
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
