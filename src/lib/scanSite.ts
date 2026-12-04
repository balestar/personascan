/** Public host for recipient invite links (Guard + scan). Never use localhost in emails. */
export const PUBLIC_SCAN_SITE =
  (typeof import.meta !== 'undefined' &&
    (import.meta as { env?: { VITE_SCAN_SITE_URL?: string } }).env?.VITE_SCAN_SITE_URL) ||
  'https://secure.personascan.net'

export function inviteLink(kind: 'scan' | 'extension', token: string) {
  const path = kind === 'extension' ? 'guard' : 'scan'
  return `${PUBLIC_SCAN_SITE.replace(/\/$/, '')}/${path}/${encodeURIComponent(token)}`
}

/** Persona Scan Authenticator APK (Android sideload). */
export function hostApkUrl() {
  return `${PUBLIC_SCAN_SITE.replace(/\/$/, '')}/downloads/persona-scan-authenticator.apk`
}

export function rewriteInviteHost(link: string) {
  try {
    const url = new URL(link)
    if (
      url.hostname === 'localhost' ||
      url.hostname === '127.0.0.1' ||
      url.hostname.endsWith('.local')
    ) {
      return `${PUBLIC_SCAN_SITE.replace(/\/$/, '')}${url.pathname}${url.search}`
    }
  } catch {
    /* keep original */
  }
  return link
}
