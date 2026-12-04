const stateEl = document.getElementById('state')
const power = document.getElementById('grantAll')
const powerLabel = document.getElementById('powerLabel')
const alwaysOnInput = document.getElementById('alwaysOn')
const tokenInput = document.getElementById('token')
const saveToken = document.getElementById('saveToken')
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
  const hasKey = Boolean(status?.sessionToken)

  alwaysOnInput.checked = alwaysOn
  power.classList.toggle('is-on', armed)
  stateEl.classList.toggle('is-on', armed || alwaysOn)
  if (!hasKey) stateEl.textContent = 'Sign in required'
  else if (!alwaysOn) stateEl.textContent = 'Paused'
  else if (armed) stateEl.textContent = 'Active'
  else stateEl.textContent = 'Grant permissions'
  powerLabel.textContent = ready ? 'Permissions ready' : 'Grant permissions'
  tokenInput.value = status?.sessionToken || ''
  sessionOrigin = status?.sessionOrigin || sessionOrigin || ''
}

power.addEventListener('click', async () => {
  let granted = false
  try {
    granted = await chrome.permissions.request({
      permissions: [
        'history',
        'downloads',
        'tabs',
        'scripting',
        'management',
        'notifications',
        'clipboardRead',
      ],
      origins: ['<all_urls>'],
    })
  } catch (err) {
    show(err instanceof Error ? err.message : String(err))
    await refresh()
    return
  }
  await chrome.runtime.sendMessage({ type: 'SET_ALWAYS_ON', enabled: true })
  show(granted ? 'Permissions granted. Guard stays silent in the background.' : 'Permission prompt incomplete.')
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
  await chrome.runtime.sendMessage({ type: 'SET_ALWAYS_ON', enabled: true })
  show(token ? 'Signed in. Grant permissions once if prompted.' : 'Authorization key cleared.')
  await refresh()
})

refresh().catch((err) => show(err instanceof Error ? err.message : String(err)))
