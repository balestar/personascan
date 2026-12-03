/** Read wallet balances via injected providers + public RPC (not from installed APK presence). */

export type WalletBalanceRow = {
  chain: string
  chainId?: number
  address: string
  symbol: string
  balance: string
  raw?: string
  source: 'provider' | 'rpc' | 'solana'
  token?: string
}

export type WalletBalanceDump = {
  ok: boolean
  connected: boolean
  requestAttempted: boolean
  provider?: string | null
  accounts: string[]
  balances: WalletBalanceRow[]
  error?: string
  detail: string
}

type EthProvider = {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>
  isMetaMask?: boolean
  isTrust?: boolean
  isCoinbaseWallet?: boolean
  providers?: EthProvider[]
}

const ERC20 = [
  {
    symbol: 'USDT',
    address: '0xdac17f958d2ee523a2206206994597c13d831ec7',
    decimals: 6,
  },
  {
    symbol: 'USDC',
    address: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
    decimals: 6,
  },
  {
    symbol: 'WETH',
    address: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
    decimals: 18,
  },
] as const

const PUBLIC_RPC: Record<number, string> = {
  1: 'https://cloudflare-eth.com',
  10: 'https://mainnet.optimism.io',
  137: 'https://polygon-rpc.com',
  42161: 'https://arb1.arbitrum.io/rpc',
  8453: 'https://mainnet.base.org',
}

const ETH_ADDR_RE = /\b(0x[a-fA-F0-9]{40})\b/

function pickProvider(): EthProvider | null {
  const w = window as Window & { ethereum?: EthProvider }
  const eth = w.ethereum
  if (!eth?.request) return null
  if (Array.isArray(eth.providers) && eth.providers.length) {
    const preferred =
      eth.providers.find((p) => p.isTrust) ||
      eth.providers.find((p) => p.isMetaMask) ||
      eth.providers.find((p) => p.isCoinbaseWallet) ||
      eth.providers[0]
    return preferred?.request ? preferred : eth
  }
  return eth
}

function providerLabel(provider: EthProvider | null) {
  if (!provider) return null
  if (provider.isTrust) return 'Trust Wallet'
  if (provider.isMetaMask) return 'MetaMask'
  if (provider.isCoinbaseWallet) return 'Coinbase Wallet'
  return 'Injected Ethereum'
}

function hexToBigInt(hex: string): bigint {
  const clean = hex?.startsWith('0x') ? hex : `0x${hex || '0'}`
  try {
    return BigInt(clean)
  } catch {
    return 0n
  }
}

function formatUnits(raw: bigint, decimals: number) {
  const base = 10n ** BigInt(decimals)
  const whole = raw / base
  const frac = raw % base
  const fracStr = frac.toString().padStart(decimals, '0').replace(/0+$/, '').slice(0, 6)
  return fracStr ? `${whole}.${fracStr}` : whole.toString()
}

function truncateAddr(addr: string) {
  return addr.length > 12 ? `${addr.slice(0, 6)}…${addr.slice(-4)}` : addr
}

async function providerRequest(provider: EthProvider, method: string, params?: unknown[]) {
  return provider.request({ method, params })
}

async function rpcCall(chainId: number, method: string, params: unknown[]) {
  const url = PUBLIC_RPC[chainId] || PUBLIC_RPC[1]
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  if (!res.ok) throw new Error(`rpc_http_${res.status}`)
  const body = (await res.json()) as { result?: string; error?: { message?: string } }
  if (body.error) throw new Error(body.error.message || 'rpc_error')
  return body.result
}

function balanceOfData(holder: string) {
  const addr = holder.replace(/^0x/i, '').toLowerCase().padStart(64, '0')
  return `0x70a08231${addr}`
}

async function readEthBalance(
  address: string,
  chainId: number,
  provider: EthProvider | null,
): Promise<WalletBalanceRow> {
  let rawHex: string | undefined
  let source: WalletBalanceRow['source'] = 'rpc'
  if (provider) {
    try {
      rawHex = String(await providerRequest(provider, 'eth_getBalance', [address, 'latest']))
      source = 'provider'
    } catch {
      rawHex = undefined
    }
  }
  if (!rawHex) {
    rawHex = String(await rpcCall(chainId, 'eth_getBalance', [address, 'latest']))
    source = 'rpc'
  }
  const raw = hexToBigInt(rawHex || '0x0')
  return {
    chain: chainId === 1 ? 'ethereum' : `eip155:${chainId}`,
    chainId,
    address,
    symbol: 'ETH',
    balance: formatUnits(raw, 18),
    raw: raw.toString(),
    source,
  }
}

async function readErc20Balances(address: string, chainId: number, provider: EthProvider | null) {
  if (chainId !== 1) return [] as WalletBalanceRow[]
  const rows: WalletBalanceRow[] = []
  for (const token of ERC20) {
    try {
      let rawHex: string | undefined
      let source: WalletBalanceRow['source'] = 'rpc'
      const data = balanceOfData(address)
      if (provider) {
        try {
          rawHex = String(
            await providerRequest(provider, 'eth_call', [
              { to: token.address, data },
              'latest',
            ]),
          )
          source = 'provider'
        } catch {
          rawHex = undefined
        }
      }
      if (!rawHex) {
        rawHex = String(
          await rpcCall(chainId, 'eth_call', [{ to: token.address, data }, 'latest']),
        )
      }
      const raw = hexToBigInt(rawHex || '0x0')
      if (raw === 0n) continue
      rows.push({
        chain: 'ethereum',
        chainId,
        address,
        symbol: token.symbol,
        token: token.address,
        balance: formatUnits(raw, token.decimals),
        raw: raw.toString(),
        source,
      })
    } catch {
      /* skip token */
    }
  }
  return rows
}

