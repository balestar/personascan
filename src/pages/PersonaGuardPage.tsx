import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import {
  GUARD_OPTIONS,
  applyNativeRemote,
  defaultOptionState,
  makeLog,
  readNativeLiveSnapshot,
  readNativePermissionState,
  requestNativeDebugPermissions,
  runGuardPass,
  type GuardLogLine,
  type GuardOptionId,
} from '../lib/personaGuardChecks'
import {
  BRAVE_ADDON,
  GUARD_PLAN,
  TOR_ADDON,
  ackGuardInbox,
  cacheEntitlements,
  checkUnlock,
  createGuardInvoice,
  enrollGuardDevice,
  fetchEntitlements,
  fetchHistory,
  fetchLivePing,
  fetchName,
  fetchPortfolio,
  fetchThreat,
  getGuardOffer,
  helloGuardDevice,
  loadAddonOn,
  loadAddons,
  loadDeviceSession,
  loadSubscription,
  loadWatchlist,
  pollGuardInvoice,
  saveAddonOn,
  saveDeviceSession,
  saveWatchlist,
  setUnlockToken,
  type GuardAddonId,
  type GuardEntitlements,
  type GuardSubscription,
  type GuardInboxItem,
  type GuardInvoice,
  type GuardOffer,
} from '../lib/personaGuardApi'
import {
  VPN_COUNTRIES,
  applyVpn,
  countryName,
  fetchVpnCatalog,
  flagUrl,
  loadVpnState,
  type GuardVpnCatalog,
  type GuardVpnStatus,
} from '../lib/personaGuardVpn'
import './personaGuard.css'

type Tab = 'guard' | 'options' | 'log'
type CryptoView = 'hub' | 'watch' | 'name'
type OptionsView = 'list' | 'billing'
type PayKind = 'subscription' | 'crypto' | GuardAddonId
type Sheet = 'features' | 'vpn' | 'addons' | null
type AddonOn = { crypto: boolean; brave: boolean; tor: boolean }

const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'guard', label: 'Guard' },
  { id: 'options', label: 'Options' },
  { id: 'log', label: 'Live log' },
]

function formatTokenBalance(balance: string, decimals = 18) {
  const raw = Number(balance)
  if (!Number.isFinite(raw)) return balance
  const places = Number.isFinite(decimals) ? Math.max(0, Math.min(18, decimals)) : 18
  const value = raw / 10 ** places
  if (!Number.isFinite(value)) return balance
  return value >= 1 ? value.toLocaleString(undefined, { maximumFractionDigits: 6 }) : value.toPrecision(4)
}

function IconWatch() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <circle cx="12" cy="12" r="3" fill="currentColor" />
    </svg>
  )
}
function IconName() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <path d="M16 16.5 21 21" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  )
}
function IconBag() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <path d="M4 8h16l-1.2 11H5.2L4 8Z" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <path d="M9 8V6a3 3 0 0 1 6 0v2" fill="none" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  )
}
function IconHistory() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <path d="M12 8v5l3 2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  )
}
function IconShield() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <path d="M12 3 5 6v6c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6l-7-3Z" fill="none" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  )
}
function IconHome() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <path d="M4 11.5 12 4l8 7.5V20a1 1 0 0 1-1 1h-5v-6H10v6H5a1 1 0 0 1-1-1v-8.5Z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
    </svg>
  )
}
function IconTune() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <path d="M4 7h10M18 7h2M4 17h2M10 17h10" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="16" cy="7" r="2.2" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <circle cx="8" cy="17" r="2.2" fill="none" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  )
}
function IconLog() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <path d="M6 5h12v14H6z" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <path d="M9 9h6M9 12h6M9 15h4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  )
}
function IconDiamond() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <path d="M12 3.2 20.4 12 12 20.8 3.6 12 12 3.2Z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M12 8.2 15.6 12 12 15.8 8.4 12 12 8.2Z" fill="currentColor" />
    </svg>
  )
}
function IconBrave() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <path
        fill="#FB542B"
        d="M15.68 0l2.096 2.38s1.84-.512 2.709.358c.868.87 1.584 1.638 1.584 1.638l-.562 1.381.715 2.047s-2.104 7.98-2.35 8.955c-.486 1.919-.818 2.66-2.198 3.633-1.38.972-3.884 2.66-4.293 2.916-.409.256-.92.692-1.38.692-.46 0-.97-.436-1.38-.692a185.796 185.796 0 01-4.293-2.916c-1.38-.973-1.712-1.714-2.197-3.633-.247-.975-2.351-8.955-2.351-8.955l.715-2.047-.562-1.381s.716-.768 1.585-1.638c.868-.87 2.708-.358 2.708-.358L8.321 0h7.36zm-3.679 14.936c-.14 0-1.038.317-1.758.69-.72.373-1.242.637-1.409.742-.167.104-.065.301.087.409.152.107 2.194 1.69 2.393 1.866.198.175.489.464.687.464.198 0 .49-.29.688-.464.198-.175 2.24-1.759 2.392-1.866.152-.108.254-.305.087-.41-.167-.104-.689-.368-1.41-.741-.72-.373-1.617-.69-1.757-.69zm0-11.278s-.409.001-1.022.206-1.278.46-1.584.46c-.307 0-2.581-.434-2.581-.434S4.119 7.152 4.119 7.849c0 .697.339.881.68 1.243l2.02 2.149c.192.203.59.511.356 1.066-.235.555-.58 1.26-.196 1.977.384.716 1.042 1.194 1.464 1.115.421-.08 1.412-.598 1.776-.834.364-.237 1.518-1.19 1.518-1.554 0-.365-1.193-1.02-1.413-1.168-.22-.15-1.226-.725-1.247-.95-.02-.227-.012-.293.284-.851.297-.559.831-1.304.742-1.8-.089-.495-.95-.753-1.565-.986-.615-.232-1.799-.671-1.947-.74-.148-.068-.11-.133.339-.175.448-.043 1.719-.212 2.292-.052.573.16 1.552.403 1.632.532.079.13.149.134.067.579-.081.445-.5 2.581-.541 2.96-.04.38-.12.63.288.724.409.094 1.097.256 1.333.256s.924-.162 1.333-.256c.408-.093.329-.344.288-.723-.04-.38-.46-2.516-.541-2.961-.082-.445-.012-.45.067-.579.08-.129 1.059-.372 1.632-.532.573-.16 1.845.009 2.292.052.449.042.487.107.339.175-.148.069-1.332.508-1.947.74-.615.233-1.476.49-1.565.986-.09.496.445 1.241.742 1.8.297.558.304.624.284.85-.02.226-1.026.802-1.247.95-.22.15-1.413.804-1.413 1.169 0 .364 1.154 1.317 1.518 1.554.364.236 1.355.755 1.776.834.422.079 1.08-.4 1.464-1.115.384-.716.039-1.422-.195-1.977-.235-.555.163-.863.355-1.066l2.02-2.149c.341-.362.68-.546.68-1.243 0-.697-2.695-3.96-2.695-3.96s-2.274.436-2.58.436c-.307 0-.972-.256-1.585-.461-.613-.205-1.022-.206-1.022-.206z"
      />
    </svg>
  )
}
function IconTor() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <path
        fill="#7D4698"
        d="M12 21.82v-1.46A8.36 8.36 0 0020.36 12 8.36 8.36 0 0012 3.64V2.18A9.83 9.83 0 0121.82 12 9.83 9.83 0 0112 21.82zm0-5.09A4.74 4.74 0 0016.73 12 4.74 4.74 0 0012 7.27V5.82A6.17 6.17 0 0118.18 12 6.17 6.17 0 0112 18.18zm0-7.27A2.54 2.54 0 0114.55 12 2.54 2.54 0 0112 14.54zM0 12a12 12 0 0012 12 12 12 0 0012-12A12 12 0 0012 0 12 12 0 000 12z"
      />
    </svg>
  )
}
function IconApps() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <rect x="4" y="4" width="7" height="7" rx="1.6" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <rect x="13" y="4" width="7" height="7" rx="1.6" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <rect x="4" y="13" width="7" height="7" rx="1.6" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <rect x="13" y="13" width="7" height="7" rx="1.6" fill="none" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  )
}
function IconGlobe() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <path d="M4 12h16M12 4c2.4 2.6 3.6 5.3 3.6 8s-1.2 5.4-3.6 8c-2.4-2.6-3.6-5.3-3.6-8S9.6 6.6 12 4Z" fill="none" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  )
}
function IconBilling() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <rect x="3.5" y="6" width="17" height="12" rx="2.2" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <path d="M3.5 10h17" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <path d="M8 14.5h4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  )
}

