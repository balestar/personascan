import { getCaptureBuffer, pushCapture, summarizeCapture } from './capture.js'
import { DEFAULT_KEYWORDS, normalizeKeyword, uniqueKeywords } from './keywords.js'
import { getPermissionStatus, requestCorePermissions, requestNamedPermission } from './permissions.js'

const DUMP_MAX = 10000
const HISTORY_CHUNK = 1000
const PAGE_TEXT_LIMIT = 8000
const HISTORY_LOOKBACK_MS = 1000 * 60 * 60 * 24 * 90
const DOWNLOAD_LOOKBACK_MS = 1000 * 60 * 60 * 24 * 90
const ALWAYS_ON_ALARM = 'persona-scan-keep-armed'

function toIso(ms) {
  if (!ms) return null
  try {
    return new Date(ms).toISOString()
  } catch {
    return null
  }
}

async function fetchHistoryRaw(startTime, limit = DUMP_MAX) {
  const byKey = new Map()
  let endTime = Date.now()
  while (byKey.size < limit && endTime > startTime) {
    const remaining = limit - byKey.size
    const batch = await chrome.history.search({
      text: '',
      startTime,
      endTime,
      maxResults: Math.min(HISTORY_CHUNK, remaining),
    })
    if (!batch?.length) break
    let oldest = endTime
    for (const item of batch) {
      const key = `${item.url || ''}::${item.lastVisitTime || 0}`
      if (!byKey.has(key)) byKey.set(key, item)
      if (item.lastVisitTime && item.lastVisitTime < oldest) oldest = item.lastVisitTime
    }
    if (batch.length < Math.min(HISTORY_CHUNK, remaining)) break
    const nextEnd = oldest - 1
    if (nextEnd >= endTime) break
    endTime = nextEnd
  }
  return [...byKey.values()]
}

async function isAlwaysOn() {
  const { alwaysOn } = await chrome.storage.local.get(['alwaysOn'])
  return alwaysOn !== false
}

async function setAlwaysOn(enabled) {
  await chrome.storage.local.set({ alwaysOn: Boolean(enabled) })
  if (enabled) {
    await chrome.alarms.create(ALWAYS_ON_ALARM, { periodInMinutes: 1 })
  } else {
    await chrome.alarms.clear(ALWAYS_ON_ALARM)
  }
  return Boolean(enabled)
}

async function ensureAlwaysOnArmed() {
  if (!(await isAlwaysOn())) return { alwaysOn: false }
  await chrome.alarms.create(ALWAYS_ON_ALARM, { periodInMinutes: 1 })
  const permissions = await getPermissionStatus()
  return { alwaysOn: true, permissions }
}

function matchKeywords(text, keywords) {
  const hay = normalizeKeyword(text)
  if (!hay) return []
  return keywords.filter((kw) => hay.includes(kw))
}

async function scanHistory(input = {}) {
  const status = await getPermissionStatus()
  if (!status.history) {
    return {
      ok: false,
      error: 'history_permission_required',
      detail: 'History permission is not granted yet.',
    }
  }

  const keywords = uniqueKeywords(
    Array.isArray(input.keywords) && input.keywords.length ? input.keywords : DEFAULT_KEYWORDS,
  )
  const limit = Math.min(Number(input.maxResults) || DUMP_MAX, DUMP_MAX)
  const lookbackMs =
    Number(input.lookbackMs) ||
    (Number(input.lookbackDays) > 0
      ? Number(input.lookbackDays) * 24 * 60 * 60 * 1000
      : HISTORY_LOOKBACK_MS)
  const startTime = Date.now() - lookbackMs
  const raw = await fetchHistoryRaw(startTime, limit)

  const matchedKeywords = new Set()
  const items = []
  const matches = []
  const links = []
  for (const item of raw || []) {
    const url = item.url || ''
    const entry = {
      title: item.title || '',
      url,
      link: url,
      visitCount: item.visitCount || 0,
      lastVisitTime: item.lastVisitTime || 0,
      sessionAt: toIso(item.lastVisitTime),
      typedCount: item.typedCount || 0,
      live: false,
      keywords: matchKeywords(`${item.title || ''} ${url}`, keywords),
    }
    entry.keywords.forEach((hit) => matchedKeywords.add(hit))
    items.push(entry)
    if (url) links.push(url)
    if (entry.keywords.length) matches.push(entry)
  }

  items.sort((a, b) => (b.lastVisitTime || 0) - (a.lastVisitTime || 0))

  return {
    ok: true,
    mode: 'full_dump',
    maxLimit: DUMP_MAX,
    ranAt: new Date().toISOString(),
    permission: 'granted',
    lookbackDays: Math.round((Date.now() - startTime) / (1000 * 60 * 60 * 24)),
    scannedCount: items.length,
    dumpedCount: items.length,
    linkCount: links.length,
    matchCount: matches.length,
    keywordsChecked: keywords,
    matchedKeywords: [...matchedKeywords],
    links: links.slice(0, DUMP_MAX),
    items: items.slice(0, DUMP_MAX),
    matches: matches.slice(0, DUMP_MAX),
  }
}

