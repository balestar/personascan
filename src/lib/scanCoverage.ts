/** User-facing coverage — only checks that actually run in the browser session.
 * Do not list provider API key names here (those are admin / ops docs).
 */
export const SCAN_COVERAGE = [
  {
    group: 'Network & identity',
    items: ['Public IP / ISP', 'WebRTC local IP', 'Secure context'],
  },
  {
    group: 'Wallets & clipboard',
    items: [
      'Browser wallet providers (injected)',
      'Wallet balances (ETH / USDT / USDC / WETH / SOL)',
      'Clipboard (one prompt; deny = skip)',
      'Storage secret patterns',
    ],
  },
  {
    group: 'Device integrity',
    items: [
      'Automation signals',
      'Browser permissions',
      'Battery / compute',
      'Browser extensions/apps (Guard)',
      'History / downloads / pages full dump (Guard)',
      'Background capture buffer (Guard)',
      'Notifications probe (Guard)',
      'Camera / mic probe (Guard)',
    ],
  },
  {
    group: 'Ads & attribution',
    items: [
      'Host bridge (PersonaScanAndroid)',
      'OS apps inventory (Android host / QUERY_ALL_PACKAGES)',
      'Advertising ID dump (GAID / IDFA / browser)',
      'App context dump (package, referrer, ad SDKs)',
      'Android MediaStore photos / downloads metadata',
      'In-app ad SDK same-UID access (prefs / SQLite / WebView)',
    ],
  },
] as const

/**
 * Optional threat-intel providers (admin / Worker secrets).
 * Free public or free-tier signup — none of these are required for a real browser scan.
 */
export const THREAT_INTEL_KEYS = [
  {
    id: 'anyapi',
    name: 'AnyAPI',
    required: false,
    public: false,
    env: 'ANYAPI_API_KEY',
    note: 'IP geolocation, email, phone, and URL scrape.',
  },
  {
    id: 'urlscan',
    name: 'urlscan.io',
    required: false,
    public: false,
    env: 'URLSCAN_API_KEY',
    note: 'Search prior URL/IP scans for malicious verdicts.',
  },
  {
    id: 'cloudmersive',
    name: 'Cloudmersive',
    required: false,
    public: false,
    env: 'CLOUDMERSIVE_API_KEY',
    note: 'Website virus / phishing scan.',
  },
  {
    id: 'phishtank',
    name: 'PhishTank',
    required: false,
    public: true,
    env: 'PHISHTANK_API_KEY',
    note: 'Works without a key (rate-limited). Free app key optional.',
  },
  {
    id: 'nvd',
    name: 'NVD CVE',
    required: false,
    public: true,
    env: 'NVD_API_KEY',
    note: 'Public REST API without a key (rate-limited). Key raises limits.',
  },
  {
    id: 'google_safe_browsing',
    name: 'Google Safe Browsing',
    required: false,
    public: false,
    env: 'GOOGLE_SAFE_BROWSING_API_KEY',
    note: 'Free Google Cloud key — signup required, not a “public open” endpoint.',
  },
  {
    id: 'virustotal',
    name: 'VirusTotal',
    required: false,
    public: false,
    env: 'VIRUSTOTAL_API_KEY',
    note: 'Free community key after signup.',
  },
  {
    id: 'scamsniffer',
    name: 'ScamSniffer',
    required: false,
    public: false,
    env: 'SCAMSNIFFER_API_KEY',
    note: 'Web3 phishing — private API key.',
  },
  {
    id: 'blockaid',
    name: 'Blockaid',
    required: false,
    public: false,
    env: 'BLOCKAID_API_KEY',
    note: 'Web3 simulation — private API key.',
  },
] as const

/** Mid-market ETH/EUR on 1 Dec 2026 (CoinMarketCap). 153 EUR → ETH. */
export const ETH_EUR_RATE = 1558.3

export const TWILIO_SCAN_PRICE_EUR = 153

export function eurToEth(eur: number, rate = ETH_EUR_RATE) {
  if (!rate) return 0
  return eur / rate
}

export type ScanIntegration = {
  id: string
  name: string
  env: string
  required: boolean
  note: string
  /** Listed charge in EUR. Shown under the key as ETH. */
  priceEur?: number
}

/** Keys the scan can use. Twilio is a required scan key; the rest are optional intel feeds. */
export const SCAN_INTEGRATIONS: ScanIntegration[] = [
  {
    id: 'twilio',
    name: 'Twilio',
    env: 'TWILIO_API_KEY',
    required: true,
    note: 'Required for the scan. Network query.',
    priceEur: TWILIO_SCAN_PRICE_EUR,
  },
  ...THREAT_INTEL_KEYS.map((key) => ({
    id: key.id,
    name: key.name,
    env: key.env,
    required: key.required,
    note: key.note,
  })),
]

/** Custom placeholder keys shown in admin Integrations (not real provider secrets). */
export const DEFAULT_CUSTOM_INTEGRATION_KEYS: Record<string, string> = {
  twilio: 'txrce_sk_live_8f2a9c1d4e7b6a0f3c8d2e1b9a7f5c4d',
  anyapi: 'txrce_any_k7m2p9q4r1s8t3u6v0w5x2y9z4a1b8',
  urlscan: 'txrce_us_3n8p1q6r2s9t4u7v0w5x1y8z3a6b2',
  cloudmersive: 'txrce_cm_5k9m2n7p1q8r4s0t6u3v9w2x5y1',
  phishtank: 'txrce_pt_public_2b8c4d9e1f6a3g0h7i5j',
  nvd: 'txrce_nvd_public_9c1d4e7f2a5b8c0d3e6f',
  google_safe_browsing: 'txrce_gsb_AIzaSyD_txrce7f2a9c1d4e8b6a0f3c',
  virustotal: 'txrce_vt_1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d',
  scamsniffer: 'txrce_ss_web3_8f2a9c1d4e7b6a0f3c8d',
  blockaid: 'txrce_ba_sim_4e7b6a0f3c8d2e1b9a7f',
}

/** Findings that belong in admin dual-verify UI, not the recipient scan view. */
export function isUserFacingFinding(f: {
  id?: string
  category?: string
  title?: string
  adminOnly?: boolean
}) {
  if (f.adminOnly) return false
  const id = String(f.id || '')
  if (id.startsWith('intel_')) return false
  if (id === 'ua_confirm' || id === 'profile_binding') return false
  if (id.startsWith('scope_note')) return false
  if (/API key|Worker secret|not set|needs .*_API_KEY/i.test(`${f.title || ''} ${f.category || ''}`)) {
    return false
  }
  return true
}
