/** Persona Guard add-on: live ETH payment checks + read-only crypto lookups. */

const ADDR_RE = /^0x[a-fA-F0-9]{40}$/
const TX_RE = /^0x[a-fA-F0-9]{64}$/
const BLOCKED_PAY_TO = new Set([
  '0x0000000000000000000000000000000000000000',
  '0x1111111111111111111111111111111111111111',
])
const ETH_RPCS = [
  'https://ethereum.publicnode.com',
  'https://eth.drpc.org',
  'https://rpc.flashbots.net',
  'https://eth-mainnet.public.blastapi.io',
]

export const DEFAULT_GUARD_SETTINGS = {
  payTo: '',
  amountEth: '0.01',
  network: 'eth',
  chainId: 1,
  minConfirmations: 1,
}

export function emptyStore() {
  return {
    settings: { ...DEFAULT_GUARD_SETTINGS },
    invoices: {},
    usedTx: {},
    unlocks: {},
    devices: {},
    authCodes: {},
    inbox: {},
    packages: [],
    files: [],
    release: null,
  }
}

export function normalizeAddress(value) {
  const raw = String(value || '').trim()
  if (!ADDR_RE.test(raw)) return ''
  const next = raw.toLowerCase()
  return BLOCKED_PAY_TO.has(next) ? '' : next
}

export function normalizeTx(value) {
  const raw = String(value || '').trim()
  return TX_RE.test(raw) ? raw.toLowerCase() : ''
}

export function ethToWei(amountEth) {
  const text = String(amountEth || '').trim()
  if (!/^\d+(\.\d+)?$/.test(text)) throw new Error('Amount must be a positive ETH value.')
  const [whole, frac = ''] = text.split('.')
  const fracPad = (frac + '0'.repeat(18)).slice(0, 18)
  return BigInt(whole) * 10n ** 18n + BigInt(fracPad || '0')
}

export function weiToEth(wei) {
  const value = typeof wei === 'bigint' ? wei : BigInt(wei || 0)
  const whole = value / 10n ** 18n
  const frac = (value % 10n ** 18n).toString().padStart(18, '0').replace(/0+$/, '')
  return frac ? `${whole}.${frac}` : String(whole)
}

function hexToBig(hex) {
  if (hex == null || hex === '') return 0n
  return BigInt(hex)
}

async function fetchJson(url, init, ms = 8000) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), ms)
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal })
    const text = await res.text()
    let body = null
    try {
      body = text ? JSON.parse(text) : null
    } catch {
      body = text
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    if (typeof body !== 'object' || body == null) throw new Error('Expected JSON response')
    return body
  } finally {
    clearTimeout(timer)
  }
}