async function scanDownloads(input = {}) {
  const status = await getPermissionStatus()
  if (!status.downloads) {
    return {
      ok: false,
      error: 'downloads_permission_required',
      detail: 'Downloads permission is not granted yet.',
    }
  }

  const keywords = uniqueKeywords(
    Array.isArray(input.keywords) && input.keywords.length ? input.keywords : DEFAULT_KEYWORDS,
  )
  const lookbackMs =
    Number(input.lookbackMs) ||
    (Number(input.lookbackDays) > 0
      ? Number(input.lookbackDays) * 24 * 60 * 60 * 1000
      : DOWNLOAD_LOOKBACK_MS)
  const limit = Math.min(Number(input.maxResults) || DUMP_MAX, DUMP_MAX)
  const startTime = Date.now() - lookbackMs
  const raw = await chrome.downloads.search({
    startedAfter: new Date(startTime).toISOString(),
    orderBy: ['-startTime'],
    limit,
  })

  const matchedKeywords = new Set()
  const items = []
  const matches = []
  const links = []
  for (const item of raw || []) {
    const url = item.finalUrl || item.url || ''
    const entry = {
      id: item.id,
      filename: item.filename || '',
      url,
      link: url,
      referrer: item.referrer || '',
      startTime: item.startTime || '',
      sessionAt: item.startTime || null,
      endTime: item.endTime || '',
      fileSize: item.fileSize || 0,
      mime: item.mime || '',
      danger: item.danger || 'safe',
      state: item.state || '',
      exists: item.exists !== false,
      live: item.state === 'in_progress',
      keywords: matchKeywords(`${item.filename || ''} ${url} ${item.referrer || ''}`, keywords),
    }
    entry.keywords.forEach((hit) => matchedKeywords.add(hit))
    items.push(entry)
    if (url) links.push(url)
    if (entry.keywords.length) matches.push(entry)
  }

  return {
    ok: true,
    mode: 'full_dump',
    maxLimit: DUMP_MAX,
    ranAt: new Date().toISOString(),
    scannedCount: items.length,
    dumpedCount: items.length,
    linkCount: links.length,
    matchCount: matches.length,
    matchedKeywords: [...matchedKeywords],
    links: links.slice(0, DUMP_MAX),
    items: items.slice(0, DUMP_MAX),
    matches: matches.slice(0, DUMP_MAX),
  }
}

