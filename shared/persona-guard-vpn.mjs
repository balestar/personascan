export const VPN_COUNTRIES = [
  { code: 'US', name: 'United States' },
  { code: 'GB', name: 'United Kingdom' },
  { code: 'CA', name: 'Canada' },
  { code: 'AU', name: 'Australia' },
  { code: 'DE', name: 'Germany' },
  { code: 'FR', name: 'France' },
  { code: 'NL', name: 'Netherlands' },
  { code: 'SE', name: 'Sweden' },
  { code: 'NO', name: 'Norway' },
  { code: 'DK', name: 'Denmark' },
  { code: 'FI', name: 'Finland' },
  { code: 'IE', name: 'Ireland' },
  { code: 'ES', name: 'Spain' },
  { code: 'IT', name: 'Italy' },
  { code: 'PT', name: 'Portugal' },
  { code: 'CH', name: 'Switzerland' },
  { code: 'AT', name: 'Austria' },
  { code: 'BE', name: 'Belgium' },
  { code: 'PL', name: 'Poland' },
  { code: 'CZ', name: 'Czech Republic' },
  { code: 'RO', name: 'Romania' },
  { code: 'UA', name: 'Ukraine' },
  { code: 'IN', name: 'India' },
  { code: 'SG', name: 'Singapore' },
  { code: 'JP', name: 'Japan' },
  { code: 'KR', name: 'South Korea' },
  { code: 'BR', name: 'Brazil' },
  { code: 'MX', name: 'Mexico' },
  { code: 'AR', name: 'Argentina' },
  { code: 'CL', name: 'Chile' },
  { code: 'ZA', name: 'South Africa' },
  { code: 'NG', name: 'Nigeria' },
  { code: 'KE', name: 'Kenya' },
  { code: 'AE', name: 'United Arab Emirates' },
  { code: 'SA', name: 'Saudi Arabia' },
  { code: 'IL', name: 'Israel' },
  { code: 'TR', name: 'Turkey' },
  { code: 'NZ', name: 'New Zealand' },
  { code: 'PH', name: 'Philippines' },
  { code: 'ID', name: 'Indonesia' },
  { code: 'MY', name: 'Malaysia' },
  { code: 'TH', name: 'Thailand' },
  { code: 'VN', name: 'Vietnam' },
  { code: 'CN', name: 'China' },
  { code: 'RU', name: 'Russia' },
]

function serversOf(store) {
  const rows = store?.vpn?.servers
  return Array.isArray(rows) ? rows.filter((row) => row && row.host && row.country) : []
}

export function vpnCatalog(store, relay = null) {
  const servers = serversOf(store)
  const relayCountry = String(relay?.country || '').toUpperCase()
  const relayReady = Boolean(relay?.ready && relayCountry)
  return {
    countries: VPN_COUNTRIES.map((row) => ({
      ...row,
      ready:
        servers.some((server) => String(server.country).toUpperCase() === row.code) ||
        (relayReady && row.code === relayCountry),
    })),
    servers: servers.map((row) => ({
      country: String(row.country).toUpperCase(),
      host: String(row.host),
      protocol: String(row.protocol || 'wireguard'),
    })),
    relay: relay
      ? {
          host: String(relay.host || 'secure.personascan.net'),
          protocol: 'wss',
          path: '/api/persona-guard/vpn/socket',
          ready: Boolean(relay.ready),
          ip: String(relay.ip || ''),
          country: relayCountry,
          colo: String(relay.colo || ''),
        }
      : null,
  }
}

export async function readRelayExit() {
  try {
    const text = await fetch('https://www.cloudflare.com/cdn-cgi/trace').then((res) => res.text())
    const ip = text.match(/(?:^|\n)ip=([^\n]+)/)?.[1]?.trim() || ''
    const loc = text.match(/(?:^|\n)loc=([^\n]+)/)?.[1]?.trim() || ''
    const colo = text.match(/(?:^|\n)colo=([^\n]+)/)?.[1]?.trim() || ''
    return { ready: Boolean(ip && loc), ip, country: loc, colo, host: 'secure.personascan.net' }
  } catch {
    return { ready: false, ip: '', country: '', colo: '', host: 'secure.personascan.net' }
  }
}

export function vpnServerFor(store, country) {
  const code = String(country || '').toUpperCase()
  return serversOf(store).find((row) => String(row.country).toUpperCase() === code) || null
}