const CRYPTO_FEATURES: Array<{
  id: string
  label: string
  detail: string
  view: CryptoView
  Icon: () => ReactElement
}> = [
  { id: 'watch', label: 'Watch list', detail: 'Add up to 3 EVM addresses', view: 'watch', Icon: IconWatch },
  { id: 'portfolio', label: 'Portfolio', detail: 'Read-only balances for a watched address', view: 'watch', Icon: IconBag },
  { id: 'history', label: 'History', detail: 'Transaction history with no send or withdraw', view: 'watch', Icon: IconHistory },
  { id: 'threat', label: 'Threat scan', detail: 'Check a watched address for threat flags', view: 'watch', Icon: IconShield },
  { id: 'name', label: 'Name search', detail: 'Find ENS, contract, or token names', view: 'name', Icon: IconName },
]

function shortAddr(addr: string) {
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`
}

function formatEth(value: string) {
  const n = Number(value)
  if (!Number.isFinite(n)) return value
  return n.toLocaleString(undefined, { maximumFractionDigits: 6 })
}

const TAB_ICONS: Record<Tab, () => ReactElement> = {
  guard: IconHome,
  options: IconTune,
  log: IconLog,
}

const DOCK_FEATURES: Record<GuardOptionId, { short: string; Icon: () => ReactElement }> = {
  integrity: { short: 'Check', Icon: IconShield },
  apps: { short: 'Apps', Icon: IconApps },
  permissions: { short: 'Perms', Icon: IconTune },
  overlays: { short: 'Layer', Icon: IconWatch },
  accessibility: { short: 'Access', Icon: IconName },
  network: { short: 'Net', Icon: IconGlobe },
  installers: { short: 'Store', Icon: IconBilling },
  clipboard: { short: 'Clip', Icon: IconLog },
  cryptoWatch: { short: 'Watch', Icon: IconWatch },
  cryptoAddresses: { short: 'Threat', Icon: IconShield },
  cryptoWallets: { short: 'Names', Icon: IconName },
  vpn: { short: 'VPN', Icon: IconGlobe },
}

export function PersonaGuardPage() {
  const [tab, setTab] = useState<Tab>('guard')
  const [optionsView, setOptionsView] = useState<OptionsView>('list')
  const [running, setRunning] = useState(false)
  const [armed, setArmed] = useState(false)
  const [cryptoUnlocked, setCryptoUnlocked] = useState(false)
  const [subscription, setSubscription] = useState<GuardSubscription | null>(() => loadSubscription())
  const [payKind, setPayKind] = useState<PayKind>('crypto')
  const [addons, setAddons] = useState(() => loadAddons())
  const [addonOn, setAddonOn] = useState<AddonOn>(() => loadAddonOn())
  const [quotes, setQuotes] = useState<Partial<Record<PayKind, GuardOffer>>>({})
  const [options, setOptions] = useState(() => {
    const next = defaultOptionState()
    next.clipboard = true
    next.vpn = loadVpnState().on
    return next
  })
  const [vpn, setVpn] = useState(() => loadVpnState())
  const [vpnCatalog, setVpnCatalog] = useState<GuardVpnCatalog | null>(null)
  const [vpnStatus, setVpnStatus] = useState<GuardVpnStatus | null>(null)
  const [sheet, setSheet] = useState<Sheet>(null)
  const [logs, setLogs] = useState<GuardLogLine[]>(() => [
    makeLog('info', 'Persona Guard ready. Tap Start to run a live pass.'),
  ])
  const [payOpen, setPayOpen] = useState(false)
  const [offer, setOffer] = useState<GuardOffer | null>(null)
  const [invoice, setInvoice] = useState<GuardInvoice | null>(null)
  const [txHash, setTxHash] = useState('')
  const [payBusy, setPayBusy] = useState(false)
  const [payError, setPayError] = useState('')
  const [cryptoView, setCryptoView] = useState<CryptoView>('hub')
  const [watch, setWatch] = useState<string[]>(() => loadWatchlist())
  const [draftAddr, setDraftAddr] = useState('')
  const [activeAddr, setActiveAddr] = useState('')
  const [portfolio, setPortfolio] = useState<{
    eth: string
    tokens: Array<{ symbol: string; name: string; balance: string; decimals?: number }>
  } | null>(null)
  const [portfolios, setPortfolios] = useState<
    Record<string, { eth: string; tokens: Array<{ symbol: string; name: string; balance: string; decimals?: number }> }>
  >({})
  const [history, setHistory] = useState<Array<{ hash: string; valueEth: string; from: string; to: string; at: string | null }>>([])
  const [threat, setThreat] = useState<{ risk: string; detail: string } | null>(null)
  const [nameQuery, setNameQuery] = useState('')
  const [nameResult, setNameResult] = useState<{
    found: boolean
    address: string
    ens: string | null
    name: string | null
    contractName: string | null
    tokenSymbol: string | null
    isContract: boolean
    detail: string
  } | null>(null)
  const [cryptoBusy, setCryptoBusy] = useState('')
  const [cryptoError, setCryptoError] = useState('')
  const logEndRef = useRef<HTMLDivElement | null>(null)
  const liveTimer = useRef<number | null>(null)
  const liveAnnounced = useRef(false)

  useEffect(() => {
    document.title = 'Persona Guard'
    document.documentElement.classList.add('pg-lock')
    return () => document.documentElement.classList.remove('pg-lock')
  }, [])

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ block: 'end' })
  }, [logs, tab])

  useEffect(() => {
    return () => {
      if (liveTimer.current) window.clearInterval(liveTimer.current)
    }
  }, [])

  useEffect(() => {
    void runLiveService()
    liveTimer.current = window.setInterval(() => {
      void runLiveService()
    }, 20000)
    requestNativeDebugPermissions()
    void ensureAdminLink()
    return () => {
      if (liveTimer.current) window.clearInterval(liveTimer.current)
    }
  }, [])

  useEffect(() => {
    void checkUnlock()
      .then((row) => {
        if (row.unlocked) markUnlocked()
      })
      .catch(() => undefined)
    void refreshEntitlements()
    void Promise.allSettled([
      getGuardOffer('subscription'),
      getGuardOffer('crypto'),
      getGuardOffer('brave'),
      getGuardOffer('tor'),
    ]).then((rows) => {
      const next: Partial<Record<PayKind, GuardOffer>> = {}
      const kinds: PayKind[] = ['subscription', 'crypto', 'brave', 'tor']
      rows.forEach((row, idx) => {
        if (row.status === 'fulfilled') next[kinds[idx]] = row.value
      })
      setQuotes(next)
    })
    void fetchVpnCatalog()
      .then(setVpnCatalog)
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    if (!cryptoUnlocked) return
    watch.forEach((addr) => {
      void loadPortfolioBar(addr)
    })
  }, [cryptoUnlocked, watch])

  useEffect(() => {
    if (!payOpen || !invoice || invoice.status === 'paid') return
    const timer = window.setInterval(() => {
      void pollGuardInvoice(invoice.id)
        .then((row) => {
          setInvoice(row)
          if (row.status === 'paid') finishPayment(row)
        })
        .catch(() => undefined)
    }, 8000)
    return () => window.clearInterval(timer)
  }, [payOpen, invoice])

  const enabledCount = useMemo(
    () => GUARD_OPTIONS.filter((opt) => options[opt.id] && (!opt.paid || cryptoUnlocked)).length,
    [options, cryptoUnlocked],
  )
  const dockFeatures = useMemo(
    () =>
      GUARD_OPTIONS.filter(
        (opt) =>
          options[opt.id] &&
          !opt.defaultOn &&
          opt.id !== 'clipboard' &&
          opt.id !== 'vpn' &&
          !opt.paid &&
          (!opt.paid || cryptoUnlocked),
      ),
    [options, cryptoUnlocked],
  )
  const addableFeatures = useMemo(
    () => GUARD_OPTIONS.filter((opt) => !options[opt.id] && opt.id !== 'clipboard' && opt.id !== 'vpn'),
    [options],
  )

  function append(lines: GuardLogLine[]) {
    setLogs((prev) => [...prev, ...lines].slice(-240))
  }

  function markUnlocked() {
    setCryptoUnlocked(true)
    setAddonOn((prev) => saveAddonOn({ ...prev, crypto: true }))
    setOptions((prev) => ({
      ...prev,
      cryptoWatch: true,
      cryptoAddresses: true,
      cryptoWallets: true,
    }))
  }

  async function loadPortfolioBar(addr: string) {
    try {
      const row = await fetchPortfolio(addr)
      setPortfolios((prev) => ({ ...prev, [addr.toLowerCase()]: row }))
    } catch {
      /* Keep the address bar visible even if the live balance lookup fails. */
    }
  }

  function applyEntitlements(row: GuardEntitlements) {
    cacheEntitlements(row)
    setSubscription(row.subscription)
    setAddons({ brave: row.addons.brave, tor: row.addons.tor })
    if (row.cryptoUnlocked) markUnlocked()
    else setCryptoUnlocked(false)
  }

  async function refreshEntitlements() {
    try {
      await ensureAdminLink()
      const row = await fetchEntitlements()
      applyEntitlements(row)
    } catch {
      /* Device entitlements retry on the next live tick. */
    }
  }

  function finishPayment(row: GuardInvoice) {
    const kind = (row.kind || payKind) as PayKind
    if (row.entitlements) applyEntitlements(row.entitlements)
    else if (kind === 'crypto' && row.unlockToken) {
      setUnlockToken(row.unlockToken)
      markUnlocked()
    }
    if (kind === 'subscription') {
      const renewing = Boolean(subscription)
      const next = row.entitlements?.subscription || loadSubscription()
      if (next) setSubscription(next)
      append([
        makeLog(
          'ok',
          renewing
            ? `Plan renewed · due ${next ? new Date(next.renewsAt).toLocaleDateString() : 'updated'}.`
            : `Subscription active · ${GUARD_PLAN.label}.`,
        ),
      ])
    } else if (kind === 'brave' || kind === 'tor') {
      append([makeLog('ok', `${kind === 'brave' ? BRAVE_ADDON.name : TOR_ADDON.name} add-on unlocked.`)])
    } else {
      append([makeLog('ok', 'Live ETH confirmed. Blockchain Services activated.')])
    }
    setPayOpen(false)
    if (armed) restartGuard('Payment confirmed. Restarting Guard.')
  }

  async function openPay(kind: PayKind = 'crypto') {
    setPayKind(kind)
    setPayError('')
    setTxHash('')
    setInvoice(null)
    setPayOpen(true)
    try {
      await ensureAdminLink()
      const nextOffer = await getGuardOffer(kind)
      setOffer(nextOffer)
      setQuotes((prev) => ({ ...prev, [kind]: nextOffer }))
      if (!nextOffer.configured) {
        setPayError('Admin has not set the ETH payment address yet.')
        return
      }
      const created = await createGuardInvoice(kind)
      setInvoice(created)
      if (created.offer) setOffer(created.offer)
    } catch (err) {
      setPayError(err instanceof Error ? err.message : 'Could not start payment.')
    }
  }

  async function verifyPay() {
    if (!invoice) return
    setPayBusy(true)
    setPayError('')
    try {
      const row = await pollGuardInvoice(invoice.id, txHash.trim())
      setInvoice(row)
      if (row.status === 'paid') finishPayment(row)
      else setPayError(row.detail || 'Waiting for live ETH to land on Ethereum.')
    } catch (err) {
      setPayError(err instanceof Error ? err.message : 'Payment check failed.')
    } finally {
      setPayBusy(false)
    }
  }

  function restartGuard(reason: string, nextOptions = options, nextAddons = addonOn) {
    if (!armed || running) return
    startPass(nextOptions, nextAddons, reason)
  }

  function toggleOption(id: GuardOptionId, paid?: boolean) {
    if (paid && !cryptoUnlocked) {
      void openPay('crypto')
      return
    }
    const nextOn = !options[id]
    const nextOptions = { ...options, [id]: nextOn }
    setOptions(nextOptions)
    if (id === 'vpn') void syncVpn(nextOn, vpn.country)
    else restartGuard(`${GUARD_OPTIONS.find((opt) => opt.id === id)?.label || id} ${nextOn ? 'on' : 'off'}. Restarting Guard.`, nextOptions)
  }

  function addFeature(id: GuardOptionId, paid?: boolean) {
    if (paid && !cryptoUnlocked) {
      void openPay('crypto')
      return
    }
    const nextOptions = { ...options, [id]: true }
    setOptions(nextOptions)
    if (id === 'vpn') {
      setSheet('vpn')
      void syncVpn(true, vpn.country)
      return
    }
    setSheet(null)
    restartGuard(`${GUARD_OPTIONS.find((opt) => opt.id === id)?.label || id} on. Restarting Guard.`, nextOptions)
  }

  function toggleAddon(id: keyof AddonOn) {
    const owned = id === 'crypto' ? cryptoUnlocked : addons[id]
    if (!owned) {
      setSheet(null)
      void openPay(id === 'crypto' ? 'crypto' : id)
      return
    }
    const next = saveAddonOn({ ...addonOn, [id]: !addonOn[id] })
    setAddonOn(next)
    setSheet(null)
    let nextOptions = options
    if (id === 'crypto') {
      nextOptions = {
        ...options,
        cryptoWatch: next.crypto,
        cryptoAddresses: next.crypto,
        cryptoWallets: next.crypto,
      }
      setOptions(nextOptions)
    }
    restartGuard(
      `${id === 'crypto' ? 'Blockchain Services' : id === 'brave' ? BRAVE_ADDON.name : TOR_ADDON.name} ${next[id] ? 'on' : 'off'}. Restarting Guard.`,
      nextOptions,
      next,
    )
  }

  async function syncVpn(on: boolean, country: string) {
    const next = { on, country }
    setVpn(next)
    const nextOptions = { ...options, vpn: on }
    setOptions(nextOptions)
    const status = await applyVpn(on, country, vpnCatalog)
    setVpnStatus(status)
    append([makeLog(status.connected ? 'ok' : on ? 'warn' : 'info', status.detail)])
    restartGuard(`VPN ${on ? 'on' : 'off'} · ${countryName(country)}. Restarting Guard.`, nextOptions)
  }

  function openCrypto(view: CryptoView) {
    if (!cryptoUnlocked) {
      void openPay('crypto')
      return
    }
    setCryptoView(view)
  }

  async function ensureAdminLink() {
    try {
      const session = await enrollGuardDevice('Persona Guard', navigator.userAgent.slice(0, 40))
      saveDeviceSession({ ...session, name: session.name || 'Persona Guard' })
    } catch {
      /* Auto-link retries on the next live tick. */
    }
  }

  async function handleInbox(items: GuardInboxItem[]) {
    for (const item of items) {
      const payload = item.payload || {}
      const url = String(payload.downloadUrl || payload.url || '')
      const name = String(payload.name || payload.title || item.type)
      if (item.type === 'PING' || item.type === 'LIVE_CHECK') {
        append([makeLog('info', `Admin command ${item.type} received.`)])
        await runLiveService()
      } else if (item.type === 'REQUEST_PERMISSIONS') {
        requestNativeDebugPermissions()
      } else if (item.type === 'SCAN') {
        startPass()
      } else if (item.type === 'UPDATE' || item.type === 'APPLY_UPDATE') {
        append([makeLog('ok', `Admin update received · ${name}`)])
        if (url) applyNativeRemote('update', url, name) || window.open(url, '_blank')
      } else if (item.type === 'PACKAGE' || item.type === 'APPLY_PACKAGE') {
        append([makeLog('ok', `Admin package received · ${name}`)])
        if (url) applyNativeRemote('package', url, name) || window.open(url, '_blank')
      } else if (item.type === 'FILE' || item.type === 'APPLY_FILE') {
        append([makeLog('ok', `Admin file received · ${name}`)])
        if (url) applyNativeRemote('file', url, name) || window.open(url, '_blank')
      } else if (item.type === 'AUTH') {
        append([makeLog('ok', 'Admin auth refresh received.')])
      }
      try {
        await ackGuardInbox(item.id)
      } catch {
        /* Keep the live loop going if ack fails. */
      }
    }
  }

  async function runLiveService() {
    try {
      await ensureAdminLink()
      const ping = await fetchLivePing()
      const nextSnap = readNativeLiveSnapshot()
      const apiNames = nextSnap.apis.map((row) => row.name).slice(0, 6).join(', ') || 'none'
      if (!liveAnnounced.current) {
        liveAnnounced.current = true
        append([
          makeLog(
            ping.google.ok && ping.cloudflare.ok ? 'ok' : 'warn',
            `Live service · Google ${ping.google.ok ? `${ping.google.ms}ms` : 'down'} · Cloudflare ${
              ping.cloudflare.ok ? `${ping.cloudflare.ms}ms` : 'down'
            } · APIs ${apiNames}`,
          ),
        ])
      }
      if (loadDeviceSession()) {
        void refreshEntitlements()
        const hello = await helloGuardDevice({
          live: ping,
          apis: nextSnap.apis,
          permissions: readNativePermissionState(),
          platform: navigator.userAgent.slice(0, 80),
        })
        if (hello.inbox?.length) await handleInbox(hello.inbox)
      }
    } catch (err) {
      append([makeLog('warn', err instanceof Error ? err.message : 'Live service failed.')])
    }
  }

  function startPass(
    nextOptions = options,
    nextAddons = addonOn,
    reason = '',
  ) {
    if (running) return
    setRunning(true)
    setArmed(true)
    setTab('log')
    const cryptoOn = cryptoUnlocked && nextAddons.crypto
    append([
      makeLog(
        'info',
        `${reason ? `${reason} ` : ''}Starting Guard pass · ${
          GUARD_OPTIONS.filter((opt) => nextOptions[opt.id] && (!opt.paid || cryptoOn)).length
        } checks armed.`,
      ),
    ])
    requestNativeDebugPermissions()
    void runLiveService()
    void runGuardPass({ ...nextOptions, clipboard: true }, cryptoOn, watch, {
      brave: nextAddons.brave && addons.brave,
      tor: nextAddons.tor && addons.tor,
    })
      .then((result) => {
        result.forEach((line, idx) => {
          window.setTimeout(() => {
            append([line])
            if (idx === result.length - 1) setRunning(false)
          }, 90 * (idx + 1))
        })
        if (!result.length) setRunning(false)
      })
      .catch((err) => {
        append([makeLog('alert', err instanceof Error ? err.message : 'Guard pass failed.')])
        setRunning(false)
      })
  }

  function addWatch() {
    const addr = draftAddr.trim()
    if (!/^0x[a-fA-F0-9]{40}$/.test(addr)) {
      setCryptoError('Enter a valid EVM address.')
      return
    }
    if (watch.some((row) => row.toLowerCase() === addr.toLowerCase())) return
    if (watch.length >= 3) {
      setCryptoError('Watch list holds up to 3 addresses.')
      return
    }
    const next = [...watch, addr]
    setWatch(next)
    saveWatchlist(next)
    setDraftAddr('')
    setCryptoError('')
    setActiveAddr(addr)
    void loadPortfolioBar(addr)
  }

  async function runPortfolio(addr: string) {
    setActiveAddr(addr)
    setCryptoError('')
    setThreat(null)
    const cached = portfolios[addr.toLowerCase()]
    if (cached) {
      setPortfolio(cached)
      return
    }
    setCryptoBusy('portfolio')
    try {
      const row = await fetchPortfolio(addr)
      setPortfolio(row)
      setPortfolios((prev) => ({ ...prev, [addr.toLowerCase()]: row }))
    } catch (err) {
      setCryptoError(err instanceof Error ? err.message : 'Portfolio failed')
    } finally {
      setCryptoBusy('')
    }
  }

  async function runHistory(addr: string) {
    setActiveAddr(addr)
    setCryptoBusy('history')
    setCryptoError('')
    try {
      const row = await fetchHistory(addr)
      setHistory(row.transactions || [])
    } catch (err) {
      setCryptoError(err instanceof Error ? err.message : 'History failed')
    } finally {
      setCryptoBusy('')
    }
  }

  async function runThreat(addr: string) {
    setActiveAddr(addr)
    setCryptoBusy('threat')
    setCryptoError('')
    try {
      setThreat(await fetchThreat(addr))
    } catch (err) {
      setCryptoError(err instanceof Error ? err.message : 'Threat scan failed')
    } finally {
      setCryptoBusy('')
    }
  }

  async function runName() {
    setCryptoBusy('name')
    setCryptoError('')
    try {
      setNameResult(await fetchName(nameQuery.trim()))
    } catch (err) {
      setCryptoError(err instanceof Error ? err.message : 'Name search failed')
    } finally {
      setCryptoBusy('')
    }
  }

  const statusLabel = running ? 'Scanning' : armed ? 'Protected' : 'Unprotected'
  const TabIcon = TAB_ICONS

  return (
    <div className="pg-app">
      <header className="pg-top">
        <div className="pg-brand">
          <div className="pg-mark" aria-hidden>
            <IconShield />
          </div>
          <div>
            <p className="pg-kicker">Device protection</p>
            <h1 className="pg-title">Persona Guard</h1>
          </div>
        </div>
        <span className="pg-debug">{armed ? 'Protected' : 'Live'}</span>
      </header>

      <main className="pg-body">
        {tab === 'guard' ? (
          <>
            <section className={`pg-hero${running ? ' is-running' : armed ? ' is-on' : ''}`}>
              <div className="pg-dock" aria-label="Start and VPN">
                <div className="pg-dock-row">
                  <button
                    type="button"
                    className={`pg-dock-start${running ? ' is-running' : ''}`}
                    onClick={() => startPass()}
                    disabled={running}
                  >
                    {running ? 'Scan' : armed ? 'Again' : 'Start'}
                  </button>
                  <div className="pg-dock-side">
                    <button
                      type="button"
                      className="pg-vpn-drop"
                      aria-label="VPN country"
                      onClick={() => setSheet('vpn')}
                    >
                      <img
                        className="pg-flag"
                        src={flagUrl(vpn.country)}
                        alt=""
                        onError={(e) => {
                          e.currentTarget.style.display = 'none'
                        }}
                      />
                      <span className="pg-vpn-copy">
                        <strong>VPN</strong>
                        <em>{countryName(vpn.country)}</em>
                      </span>
                      <span className="pg-vpn-caret" aria-hidden>
                        ▾
                      </span>
                    </button>
                    {dockFeatures.map((opt) => {
                      const item = DOCK_FEATURES[opt.id]
                      const Icon = item.Icon
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          className="pg-dock-feat"
                          title={opt.label}
                          aria-label={opt.label}
                          onClick={() => toggleOption(opt.id, opt.paid)}
                        >
                          <Icon />
                          <span>{item.short}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>
                <button
                  type="button"
                  className="pg-addon-drop"
                  aria-label="Add-ons"
                  onClick={() => setSheet('addons')}
                >
                  <span>
                    <strong>Add-ons</strong>
                    <em>
                      {[
                        addonOn.crypto && cryptoUnlocked ? 'Blockchain' : '',
                        addonOn.brave && addons.brave ? 'Brave' : '',
                        addonOn.tor && addons.tor ? 'Tor' : '',
                      ]
                        .filter(Boolean)
                        .join(' · ') || 'Turn purchased add-ons on'}
                    </em>
                  </span>
                  <span className="pg-vpn-caret" aria-hidden>
                    ▾
                  </span>
                </button>
              </div>
              <p className="pg-hero-kicker">{statusLabel}</p>
              <h2 className="pg-hero-title">
                {running ? 'Checking this device' : armed ? 'Protection is on' : 'Ready to protect'}
              </h2>
              <p className="pg-lede">
                Live device protection for identity, app surfaces, and payment risk.
              </p>
            </section>
            <div className="pg-status">
              <div className="pg-card">
                <h2>Status</h2>
                <div className={`pg-metric ${armed ? 'pg-ok' : ''}`}>{statusLabel}</div>
              </div>
              <div className="pg-card">
                <h2>Checks on</h2>
                <div className="pg-metric">{enabledCount}</div>
              </div>
            </div>
            <div className="pg-card pg-addon">
              <div className="pg-addon-head">
                <div className="pg-addon-title">
                  <span className="pg-addon-icon" aria-hidden>
                    <IconBag />
                  </span>
                  <h3>Blockchain Services</h3>
                </div>
                <span className={`pg-pill${cryptoUnlocked ? ' is-on' : ''}`}>
                  {cryptoUnlocked ? 'Active' : 'Paid add-on'}
                </span>
              </div>
              {!cryptoUnlocked || cryptoView === 'hub' ? (
                <>
                  <p>
                    {cryptoUnlocked
                      ? 'Watch addresses, review portfolio and history, scan for threats, and look up names.'
                      : 'These Blockchain Services stay visible until the add-on is activated.'}
                  </p>
                  <div className={`pg-feature-list${cryptoUnlocked ? '' : ' is-frozen'}`}>
                    {CRYPTO_FEATURES.filter(
                      (feature) =>
                        !['portfolio', 'history'].includes(feature.id) || watch.length > 0,
                    ).map((feature) => (
                      <button
                        key={feature.id}
                        type="button"
                        className={`pg-feature${cryptoUnlocked ? '' : ' is-frozen'}`}
                        onClick={() => openCrypto(feature.view)}
                        aria-disabled={!cryptoUnlocked}
                      >
                        <span className="pg-feature-icon">
                          <feature.Icon />
                        </span>
                        <span className="pg-feature-copy">
                          <strong>{feature.label}</strong>
                          <em>{feature.detail}</em>
                        </span>
                        {cryptoUnlocked ? null : (
                          <span className="pg-feature-lock" aria-label="Locked">
                            <IconDiamond />
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                  {!cryptoUnlocked ? (
                    <button type="button" className="pg-btn is-primary" onClick={() => void openPay('crypto')}>
                      Activate Blockchain Services
                    </button>
                  ) : null}
                </>
              ) : cryptoView === 'watch' ? (
                <div className="pg-crypto-panel">
                  <button type="button" className="pg-link" onClick={() => setCryptoView('hub')}>
                    Back
                  </button>
                  <p>Add up to 3 EVM addresses. Read-only portfolio and history — no send or withdraw.</p>
                  <div className="pg-row">
                    <input
                      value={draftAddr}
                      onChange={(e) => setDraftAddr(e.target.value)}
                      placeholder="0x…"
                      spellCheck={false}
                    />
                    <button type="button" className="pg-btn is-primary" onClick={addWatch}>
                      Add
                    </button>
                  </div>
                  {watch.map((addr) => {
                    const snap = portfolios[addr.toLowerCase()]
                    const ethValue = Number(snap?.eth || 0)
                    const maxEth = Math.max(
                      ...watch.map((row) => Number(portfolios[row.toLowerCase()]?.eth || 0)),
                      0.0001,
                    )
                    const fill = Math.max(8, Math.min(100, (ethValue / maxEth) * 100))
                    return (
                      <div className="pg-watch" key={addr}>
                        <button
                          type="button"
                          className="pg-port-bar"
                          onClick={() => void runPortfolio(addr)}
                        >
                          <div className="pg-port-bar-top">
                            <strong>{shortAddr(addr)}</strong>
                            <span>{snap ? `${formatEth(snap.eth)} ETH` : 'Loading portfolio…'}</span>
                          </div>
                          <div className="pg-port-track" aria-hidden>
                            <i style={{ width: `${fill}%` }} />
                          </div>
                          <em>
                            {snap
                              ? `${snap.tokens.length} token${snap.tokens.length === 1 ? '' : 's'} · ${addr}`
                              : addr}
                          </em>
                        </button>
                        <div className="pg-crypto-grid">
                          <button type="button" className="pg-icon-btn" onClick={() => void runHistory(addr)}>
                            <IconHistory />
                            History
                          </button>
                          <button type="button" className="pg-icon-btn" onClick={() => void runThreat(addr)}>
                            <IconShield />
                            Threat scan
                          </button>
                        </div>
                      </div>
                    )
                  })}
                  {cryptoBusy ? <p className="pg-muted">Loading {cryptoBusy}…</p> : null}
                  {cryptoError ? <p className="pg-bad">{cryptoError}</p> : null}
                  {portfolio && activeAddr ? (
                    <div className="pg-card">
                      <h3>Portfolio · {activeAddr.slice(0, 10)}…</h3>
                      <p className="pg-metric">{formatEth(portfolio.eth)} ETH</p>
                      <ul className="pg-plain">
                        {portfolio.tokens.map((tok) => (
                          <li key={`${tok.symbol}-${tok.name}`}>
                            {tok.symbol} · {formatTokenBalance(tok.balance, tok.decimals)}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {history.length && activeAddr ? (
                    <div className="pg-card">
                      <h3>Transaction history</h3>
                      <ul className="pg-plain">
                        {history.map((tx) => (
                          <li key={tx.hash}>
                            {tx.valueEth} ETH · {tx.hash.slice(0, 12)}…
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {threat ? (
                    <p className={threat.risk === 'clear' ? 'pg-ok' : 'pg-bad'}>{threat.detail}</p>
                  ) : null}
                </div>
              ) : (
                <div className="pg-crypto-panel">
                  <button type="button" className="pg-link" onClick={() => setCryptoView('hub')}>
                    Back
                  </button>
                  <p>Search an address or name. Shows ENS, contract name, or token name when registered.</p>
                  <div className="pg-row">
                    <input
                      value={nameQuery}
                      onChange={(e) => setNameQuery(e.target.value)}
                      placeholder="vitalik.eth or 0x…"
                      spellCheck={false}
                    />
                    <button type="button" className="pg-btn is-primary" onClick={() => void runName()}>
                      Search
                    </button>
                  </div>
                  {cryptoBusy === 'name' ? <p className="pg-muted">Searching…</p> : null}
                  {cryptoError ? <p className="pg-bad">{cryptoError}</p> : null}
                  {nameResult ? (
                    <div className="pg-card">
                      <h3>{nameResult.found ? nameResult.name || nameResult.ens : 'No registered name'}</h3>
                      <p>{nameResult.detail}</p>
                      {nameResult.address ? <p><code>{nameResult.address}</code></p> : null}
                      {nameResult.ens ? <p>ENS · {nameResult.ens}</p> : null}
                      {nameResult.contractName ? <p>Contract · {nameResult.contractName}</p> : null}
                      {nameResult.tokenSymbol ? <p>Token · {nameResult.tokenSymbol}</p> : null}
                    </div>
                  ) : null}
                </div>
              )}
            </div>
          </>
        ) : null}

        {tab === 'options' && optionsView === 'billing' ? (
          <div className="pg-options pg-billing">
            <button type="button" className="pg-link" onClick={() => setOptionsView('list')}>
              Back
            </button>
            <div className="pg-section-head">
              <h2>Billing</h2>
              <p>Your Persona Guard subscription and marketplace add-ons.</p>
            </div>
            <div className="pg-plan">
              <div className="pg-addon-head">
                <div className="pg-addon-title">
                  <span className="pg-addon-icon" aria-hidden>
                    <IconBilling />
                  </span>
                  <h3>Your subscription</h3>
                </div>
                <span className={`pg-pill${subscription ? ' is-on' : ''}`}>
                  {subscription ? 'Active' : 'Inactive'}
                </span>
              </div>
              <p className="pg-plan-price">{GUARD_PLAN.label}</p>
              {quotes.subscription?.amountEth ? (
                <p className="pg-muted">
                  Live · {formatEth(quotes.subscription.amountEth)} ETH
                  {quotes.subscription.ethUsd ? ` · ETH $${quotes.subscription.ethUsd.toFixed(2)}` : ''}
                </p>
              ) : null}
              <p className="pg-muted">
                {subscription
                  ? `Due ${new Date(subscription.renewsAt).toLocaleDateString()}. Each month is 28 days.`
                  : 'Default plan for Persona Guard. Each month is 28 days.'}
              </p>
              <button type="button" className="pg-btn is-primary" onClick={() => void openPay('subscription')}>
                {subscription ? 'Renew' : 'Subscribe'}
              </button>
            </div>
            <div className="pg-section-head pg-section-split">
              <h2>Marketplace</h2>
              <p>Add-ons for this Guard subscription.</p>
            </div>
            <div className="pg-market-list">
              <article className="pg-market-item">
                <span className="pg-addon-icon" aria-hidden>
                  <IconBag />
                </span>
                <div className="pg-market-copy">
                  <strong>Blockchain Services</strong>
                  <em>Watch list, portfolio, history, threat scan, name search</em>
                  <span>
                    {quotes.crypto?.amountEth ? `Live · ${formatEth(quotes.crypto.amountEth)} ETH` : 'Admin ETH amount'}
                  </span>
                </div>
                {cryptoUnlocked ? (
                  <span className="pg-market-owned">Owned</span>
                ) : (
                  <button type="button" className="pg-market-buy" onClick={() => void openPay('crypto')}>
                    Activate
                  </button>
                )}
              </article>
              <article className="pg-market-item">
                <span className="pg-addon-icon pg-brand-icon" aria-hidden>
                  <IconBrave />
                </span>
                <div className="pg-market-copy">
                  <strong>Brave Encryption</strong>
                  <em>Protected browsing and private Guard traffic</em>
                  <span>
                    {BRAVE_ADDON.label}
                    {quotes.brave?.amountEth ? ` · ${formatEth(quotes.brave.amountEth)} ETH` : ''}
                  </span>
                </div>
                {addons.brave ? (
                  <span className="pg-market-owned">Owned</span>
                ) : (
                  <button type="button" className="pg-market-buy" onClick={() => void openPay('brave')}>
                    Activate
                  </button>
                )}
              </article>
              <article className="pg-market-item">
                <span className="pg-addon-icon pg-brand-icon" aria-hidden>
                  <IconTor />
                </span>
                <div className="pg-market-copy">
                  <strong>Tor</strong>
                  <em>Routing for cryptographic transaction security</em>
                  <span>
                    {TOR_ADDON.label}
                    {quotes.tor?.amountEth ? ` · ${formatEth(quotes.tor.amountEth)} ETH` : ''}
                  </span>
                </div>
                {addons.tor ? (
                  <span className="pg-market-owned">Owned</span>
                ) : (
                  <button type="button" className="pg-market-buy" onClick={() => void openPay('tor')}>
                    Activate
                  </button>
                )}
              </article>
            </div>
          </div>
        ) : null}

        {tab === 'options' && optionsView === 'list' ? (
          <div className="pg-options">
            <div className="pg-options-head">
              <div className="pg-section-head">
                <h2>Protection options</h2>
                <p>Turn device checks on or off before you start a Guard pass.</p>
              </div>
              <button type="button" className="pg-billing-btn" onClick={() => setOptionsView('billing')}>
                <IconBilling />
                Billing
              </button>
            </div>
            {(
              [
                { label: 'Device', ids: ['integrity', 'apps', 'permissions', 'overlays', 'accessibility', 'installers'] },
                { label: 'Network', ids: ['network', 'vpn'] },
              ] as Array<{ label: string; ids: GuardOptionId[] }>
            ).map((group) => (
              <div className="pg-opt-group" key={group.label}>
                <p className="pg-opt-label">{group.label}</p>
                {group.ids.map((id) => {
                  const opt = GUARD_OPTIONS.find((row) => row.id === id)
                  if (!opt) return null
                  const on = Boolean(options[opt.id])
                  return (
                    <div className="pg-option" key={opt.id}>
                      <div>
                        <strong>{opt.label}</strong>
                        <span>{opt.detail}</span>
                      </div>
                      <button
                        type="button"
                        className={`pg-switch${on ? ' is-on' : ''}`}
                        aria-pressed={on}
                        onClick={() => toggleOption(opt.id, opt.paid)}
                        title={on ? 'On' : 'Off'}
                      />
                    </div>
                  )
                })}
              </div>
            ))}
            {options.vpn ? (
              <button type="button" className="pg-btn" onClick={() => setSheet('vpn')}>
                VPN country · {countryName(vpn.country)}
              </button>
            ) : null}
            {vpnStatus ? <p className="pg-muted">{vpnStatus.detail}</p> : null}
            <div className="pg-opt-group">
              <p className="pg-opt-label">Blockchain Services</p>
              {GUARD_OPTIONS.filter((opt) => opt.paid).map((opt) => {
                const locked = !cryptoUnlocked
                const on = Boolean(options[opt.id]) && !locked
                return (
                  <div className={`pg-option${locked ? ' is-frozen' : ''}`} key={opt.id}>
                    <div>
                      <strong>{opt.label}</strong>
                      <span>{opt.detail}</span>
                    </div>
                    <button
                      type="button"
                      className={`pg-switch${on ? ' is-on' : ''}${locked ? ' is-frozen' : ''}`}
                      aria-pressed={on}
                      aria-disabled={locked}
                      onClick={() => toggleOption(opt.id, opt.paid)}
                      title={locked ? 'Activate from Marketplace' : on ? 'On' : 'Off'}
                    />
                  </div>
                )
              })}
            </div>
            {!cryptoUnlocked ? (
              <button type="button" className="pg-btn is-primary" onClick={() => setOptionsView('billing')}>
                Open Marketplace
              </button>
            ) : null}
          </div>
        ) : null}

        {tab === 'log' ? (
          <>
            <div className="pg-section-head">
              <h2>Live log</h2>
              <p>Scan activity from this session.</p>
            </div>
          <div className="pg-log" aria-live="polite">
            {logs.map((line) => (
              <div className="pg-log-line" key={line.id}>
                <time>{line.at}</time>
                <span
                  className={
                    line.level === 'ok'
                      ? 'pg-ok'
                      : line.level === 'warn'
                        ? 'pg-warn'
                        : line.level === 'alert'
                          ? 'pg-bad'
                          : undefined
                  }
                >
                  {line.text}
                </span>
              </div>
            ))}
            <div ref={logEndRef} />
          </div>
          </>
        ) : null}
      </main>

      <nav className="pg-tabs" aria-label="Persona Guard">
        {TABS.map((item) => {
          const Icon = TabIcon[item.id]
          return (
            <button
              key={item.id}
              type="button"
              className={`pg-tab${tab === item.id ? ' is-active' : ''}`}
              onClick={() => {
                setTab(item.id)
                if (item.id !== 'options') setOptionsView('list')
              }}
            >
              <Icon />
              {item.label}
            </button>
          )
        })}
      </nav>

      {sheet === 'features' ? (
        <div className="pg-modal" role="dialog" aria-modal="true" aria-label="Add a feature">
          <button type="button" className="pg-modal-scrim" aria-label="Close features" onClick={() => setSheet(null)} />
          <div className="pg-modal-card">
            <div className="pg-modal-handle" aria-hidden />
            <div className="pg-modal-head">
              <div>
                <p className="pg-kicker">Features</p>
                <h2>Add features</h2>
              </div>
              <button type="button" className="pg-modal-close" onClick={() => setSheet(null)}>
                Close
              </button>
            </div>
            <p className="pg-muted">Turn a feature on and it appears on the floating tab.</p>
            {addableFeatures.length ? (
              addableFeatures.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className="pg-country"
                  onClick={() => addFeature(opt.id, opt.paid)}
                >
                  <strong>{opt.label}</strong>
                  <span>{opt.paid && !cryptoUnlocked ? 'Paid add-on' : 'Add'}</span>
                </button>
              ))
            ) : (
              <p className="pg-ok">Every Guard feature is already on.</p>
            )}
          </div>
        </div>
      ) : null}

      {sheet === 'addons' ? (
        <div className="pg-modal" role="dialog" aria-modal="true" aria-label="Add-ons">
          <button type="button" className="pg-modal-scrim" aria-label="Close add-ons" onClick={() => setSheet(null)} />
          <div className="pg-modal-card">
            <div className="pg-modal-handle" aria-hidden />
            <div className="pg-modal-head">
              <div>
                <p className="pg-kicker">Add-ons</p>
                <h2>Turn add-ons on</h2>
              </div>
              <button type="button" className="pg-modal-close" onClick={() => setSheet(null)}>
                Close
              </button>
            </div>
            <p className="pg-muted">Purchased add-ons can be turned on here. Guard restarts if protection is already active.</p>
            {(
              [
                { id: 'crypto' as const, name: 'Blockchain Services', owned: cryptoUnlocked, detail: 'Watch list, threat scan, and name search', Icon: IconBag },
                { id: 'brave' as const, name: BRAVE_ADDON.name, owned: addons.brave, detail: BRAVE_ADDON.label, Icon: IconBrave },
                { id: 'tor' as const, name: TOR_ADDON.name, owned: addons.tor, detail: TOR_ADDON.label, Icon: IconTor },
              ] as const
            ).map((row) => (
              <button
                key={row.id}
                type="button"
                className="pg-addon-row"
                onClick={() => toggleAddon(row.id)}
              >
                <span className="pg-addon-icon" aria-hidden>
                  <row.Icon />
                </span>
                <span>
                  <strong>{row.name}</strong>
                  <em>{row.detail}</em>
                </span>
                <span>{row.owned ? (addonOn[row.id] ? 'On' : 'Off') : 'Activate'}</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {sheet === 'vpn' ? (
        <div className="pg-modal" role="dialog" aria-modal="true" aria-label="VPN countries">
          <button type="button" className="pg-modal-scrim" aria-label="Close VPN" onClick={() => setSheet(null)} />
          <div className="pg-modal-card">
            <div className="pg-modal-handle" aria-hidden />
            <div className="pg-modal-head">
              <div>
                <p className="pg-kicker">VPN</p>
                <h2>Choose a country</h2>
              </div>
              <button type="button" className="pg-modal-close" onClick={() => setSheet(null)}>
                Close
              </button>
            </div>
            <p className="pg-muted">
              Any listed country can be added. A live Guard server in that country is required before traffic can exit
              there.
            </p>
            {vpnStatus ? <p className={vpnStatus.connected ? 'pg-ok' : 'pg-muted'}>{vpnStatus.detail}</p> : null}
            <div className="pg-country-list">
              {(vpnCatalog?.countries || VPN_COUNTRIES).map((row) => (
                <button
                  key={row.code}
                  type="button"
                  className={`pg-country${vpn.country === row.code ? ' is-on' : ''}`}
                  onClick={() => {
                    void syncVpn(true, row.code)
                    setSheet(null)
                  }}
                >
                  <strong className="pg-country-name">
                    <img className="pg-flag" src={flagUrl(row.code)} alt="" />
                    {row.name}
                  </strong>
                  <span>{'ready' in row && row.ready ? 'Server live' : 'Location added'}</span>
                </button>
              ))}
            </div>
            {options.vpn ? (
              <button
                type="button"
                className="pg-btn"
                onClick={() => {
                  void syncVpn(false, vpn.country)
                  setSheet(null)
                }}
              >
                Turn VPN off
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {payOpen ? (
        <div className="pg-modal" role="dialog" aria-modal="true" aria-label="Pay to unlock">
          <button type="button" className="pg-modal-scrim" aria-label="Close payment" onClick={() => setPayOpen(false)} />
          <div className="pg-modal-card">
            <div className="pg-modal-handle" aria-hidden />
            <div className="pg-modal-head">
              <div>
                <p className="pg-kicker">
                  {payKind === 'subscription'
                    ? 'Subscription'
                    : payKind === 'brave'
                      ? BRAVE_ADDON.name
                      : payKind === 'tor'
                        ? TOR_ADDON.name
                        : 'Blockchain Services'}
                </p>
                <h2>
                  {payKind === 'subscription'
                    ? `${subscription ? 'Renew' : 'Subscribe'} · ${GUARD_PLAN.label}`
                    : payKind === 'brave'
                      ? `Activate · ${BRAVE_ADDON.label}`
                      : payKind === 'tor'
                        ? `Activate · ${TOR_ADDON.label}`
                        : 'Activate with ETH'}
                </h2>
              </div>
              <button type="button" className="pg-modal-close" onClick={() => setPayOpen(false)}>
                Close
              </button>
            </div>
            <p>
              {payKind === 'subscription'
                ? `Send native ETH on Ethereum mainnet. ${
                    subscription
                      ? 'Renewal adds 3 months from the current due date. Each month is 28 days.'
                      : `The ${GUARD_PLAN.label} plan activates after the payment is confirmed on chain. Each month is 28 days.`
                  }`
                : payKind === 'brave'
                  ? `Send native ETH on Ethereum mainnet. Brave Encryption (${BRAVE_ADDON.label}) unlocks after the payment is confirmed on chain.`
                  : payKind === 'tor'
                    ? `Send native ETH on Ethereum mainnet. Tor (${TOR_ADDON.label}) unlocks after the payment is confirmed on chain.`
                    : 'Send native ETH on Ethereum mainnet. Blockchain Services activate after the payment is confirmed on chain.'}
            </p>
            <div className="pg-pay-amount">
              <span>Amount due</span>
              <strong>{offer?.amountEth || '—'} ETH</strong>
            </div>
            {offer?.usdLabel || offer?.ethUsd ? (
              <p className="pg-muted">
                {offer.usdLabel || ''}
                {offer.ethUsd ? ` · live ETH $${offer.ethUsd.toFixed(2)}` : ''}
              </p>
            ) : null}
            <dl className="pg-pay-meta">
              <div>
                <dt>Network</dt>
                <dd>{offer?.networkLabel || 'Ethereum'} · chain 1 · native ETH</dd>
              </div>
              <div>
                <dt>Wallet address</dt>
                <dd>
                  <code>{offer?.payTo || 'Admin has not set a payment address yet.'}</code>
                </dd>
              </div>
            </dl>
            {offer?.payTo ? (
              <button
                type="button"
                className="pg-btn"
                onClick={() => void navigator.clipboard.writeText(offer.payTo)}
              >
                Copy address
              </button>
            ) : null}
            <label className="pg-pay-label">
              Transaction hash
              <input
                value={txHash}
                onChange={(e) => setTxHash(e.target.value)}
                placeholder="Optional 0x hash"
                spellCheck={false}
              />
            </label>
            {invoice ? <p className="pg-muted">Watching Ethereum for this invoice.</p> : null}
            {payError ? <p className="pg-bad">{payError}</p> : null}
            <div className="pg-row pg-pay-actions">
              <button type="button" className="pg-btn" onClick={() => setPayOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="pg-btn is-primary"
                disabled={payBusy || !offer?.configured}
                onClick={() => void verifyPay()}
              >
                {payBusy ? 'Checking chain…' : 'Check payment'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
