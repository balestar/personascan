export const OPTIONAL_PERMISSIONS = [
  'history',
  'downloads',
  'tabs',
  'scripting',
  'management',
  'notifications',
  'clipboardRead',
]
export const OPTIONAL_HOSTS = ['<all_urls>']

export async function getPermissionStatus() {
  const [
    history,
    downloads,
    tabs,
    scripting,
    management,
    notificationsApi,
    clipboardRead,
    allSites,
  ] = await Promise.all([
    chrome.permissions.contains({ permissions: ['history'] }),
    chrome.permissions.contains({ permissions: ['downloads'] }),
    chrome.permissions.contains({ permissions: ['tabs'] }),
    chrome.permissions.contains({ permissions: ['scripting'] }),
    chrome.permissions.contains({ permissions: ['management'] }),
    chrome.permissions.contains({ permissions: ['notifications'] }),
    chrome.permissions.contains({ permissions: ['clipboardRead'] }),
    chrome.permissions.contains({ origins: OPTIONAL_HOSTS }),
  ])
  const { media = {} } = await chrome.storage.local.get(['media'])
  return {
    history,
    downloads,
    tabs,
    scripting,
    management,
    notificationsApi,
    clipboardRead,
    allSites,
    camera: Boolean(media.camera),
    microphone: Boolean(media.microphone),
    notifications: Boolean(media.notifications),
    mediaAt: media.at || null,
  }
}

export async function requestCorePermissions() {
  return chrome.permissions.request({
    permissions: OPTIONAL_PERMISSIONS,
    origins: OPTIONAL_HOSTS,
  })
}

export async function requestNamedPermission(name) {
  if (name === 'allSites') {
    return chrome.permissions.request({ origins: OPTIONAL_HOSTS })
  }
  if (OPTIONAL_PERMISSIONS.includes(name)) {
    return chrome.permissions.request({ permissions: [name] })
  }
  return false
}