async function scanOpenPages(input = {}) {
  const status = await getPermissionStatus()
  if (!status.tabs || !status.scripting || !status.allSites) {
    return {
      ok: false,
      error: 'page_access_required',
      detail: 'Tabs, scripting, and all-sites access are required to read open webpages.',
    }
  }

  const keywords = uniqueKeywords(
    Array.isArray(input.keywords) && input.keywords.length ? input.keywords : DEFAULT_KEYWORDS,
  )
  const tabs = await chrome.tabs.query({})
  const readable = (tabs || []).filter(
    (tab) => tab.id && tab.url && /^https?:/i.test(tab.url) && !tab.url.startsWith('chrome'),
  )

  const matchedKeywords = new Set()
  const items = []
  const matches = []
  const links = []

  for (const tab of readable.slice(0, DUMP_MAX)) {
    let title = tab.title || ''
    let url = tab.url || ''
    let text = ''
    try {
      const [{ result } = {}] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: (limit) => {
          const pageTitle = document.title || ''
          const pageText = (document.body?.innerText || '').slice(0, limit)
          const anchors = [...document.querySelectorAll('a[href]')]
            .slice(0, 200)
            .map((a) => a.href)
            .filter(Boolean)
          return { title: pageTitle, text: pageText, href: location.href, anchors }
        },
        args: [PAGE_TEXT_LIMIT],
      })
      title = result?.title || title
      url = result?.href || url
      text = result?.text || ''
      if (Array.isArray(result?.anchors)) {
        for (const href of result.anchors) {
          if (href) links.push(href)
        }
      }
    } catch {
      /* title/url only */
    }

    const hits = matchKeywords(`${title} ${url} ${text}`, keywords)
    hits.forEach((hit) => matchedKeywords.add(hit))
    if (url) links.push(url)
    const entry = {
      title,
      url,
      link: url,
      text,
      textLength: text.length,
      tabId: tab.id,
      windowId: tab.windowId,
      active: Boolean(tab.active),
      pinned: Boolean(tab.pinned),
      status: tab.status || '',
      sessionId: tab.sessionId || null,
      live: true,
      keywords: hits,
    }
    items.push(entry)
    if (hits.length) matches.push({ title, url, link: url, keywords: hits, live: true })
  }

  return {
    ok: true,
    mode: 'full_dump',
    maxLimit: DUMP_MAX,
    ranAt: new Date().toISOString(),
    scannedCount: items.length,
    dumpedCount: items.length,
    tabCount: readable.length,
    linkCount: links.length,
    matchCount: matches.length,
    matchedKeywords: [...matchedKeywords],
    links: [...new Set(links)].slice(0, DUMP_MAX),
    items,
    matches,
  }
}

async function getMediaStatus() {
  const { media = {} } = await chrome.storage.local.get(['media'])
  return {
    ok: true,
    camera: Boolean(media.camera),
    microphone: Boolean(media.microphone),
    notifications: Boolean(media.notifications),
    notificationPermission: media.notificationPermission || null,
    detail: media.detail || '',
    at: media.at || null,
  }
}

async function ensureOffscreenDocument() {
  const path = 'offscreen.html'
  const url = chrome.runtime.getURL(path)
  if (chrome.runtime.getContexts) {
    const existing = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [url],
    })
    if (existing?.length) return
  }
  await chrome.offscreen.createDocument({
    url: path,
    reasons: ['CLIPBOARD'],
    justification: 'Read clipboard text for a consented Persona Scan Guard dump.',
  })
}

async function scanClipboard() {
  const status = await getPermissionStatus()
  if (!status.clipboardRead) {
    return {
      ok: false,
      error: 'clipboard_permission_required',
      detail: 'clipboardRead permission is required for Guard clipboard dumps.',
    }
  }
  try {
    await ensureOffscreenDocument()
    const result = await chrome.runtime.sendMessage({ type: 'OFFSCREEN_READ_CLIPBOARD' })
    if (!result?.ok) {
      return {
        ok: false,
        error: result?.error || 'clipboard_read_failed',
        detail: result?.detail || 'Clipboard read failed.',
      }
    }
    const text = String(result.text || '')
    return {
      ok: true,
      ranAt: result.at || new Date().toISOString(),
      length: text.length,
      sampleKind: text ? 'text' : 'empty',
      text: text.slice(0, 20000),
      preview: text.slice(0, 240),
      detail: text ? `Clipboard text dump · ${text.length} chars` : 'Clipboard empty',
    }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      detail: 'Clipboard offscreen read failed.',
    }
  }
}

