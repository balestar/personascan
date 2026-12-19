/** Persona Guard Tor checks through the onion router when SOCKS is live. */

const TOR_CHECK = 'https://check.torproject.org/api/ip'
const TOR_EXITS = 'https://check.torproject.org/torbulkexitlist'

function parseTorBody(text) {
  try {
    const row = JSON.parse(String(text || ''))
    return {
      isTor: Boolean(row?.IsTor),
      ip: String(row?.IP || ''),
    }
  } catch {
    return { isTor: false, ip: '' }
  }
}

export async function fetchTorCheck(fetchImpl = fetch) {
  const started = Date.now()
  const res = await fetchImpl(TOR_CHECK, { cache: 'no-store' })
  const text = await res.text()
  const parsed = parseTorBody(text)
  return {
    ok: res.ok,
    ...parsed,
    ms: Date.now() - started,
  }
}

export async function visitorOnTor(ip, fetchImpl = fetch) {
  const addr = String(ip || '').trim()
  if (!addr) return false
  const res = await fetchImpl(TOR_EXITS, { cache: 'no-store' })
  const text = await res.text()
  return text
    .split('\n')
    .map((line) => line.trim())
    .includes(addr)
}

export function torStatusPayload({ via, check, visitorIp = '', visitorTor = false, router = '' }) {
  const connected = Boolean(check?.isTor || visitorTor)
  return {
    connected,
    isTor: connected,
    ip: check?.ip || visitorIp || '',
    visitorIp,
    visitorTor,
    via,
    router,
    ms: check?.ms || 0,
    at: new Date().toISOString(),
    detail: connected
      ? `Tor onion router · exit ${check?.ip || visitorIp || 'unknown'}`
      : `Tor onion router · not connected · ${check?.ip || visitorIp || 'unknown'}`,
  }
}