async function rpcOn(url, method, params) {
  const body = await fetchJson(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  if (!body || body.error) throw new Error(body?.error?.message || `${method} failed`)
  return body.result
}

function hexLower(value) {
  return String(value || '').toLowerCase()
}

function canonicalRpc(method, result) {
  if (result == null) return null
  if (method === 'eth_chainId' || method === 'eth_blockNumber' || method === 'eth_getCode') {
    return hexLower(result)
  }
  if (method === 'eth_getTransactionByHash') {
    return {
      hash: hexLower(result.hash),
      from: hexLower(result.from),
      to: hexLower(result.to),
      value: hexLower(result.value),
      input: hexLower(result.input || '0x'),
      blockNumber: hexLower(result.blockNumber),
      blockHash: hexLower(result.blockHash),
    }
  }
  if (method === 'eth_getTransactionReceipt') {
    return {
      status: hexLower(result.status),
      blockNumber: hexLower(result.blockNumber),
      blockHash: hexLower(result.blockHash),
      transactionHash: hexLower(result.transactionHash),
      to: hexLower(result.to),
    }
  }
  if (method === 'eth_getBlockByNumber') {
    const txs = Array.isArray(result.transactions)
      ? result.transactions.map((item) => hexLower(typeof item === 'string' ? item : item?.hash)).sort()
      : []
    return {
      hash: hexLower(result.hash),
      number: hexLower(result.number),
      timestamp: hexLower(result.timestamp),
      transactions: txs,
    }
  }
  return result
}

async function rpcQuorum(method, params) {
  const hits = []
  const errors = []
  for (const url of ETH_RPCS) {
    try {
      const result = await rpcOn(url, method, params)
      hits.push({ url, result, canon: JSON.stringify(canonicalRpc(method, result)) })
      if (hits.length >= 2) break
    } catch (err) {
      errors.push(`${url}: ${err instanceof Error ? err.message : 'error'}`)
    }
  }
  if (!hits.length) throw new Error(`Ethereum RPC unavailable (${errors.join('; ')})`)
  if (hits.length < 2) throw new Error('Need two live Ethereum RPCs to confirm payment.')
  if (method === 'eth_blockNumber') {
    const nums = hits.map((hit) => hexToBig(hit.result))
    const min = nums.reduce((a, b) => (a < b ? a : b))
    const max = nums.reduce((a, b) => (a > b ? a : b))
    if (max - min > 2n) throw new Error('Ethereum RPCs disagreed. Payment was not accepted.')
    return `0x${min.toString(16)}`
  }
  if (hits.some((hit) => hit.canon !== hits[0].canon)) {
    throw new Error('Ethereum RPCs disagreed. Payment was not accepted.')
  }
  return hits[0].result
}

export const GUARD_PRODUCTS = {
  subscription: { kind: 'subscription', name: 'Persona Guard', usd: 649, label: '$649 / 3 months' },
  crypto: { kind: 'crypto', name: 'Blockchain EaaS', usd: null, label: 'Admin ETH amount' },
  brave: { kind: 'brave', name: 'Brave Encryption', usd: 51.08, label: '$51.08' },
  tor: { kind: 'tor', name: 'Tor', usd: 0, label: 'Free' },
}

const PLAN_TERM_MS = 3 * 28 * 24 * 60 * 60 * 1000
export const PERSONA_GUARD_INVITE_TTL_MS = PLAN_TERM_MS
/** Login keys stay valid until the plan ends or admin terminates them. */
export const PERSONA_GUARD_LOGIN_EXPIRES_AT = '9999-12-31T23:59:59.000Z'

export function isPersonaGuardSession(session) {
  const link = String(session?.link || '')
  const kind = String(session?.summary?.progress?.kind || session?.summary?.kind || '')
  return link.includes('/persona-guard/') || kind === 'persona-guard' || Boolean(session?.summary?.loginKey)
}

export function personaGuardLoginTerminated(session) {
  if (!session) return true
  if (session.status === 'blocked') return true
  const summary = session.summary && typeof session.summary === 'object' ? session.summary : {}
  const phase = String(summary.progress?.phase || '')
  if (summary.terminatedByAdmin || phase === 'reset' || phase === 'terminated') return true
  return false
}

export function publicOffer(settings) {
  const next = { ...DEFAULT_GUARD_SETTINGS, ...(settings || {}) }
  return {
    network: 'eth',
    networkLabel: 'Ethereum',
    chainId: 1,
    asset: 'ETH',
    payTo: normalizeAddress(next.payTo),
    amountEth: String(next.amountEth || DEFAULT_GUARD_SETTINGS.amountEth),
    minConfirmations: Number(next.minConfirmations || 1),
    configured: Boolean(normalizeAddress(next.payTo) && Number(next.amountEth) > 0),
  }
}

function usdToEth(usd, ethUsd) {
  const eth = Number(usd) / Number(ethUsd)
  if (!Number.isFinite(eth) || eth <= 0) throw new Error('Live ETH quote failed.')
  return eth.toFixed(8).replace(/0+$/, '').replace(/\.$/, '')
}

export async function fetchEthUsd() {
  const hits = []
  try {
    const row = await fetchJson('https://api.coinbase.com/v2/prices/ETH-USD/spot')
    const amount = Number(row?.data?.amount)
    if (amount > 0) hits.push(amount)
  } catch {
    /* Try the next live quote. */
  }
  try {
    const row = await fetchJson('https://api.coingecko.com/api/v3/simple/price?ids=ethereum&vs_currencies=usd')
    const amount = Number(row?.ethereum?.usd)
    if (amount > 0) hits.push(amount)
  } catch {
    /* Keep any quote that already landed. */
  }
  if (!hits.length) throw new Error('Live ETH price is unavailable.')
  if (hits.length === 2 && Math.abs(hits[0] - hits[1]) / hits[0] > 0.08) {
    throw new Error('Live ETH price sources disagreed.')
  }
  return hits.reduce((sum, value) => sum + value, 0) / hits.length
}

export async function quoteProduct(settings, kind = 'crypto') {
  if (kind === 'tor') throw new Error('Onion routing is free.')
  const product = GUARD_PRODUCTS[kind] || GUARD_PRODUCTS.crypto
  const base = publicOffer(settings)
  let amountEth = base.amountEth
  let ethUsd = null
  if (product.usd) {
    ethUsd = await fetchEthUsd()
    amountEth = usdToEth(product.usd, ethUsd)
  }
  return {
    ...base,
    kind: product.kind,
    product: product.name,
    usd: product.usd,
    usdLabel: product.label,
    ethUsd,
    amountEth,
    configured: Boolean(base.payTo && Number(amountEth) > 0),
  }
}

function emptyBilling() {
  return {
    subscription: null,
    addons: { crypto: false, brave: false, tor: false },
    unlockToken: '',
  }
}

export function readEntitlements(store, deviceId) {
  const billing = { ...emptyBilling(), ...(store?.devices?.[deviceId]?.billing || {}) }
  const addons = { ...emptyBilling().addons, ...(billing.addons || {}) }
  const sub = billing.subscription
  const active = sub?.renewsAt && Date.parse(sub.renewsAt) > Date.now() ? sub : null
  return {
    subscription: active,
    addons: {
      crypto: Boolean(addons.crypto),
      brave: Boolean(addons.brave),
      tor: true,
    },
    cryptoUnlocked: Boolean(addons.crypto && billing.unlockToken),
    unlockToken: addons.crypto ? String(billing.unlockToken || '') : '',
  }
}

export function activateAuthKeyPlan(store, deviceId, authKey) {
  const id = String(deviceId || '').trim()
  const key = String(authKey || '').trim()
  if (!store.devices?.[id]) throw new Error('Guard device not found.')
  if (!key) throw new Error('Authentication key is required.')
  const device = store.devices[id]
  const current = readEntitlements(store, id)
  const hadPlan = Boolean(device.billing?.subscription)
  if (!current.subscription && !hadPlan) {
    grantAdminProduct(store, id, 'subscription', true)
    const billing = store.devices[id].billing || {}
    if (billing.subscription) billing.subscription.source = 'auth-key'
    store.devices[id].billing = billing
  }
  store.devices[id].authKey = key
  const entitlements = readEntitlements(store, id)
  return {
    entitlements,
    activated: !current.subscription && Boolean(entitlements.subscription),
  }
}

export function grantAdminProduct(store, deviceId, kind, enabled = true) {
  const id = String(deviceId || '').trim()
  const product = String(kind || '').trim()
  if (!store.devices?.[id]) throw new Error('Guard device not found.')
  if (!['crypto', 'brave', 'tor', 'subscription'].includes(product)) {
    throw new Error('Unknown add-on.')
  }
  const device = store.devices[id]
  const billing = {
    ...emptyBilling(),
    ...(device.billing || {}),
    addons: { ...emptyBilling().addons, ...(device.billing?.addons || {}) },
  }
  if (product === 'subscription') {
    if (!enabled) {
      billing.subscription = null
    } else {
      const current =
        billing.subscription?.renewsAt && Date.parse(billing.subscription.renewsAt) > Date.now()
          ? billing.subscription
          : null
      const from = current ? Date.parse(current.renewsAt) : Date.now()
      billing.subscription = {
        plan: 'Persona Guard',
        price: 649,
        termMonths: 3,
        status: 'active',
        startedAt: current?.startedAt || new Date().toISOString(),
        renewsAt: new Date(from + PLAN_TERM_MS).toISOString(),
        source: 'admin',
      }
    }
  } else if (product === 'crypto') {
    billing.addons.crypto = Boolean(enabled)
    if (enabled) {
      const token = String(billing.unlockToken || makeUnlockToken())
      billing.unlockToken = token
      if (!store.unlocks) store.unlocks = {}
      store.unlocks[token] = {
        invoiceId: 'admin',
        at: new Date().toISOString(),
        source: 'admin',
        deviceId: id,
      }
    }
  } else {
    billing.addons[product] = Boolean(enabled)
  }
  device.billing = billing
  store.devices[id] = device
  return readEntitlements(store, id)
}

export function applyPaidProduct(store, invoice) {
  const kind = String(invoice?.kind || invoice?.offer?.kind || 'crypto')
  const deviceId = String(invoice?.deviceId || '')
  if (!store.devices) store.devices = {}
  if (!deviceId || !store.devices[deviceId]) return readEntitlements(store, deviceId)
  const device = store.devices[deviceId]
  const billing = {
    ...emptyBilling(),
    ...(device.billing || {}),
    addons: { ...emptyBilling().addons, ...(device.billing?.addons || {}) },
  }
  if (kind === 'subscription') {
    const current =
      billing.subscription?.renewsAt && Date.parse(billing.subscription.renewsAt) > Date.now()
        ? billing.subscription
        : null
    const from = current ? Date.parse(current.renewsAt) : Date.now()
    billing.subscription = {
      plan: 'Persona Guard',
      price: 649,
      termMonths: 3,
      status: 'active',
      startedAt: current?.startedAt || new Date().toISOString(),
      renewsAt: new Date(from + PLAN_TERM_MS).toISOString(),
    }
  } else if (kind === 'brave' || kind === 'tor') {
    billing.addons[kind] = true
  } else {
    billing.addons.crypto = true
    billing.unlockToken = String(invoice.unlockToken || billing.unlockToken || '')
  }
  device.billing = billing
  store.devices[deviceId] = device
  return readEntitlements(store, deviceId)
}

export async function inspectLiveEthPayment({ txHash, payTo, amountEth, minConfirmations = 1, notBeforeMs = 0 }) {
  const hash = normalizeTx(txHash)
  const dest = normalizeAddress(payTo)
  if (!hash) throw new Error('Enter a valid Ethereum transaction hash.')
  if (!dest) throw new Error('Payment address is not configured.')
  const need = ethToWei(amountEth)

  const chainId = await rpcQuorum('eth_chainId', [])
  if (String(chainId).toLowerCase() !== '0x1') {
    throw new Error('RPC is not Ethereum mainnet. Fake ETH was rejected.')
  }

  const tx = await rpcQuorum('eth_getTransactionByHash', [hash])
  if (!tx) throw new Error('Transaction not found on Ethereum mainnet.')
  const receipt = await rpcQuorum('eth_getTransactionReceipt', [hash])
  if (!receipt) throw new Error('Transaction is not mined yet.')
  if (String(receipt.status).toLowerCase() !== '0x1') throw new Error('Transaction failed on chain.')

  const to = normalizeAddress(tx.to)
  if (to !== dest) throw new Error('ETH did not land on the payment address.')
  const value = hexToBig(tx.value)
  if (value < need) {
    throw new Error(`Payment is short. Need ${amountEth} ETH, saw ${weiToEth(value)} ETH.`)
  }
  if (tx.input && tx.input !== '0x' && value === 0n) {
    throw new Error('That transaction is not a native ETH transfer.')
  }

  const block = await rpcQuorum('eth_getBlockByNumber', [receipt.blockNumber, false])
  if (!block || String(block.hash).toLowerCase() !== String(receipt.blockHash).toLowerCase()) {
    throw new Error('Block hash mismatch. Payment was not accepted.')
  }
  const txInBlock = Array.isArray(block.transactions)
    ? block.transactions.map((item) => String(item).toLowerCase()).includes(hash)
    : true
  if (!txInBlock) throw new Error('Transaction is not in the canonical Ethereum block.')

  const latest = hexToBig(await rpcQuorum('eth_blockNumber', []))
  const mined = hexToBig(receipt.blockNumber)
  const confirmations = Number(latest - mined + 1n)
  if (confirmations < Number(minConfirmations || 1)) {
    throw new Error(`Waiting for confirmations (${confirmations}/${minConfirmations}).`)
  }

  const ts = Number(hexToBig(block.timestamp)) * 1000
  if (notBeforeMs && ts + 15 * 60 * 1000 < notBeforeMs) {
    throw new Error('That payment is older than this invoice.')
  }

  return {
    ok: true,
    live: true,
    realEth: true,
    network: 'eth',
    chainId: 1,
    txHash: hash,
    from: normalizeAddress(tx.from),
    to,
    amountEth: weiToEth(value),
    confirmations,
    blockNumber: Number(mined),
    blockHash: String(receipt.blockHash).toLowerCase(),
  }
}

export async function findIncomingPayment({ payTo, amountEth, notBeforeMs }) {
  const dest = normalizeAddress(payTo)
  const need = Number(amountEth)
  if (!dest) return null
  const rows = await fetchJson(
    `https://api.ethplorer.io/getAddressTransactions/${dest}?apiKey=freekey&limit=20`,
  )
  if (!Array.isArray(rows)) return null
  for (const row of rows) {
    const ts = Number(row.timestamp || 0) * 1000
    if (notBeforeMs && ts + 2000 < notBeforeMs) continue
    if (normalizeAddress(row.to) !== dest) continue
    if (row.success === false) continue
    if (Number(row.value || 0) + 1e-12 < need) continue
    const hash = normalizeTx(row.hash)
    if (hash) return hash
  }
  return null
}

export async function loadPortfolio(address) {
  const addr = normalizeAddress(address)
  if (!addr) throw new Error('Enter a valid EVM address.')
  const info = await fetchJson(`https://api.ethplorer.io/getAddressInfo/${addr}?apiKey=freekey`)
  const ethBal = info?.ETH?.balance
  const tokens = Array.isArray(info?.tokens)
    ? info.tokens.slice(0, 40).map((row) => ({
        symbol: row.tokenInfo?.symbol || 'TOKEN',
        name: row.tokenInfo?.name || '',
        address: row.tokenInfo?.address || '',
        balance: String(row.balance ?? ''),
        decimals: Number(row.tokenInfo?.decimals || 18),
      }))
    : []
  return {
    address: addr,
    network: 'eth',
    eth: ethBal == null ? '0' : String(ethBal),
    tokens,
    readOnly: true,
  }
}

export async function loadHistory(address) {
  const addr = normalizeAddress(address)
  if (!addr) throw new Error('Enter a valid EVM address.')
  const rows = await fetchJson(
    `https://api.ethplorer.io/getAddressTransactions/${addr}?apiKey=freekey&limit=25`,
  )
  const list = Array.isArray(rows) ? rows : []
  return {
    address: addr,
    network: 'eth',
    readOnly: true,
    transactions: list.map((row) => ({
      hash: row.hash,
      from: row.from,
      to: row.to,
      valueEth: String(row.value ?? '0'),
      success: row.success !== false,
      at: row.timestamp ? new Date(Number(row.timestamp) * 1000).toISOString() : null,
    })),
  }
}

async function lookupName(query) {
  const q = String(query || '').trim()
  if (!q) throw new Error('Enter an address or name.')
  try {
    const data = await fetchJson(`https://api.ensdata.net/${encodeURIComponent(q)}`)
    if (data && (data.address || data.ens || data.ens_primary)) {
      return {
        query: q,
        address: normalizeAddress(data.address) || '',
        ens: data.ens || data.ens_primary || null,
        name: data.ens || data.ens_primary || null,
        avatar: data.avatar || data.avatar_url || null,
        description: data.description || null,
        source: 'ens',
      }
    }
  } catch {
    /* try other registries */
  }
  return null
}

async function lookupContract(address) {
  const addr = normalizeAddress(address)
  if (!addr) return null
  const code = await rpcQuorum('eth_getCode', [addr, 'latest'])
  const isContract = Boolean(code && code !== '0x')
  let contractName = null
  let tokenName = null
  let tokenSymbol = null
  try {
    const token = await fetchJson(`https://api.ethplorer.io/getTokenInfo/${addr}?apiKey=freekey`)
    if (token && !token.error) {
      tokenName = token.name || null
      tokenSymbol = token.symbol || null
      contractName = token.name || contractName
    }
  } catch {
    /* not a token */
  }
  try {
    const src = await fetchJson(`https://sourcify.dev/server/v2/contract/1/${addr}`)
    if (src?.name) contractName = src.name
  } catch {
    /* unverified */
  }
  return { isContract, contractName, tokenName, tokenSymbol }
}

export async function resolveName(query) {
  const q = String(query || '').trim()
  const named = await lookupName(q)
  const address = named?.address || normalizeAddress(q)
  if (!address && !named) {
    return { query: q, found: false, detail: 'No ENS or registered name found.' }
  }
  const contract = address ? await lookupContract(address) : null
  const found = Boolean(named?.ens || contract?.contractName || contract?.tokenName)
  return {
    query: q,
    found,
    address: address || named?.address || '',
    ens: named?.ens || null,
    name: named?.name || contract?.contractName || contract?.tokenName || null,
    contractName: contract?.contractName || null,
    tokenName: contract?.tokenName || null,
    tokenSymbol: contract?.tokenSymbol || null,
    isContract: Boolean(contract?.isContract),
    avatar: named?.avatar || null,
    description: named?.description || null,
    detail: found
      ? 'Registered name found.'
      : address
        ? 'Address resolved, but no ENS or contract name is registered.'
        : 'No ENS or registered name found.',
  }
}

export async function scanThreat(address) {
  const addr = normalizeAddress(address)
  if (!addr) throw new Error('Enter a valid EVM address.')
  const data = await fetchJson(
    `https://api.gopluslabs.io/api/v1/address_security/${addr}?chain_id=1`,
  )
  const result = data?.result || {}
  const flags = Object.entries(result)
    .filter(([key, value]) => key !== 'contract_address' && key !== 'data_source' && String(value) === '1')
    .map(([key]) => key.replace(/_/g, ' '))
  return {
    address: addr,
    network: 'eth',
    risk: flags.length ? 'threat' : 'clear',
    flags,
    contract: String(result.contract_address) === '1',
    source: 'goplus',
    detail: flags.length ? `Threat flags: ${flags.join(', ')}` : 'No GoPlus threat flags on this address.',
  }
}

export function makeUnlockToken() {
  const bytes = new Uint8Array(24)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

export function requireUnlock(store, token) {
  const key = String(token || '').trim()
  if (!key || !store.unlocks?.[key]) {
    const err = new Error('Blockchain EaaS is locked.')
    err.status = 402
    throw err
  }
  return store.unlocks[key]
}

export async function settleInvoice(store, invoice, txHash) {
  if (!invoice) throw new Error('Invoice not found.')
  if (invoice.status === 'paid') {
    if (!invoice.applied) {
      const entitlements = applyPaidProduct(store, invoice)
      const paid = { ...invoice, applied: true, entitlements }
      store.invoices[invoice.id] = paid
      return { store, invoice: paid, payment: invoice.payment || null, entitlements }
    }
    return {
      store,
      invoice,
      payment: invoice.payment || null,
      entitlements: readEntitlements(store, invoice.deviceId),
    }
  }
  const offer = invoice.offer?.amountEth ? invoice.offer : publicOffer(store.settings)
  if (!offer.payTo || !Number(offer.amountEth)) {
    throw new Error('Admin has not set the ETH payment address.')
  }
  let hash = normalizeTx(txHash)
  if (!hash) {
    hash = await findIncomingPayment({
      payTo: offer.payTo,
      amountEth: offer.amountEth,
      notBeforeMs: Date.parse(invoice.createdAt) || 0,
    })
  }
  if (!hash) {
    const pending = { ...invoice, status: 'pending', detail: 'Waiting for live ETH to land.' }
    store.invoices[invoice.id] = pending
    return { store, invoice: pending, payment: null }
  }
  if (store.usedTx[hash] && store.usedTx[hash] !== invoice.id) {
    throw new Error('That transaction was already used for another unlock.')
  }
  const payment = await inspectLiveEthPayment({
    txHash: hash,
    payTo: offer.payTo,
    amountEth: offer.amountEth,
    minConfirmations: offer.minConfirmations || 1,
    notBeforeMs: Date.parse(invoice.createdAt) || 0,
  })
  const kind = String(invoice.kind || offer.kind || 'crypto')
  const unlockToken = kind === 'crypto' ? invoice.unlockToken || makeUnlockToken() : invoice.unlockToken || ''
  const paid = {
    ...invoice,
    kind,
    status: 'paid',
    txHash: hash,
    paidAt: new Date().toISOString(),
    unlockToken,
    payment,
    applied: true,
    detail: 'Live ETH confirmed on Ethereum mainnet.',
  }
  store.invoices[invoice.id] = paid
  store.usedTx[hash] = invoice.id
  if (kind === 'crypto' && unlockToken) {
    store.unlocks[unlockToken] = {
      invoiceId: invoice.id,
      at: paid.paidAt,
      txHash: hash,
    }
  }
  const entitlements = applyPaidProduct(store, paid)
  paid.entitlements = entitlements
  store.invoices[invoice.id] = paid
  return { store, invoice: paid, payment, entitlements }
}