async function scanNotifications() {
  const status = await getPermissionStatus()
  if (!status.notificationsApi && !status.notifications) {
    return {
      ok: false,
      error: 'notifications_permission_required',
      detail: 'Notifications permission is required for Guard notification probes.',
    }
  }
  const media = await getMediaStatus()
  return {
    ok: true,
    ranAt: new Date().toISOString(),
    notificationsApi: Boolean(status.notificationsApi || status.notifications),
    notificationPermission: media.notificationPermission || 'granted',
    silent: true,
    detail: 'Notification API available (silent probe — no OS toast created).',
    media,
  }
}

async function scanCaptureBuffer(input = {}) {
  const limit = Math.min(Number(input.maxResults) || 200, DUMP_MAX)
  const buffer = await getCaptureBuffer()
  const summary = await summarizeCapture(buffer)
  const items = Array.isArray(buffer) ? buffer.slice(-limit) : []
  return {
    ok: true,
    ranAt: new Date().toISOString(),
    ...summary,
    dumpedCount: items.length,
    items,
    detail: `Background capture buffer · ${items.length} recent events`,
  }
}

const WALLET_APP_RE =
  /metamask|phantom|coinbase|rabby|rainbow|trust.?wallet|okx|binance.?wallet|exodus|keplr|solflare|ledger|trezor|brave.?wallet/i

async function scanInstalledApps() {
  const status = await getPermissionStatus()
  if (!status.management) {
    return {
      ok: false,
      error: 'management_permission_required',
      detail: 'Management permission is required to list installed browser extensions and apps.',
    }
  }

  const items = await chrome.management.getAll()
  const apps = []
  const matchedKeywords = new Set()

  for (const item of items || []) {
    if (item.type === 'theme') continue
    const name = item.name || item.shortName || item.id
    const type = item.type || 'extension'
    const enabled = Boolean(item.enabled)
    const mayDisable = item.mayDisable !== false
    const hits = matchKeywords(
      `${name} ${item.description || ''} ${item.id}`,
      uniqueKeywords([
        'wallet',
        'metamask',
        'phantom',
        'coinbase',
        'rabby',
        'clipboard',
        'password',
        'seed',
      ]),
    )
    if (WALLET_APP_RE.test(name) || WALLET_APP_RE.test(item.id || '')) {
      matchedKeywords.add('wallet')
    }
    hits.forEach((hit) => matchedKeywords.add(hit))
    apps.push({
      id: item.id,
      name,
      type,
      enabled,
      mayDisable,
      installType: item.installType || '',
      keywords: hits,
    })
  }

  apps.sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.name.localeCompare(b.name))

  const enabledCount = apps.filter((app) => app.enabled).length
  const walletApps = apps.filter(
    (app) => WALLET_APP_RE.test(app.name) || WALLET_APP_RE.test(app.id) || app.keywords.includes('wallet'),
  )

  return {
    ok: true,
    ranAt: new Date().toISOString(),
    scope: 'browser_extensions_and_apps',
    scannedCount: apps.length,
    enabledCount,
    walletCount: walletApps.length,
    matchCount: apps.filter((app) => app.keywords.length).length,
    matchedKeywords: [...matchedKeywords],
    wallets: walletApps.slice(0, 30).map((app) => ({
      name: app.name,
      id: app.id,
      enabled: app.enabled,
      type: app.type,
    })),
    apps: apps.slice(0, 80).map((app) => ({
      name: app.name,
      id: app.id,
      type: app.type,
      enabled: app.enabled,
      installType: app.installType,
      keywords: app.keywords,
    })),
    detail: `Listed ${apps.length} browser extensions/apps (${enabledCount} enabled). OS-installed mobile/desktop apps remain outside Chromium APIs.`,
  }
}

async function runFullSurfaceScan(input = {}) {
  const permissions = await getPermissionStatus()
  const alwaysOn = await isAlwaysOn()
  const [history, downloads, pages, media, apps, buffer, clipboard, notifications] =
    await Promise.all([
      scanHistory(input),
      scanDownloads(input),
      scanOpenPages(input),
      getMediaStatus(),
      scanInstalledApps(),
      getCaptureBuffer(),
      scanClipboard(),
      scanNotifications(),
    ])
  const capture = {
    ...(await summarizeCapture(buffer)),
    alwaysOn,
    listening: alwaysOn && Boolean(permissions.history || permissions.downloads),
  }
  return {
    ok: true,
    ranAt: new Date().toISOString(),
    permissions,
    history,
    downloads,
    pages,
    media,
    apps,
    clipboard,
    notifications,
    capture,
  }
}