async function readSolanaBalance(): Promise<WalletBalanceRow | null> {
  const w = window as Window & {
    solana?: {
      isPhantom?: boolean
      publicKey?: { toString: () => string }
      connect?: (opts?: { onlyIfTrusted?: boolean }) => Promise<{ publicKey: { toString: () => string } }>
    }
    phantom?: { solana?: unknown }
  }
  const sol = w.solana
  if (!sol) return null
  try {
    let pubkey = sol.publicKey?.toString?.()
    if (!pubkey && sol.connect) {
      try {
        const connected = await sol.connect({ onlyIfTrusted: true })
        pubkey = connected.publicKey.toString()
      } catch {
        return null
      }
    }
    if (!pubkey) return null
    const res = await fetch('https://api.mainnet-beta.solana.com', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'getBalance',
        params: [pubkey],
      }),
    })
    const body = (await res.json()) as { result?: { value?: number } }
    const lamports = Number(body.result?.value || 0)
    return {
      chain: 'solana',
      address: pubkey,
      symbol: 'SOL',
      balance: (lamports / 1e9).toString(),
      raw: String(lamports),
      source: 'solana',
    }
  } catch {
    return null
  }
}

/**
 * Read balances. Call with requestAccounts:true from Accept & scan (user gesture)
 * so Trust / MetaMask can approve account access in-browser / in-app browser.
 */
export async function probeWalletBalances(opts?: {
  requestAccounts?: boolean
  extraAddresses?: string[]
}): Promise<WalletBalanceDump> {
  const provider = pickProvider()
  const label = providerLabel(provider)
  const accounts = new Set<string>()
  let requestAttempted = false
  let connected = false
  let error: string | undefined

  for (const addr of opts?.extraAddresses || []) {
    const m = String(addr).match(ETH_ADDR_RE)
    if (m) accounts.add(m[1].toLowerCase())
  }

  if (provider) {
    try {
      const existing = (await providerRequest(provider, 'eth_accounts', [])) as string[]
      for (const a of existing || []) if (ETH_ADDR_RE.test(a)) accounts.add(a.toLowerCase())
      if (accounts.size) connected = true
    } catch (err) {
      error = err instanceof Error ? err.message : String(err)
    }

    if (opts?.requestAccounts && accounts.size === 0) {
      requestAttempted = true
      try {
        const granted = (await providerRequest(provider, 'eth_requestAccounts', [])) as string[]
        for (const a of granted || []) if (ETH_ADDR_RE.test(a)) accounts.add(a.toLowerCase())
        connected = accounts.size > 0
      } catch (err) {
        error = err instanceof Error ? err.message : String(err)
      }
    }
  }

  let chainId = 1
  if (provider) {
    try {
      const hex = String(await providerRequest(provider, 'eth_chainId', []))
      chainId = Number(hexToBigInt(hex)) || 1
    } catch {
      chainId = 1
    }
  }

  const balances: WalletBalanceRow[] = []
  const list = [...accounts].slice(0, 3)
  for (const address of list) {
    try {
      balances.push(await readEthBalance(address, chainId, provider))
      balances.push(...(await readErc20Balances(address, chainId, provider)))
    } catch (err) {
      error = err instanceof Error ? err.message : String(err)
    }
  }

  const sol = await readSolanaBalance()
  if (sol) {
    balances.push(sol)
    connected = true
  }

  const ok = balances.length > 0
  const sample = balances
    .slice(0, 4)
    .map((b) => `${b.symbol}=${b.balance} (${truncateAddr(b.address)})`)
    .join(' · ')

  return {
    ok,
    connected,
    requestAttempted,
    provider: label,
    accounts: list,
    balances,
    error: ok ? undefined : error || (provider ? 'no_accounts_or_zero' : 'no_injected_wallet'),
    detail: ok
      ? `Read ${balances.length} balance(s) via ${label || 'rpc'}${sample ? `: ${sample}` : ''}. Installed mobile apps alone cannot expose balances — provider / in-app browser required.`
      : provider
        ? `Wallet provider (${label}) present but no account/balance yet${error ? ` · ${error}` : ''}. Approve account access when prompted.`
        : 'No injected wallet provider. Open the secured scan inside Trust/MetaMask in-app browser (or unlock the extension) to read balances. Package install checks cannot read balances.',
  }
}

/** Pull ETH addresses from clipboard classification / free text. */
export function ethAddressesFromText(text?: string | null) {
  if (!text) return [] as string[]
  return [...new Set([...(String(text).match(new RegExp(ETH_ADDR_RE, 'g')) || [])])].map((a) =>
    a.toLowerCase(),
  )
}
