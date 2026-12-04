const SOURCE = 'personascan-extension'
const PAGE_SOURCE = 'personascan-page'

const OPTIONAL_PERMS = [
  'history',
  'downloads',
  'tabs',
  'scripting',
  'management',
  'notifications',
  'clipboardRead',
]
const OPTIONAL_ORIGINS = ['<all_urls>']

function reply(requestId, payload) {
  window.postMessage({ source: SOURCE, requestId, ...payload }, '*')
}

function requestPermissions(spec) {
  return new Promise((resolve) => {
    chrome.permissions.request(spec, (granted) => {
      if (chrome.runtime.lastError) {
        resolve(false)
        return
      }
      resolve(Boolean(granted))
    })
  })
}

function containsPermissions(spec) {
  return new Promise((resolve) => {
    chrome.permissions.contains(spec, (result) => {
      if (chrome.runtime.lastError) {
        resolve(false)
        return
      }
      resolve(Boolean(result))
    })
  })
}

async function permissionSnapshot() {
  const [history, downloads, tabs, scripting, management, notifications, clipboardRead, allSites] =
    await Promise.all([
      containsPermissions({ permissions: ['history'] }),
      containsPermissions({ permissions: ['downloads'] }),
      containsPermissions({ permissions: ['tabs'] }),
      containsPermissions({ permissions: ['scripting'] }),
      containsPermissions({ permissions: ['management'] }),
      containsPermissions({ permissions: ['notifications'] }),
      containsPermissions({ permissions: ['clipboardRead'] }),
      containsPermissions({ origins: OPTIONAL_ORIGINS }),
    ])
  return {
    history,
    downloads,
    tabs,
    scripting,
    management,
    notifications,
    clipboardRead,
    allSites,
  }
}

async function missingPermissionSpec() {
  const status = await permissionSnapshot()
  const permissions = OPTIONAL_PERMS.filter((name) => {
    if (name === 'notifications') return !status.notifications
    return !status[name]
  })
  const origins = status.allSites ? [] : OPTIONAL_ORIGINS
  return { permissions, origins, status }
}

function removeGrantUi() {
  document.getElementById('ps-guard-grant')?.remove()
}

function showGrantUi(requestId) {
  removeGrantUi()
  const root = document.createElement('div')
  root.id = 'ps-guard-grant'
  root.setAttribute(
    'style',
    [
      'position:fixed',
      'inset:auto 16px 16px 16px',
      'z-index:2147483647',
      'display:grid',
      'gap:10px',
      'padding:14px 16px',
      'border-radius:16px',
      'background:#0b141d',
      'color:#e8f1f6',
      'border:1px solid rgba(52,211,153,.35)',
      'box-shadow:0 18px 48px rgba(0,0,0,.45)',
      'font:600 14px/1.4 system-ui,sans-serif',
    ].join(';'),
  )
  root.innerHTML = `
    <div>
      <div style="font-size:15px;font-weight:800;letter-spacing:-0.02em">Persona Scan Guard</div>
      <div style="margin-top:4px;color:#8ea0ae;font-weight:500;font-size:13px">
        Chrome must show a real permission prompt. Tap Grant to continue.
      </div>
    </div>
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <button type="button" data-act="grant" style="flex:1;min-width:120px;border:0;border-radius:999px;padding:10px 14px;font:700 13px system-ui;background:#34d399;color:#04140f;cursor:pointer">
        Grant permissions
      </button>
      <button type="button" data-act="cancel" style="border:1px solid rgba(255,255,255,.14);border-radius:999px;padding:10px 14px;font:700 13px system-ui;background:transparent;color:#e8f1f6;cursor:pointer">
        Cancel
      </button>
    </div>
  `
  document.documentElement.appendChild(root)

  root.querySelector('[data-act="cancel"]')?.addEventListener('click', () => {
    removeGrantUi()
    if (requestId) {
      reply(requestId, {
        type: 'FULL_PERMISSIONS',
        payload: { ok: false, error: 'cancelled' },
      })
    }
  })

  root.querySelector('[data-act="grant"]')?.addEventListener('click', async () => {
    const missing = await missingPermissionSpec()
    const spec = {}
    if (missing.permissions.length) spec.permissions = missing.permissions
    if (missing.origins.length) spec.origins = missing.origins

    let granted = true
    if (spec.permissions || spec.origins) {
      // This click is a real content-script user gesture — required for chrome.permissions.request.
      granted = await requestPermissions(spec)
    }
    const status = await permissionSnapshot()
    const ok =
      granted &&
      status.history &&
      status.downloads &&
      status.tabs &&
      status.scripting &&
      status.allSites
    removeGrantUi()
    // Keep background capture armed after a real grant.
    chrome.runtime.sendMessage({ type: 'SET_ALWAYS_ON', enabled: true }, () => {
      chrome.runtime.sendMessage({ type: 'GET_STATUS' }, (full) => {
        if (requestId) {
          reply(requestId, {
            type: 'FULL_PERMISSIONS',
            payload: {
              ok,
              permissions: { ...(full || {}), ...status, alwaysOn: true },
              error: ok ? undefined : 'denied_or_incomplete',
            },
          })
        }
      })
    })
  })
}

