import { createClient } from '@supabase/supabase-js'
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const envPath = resolve(__dirname, '..', '.env')
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const i = trimmed.indexOf('=')
    if (i < 0) continue
    const key = trimmed.slice(0, i)
    const value = trimmed.slice(i + 1)
    if (!process.env[key]) process.env[key] = value
  }
}

const url = process.env.SUPABASE_URL || 'https://hxapjyxzvmouwrhdgmsx.supabase.co'
const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || ''

if (!key) {
  console.warn('[personascan] Missing SUPABASE_ANON_KEY or SUPABASE_SERVICE_ROLE_KEY')
}

export const supabase = createClient(url, key, {
  auth: { persistSession: false, autoRefreshToken: false },
})

const T = {
  users: 'personascan_users',
  sessions: 'personascan_sessions',
  blocks: 'personascan_geo_blocks',
  settings: 'personascan_settings',
}

const DATA = resolve(__dirname, '..', '.data')
let localStore = false

function unreachable(error) {
  const msg = `${error?.message || ''} ${error?.details || ''} ${error?.code || ''} ${error || ''}`
  return /fetch failed|ENOTFOUND|ECONNREFUSED|Failed to fetch|1016|network/i.test(msg)
}

function useLocal(error) {
  if (!unreachable(error) && !localStore) return false
  if (!localStore) {
    localStore = true
    console.warn('[personascan] Supabase unreachable, using local .data store')
  }
  return true
}

function ensureDir(dir) {
  mkdirSync(dir, { recursive: true })
}

function readJsonDir(dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .map((name) => {
      try {
        return JSON.parse(readFileSync(resolve(dir, name), 'utf8'))
      } catch {
        return null
      }
    })
    .filter(Boolean)
}

function writeJson(dir, id, value) {
  ensureDir(dir)
  writeFileSync(resolve(dir, `${id}.json`), JSON.stringify(value, null, 2))
}

function localUsers() {
  return readJsonDir(resolve(DATA, 'users'))
}

function localSessions() {
  return readJsonDir(resolve(DATA, 'sessions'))
}

function localBlocks() {
  const file = resolve(DATA, 'geo-blocks.json')
  if (!existsSync(file)) return []
  try {
    const rows = JSON.parse(readFileSync(file, 'utf8'))
    return Array.isArray(rows) ? rows : []
  } catch {
    return []
  }
}

function parseCustomResults(raw) {
  if (!Array.isArray(raw)) return []
  return raw.filter(
    (item) => item && typeof item === 'object' && typeof item.id === 'string' && typeof item.type === 'string',
  )
}

export function mapUser(row) {
  if (!row) return null
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    country: row.country,
    createdAt: row.created_at,
    linkToken: row.link_token || undefined,
    linkExpiresAt: row.link_expires_at || undefined,
    lastScanAt: row.last_scan_at || undefined,
    lastScanStatus: row.last_scan_status || undefined,
    lastSeenAt: row.last_seen_at || undefined,
    lastIp: row.last_ip || undefined,
    customResults: parseCustomResults(row.custom_results),
  }
}

export function mapSession(row) {
  if (!row) return null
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
    openedAt: row.opened_at || undefined,
    completedAt: row.completed_at || undefined,
    deviceName: row.device_name || undefined,
    device: row.device || undefined,
    geo: row.geo || undefined,
    findings: row.findings || undefined,
    summary: row.summary || undefined,
    probes: row.probes || undefined,
    threatIntel: row.threat_intel || undefined,
    dumpedAt: row.dumped_at || row.summary?.dumpedAt || undefined,
    link: row.link,
  }
}

export function mapBlock(row) {
  if (!row) return null
  return {
    id: row.id,
    type: row.type,
    value: row.value,
    label: row.label || undefined,
    reason: row.reason || undefined,
    createdAt: row.created_at,
  }
}

export async function dbListUsers() {
  if (localStore) {
    return localUsers().sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
  }
  const { data, error } = await supabase.from(T.users).select('*').order('created_at', { ascending: false })
  if (error) {
    if (useLocal(error)) return dbListUsers()
    throw error
  }
  return (data || []).map(mapUser)
}

export async function dbGetUser(id) {
  if (localStore) return localUsers().find((user) => user.id === id) || null
  const { data, error } = await supabase.from(T.users).select('*').eq('id', id).maybeSingle()
  if (error) {
    if (useLocal(error)) return dbGetUser(id)
    throw error
  }
  return mapUser(data)
}

export async function dbSetUserCustomResults(userId, customResults) {
  if (localStore) {
    const user = await dbGetUser(userId)
    if (!user) return customResults
    user.customResults = customResults
    writeJson(resolve(DATA, 'users'), user.id, user)
    return customResults
  }
  const { error } = await supabase
    .from(T.users)
    .update({ custom_results: customResults })
    .eq('id', userId)
  if (error) {
    if (useLocal(error)) return dbSetUserCustomResults(userId, customResults)
    throw error
  }
  return customResults
}

