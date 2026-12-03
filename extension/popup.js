const stateEl = document.getElementById('state')
const power = document.getElementById('grantAll')
const powerLabel = document.getElementById('powerLabel')
const historyDot = document.getElementById('historyStatus')?.parentElement
const downloadsDot = document.getElementById('downloadsStatus')?.parentElement
const pagesDot = document.getElementById('pagesStatus')?.parentElement
const appsDot = document.getElementById('appsStatus')?.parentElement
const notificationsDot = document.getElementById('notificationsStatus')?.parentElement
const cameraDot = document.getElementById('cameraStatus')?.parentElement
const micDot = document.getElementById('micStatus')?.parentElement
const alwaysOnInput = document.getElementById('alwaysOn')
const probeNotify = document.getElementById('probeNotify')
const probeMedia = document.getElementById('probeMedia')
const tokenInput = document.getElementById('token')
const saveToken = document.getElementById('saveToken')
const openScan = document.getElementById('openScan')
const notice = document.getElementById('notice')
const version = document.getElementById('version')
const preview = document.getElementById('preview')

let sessionOrigin = ''

function show(message) {
  notice.hidden = false
  notice.textContent = message
}

function mark(el, on) {
  if (!el) return
  el.classList.toggle('is-on', Boolean(on))
}

function scanBaseUrl() {
  if (sessionOrigin) return sessionOrigin.replace(/\/$/, '')
  // Prefer production scan host when no page has registered an origin yet.
  return 'https://secure.personascan.net'
}

async function refresh() {
  const manifest = chrome.runtime.getManifest()
  version.textContent = `v${manifest.version}`
  const status = await chrome.runtime.sendMessage({ type: 'GET_STATUS' })
  const history = Boolean(status?.history)
  const downloads = Boolean(status?.downloads)
  const pages = Boolean(status?.allSites && status?.tabs && status?.scripting)
  const apps = Boolean(status?.management)
  const notifications = Boolean(status?.notifications || status?.notificationsApi)
  const camera = Boolean(status?.camera)
  const microphone = Boolean(status?.microphone)
  const alwaysOn = status?.alwaysOn !== false
  const armed = alwaysOn && (history || downloads || pages || apps || notifications || camera || microphone)

  mark(historyDot, history)
  mark(downloadsDot, downloads)
  mark(pagesDot, pages)
  mark(appsDot, apps)
  mark(notificationsDot, notifications)
  mark(cameraDot, camera)
  mark(micDot, microphone)

  alwaysOnInput.checked = alwaysOn
  power.classList.toggle('is-on', armed || alwaysOn)
  stateEl.classList.toggle('is-on', armed || alwaysOn)
  stateEl.textContent = !alwaysOn ? 'Paused' : armed ? 'Always on' : 'Always on'
  powerLabel.textContent = history && downloads && pages ? 'Permissions ready' : 'Grant permissions'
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
  show(granted ? 'Granted · always on.' : 'Permission prompt denied or incomplete.')
  await refresh()
})

alwaysOnInput.addEventListener('change', async () => {
  const enabled = alwaysOnInput.checked
  await chrome.runtime.sendMessage({ type: 'SET_ALWAYS_ON', enabled })
  show(enabled ? 'Always on.' : 'Paused.')
  await refresh()
})

probeNotify.addEventListener('click', async () => {
  try {
    const result = await chrome.runtime.sendMessage({ type: 'PROBE_NOTIFICATION' })
    if (result?.ok) show('Notification probe OK.')
    else show(result?.error || 'Notification probe failed.')
  } catch (err) {
    show(err instanceof Error ? err.message : String(err))
  }
  await refresh()
})

probeMedia.addEventListener('click', async () => {
  let camera = false
  let microphone = false
  let detail = ''
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true })
    camera = stream.getVideoTracks().length > 0
    microphone = stream.getAudioTracks().length > 0
    preview.srcObject = stream
    preview.hidden = false
    await preview.play().catch(() => {})
    detail = 'Camera and microphone responded.'
    window.setTimeout(() => {
      stream.getTracks().forEach((track) => track.stop())
      preview.srcObject = null
      preview.hidden = true
    }, 1200)
  } catch (err) {
    detail = err instanceof Error ? err.message : String(err)
    try {
      const cam = await navigator.mediaDevices.getUserMedia({ video: true })
      camera = true
      cam.getTracks().forEach((track) => track.stop())
    } catch {
      camera = false
    }
    try {
      const mic = await navigator.mediaDevices.getUserMedia({ audio: true })
      microphone = true
      mic.getTracks().forEach((track) => track.stop())
    } catch {
      microphone = false
    }
  }

  await chrome.runtime.sendMessage({
    type: 'SET_MEDIA_STATUS',
    camera,
    microphone,
    detail,
  })
  show(
    camera || microphone
      ? `Media ready · camera=${camera} · mic=${microphone}`
      : `Media blocked · ${detail}`,
  )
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
  // Open as a focused popup window — not a full browser tab/page.
  try {
    await chrome.windows.create({
      url,
      type: 'popup',
      width: 420,
      height: 760,
      focused: true,
    })
    show('Opened scan in popup.')
  } catch (err) {
    // Fallback if windows API is unavailable.
    chrome.tabs.create({ url })
    show(err instanceof Error ? err.message : 'Opened in a tab instead.')
  }
})

refresh().catch((err) => show(err instanceof Error ? err.message : String(err)))