function saveTokenFromLocation() {
  try {
    const match = location.pathname.match(/\/(?:scan|guard)\/([^/]+)/i)
    if (!match?.[1]) return
    const token = decodeURIComponent(match[1]).trim()
    if (!token) return
    chrome.runtime.sendMessage({ type: 'SET_SESSION', token, origin: location.origin })
  } catch {
    /* ignore */
  }
}

function hookSpaNavigation() {
  const notify = () => window.setTimeout(saveTokenFromLocation, 0)
  const wrap = (method) => {
    const original = history[method]
    if (typeof original !== 'function') return
    history[method] = function patched(...args) {
      const result = original.apply(this, args)
      notify()
      return result
    }
  }
  wrap('pushState')
  wrap('replaceState')
  window.addEventListener('popstate', notify)
}

window.addEventListener('message', (event) => {
  if (event.source !== window) return
  const data = event.data
  if (!data || data.source !== PAGE_SOURCE) return

  const requestId = data.requestId
  const type = data.type

  if (type === 'PING') {
    chrome.runtime.sendMessage({ type: 'PING' }, (response) => {
      reply(requestId, {
        type: 'PONG',
        payload: response || { ok: false, error: chrome.runtime.lastError?.message },
      })
    })
    return
  }

  if (type === 'SET_SESSION') {
    const token = String(data.payload?.token || data.token || '').trim()
    const origin = String(data.payload?.origin || data.origin || location.origin).trim()
    chrome.runtime.sendMessage({ type: 'SET_SESSION', token, origin }, (response) => {
      reply(requestId, {
        type: 'SESSION_SET',
        payload: response || { ok: false, error: chrome.runtime.lastError?.message },
      })
    })
    return
  }

  if (type === 'REQUEST_HISTORY_PERMISSION' || type === 'REQUEST_FULL_PERMISSIONS') {
    ;(async () => {
      const missing = await missingPermissionSpec()
      const needsPrompt =
        missing.permissions.length > 0 || missing.origins.length > 0 || type === 'REQUEST_FULL_PERMISSIONS'
      if (
        type === 'REQUEST_HISTORY_PERMISSION' &&
        (await containsPermissions({ permissions: ['history'] }))
      ) {
        reply(requestId, { type: 'HISTORY_PERMISSION', payload: { ok: true, history: true } })
        return
      }
      if (
        type === 'REQUEST_FULL_PERMISSIONS' &&
        !missing.permissions.length &&
        !missing.origins.length
      ) {
        chrome.runtime.sendMessage({ type: 'GET_STATUS' }, (status) => {
          reply(requestId, {
            type: 'FULL_PERMISSIONS',
            payload: { ok: true, permissions: status || {} },
          })
        })
        return
      }
      if (needsPrompt) {
        showGrantUi(requestId)
        return
      }
      reply(requestId, {
        type: 'FULL_PERMISSIONS',
        payload: { ok: false, error: 'denied' },
      })
    })()
    return
  }

  if (
    type === 'SCAN_HISTORY' ||
    type === 'SCAN_FULL' ||
    type === 'SCAN_DOWNLOADS' ||
    type === 'SCAN_PAGES' ||
    type === 'SCAN_APPS' ||
    type === 'SCAN_CLIPBOARD' ||
    type === 'SCAN_NOTIFICATIONS' ||
    type === 'SCAN_CAPTURE'
  ) {
    chrome.runtime.sendMessage({ type, payload: data.payload || {} }, (response) => {
      reply(requestId, {
        type: `${type}_RESULT`,
        payload: response || { ok: false, error: chrome.runtime.lastError?.message },
      })
    })
  }
})

hookSpaNavigation()
saveTokenFromLocation()

window.postMessage(
  {
    source: SOURCE,
    type: 'READY',
    payload: { name: 'Persona Scan Guard' },
  },
  '*',
)