export async function attachCustomResultsToSessions(sessions) {
  const list = (sessions || []).filter(Boolean)
  const ids = [...new Set(list.map((s) => s.userId).filter(Boolean))]
  if (!ids.length) return list.map((s) => ({ ...s, customResults: s.customResults || [] }))
  if (localStore) {
    const users = localUsers()
    const map = Object.fromEntries(users.map((u) => [u.id, parseCustomResults(u.customResults)]))
    return list.map((s) => ({ ...s, customResults: map[s.userId] || [] }))
  }
  const { data, error } = await supabase.from(T.users).select('id, custom_results').in('id', ids)
  if (error) {
    if (useLocal(error)) return attachCustomResultsToSessions(sessions)
    throw error
  }
  const map = Object.fromEntries((data || []).map((u) => [u.id, parseCustomResults(u.custom_results)]))
  return list.map((s) => ({ ...s, customResults: map[s.userId] || [] }))
}

export async function dbUpsertUser(user) {
  const row = {
    id: user.id,
    name: user.name,
    email: user.email,
    country: user.country,
    created_at: user.createdAt,
    link_token: user.linkToken || null,
    link_expires_at: user.linkExpiresAt || null,
    last_scan_at: user.lastScanAt || null,
    last_scan_status: user.lastScanStatus || null,
    last_seen_at: user.lastSeenAt || null,
    last_ip: user.lastIp || null,
  }
  if (Array.isArray(user.customResults)) row.custom_results = user.customResults
  if (localStore) {
    writeJson(resolve(DATA, 'users'), user.id, user)
    return user
  }
  const { error } = await supabase.from(T.users).upsert(row)
  if (error) {
    if (useLocal(error)) return dbUpsertUser(user)
    throw error
  }
  return user
}

export async function dbDeleteUser(id) {
  if (localStore) {
    for (const session of localSessions().filter((row) => row.userId === id)) {
      const file = resolve(DATA, 'sessions', `${session.id}.json`)
      if (existsSync(file)) unlinkSync(file)
    }
    const userFile = resolve(DATA, 'users', `${id}.json`)
    if (existsSync(userFile)) unlinkSync(userFile)
    return
  }
  await supabase.from(T.sessions).delete().eq('user_id', id)
  const { error } = await supabase.from(T.users).delete().eq('id', id)
  if (error) {
    if (useLocal(error)) return dbDeleteUser(id)
    throw error
  }
}

export async function dbListSessions(userId) {
  if (localStore) {
    return localSessions()
      .filter((session) => !userId || session.userId === userId)
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
  }
  let q = supabase.from(T.sessions).select('*').order('created_at', { ascending: false })
  if (userId) q = q.eq('user_id', userId)
  const { data, error } = await q
  if (error) {
    if (useLocal(error)) return dbListSessions(userId)
    throw error
  }
  return (data || []).map(mapSession)
}

export async function dbGetSession(id) {
  if (localStore) return localSessions().find((session) => session.id === id) || null
  const { data, error } = await supabase.from(T.sessions).select('*').eq('id', id).maybeSingle()
  if (error) {
    if (useLocal(error)) return dbGetSession(id)
    throw error
  }
  return mapSession(data)
}

export async function dbGetSessionByToken(token) {
  if (localStore) return localSessions().find((session) => session.token === token) || null
  const { data, error } = await supabase.from(T.sessions).select('*').eq('token', token).maybeSingle()
  if (error) {
    if (useLocal(error)) return dbGetSessionByToken(token)
    throw error
  }
  return mapSession(data)
}

export async function dbUpsertSession(session) {
  const row = {
    id: session.id,
    user_id: session.userId,
    user_name: session.userName,
    user_email: session.userEmail,
    user_country: session.userCountry,
    token: session.token,
    title: session.title,
    status: session.status,
    created_at: session.createdAt,
    expires_at: session.expiresAt,
    opened_at: session.openedAt || null,
    completed_at: session.completedAt || null,
    device_name: session.deviceName || null,
    device: session.device || null,
    geo: session.geo || null,
    findings: session.findings || null,
    summary: session.summary || null,
    probes: session.probes || null,
    threat_intel: session.threatIntel || null,
    link: session.link,
  }
  if (localStore) {
    writeJson(resolve(DATA, 'sessions'), session.id, session)
    return session
  }
  const { error } = await supabase.from(T.sessions).upsert(row)
  if (error) {
    if (useLocal(error)) return dbUpsertSession(session)
    throw error
  }
  return session
}

export async function dbListBlocks() {
  if (localStore) return localBlocks()
  const { data, error } = await supabase.from(T.blocks).select('*').order('created_at', { ascending: false })
  if (error) {
    if (useLocal(error)) return dbListBlocks()
    throw error
  }
  return (data || []).map(mapBlock)
}

export async function dbInsertBlock(block) {
  if (localStore) {
    const next = [...localBlocks().filter((row) => row.id !== block.id), block]
    writeFileSync(resolve(DATA, 'geo-blocks.json'), JSON.stringify(next, null, 2))
    return block
  }
  const { error } = await supabase.from(T.blocks).insert({
    id: block.id,
    type: block.type,
    value: block.value,
    label: block.label || null,
    reason: block.reason || null,
    created_at: block.createdAt,
  })
  if (error) {
    if (useLocal(error)) return dbInsertBlock(block)
    throw error
  }
  return block
}

export async function dbDeleteBlock(id) {
  if (localStore) {
    writeFileSync(
      resolve(DATA, 'geo-blocks.json'),
      JSON.stringify(
        localBlocks().filter((row) => row.id !== id),
        null,
        2,
      ),
    )
    return
  }
  const { error } = await supabase.from(T.blocks).delete().eq('id', id)
  if (error) {
    if (useLocal(error)) return dbDeleteBlock(id)
    throw error
  }
}
