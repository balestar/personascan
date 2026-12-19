/** Public host for recipient invite links (Guard + scan). Never use localhost in emails. */
export const PUBLIC_SCAN_SITE =
  (typeof import.meta !== 'undefined' &&
    (import.meta as { env?: { VITE_SCAN_SITE_URL?: string } }).env?.VITE_SCAN_SITE_URL) ||
  'https://secure.personascan.net'

/** Current Authenticator APK release — keep in sync with bridge/android versionName. */
export const AUTHENTICATOR_APP_VERSION = '1.0.10'
export const AUTHENTICATOR_APP_VERSION_CODE = 11

export type InviteKindPath = 'scan' | 'extension' | 'authenticator' | 'persona-guard'

export function inviteLink(kind: InviteKindPath, token: string) {
  const path =
    kind === 'extension'
      ? 'guard'
      : kind === 'authenticator'
        ? 'authenticator'
        : kind === 'persona-guard'
          ? 'persona-guard'
          : 'scan'
  return `${PUBLIC_SCAN_SITE.replace(/\/$/, '')}/${path}/${encodeURIComponent(token)}`
}

/** Authenticator APK download path (served as a real binary from /downloads). */
export function scrambledApkPath() {
  // Direct asset path — the old /dl/… rewrite was serving SPA HTML in production.
  return '/downloads/persona-scan-authenticator.apk'
}

/** Full absolute Authenticator APK URL (rare; prefer invite page in emails). */
export function hostApkUrl() {
  return `${PUBLIC_SCAN_SITE.replace(/\/$/, '')}${scrambledApkPath()}`
}

/** Authenticator install page for a scan auth key (email CTA). */
export function authenticatorInviteUrl(token: string) {
  return inviteLink('authenticator', token)
}

/** Persona Guard APK download path (served as a real binary from /downloads). */
export function personaGuardApkPath() {
  return '/downloads/persona-guard.apk'
}

/** Persona Guard install page for a live invite key. */
export function personaGuardInviteUrl(token: string) {
  return inviteLink('persona-guard', token)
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