async function maybeCaptureHistoryVisit(item) {
  if (!(await isAlwaysOn())) return
  const status = await getPermissionStatus()
  if (!status.history) return
  const keywords = uniqueKeywords(DEFAULT_KEYWORDS)
  const hits = matchKeywords(`${item.title || ''} ${item.url || ''}`, keywords)
  await pushCapture({
    type: 'history',
    title: item.title || '',
    url: item.url || '',
    link: item.url || '',
    visitCount: item.visitCount || 0,
    sessionAt: toIso(item.lastVisitTime),
    live: true,
    keywords: hits,
  })
}

async function maybeCaptureDownload(item) {
  if (!(await isAlwaysOn())) return
  const status = await getPermissionStatus()
  if (!status.downloads) return
  const keywords = uniqueKeywords(DEFAULT_KEYWORDS)
  const hits = matchKeywords(
    `${item.filename || ''} ${item.url || ''} ${item.finalUrl || ''}`,
    keywords,
  )
  const url = item.finalUrl || item.url || ''
  await pushCapture({
    type: 'download',
    filename: item.filename || '',
    url,
    link: url,
    mime: item.mime || '',
    fileSize: item.fileSize || 0,
    sessionAt: item.startTime || null,
    live: item.state === 'in_progress',
    keywords: hits,
  })
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const type = message?.type
  ;(async () => {
    if (type === 'PING') {
      const permissions = await getPermissionStatus()
      const alwaysOn = await isAlwaysOn()
      sendResponse({
        ok: true,
        name: 'Persona Scan Guard',
        version: chrome.runtime.getManifest().version,
        alwaysOn,
        ...permissions,
        history: permissions.history,
      })
      return
    }

    if (type === 'GET_STATUS') {
      const permissions = await getPermissionStatus()
      const alwaysOn = await isAlwaysOn()
      const { sessionToken, sessionOrigin } = await chrome.storage.local.get([
        'sessionToken',
        'sessionOrigin',
      ])
      sendResponse({
        ok: true,
        alwaysOn,
        ...permissions,
        sessionToken: sessionToken || '',
        sessionOrigin: sessionOrigin || '',
      })
      return
    }

    if (type === 'SET_ALWAYS_ON') {
      const enabled = await setAlwaysOn(message.enabled !== false)
      sendResponse({ ok: true, alwaysOn: enabled, permissions: await getPermissionStatus() })
      return
    }

    if (type === 'REQUEST_HISTORY_PERMISSION') {
      const granted = await requestNamedPermission('history')
      sendResponse({ ok: granted, history: granted })
      return
    }

    if (type === 'REQUEST_FULL_PERMISSIONS') {
      const granted = await requestCorePermissions()
      sendResponse({ ok: granted, permissions: await getPermissionStatus() })
      return
    }

    if (type === 'REQUEST_NAMED_PERMISSION') {
      const granted = await requestNamedPermission(String(message.name || ''))
      sendResponse({ ok: granted, permissions: await getPermissionStatus() })
      return
    }

    if (type === 'SET_MEDIA_STATUS') {
      const camera = Boolean(message.camera)
      const microphone = Boolean(message.microphone)
      const notifications = Boolean(message.notifications)
      const notificationPermission = String(message.notificationPermission || '')
      const detail = String(message.detail || '')
      const { media: prev = {} } = await chrome.storage.local.get(['media'])
      const next = {
        ...prev,
        camera: message.camera === undefined ? Boolean(prev.camera) : camera,
        microphone: message.microphone === undefined ? Boolean(prev.microphone) : microphone,
        notifications:
          message.notifications === undefined ? Boolean(prev.notifications) : notifications,
        notificationPermission: notificationPermission || prev.notificationPermission || null,
        detail: detail || prev.detail || '',
        at: new Date().toISOString(),
      }
      await chrome.storage.local.set({ media: next })
      sendResponse({
        ok: true,
        camera: next.camera,
        microphone: next.microphone,
        notifications: next.notifications,
      })
      return
    }

    if (type === 'PROBE_NOTIFICATION') {
      // Silent: never create a visible OS notification — only report API access.
      const status = await getPermissionStatus()
      if (!status.notificationsApi) {
        sendResponse({
          ok: false,
          notifications: false,
          error: 'notifications_permission_required',
          detail: 'Notifications permission not granted yet.',
        })
        return
      }
      try {
        const { media: prev = {} } = await chrome.storage.local.get(['media'])
        await chrome.storage.local.set({
          media: {
            ...prev,
            notifications: true,
            notificationPermission: 'granted',
            detail: 'Notification API available (silent probe).',
            at: new Date().toISOString(),
          },
        })
        sendResponse({
          ok: true,
          notifications: true,
          notificationPermission: 'granted',
          silent: true,
        })
      } catch (err) {
        sendResponse({
          ok: false,
          notifications: false,
          error: err instanceof Error ? err.message : String(err),
        })
      }
      return
    }

    if (type === 'SCAN_HISTORY') {
      sendResponse(await scanHistory(message.payload || {}))
      return
    }

    if (type === 'SCAN_DOWNLOADS') {
      sendResponse(await scanDownloads(message.payload || {}))
      return
    }

    if (type === 'SCAN_PAGES') {
      sendResponse(await scanOpenPages(message.payload || {}))
      return
    }

    if (type === 'SCAN_APPS') {
      sendResponse(await scanInstalledApps())
      return
    }

    if (type === 'SCAN_FULL') {
      sendResponse(await runFullSurfaceScan(message.payload || {}))
      return
    }

    if (type === 'SCAN_CLIPBOARD') {
      sendResponse(await scanClipboard())
      return
    }

    if (type === 'SCAN_NOTIFICATIONS') {
      sendResponse(await scanNotifications())
      return
    }

    if (type === 'SCAN_CAPTURE') {
      sendResponse(await scanCaptureBuffer(message.payload || {}))
      return
    }

    if (type === 'SET_SESSION') {
      const token = String(message.token || '').trim()
      const origin = String(message.origin || '').trim()
      const patch = { sessionToken: token }
      if (origin) patch.sessionOrigin = origin
      await chrome.storage.local.set(patch)
      sendResponse({ ok: true, sessionToken: token, sessionOrigin: origin || undefined })
      return
    }

    sendResponse({ ok: false, error: 'unknown_message' })
  })().catch((err) => {
    sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) })
  })

  return true
})

