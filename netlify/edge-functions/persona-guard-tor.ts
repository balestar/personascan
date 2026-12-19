import type { Config, Context } from '@netlify/edge-functions'

const TOR_CHECK = 'https://check.torproject.org/api/ip'
const TOR_EXITS = 'https://check.torproject.org/torbulkexitlist'

export default async (request: Request, context: Context) => {
  if (request.method !== 'GET') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 })
  }
  const visitorIp = String(context.ip || request.headers.get('x-forwarded-for') || '')
    .split(',')[0]
    .trim()
  const started = Date.now()
  const [exitText, checkText] = await Promise.all([
    fetch(TOR_EXITS, { cache: 'no-store' }).then((res) => res.text()).catch(() => ''),
    fetch(TOR_CHECK, { cache: 'no-store' }).then((res) => res.text()).catch(() => ''),
  ])
  const visitorTor = Boolean(visitorIp && exitText.split('\n').map((line) => line.trim()).includes(visitorIp))
  let checkIp = ''
  let checkTor = false
  try {
    const row = JSON.parse(checkText || '{}') as { IsTor?: boolean; IP?: string }
    checkTor = Boolean(row.IsTor)
    checkIp = String(row.IP || '')
  } catch {
    checkTor = false
  }
  const connected = visitorTor
  const ip = visitorTor ? visitorIp : checkIp
  return Response.json({
    connected,
    isTor: connected,
    ip,
    visitorIp,
    visitorTor,
    via: visitorTor ? 'onion-router' : 'direct',
    router: 'tor-exit-list',
    ms: Date.now() - started,
    at: new Date().toISOString(),
    detail: connected ? `Tor onion router · exit ${ip || 'unknown'}` : `Tor onion router · not connected · ${ip || visitorIp || 'unknown'}`,
    checkTor,
  })
}

export const config: Config = { path: '/api/persona-guard/tor' }
