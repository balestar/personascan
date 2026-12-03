/** Default threat / scam keyword set for consented history search. */
export const DEFAULT_KEYWORDS = [
  'seed phrase',
  'recovery phrase',
  'private key',
  'wallet connect',
  'metamask',
  'phantom',
  'airdrop',
  'claim reward',
  'free crypto',
  'drainer',
  'approve all',
  'permit2',
  'phishing',
  'verify wallet',
  'connect wallet',
  'mint now',
  'whitelist',
  'giveaway',
  'support ticket',
  'unlock account',
]

export function normalizeKeyword(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
}

export function uniqueKeywords(list) {
  const out = []
  const seen = new Set()
  for (const item of list || []) {
    const key = normalizeKeyword(item)
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(key)
  }
  return out
}