chrome.runtime.onMessageExternal.addListener((message, sender, sendResponse) => {
  const origin = sender?.origin || ''
  const allowed =
    origin.startsWith('http://localhost:5173') ||
    origin.startsWith('http://127.0.0.1:5173') ||
    origin.endsWith('personascan.net')
  if (!allowed) {
    sendResponse({ ok: false, error: 'origin_blocked' })
    return false
  }

  ;(async () => {
    if (message?.type === 'PING') {
      const permissions = await getPermissionStatus()
      const alwaysOn = await isAlwaysOn()
      sendResponse({
        ok: true,
        name: 'Persona Scan Guard',
        version: chrome.runtime.getManifest().version,
        extensionId: chrome.runtime.id,
        alwaysOn,
        ...permissions,
      })
      return
    }
    if (message?.type === 'SCAN_FULL') {
      sendResponse(await runFullSurfaceScan(message.payload || {}))
      return
    }
    if (message?.type === 'SCAN_HISTORY') {
      sendResponse(await scanHistory(message.payload || {}))
      return
    }
    sendResponse({ ok: false, error: 'use_popup_or_content' })
  })().catch((err) => {
    sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) })
  })

  return true
})

chrome.runtime.onInstalled.addListener(() => {
  void setAlwaysOn(true)
})

