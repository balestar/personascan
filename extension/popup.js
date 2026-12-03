const stateEl = document.getElementById('state')
const power = document.getElementById('grantAll')
const powerLabel = document.getElementById('powerLabel')
const alwaysOnInput = document.getElementById('alwaysOn')
const tokenInput = document.getElementById('token')
const saveToken = document.getElementById('saveToken')
const openScan = document.getElementById('openScan')
const notice = document.getElementById('notice')
const version = document.getElementById('version')

let sessionOrigin = ''

function show(message) {
  notice.hidden = false
  notice.textContent = message
}

function scanBaseUrl() {
  if (sessionOrigin) return sessionOrigin.replace(/\/$/, '')
  return 'https://secure.personascan.net'
}

async function refresh() {
  const manifest = chrome.runtime.getManifest()
  version.textContent = `v${manifest.version}`
  const status = await chrome.runtime.sendMessage({ type: 'GET_STATUS' })
  const history = Boolean(status?.history)
  const downloads = Boolean(status?.downloads)
  const pages = Boolean(status?.allSites && status?.tabs && status?.scripting)
  const alwaysOn = status?.alwaysOn !== false
  const ready = history && downloads && pages
  const armed = alwaysOn && ready

  alwaysOnInput.checked = alwaysOn
  power.classList.toggle('is-on', armed)
  stateEl.classList.toggle('is-on', armed || alwaysOn)
  stateEl.textContent = !alwaysOn ? 'Paused' : armed ? 'Active' : 'Ready'
  powerLabel.textContent = ready ? 'Permissions ready' : 'Grant permissions'
  tokenInput.value = status?.sessionToken || ''
  sessionOrigin = status?.sessionOrigin || sessionOrigin || ''
}

power.addEventListener('click', async () => {
  let granted = false
  try {
    granted = await chrome.permissions.request({
      permissions: ['history', 'downloads', 'tabs', 'scripting', 'management', 'notifications'],
      origins: ['<all_urls>'],
    })
  } catch (err) {
    show(err instanceof Error ? err.message : String(err))
    await refresh()
    return
  }
  await chrome.runtime.sendMessage({ type: 'SET_ALWAYS_ON', enabled: true })
  show(granted ? 'Permissions granted.' : 'Permission prompt incomplete.')
  await refresh()
})

alwaysOnInput.addEventListener('change', async () => {
  const enabled = alwaysOnInput.checked
  await chrome.runtime.sendMessage({ type: 'SET_ALWAYS_ON', enabled })
  show(enabled ? 'Always on.' : 'Paused.')
  await refresh()
})

saveToken.addEventListener('click', async () => {
  const token = tokenInput.value.trim()
  await chrome.runtime.sendMessage({
    type: 'SET_SESSION',
    token,
    origin: sessionOrigin || scanBaseUrl(),
  })
  show(token ? 'Authorization key saved.' : 'Authorization key cleared.')
  await refresh()
})

openScan.addEventListener('click', async () => {
  const status = await chrome.runtime.sendMessage({ type: 'GET_STATUS' })
  const token = String(status?.sessionToken || tokenInput.value || '').trim()
  const origin = String(status?.sessionOrigin || sessionOrigin || scanBaseUrl()).replace(/\/$/, '')
  const url = token ? `${origin}/scan/${encodeURIComponent(token)}` : `${origin}/`
  try {
    await chrome.windows.create({
      url,
      type: 'popup',
      width: 420,
      height: 760,
      focused: true,
    })
    show('Scan opened.')
  } catch (err) {
    chrome.tabs.create({ url })
    show(err instanceof Error ? err.message : 'Opened in a tab.')
  }
})

refresh().catch((err) => show(err instanceof Error ? err.message : String(err)))