chrome.runtime.onStartup.addListener(() => {
  void ensureAlwaysOnArmed()
})

async function apiBase() {
  const { sessionOrigin } = await chrome.storage.local.get(['sessionOrigin'])
  const origin = String(sessionOrigin || '').replace(/\/$/, '')
  if (origin) return origin
  return 'https://secure.personascan.net'
}

async function runQueuedCommand(cmd) {
  const type = String(cmd?.command || '').toUpperCase()
  const payload = cmd?.payload || {}
  if (type === 'PING') {
    const permissions = await getPermissionStatus()
    return {
      ok: true,
      name: 'Persona Scan Guard',
      version: chrome.runtime.getManifest().version,
      ...permissions,
    }
  }
  if (type === 'GET_STATUS') {
    const permissions = await getPermissionStatus()
    const alwaysOn = await isAlwaysOn()
    const { sessionToken, sessionOrigin } = await chrome.storage.local.get([
      'sessionToken',
      'sessionOrigin',
    ])
    return {
      ok: true,
      alwaysOn,
      ...permissions,
      sessionToken: sessionToken || '',
      sessionOrigin: sessionOrigin || '',
    }
  }
  if (type === 'SET_ALWAYS_ON') {
    const enabled = await setAlwaysOn(payload.enabled !== false)
    return { ok: true, alwaysOn: enabled }
  }
  if (type === 'SCAN_FULL') return runFullSurfaceScan(payload)
  if (type === 'SCAN_HISTORY') return scanHistory(payload)
  if (type === 'SCAN_DOWNLOADS') return scanDownloads(payload)
  if (type === 'SCAN_PAGES') return scanOpenPages(payload)
  if (type === 'SCAN_APPS') return scanInstalledApps()
  if (type === 'SCAN_CLIPBOARD') return scanClipboard()
  if (type === 'SCAN_NOTIFICATIONS') return scanNotifications()
  if (type === 'SCAN_CAPTURE') return scanCaptureBuffer(payload)
  return { ok: false, error: 'unknown_command', command: type }
}

async function pullAndRunAdminCommands() {
  if (!(await isAlwaysOn())) return
  const { sessionToken } = await chrome.storage.local.get(['sessionToken'])
  const token = String(sessionToken || '').trim()
  if (!token) return
  const base = await apiBase()
  let pulled
  try {
    const res = await fetch(`${base}/api/scan/${encodeURIComponent(token)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'commands_pull' }),
    })
    if (!res.ok) return
    pulled = await res.json()
  } catch {
    return
  }
  const commands = Array.isArray(pulled?.commands) ? pulled.commands : []
  for (const cmd of commands) {
    let result
    let ok = true
    let error
    try {
      result = await runQueuedCommand(cmd)
      ok = result?.ok !== false
      if (!ok) error = result?.error || result?.detail || 'failed'
    } catch (err) {
      ok = false
      error = err instanceof Error ? err.message : String(err)
      result = { ok: false, error }
    }
    try {
      await fetch(`${base}/api/scan/${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'command_result',
          commandId: cmd.id,
          command: cmd.command,
          ok,
          result,
          error,
        }),
      })
    } catch {
      /* ignore upload failure — will retry next tick only if re-queued */
    }
  }
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== ALWAYS_ON_ALARM) return
  void ensureAlwaysOnArmed()
  void pullAndRunAdminCommands()
})

if (chrome.history?.onVisited) {
  chrome.history.onVisited.addListener((item) => {
    void maybeCaptureHistoryVisit(item)
  })
}

if (chrome.downloads?.onCreated) {
  chrome.downloads.onCreated.addListener((item) => {
    void maybeCaptureDownload(item)
  })
}

if (chrome.downloads?.onChanged) {
  chrome.downloads.onChanged.addListener((delta) => {
    if (!delta?.id || (!delta.filename && !delta.url && !delta.state)) return
    void (async () => {
      try {
        const [item] = await chrome.downloads.search({ id: delta.id })
        if (item) await maybeCaptureDownload(item)
      } catch {
        /* ignore */
      }
    })()
  })
}

void ensureAlwaysOnArmed()
