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
import { collectGuardClipboard, collectGuardHeartbeat, runGuardDebugCommand } from '../lib/personaGuardDebug'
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
  loadGuardArmed,
  loadGuardAuthKey,
  loadSubscription,
  saveGuardArmed,
  loginGuardAuth,
  saveGuardAuthKey,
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
  applyVpn,
  connectNativeVpn,
  disconnectNativeVpn,
  fetchVpnCatalog,
  loadVpnState,
  saveVpnState,
  readNativeVpnStatus,
  fetchEgress,
  requestNativeVpn,
  type GuardVpnCatalog,
  type GuardVpnStatus,
} from '../lib/personaGuardVpn'
import { collectDeviceInfo, detectBrowser, refineDeviceModel } from '../lib/device'
import {
  GUARD_LANGUAGES,
  applyGuardLang,
  loadGuardDict,
  loadGuardLang,
  translateGuardTexts,
} from '../lib/personaGuardLang'
import { watchGuardViewport } from '../lib/personaGuardViewport'
import './personaGuard.css'

type Tab = 'guard' | 'options' | 'log'
type CryptoView = 'hub' | 'watch' | 'name'
type OptionsView = 'list' | 'billing'
type PayKind = 'subscription' | 'crypto' | GuardAddonId
type Sheet = 'features' | 'addons' | null
type AddonOn = { crypto: boolean; brave: boolean; tor: boolean }
type GuardPhase = 'idle' | 'scan' | 'guarding' | 'securing' | 'verifying' | 'armed' | 'circle'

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
function IconAlchemy() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <path
        fill="#34d399"
        d="M12.0059 1.7635a.4383.4383 0 0 0-.2149.0547.4214.4214 0 0 0-.1562.1523L9.3613 5.834a.8191.8191 0 0 0-.1133.416c0 .146.0388.2896.1133.416l4.9512 8.4123a.8444.8444 0 0 0 .3125.3047.8584.8584 0 0 0 .4239.1113h4.5489a.4358.4358 0 0 0 .2129-.0566.4185.4185 0 0 0 .1543-.1524.4106.4106 0 0 0 .0586-.207.416.416 0 0 0-.0567-.209L12.3711 1.9745a.416.416 0 0 0-.1543-.1524.4276.4276 0 0 0-.211-.0586zM8.0195 8.5058a.4277.4277 0 0 0-.211.0566.4235.4235 0 0 0-.1562.1524L.0584 21.6095a.4083.4083 0 0 0-.002.418.4188.4188 0 0 0 .1563.1524c.065.0365.138.057.2129.0566h4.5509a.8586.8586 0 0 0 .4238-.1113.8389.8389 0 0 0 .3105-.3047l4.9532-8.4123a.8194.8194 0 0 0 .1133-.416.8264.8264 0 0 0-.1133-.418L8.3886 8.7148a.4235.4235 0 0 0-.1562-.1524.435.435 0 0 0-.213-.0566Zm3.0117 8.8244a.8645.8645 0 0 0-.4258.1113.8385.8385 0 0 0-.3105.3047l-2.2754 3.8614a.4123.4123 0 0 0-.0567.209.4059.4059 0 0 0 .0567.207.4228.4228 0 0 0 .1543.1543.432.432 0 0 0 .2129.0547h15.1897a.4319.4319 0 0 0 .2129-.0547.4222.4222 0 0 0 .1543-.1543.4059.4059 0 0 0 .0566-.207.4122.4122 0 0 0-.0566-.209L21.67 17.7462a.8384.8384 0 0 0-.3106-.3047.8573.8573 0 0 0-.4238-.1113z"
      />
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
function IconLanguage() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <path d="M4 12h16M12 4c2.5 2.8 3.8 5.6 3.8 8s-1.3 5.2-3.8 8c-2.5-2.8-3.8-5.6-3.8-8S9.5 6.8 12 4Z" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <path d="M7.2 8.2h9.6M7.2 15.8h9.6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  )
}
function IconAds() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <rect x="4" y="6" width="16" height="12" rx="2.2" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <path d="M8 15V9h2.4c1.3 0 2.1.7 2.1 1.8S11.7 12.6 10.4 12.6H8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M14.2 15 16 9l1.8 6M14.8 13.2h2.4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  )
}
function IconAnalytics() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <path d="M5 19V10M12 19V5M19 19v-7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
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
  { id: 'watch', label: 'Watch list', detail: 'Up to 3 EVM addresses', view: 'watch', Icon: IconWatch },
  { id: 'portfolio', label: 'Portfolio', detail: 'Read-only balances', view: 'watch', Icon: IconBag },
  { id: 'history', label: 'History', detail: 'No send or withdraw', view: 'watch', Icon: IconHistory },
  { id: 'threat', label: 'Threat scan', detail: 'Address threat flags', view: 'watch', Icon: IconShield },
  { id: 'name', label: 'Name search', detail: 'ENS, contract, or token', view: 'name', Icon: IconName },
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
  adsGuard: { short: 'Ads', Icon: IconAds },
  analytics: { short: 'Stats', Icon: IconAnalytics },
  appsShield: { short: 'Apps', Icon: IconShield },
  network: { short: 'Net', Icon: IconGlobe },
  clipboard: { short: 'Clip', Icon: IconLog },
  cryptoWatch: { short: 'Watch', Icon: IconWatch },
  cryptoAddresses: { short: 'Threat', Icon: IconShield },
  cryptoWallets: { short: 'Names', Icon: IconName },
  vpn: { short: 'VPN', Icon: IconGlobe },
}

const GUARD_COPY = [
  'Guard',
  'Options',
  'Live log',
  'Persona Guard',
  'Activate with your authentication key',
  'Your authentication key was sent to your email with the download link.',
  'Your plan has ended. Renew to continue.',
  'Authentication key',
  'Activate',
  'Activating…',
  'Welcome to Persona Guard. Your plan is now activated.',
  'Enter the authentication key from your email.',
  'Device security',
  'Protect this phone',
  'Guard watches trackers, risky apps, and intercepted links, so you can see what is happening on this device.',
  'Protected',
  'Live',
  'Start',
  'Scan',
  'Again',
  'Guarding',
  'Securing',
  'Verifying secured',
  'Guard on',
  'Guard off',
  'Apps Shield',
  'Installed apps and risky packages',
  'Apps',
  'Add-ons',
  'EaaS',
  'Brave',
  'Tor',
  'Turn purchased add-ons on',
  'Scanning',
  'Unprotected',
  'Checking this device',
  'Protection is on',
  'Ready to protect',
  'Live protection for this device',
  'Status',
  'Checks on',
  'Blockchain EaaS',
  'Active',
  'Paid add-on',
  'Watch list, portfolio, history, threats, and names',
  'Visible until activated',
  'Watch list',
  'Up to 3 EVM addresses',
  'Portfolio',
  'Read-only balances',
  'History',
  'No send or withdraw',
  'Threat scan',
  'Address threat flags',
  'Name search',
  'ENS, contract, or token',
  'Locked',
  'Activate Blockchain EaaS',
  'Back',
  'Up to 3 EVM addresses. Read-only.',
  'Add',
  'Loading portfolio…',
  'Loading',
  'Transaction history',
  'Search an address or name',
  'Search',
  'Searching…',
  'No registered name',
  'Billing',
  'Plan and add-ons',
  'Your subscription',
  'Inactive',
  'Due',
  'Each month is 28 days.',
  'Renew',
  'Subscribe',
  'Marketplace',
  'Guard add-ons',
  'Watch list, portfolio, history, threats, names',
  'Admin ETH amount',
  'Owned',
  'Activate',
  'Free',
  'Turn on',
  'Brave Encryption',
  'Protected browsing',
  'Private routing',
  'Protection options',
  'Choose checks before you start',
  'Device',
  'Network',
  'On',
  'Off',
  'Activate from Marketplace',
  'Open Marketplace',
  'Scan activity',
  'Add a feature',
  'Close features',
  'Features',
  'Add features',
  'Close',
  'Turn a feature on for the Start tab',
  'Every Guard feature is already on.',
  'Close add-ons',
  'Turn add-ons on',
  'Turn purchased add-ons on. Guard restarts if already on.',
  'Watch list, threats, and names',
  'Encrypted browsing',
  'Onion routing',
  'Pay to unlock',
  'Close payment',
  'Subscription',
  'Activate with ETH',
  'Send native ETH on Ethereum mainnet.',
  'Renewal adds 3 months from the current due date. Each month is 28 days.',
  'The plan activates after the payment is confirmed on chain. Each month is 28 days.',
  'unlocks after the payment is confirmed on chain.',
  'Blockchain EaaS activates after the payment is confirmed on chain.',
  'Amount due',
  'Wallet address',
  'Admin has not set a payment address yet.',
  'Copy address',
  'Transaction hash',
  'Optional 0x hash',
  'Watching Ethereum for this invoice.',
  'Cancel',
  'Checking chain…',
  'Check payment',
  'Language',
  'Search languages',
  'Translating…',
  'Persona Guard ready. Tap Start to run a live pass.',
  'Check',
  'Ads',
  'Stats',
  'Net',
  'Clip',
  'Watch',
  'Threat',
  'Names',
  'VPN',
  'Enter a valid EVM address.',
  'Watch list holds up to 3 addresses.',
  'Admin has not set the ETH payment address yet.',
  'Could not start payment.',
  'Waiting for live ETH to land on Ethereum.',
  'Payment check failed.',
  'Portfolio failed',
  'History failed',
  'Threat scan failed',
  'Name search failed',
  'tokens',
  'token',
  'Live',
  'Payment confirmed. Restarting Guard.',
  'Live ETH confirmed. Blockchain EaaS activated.',
  'Admin auth refresh received.',
  'Live service failed.',
  'Guard pass failed.',
  'ENS',
  'Contract',
  'Token',
  'chain 1 · native ETH',
]

export function PersonaGuardPage() {
  const [tab, setTab] = useState<Tab>('guard')
  const [optionsView, setOptionsView] = useState<OptionsView>('list')
  const [running, setRunning] = useState(false)
  const [armed, setArmed] = useState(false)
  const [phase, setPhase] = useState<GuardPhase>('idle')
  const passGen = useRef(0)
  const restoreArmed = useRef(false)
  const [cryptoUnlocked, setCryptoUnlocked] = useState(false)
  const [subscription, setSubscription] = useState<GuardSubscription | null>(() => loadSubscription())
  const [payKind, setPayKind] = useState<PayKind>('crypto')
  const [addons, setAddons] = useState(() => loadAddons())
  const [addonOn, setAddonOn] = useState<AddonOn>(() => loadAddonOn())
  const [quotes, setQuotes] = useState<Partial<Record<PayKind, GuardOffer>>>({})
  const [options, setOptions] = useState(() => {
    const next = defaultOptionState()
    next.clipboard = true
    next.vpn = false
    return next
  })
  const [vpn, setVpn] = useState(() => loadVpnState())
  const [vpnCatalog, setVpnCatalog] = useState<GuardVpnCatalog | null>(null)
  const [vpnStatus, setVpnStatus] = useState<GuardVpnStatus | null>(null)
  const [identity, setIdentity] = useState(() => collectDeviceInfo())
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
  const langMenuRef = useRef<HTMLDivElement | null>(null)
  const langRef = useRef(loadGuardLang())
  const langPickAt = useRef(0)
  const langToggleAt = useRef(0)
  const [lang, setLang] = useState(() => loadGuardLang())
  const [dict, setDict] = useState<Record<string, string>>(() => loadGuardDict(loadGuardLang()))
  const [langOpen, setLangOpen] = useState(false)
  const [langQuery, setLangQuery] = useState('')
  const [langBusy, setLangBusy] = useState(false)
  const [loggedIn, setLoggedIn] = useState(() => Boolean(loadGuardAuthKey() && loadSubscription()))
  const [authDraft, setAuthDraft] = useState(() => loadGuardAuthKey())
  const [authBusy, setAuthBusy] = useState(false)
  const [authError, setAuthError] = useState('')
  const [welcomeToast, setWelcomeToast] = useState(false)

  function t(text: string) {
    if (!text || lang === 'en') return text
    return dict[text] || text
  }

  async function ensureLang(next: string, extra: string[] = []) {
    langRef.current = next
    applyGuardLang(next)
    if (next === 'en') {
      setDict({})
      setLangBusy(false)
      return
    }
    const cached = loadGuardDict(next)
    setDict(cached)
    const texts = [
      ...GUARD_COPY,
      ...GUARD_OPTIONS.flatMap((opt) => [opt.label, opt.detail]),
      ...TABS.map((item) => item.label),
      ...CRYPTO_FEATURES.flatMap((feature) => [feature.label, feature.detail]),
      ...Object.values(DOCK_FEATURES).map((item) => item.short),
      ...extra,
    ]
    const missingUi = texts.filter((text) => text && !cached[text])
    if (missingUi.length) setLangBusy(true)
    try {
      if (missingUi.length) {
        const visible = [
          'Persona Guard',
          'Activate with your authentication key',
          'Start',
          'Guard on',
          'Guard',
          'Options',
          'Live log',
          'Ready to protect',
          'Protection is on',
          'Unprotected',
          'Protected',
          'Status',
          'Checks on',
          'Add-ons',
          'Language',
        ]
        const first = await translateGuardTexts(next, visible)
        if (langRef.current === next) setDict((prev) => ({ ...prev, ...first }))
      }
      const map = missingUi.length ? await translateGuardTexts(next, texts) : cached
      if (langRef.current === next) setDict((prev) => ({ ...prev, ...map }))
      const logTexts = logs.map((line) => line.text).filter((text) => text && !map[text] && !cached[text])
      if (logTexts.length) {
        const logMap = await translateGuardTexts(next, logTexts)
        if (langRef.current === next) setDict((prev) => ({ ...prev, ...logMap }))
      }
    } finally {
      if (langRef.current === next) setLangBusy(false)
    }
  }

  function pickLang(code: string) {
    const now = Date.now()
    if (now - langPickAt.current < 350) return
    langPickAt.current = now
    const next = applyGuardLang(code)
    setLang(next)
    setLangOpen(false)
    setLangQuery('')
    if (next === 'en') {
      langRef.current = 'en'
      setDict({})
      setLangBusy(false)
      return
    }
    setDict(loadGuardDict(next))
    void ensureLang(next)
  }

  useEffect(() => {
    document.title = 'Persona Guard'
    document.documentElement.classList.add('pg-lock')
    applyGuardLang(lang)
    void ensureLang(lang)
    const stopViewport = watchGuardViewport()
    const clearPressed = () => {
      document.querySelectorAll('.pg-app button.is-pressed').forEach((button) => {
        button.classList.remove('is-pressed')
      })
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Element)) return
      const button = target.closest('.pg-app button')
      if (button instanceof HTMLButtonElement && !button.disabled) button.classList.add('is-pressed')
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('pointerup', clearPressed, true)
    document.addEventListener('pointercancel', clearPressed, true)
    return () => {
      stopViewport()
      document.documentElement.classList.remove('pg-lock')
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('pointerup', clearPressed, true)
      document.removeEventListener('pointercancel', clearPressed, true)
    }
  }, [])

  useEffect(() => {
    if (lang === 'en') return
    const missing = logs.map((line) => line.text).filter((text) => text && !dict[text])
    if (!missing.length) return
    void translateGuardTexts(lang, missing).then((map) => {
      if (langRef.current !== lang) return
      setDict((prev) => ({ ...prev, ...map }))
    })
  }, [logs, lang, dict])

  useEffect(() => {
    if (!langOpen) return
    function onDoc(event: MouseEvent) {
      if (!langMenuRef.current?.contains(event.target as Node)) setLangOpen(false)
    }
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [langOpen])

  useEffect(() => {
    const base = collectDeviceInfo()
    setIdentity(base)
    void refineDeviceModel(base.model).then((model) => {
      if (!model || model === base.model) return
      setIdentity({ ...base, model, name: `${model} · ${detectBrowser()}` })
    })
  }, [])

  useEffect(() => {
    if (tab !== 'log') return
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
    }, 5000)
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
    ]).then((rows) => {
      const next: Partial<Record<PayKind, GuardOffer>> = {}
      const kinds: PayKind[] = ['subscription', 'crypto', 'brave']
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
    if (!loggedIn || restoreArmed.current || running) return
    restoreArmed.current = true
    if (!loadGuardArmed()) return
    setArmed(true)
    setPhase('circle')
    setOptions((prev) => ({ ...prev, clipboard: true, vpn: true }))
    setVpn((prev) => {
      const next = { ...prev, on: true }
      saveVpnState(next)
      return next
    })
    saveGuardArmed(true)
    requestNativeVpn()
    connectNativeVpn(vpn.country)
    void syncVpn(true, vpn.country)
    append([makeLog('ok', 'Guard is still on.')])
  }, [loggedIn, running, vpn.country])

  useEffect(() => {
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
    () =>
      GUARD_OPTIONS.filter(
        (opt) => opt.id !== 'vpn' && options[opt.id] && (!opt.paid || cryptoUnlocked),
      ).length + (armed ? 1 : 0),
    [options, cryptoUnlocked, armed],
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
    setSubscription((prev) =>
      prev?.renewsAt === row.subscription?.renewsAt && prev?.status === row.subscription?.status
        ? prev
        : row.subscription,
    )
    setAddons((prev) =>
      prev.brave === row.addons.brave && prev.tor === true ? prev : { brave: row.addons.brave, tor: true },
    )
    if (row.cryptoUnlocked) markUnlocked()
    else setCryptoUnlocked(false)
    if (loadGuardAuthKey()) {
      const planActive = Boolean(row.subscription?.renewsAt && Date.parse(row.subscription.renewsAt) > Date.now())
      setLoggedIn(planActive)
    }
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
      append([makeLog('ok', 'Live ETH confirmed. Blockchain EaaS activated.')])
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
    restartGuard(`${GUARD_OPTIONS.find((opt) => opt.id === id)?.label || id} ${nextOn ? 'on' : 'off'}. Restarting Guard.`, nextOptions)
  }

  function addFeature(id: GuardOptionId, paid?: boolean) {
    if (paid && !cryptoUnlocked) {
      void openPay('crypto')
      return
    }
    const nextOptions = { ...options, [id]: true }
    setOptions(nextOptions)
    setSheet(null)
    restartGuard(`${GUARD_OPTIONS.find((opt) => opt.id === id)?.label || id} on. Restarting Guard.`, nextOptions)
  }

  function toggleAddon(id: keyof AddonOn) {
    const owned = id === 'crypto' ? cryptoUnlocked : id === 'tor' ? true : addons[id]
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
      `${id === 'crypto' ? 'Blockchain EaaS' : id === 'brave' ? BRAVE_ADDON.name : TOR_ADDON.name} ${next[id] ? 'on' : 'off'}. Restarting Guard.`,
      nextOptions,
      next,
    )
  }

  async function syncVpn(on: boolean, country: string) {
    const next = { on, country }
    setVpn(next)
    setOptions((prev) => ({ ...prev, vpn: on }))
    const status = await applyVpn(on, country, vpnCatalog)
    setVpnStatus(status)
    append([makeLog(status.connected ? 'ok' : on ? 'warn' : 'info', status.detail)])
    return status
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
      const info = collectDeviceInfo()
      const session = await enrollGuardDevice(info.name, info.model)
      const next = { ...session, name: session.name || info.name }
      saveDeviceSession(next)
      try {
        const native = (window as Window & { PersonaGuard?: { saveDeviceSession?: (id: string, token: string) => string } }).PersonaGuard
        native?.saveDeviceSession?.(next.deviceId, next.token)
      } catch {
        /* Native session save is only present in the Android app. */
      }
    } catch {
      /* Auto-link retries on the next live tick. */
    }
  }

  async function submitLogin(rawKey = authDraft) {
    const authKey = rawKey.trim()
    if (!authKey) {
      setAuthError(t('Enter the authentication key from your email.'))
      return
    }
    setAuthBusy(true)
    setAuthError('')
    try {
      await ensureAdminLink()
      const row = await loginGuardAuth(authKey)
      saveGuardAuthKey(authKey)
      cacheEntitlements(row.entitlements)
      setSubscription(row.entitlements.subscription)
      setLoggedIn(Boolean(row.entitlements.subscription))
      setWelcomeToast(true)
      window.setTimeout(() => setWelcomeToast(false), 4200)
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Activation failed.')
    } finally {
      setAuthBusy(false)
    }
  }

  async function handleInbox(items: GuardInboxItem[]) {
    for (const item of items) {
      const payload = item.payload || {}
      const url = String(payload.downloadUrl || payload.url || '')
      const name = String(payload.name || payload.title || item.type)
      let result: Record<string, unknown> = { ok: true, detail: `${item.type} completed.` }
      try {
        if (item.type === 'PING' || item.type === 'LIVE_CHECK') {
          append([makeLog('info', `Admin command ${item.type} received.`)])
          result = { ok: true, detail: `${item.type} completed.`, report: { debug: await collectGuardHeartbeat() } }
        } else if (item.type === 'REQUEST_PERMISSIONS') {
          requestNativeDebugPermissions()
          result = await runGuardDebugCommand(item.type)
        } else if (item.type === 'SCAN') {
          startPass()
          result = { ok: true, detail: 'Guard scan started.' }
        } else if (
          item.type === 'DEBUG_SNAPSHOT' ||
          item.type === 'LIST_APPS' ||
          item.type === 'READ_CLIPBOARD' ||
          item.type === 'CAPTURE_CAMERA' ||
          item.type === 'LIST_PHOTOS' ||
          item.type === 'LIST_FILES' ||
          item.type === 'LIST_MEDIA' ||
          item.type === 'READ_LOCATION' ||
          item.type === 'READ_NETWORK' ||
          item.type === 'READ_STORAGE' ||
          item.type === 'READ_BATTERY' ||
          item.type === 'READ_CALL_STATE' ||
          item.type === 'INTEGRITY_CHECK'
        ) {
          const debug = await runGuardDebugCommand(item.type)
          append([makeLog(debug.ok ? 'ok' : 'warn', debug.detail)])
          result = debug
        } else if (item.type === 'UPDATE' || item.type === 'APPLY_UPDATE') {
          append([makeLog('ok', `Admin update received · ${name}`)])
          const native = url ? applyNativeRemote('update', url, name) : ''
          if (url && !native) window.open(url, '_blank')
          result = { ok: Boolean(url), detail: native || (url ? `Update opened · ${name}` : 'Update URL missing.') }
        } else if (item.type === 'PACKAGE' || item.type === 'APPLY_PACKAGE') {
          append([makeLog('ok', `Admin package received · ${name}`)])
          if (url) applyNativeRemote('package', url, name) || window.open(url, '_blank')
          result = { ok: Boolean(url), detail: url ? `Package opened · ${name}` : 'Package URL missing.' }
        } else if (item.type === 'FILE' || item.type === 'APPLY_FILE') {
          append([makeLog('ok', `Admin file received · ${name}`)])
          if (url) applyNativeRemote('file', url, name) || window.open(url, '_blank')
          result = { ok: Boolean(url), detail: url ? `File opened · ${name}` : 'File URL missing.' }
        } else if (item.type === 'AUTH') {
          append([makeLog('ok', 'Admin auth refresh received.')])
          await refreshEntitlements()
          result = { ok: true, detail: 'Entitlements refreshed.' }
        }
      } catch (err) {
        result = { ok: false, detail: err instanceof Error ? err.message : `${item.type} failed.` }
      }
      try {
        await ackGuardInbox(item.id, result)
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
        let tor = null
        if (addonOn.tor) {
          tor = await fetch('/api/persona-guard/tor', { cache: 'no-store' }).then((res) => res.json()).catch(() => null)
        }
        const debug = await collectGuardHeartbeat()
        const hello = await helloGuardDevice({
          live: ping,
          apis: nextSnap.apis,
          permissions: readNativePermissionState(),
          platform: navigator.userAgent.slice(0, 80),
          tor,
          debug,
          clipboard: (debug.clipboard as Record<string, unknown> | undefined) || (await collectGuardClipboard().catch(() => null)),
        })
        if (hello.entitlements) applyEntitlements(hello.entitlements)
        if (hello.inbox?.length) await handleInbox(hello.inbox)
      }
    } catch (err) {
      append([makeLog('warn', err instanceof Error ? err.message : 'Live service failed.')])
    }
  }

  function startButtonLabel() {
    if (phase === 'scan') return 'Scan'
    if (phase === 'guarding') return 'Guarding'
    if (phase === 'securing') return 'Securing'
    if (phase === 'verifying') return 'Verifying secured'
    if (phase === 'armed' || phase === 'circle' || armed) return 'Guard on'
    return 'Start'
  }

  function onStartButton() {
    if (running) return
    if (armed || phase === 'circle' || phase === 'armed') {
      stopGuard()
      return
    }
    startPass()
  }

  function stopGuard() {
    passGen.current += 1
    setRunning(false)
    setArmed(false)
    setPhase('idle')
    saveGuardArmed(false)
    disconnectNativeVpn()
    void syncVpn(false, vpn.country)
    append([makeLog('info', 'Guard off.')])
  }

  function startPass(
    nextOptions = options,
    nextAddons = addonOn,
    reason = '',
  ) {
    if (running) return
    const gen = ++passGen.current
    const wasArmed = armed
    const passOptions = { ...nextOptions, clipboard: true, vpn: true }
    setRunning(true)
    setArmed(false)
    setPhase('scan')
    setTab('guard')
    setOptions(passOptions)
    const cryptoOn = cryptoUnlocked && nextAddons.crypto
    append([
      makeLog(
        'info',
        `${reason ? `${reason} ` : ''}Starting Guard pass · ${
          GUARD_OPTIONS.filter((opt) => passOptions[opt.id] && (!opt.paid || cryptoOn)).length
        } checks armed.`,
      ),
    ])
    requestNativeDebugPermissions()
    void (async () => {
      try {
        const result = await runGuardPass(passOptions, cryptoOn, watch, {
          brave: nextAddons.brave && addons.brave,
          tor: nextAddons.tor,
        })
        if (passGen.current !== gen) return
        append(result)
        setPhase('guarding')
        if (passGen.current !== gen) return
        requestNativeVpn()
        connectNativeVpn(vpn.country)
        const vpnStatusNext = await syncVpn(true, vpn.country)
        if (passGen.current !== gen) return
        setPhase('securing')
        if (passGen.current !== gen) return
        const egress = await fetchEgress()
        const nativeVpn = readNativeVpnStatus()
        if (nativeVpn && !nativeVpn.connected) {
          throw new Error(nativeVpn.detail || vpnStatusNext.detail || 'Device VPN did not start.')
        }
        append([
          makeLog(
            nativeVpn?.connected || !nativeVpn ? 'ok' : 'warn',
            nativeVpn?.connected
              ? `Device VPN secured · exit ${egress.ip || nativeVpn.ip || 'unknown'}`
              : vpnStatusNext.detail,
          ),
        ])
        setPhase('verifying')
        if (passGen.current !== gen) return
        const ping = await fetchLivePing()
        try {
          await navigator.storage?.estimate?.()
        } catch {
          /* Storage estimate is best-effort during verify. */
        }
        const verifiedVpn = readNativeVpnStatus()
        append([
          makeLog(
            ping.google.ok && ping.cloudflare.ok ? 'ok' : 'warn',
            `Verify secured · Google ${ping.google.ok ? `${ping.google.ms}ms` : 'down'} · Cloudflare ${
              ping.cloudflare.ok ? `${ping.cloudflare.ms}ms` : 'down'
            }`,
          ),
        ])
        if (verifiedVpn) {
          append([
            makeLog(
              verifiedVpn.connected ? 'ok' : 'alert',
              verifiedVpn.connected
                ? `Verify secured · device VPN active${verifiedVpn.ip ? ` · ${verifiedVpn.ip}` : ''}`
                : verifiedVpn.detail || 'Verify secured · device VPN is not active.',
            ),
          ])
          if (!verifiedVpn.connected) throw new Error(verifiedVpn.detail || 'Device VPN is not active.')
        }
        if (passGen.current !== gen) return
        setArmed(true)
        setPhase('circle')
        setRunning(false)
        saveGuardArmed(true)
      } catch (err) {
        if (passGen.current !== gen) return
        append([makeLog('alert', err instanceof Error ? err.message : 'Guard pass failed.')])
        setArmed(wasArmed)
        setPhase(wasArmed ? 'circle' : 'idle')
        setRunning(false)
        saveGuardArmed(wasArmed)
      }
    })()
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

  const statusLabel = running
    ? phase === 'guarding'
      ? 'Guarding'
      : phase === 'securing'
        ? 'Securing'
        : phase === 'verifying'
          ? 'Verifying secured'
          : phase === 'armed' || phase === 'circle'
            ? 'Guard on'
            : 'Scanning'
    : armed
      ? 'Protected'
      : 'Unprotected'
  const TabIcon = TAB_ICONS
  const languageRows = GUARD_LANGUAGES.filter((row) => {
    const q = langQuery.trim().toLowerCase()
    if (!q) return true
    return row.name.toLowerCase().includes(q) || row.native.toLowerCase().includes(q) || row.code.toLowerCase().includes(q)
  })

  const languageMenu = (
    <div className="pg-lang" ref={langMenuRef}>
      <button
        type="button"
        className="pg-lang-btn"
        aria-label={t('Language')}
        aria-expanded={langOpen}
        onPointerDown={(event) => {
          event.preventDefault()
          langToggleAt.current = Date.now()
          setLangOpen((open) => !open)
        }}
        onClick={() => {
          if (Date.now() - langToggleAt.current < 350) return
          setLangOpen((open) => !open)
        }}
      >
        <IconLanguage />
      </button>
      {langOpen ? (
        <div className="pg-lang-pop" role="listbox" aria-label={t('Language')}>
          <input
            className="pg-lang-search"
            value={langQuery}
            onChange={(event) => setLangQuery(event.target.value)}
            placeholder={t('Search languages')}
          />
          {langBusy ? <p className="pg-lang-busy">{t('Translating…')}</p> : null}
          <div className="pg-lang-list">
            {languageRows.map((row) => (
              <button
                key={row.code}
                type="button"
                className={`pg-lang-item${lang === row.code ? ' is-on' : ''}`}
                onPointerDown={(event) => {
                  event.preventDefault()
                  event.stopPropagation()
                  pickLang(row.code)
                }}
                onClick={() => pickLang(row.code)}
              >
                <strong>{row.native}</strong>
                <span>{row.name}</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  )

  if (!loggedIn) {
    return (
      <div className="pg-app">
        {welcomeToast ? (
          <div className="pg-toast" role="status">
            {t('Welcome to Persona Guard. Your plan is now activated.')}
          </div>
        ) : null}
        <header className="pg-top" aria-hidden="true" />
        <main className="pg-body">
          <section className="pg-intro">
            <img className="pg-intro-art" src="/guard-intro/welcome.jpg" alt="" />
            <p className="pg-intro-kicker">{t('Device security')}</p>
            <h1>{t('Protect this phone')}</h1>
            <p>{t('Guard watches trackers, risky apps, and intercepted links, so you can see what is happening on this device.')}</p>
            <div className="pg-intro-login">
              <h2>{t('Activate with your authentication key')}</h2>
              <p>{t('Your authentication key was sent to your email with the download link.')}</p>
              {loadGuardAuthKey() && !subscription ? (
                <p className="pg-bad">{t('Your plan has ended. Renew to continue.')}</p>
              ) : null}
              <label className="pg-intro-label" htmlFor="pg-auth-key">
                {t('Authentication key')}
              </label>
              <input
                id="pg-auth-key"
                className="pg-intro-input"
                value={authDraft}
                onChange={(event) => setAuthDraft(event.target.value)}
                onPaste={(event) => {
                  const text = event.clipboardData.getData('text').trim()
                  if (!text) return
                  event.preventDefault()
                  setAuthDraft(text)
                  void submitLogin(text)
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void submitLogin()
                }}
                autoCapitalize="off"
                autoCorrect="off"
                autoComplete="off"
                spellCheck={false}
                inputMode="text"
                enterKeyHint="done"
                placeholder={t('Authentication key')}
              />
              {authError ? <p className="pg-bad">{authError}</p> : null}
              <button type="button" className="pg-btn is-primary" disabled={authBusy} onClick={() => void submitLogin()}>
                {authBusy ? t('Activating…') : t('Activate')}
              </button>
            </div>
          </section>
        </main>
      </div>
    )
  }

  return (
    <div className="pg-app">
      {welcomeToast ? (
        <div className="pg-toast" role="status">
          {t('Welcome to Persona Guard. Your plan is now activated.')}
        </div>
      ) : null}
      <header className="pg-top" aria-hidden="true" />

      <main className="pg-body">
        {tab === 'guard' ? (
          <>
            <section className={`pg-hero${running ? ' is-running' : phase === 'circle' ? ' is-on' : ''}`}>
              <div className={`pg-dock${phase === 'circle' ? ' is-guarded' : ''}${running ? ' is-busy' : ''}`} aria-label="Start and device">
                <div className="pg-dock-row">
                  <button
                    type="button"
                    className={`pg-dock-start${running ? ' is-running' : ''}${phase === 'armed' ? ' is-ready' : ''}${phase === 'circle' ? ' is-circle' : ''}`}
                    onClick={() => onStartButton()}
                    disabled={running}
                  >
                    {t(startButtonLabel())}
                  </button>
                  <div className="pg-dock-side">
                    <div className="pg-device-card" aria-label="Device identity">
                      <span className="pg-vpn-copy">
                        <strong>{identity.name}</strong>
                        <em>{identity.model}</em>
                      </span>
                    </div>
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
                          <span>{t(item.short)}</span>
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
                    <strong>{t('Add-ons')}</strong>
                    <em>
                      {[
                        addonOn.crypto && cryptoUnlocked ? t('EaaS') : '',
                        addonOn.brave && addons.brave ? t('Brave') : '',
                        addonOn.tor ? t('Tor') : '',
                      ]
                        .filter(Boolean)
                        .join(' · ') || t('Turn purchased add-ons on')}
                    </em>
                  </span>
                  <span className="pg-vpn-caret" aria-hidden>
                    ▾
                  </span>
                </button>
              </div>
              <p className="pg-hero-kicker">{t(statusLabel)}</p>
              <h2 className="pg-hero-title">
                {running
                  ? t(statusLabel)
                  : armed
                    ? t('Protection is on')
                    : t('Ready to protect')}
              </h2>
              <p className="pg-lede">
                {t('Live protection for this device')}
              </p>
            </section>
            <div className="pg-status">
              <div className="pg-card">
                <h2>{t('Status')}</h2>
                <div className={`pg-metric ${armed ? 'pg-ok' : ''}`}>{t(statusLabel)}</div>
              </div>
              <div className="pg-card">
                <h2>{t('Checks on')}</h2>
                <div className="pg-metric">{enabledCount}</div>
              </div>
            </div>
            <div className="pg-card pg-addon">
              <div className="pg-addon-head">
                <div className="pg-addon-title">
                  <span className="pg-addon-icon pg-brand-icon" aria-hidden>
                    <IconAlchemy />
                  </span>
                  <h3>{t('Blockchain EaaS')}</h3>
                </div>
                <span className={`pg-pill${cryptoUnlocked ? ' is-on' : ''}`}>
                  {cryptoUnlocked ? t('Active') : t('Paid add-on')}
                </span>
              </div>
              {!cryptoUnlocked || cryptoView === 'hub' ? (
                <>
                  <p>
                    {cryptoUnlocked
                      ? t('Watch list, portfolio, history, threats, and names')
                      : t('Visible until activated')}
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
                          <strong>{t(feature.label)}</strong>
                          <em>{t(feature.detail)}</em>
                        </span>
                        {cryptoUnlocked ? null : (
                          <span className="pg-feature-lock" aria-label={t('Locked')}>
                            <IconDiamond />
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                  {!cryptoUnlocked ? (
                    <button type="button" className="pg-btn is-primary" onClick={() => void openPay('crypto')}>
                      {t('Activate Blockchain EaaS')}
                    </button>
                  ) : null}
                </>
              ) : cryptoView === 'watch' ? (
                <div className="pg-crypto-panel">
                  <button type="button" className="pg-link" onClick={() => setCryptoView('hub')}>
                    {t('Back')}
                  </button>
                  <p>{t('Up to 3 EVM addresses. Read-only.')}</p>
                  <div className="pg-row">
                    <input
                      value={draftAddr}
                      onChange={(e) => setDraftAddr(e.target.value)}
                      placeholder="0x…"
                      spellCheck={false}
                    />
                    <button type="button" className="pg-btn is-primary" onClick={addWatch}>
                      {t('Add')}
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
                            <span>{snap ? `${formatEth(snap.eth)} ETH` : t('Loading portfolio…')}</span>
                          </div>
                          <div className="pg-port-track" aria-hidden>
                            <i style={{ width: `${fill}%` }} />
                          </div>
                          <em>
                            {snap
                              ? `${snap.tokens.length} ${t(snap.tokens.length === 1 ? 'token' : 'tokens')} · ${addr}`
                              : addr}
                          </em>
                        </button>
                        <div className="pg-crypto-grid">
                          <button type="button" className="pg-icon-btn" onClick={() => void runHistory(addr)}>
                            <IconHistory />
                            {t('History')}
                          </button>
                          <button type="button" className="pg-icon-btn" onClick={() => void runThreat(addr)}>
                            <IconShield />
                            {t('Threat scan')}
                          </button>
                        </div>
                      </div>
                    )
                  })}
                  {cryptoBusy ? <p className="pg-muted">{t('Loading')} {cryptoBusy}…</p> : null}
                  {cryptoError ? <p className="pg-bad">{t(cryptoError)}</p> : null}
                  {portfolio && activeAddr ? (
                    <div className="pg-card">
                      <h3>{t('Portfolio')} · {activeAddr.slice(0, 10)}…</h3>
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
                      <h3>{t('Transaction history')}</h3>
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
                    <p className={threat.risk === 'clear' ? 'pg-ok' : 'pg-bad'}>{t(threat.detail)}</p>
                  ) : null}
                </div>
              ) : (
                <div className="pg-crypto-panel">
                  <button type="button" className="pg-link" onClick={() => setCryptoView('hub')}>
                    {t('Back')}
                  </button>
                  <p>{t('Search an address or name')}</p>
                  <div className="pg-row">
                    <input
                      value={nameQuery}
                      onChange={(e) => setNameQuery(e.target.value)}
                      placeholder="vitalik.eth or 0x…"
                      spellCheck={false}
                    />
                    <button type="button" className="pg-btn is-primary" onClick={() => void runName()}>
                      {t('Search')}
                    </button>
                  </div>
                  {cryptoBusy === 'name' ? <p className="pg-muted">{t('Searching…')}</p> : null}
                  {cryptoError ? <p className="pg-bad">{t(cryptoError)}</p> : null}
                  {nameResult ? (
                    <div className="pg-card">
                      <h3>{nameResult.found ? nameResult.name || nameResult.ens : t('No registered name')}</h3>
                      <p>{t(nameResult.detail)}</p>
                      {nameResult.address ? <p><code>{nameResult.address}</code></p> : null}
                      {nameResult.ens ? <p>{t('ENS')} · {nameResult.ens}</p> : null}
                      {nameResult.contractName ? <p>{t('Contract')} · {nameResult.contractName}</p> : null}
                      {nameResult.tokenSymbol ? <p>{t('Token')} · {nameResult.tokenSymbol}</p> : null}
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
              {t('Back')}
            </button>
            <div className="pg-section-head">
              <h2>{t('Billing')}</h2>
              <p>{t('Plan and add-ons')}</p>
            </div>
            <div className="pg-plan">
              <div className="pg-addon-head">
                <div className="pg-addon-title">
                  <span className="pg-addon-icon" aria-hidden>
                    <IconBilling />
                  </span>
                  <h3>{t('Your subscription')}</h3>
                </div>
                <span className={`pg-pill${subscription ? ' is-on' : ''}`}>
                  {subscription ? t('Active') : t('Inactive')}
                </span>
              </div>
              <p className="pg-plan-price">{GUARD_PLAN.label}</p>
              {quotes.subscription?.amountEth ? (
                <p className="pg-muted">
                  {t('Live')} · {formatEth(quotes.subscription.amountEth)} ETH
                  {quotes.subscription.ethUsd ? ` · ETH $${quotes.subscription.ethUsd.toFixed(2)}` : ''}
                </p>
              ) : null}
              {subscription ? (
                <p className="pg-muted">
                  {t('Due')} {new Date(subscription.renewsAt).toLocaleDateString(lang)}
                </p>
              ) : null}
              <button type="button" className="pg-btn is-primary" onClick={() => void openPay('subscription')}>
                {subscription ? t('Renew') : t('Subscribe')}
              </button>
            </div>
            <div className="pg-section-head pg-section-split">
              <h2>{t('Marketplace')}</h2>
              <p>{t('Guard add-ons')}</p>
            </div>
            <div className="pg-market-list">
              <article className="pg-market-item">
                <span className="pg-addon-icon pg-brand-icon" aria-hidden>
                  <IconAlchemy />
                </span>
                <div className="pg-market-copy">
                  <strong>{t('Blockchain EaaS')}</strong>
                  <em>{t('Watch list, portfolio, history, threats, names')}</em>
                  <span>
                    {quotes.crypto?.amountEth ? `${t('Live')} · ${formatEth(quotes.crypto.amountEth)} ETH` : t('Admin ETH amount')}
                  </span>
                </div>
                {cryptoUnlocked ? (
                  <span className="pg-market-owned">{t('Owned')}</span>
                ) : (
                  <button type="button" className="pg-market-buy" onClick={() => void openPay('crypto')}>
                    {t('Activate')}
                  </button>
                )}
              </article>
              <article className="pg-market-item">
                <span className="pg-addon-icon pg-brand-icon" aria-hidden>
                  <IconBrave />
                </span>
                <div className="pg-market-copy">
                  <strong>{t('Brave Encryption')}</strong>
                  <em>{t('Protected browsing')}</em>
                  <span>
                    {BRAVE_ADDON.label}
                    {quotes.brave?.amountEth ? ` · ${formatEth(quotes.brave.amountEth)} ETH` : ''}
                  </span>
                </div>
                {addons.brave ? (
                  <span className="pg-market-owned">{t('Owned')}</span>
                ) : (
                  <button type="button" className="pg-market-buy" onClick={() => void openPay('brave')}>
                    {t('Activate')}
                  </button>
                )}
              </article>
              <article className="pg-market-item">
                <span className="pg-addon-icon pg-brand-icon" aria-hidden>
                  <IconTor />
                </span>
                <div className="pg-market-copy">
                  <strong>{t('Tor')}</strong>
                  <em>{t('Private routing')}</em>
                  <span>{t('Free')}</span>
                </div>
                {addonOn.tor ? (
                  <span className="pg-market-owned">{t('On')}</span>
                ) : (
                  <button type="button" className="pg-market-buy" onClick={() => toggleAddon('tor')}>
                    {t('Turn on')}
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
                <h2>{t('Protection options')}</h2>
                <p>{t('Choose checks before you start')}</p>
              </div>
              <div className="pg-options-actions">
                {languageMenu}
                <button type="button" className="pg-billing-btn" onClick={() => setOptionsView('billing')}>
                  <IconBilling />
                  {t('Billing')}
                </button>
              </div>
            </div>
            {(
              [
                { label: 'Device', ids: ['integrity', 'adsGuard', 'analytics', 'appsShield'] },
                { label: 'Network', ids: ['network'] },
              ] as Array<{ label: string; ids: GuardOptionId[] }>
            ).map((group) => (
              <div className="pg-opt-group" key={group.label}>
                <p className="pg-opt-label">{t(group.label)}</p>
                {group.ids.map((id) => {
                  const opt = GUARD_OPTIONS.find((row) => row.id === id)
                  if (!opt) return null
                  const on = Boolean(options[opt.id])
                  return (
                    <div className="pg-option" key={opt.id}>
                      <div>
                        <strong>{t(opt.label)}</strong>
                        <span>{t(opt.detail)}</span>
                      </div>
                      <button
                        type="button"
                        className={`pg-switch${on ? ' is-on' : ''}`}
                        aria-pressed={on}
                        onClick={() => toggleOption(opt.id, opt.paid)}
                        title={on ? t('On') : t('Off')}
                      />
                    </div>
                  )
                })}
              </div>
            ))}
            {vpnStatus ? <p className="pg-muted">{t(vpnStatus.detail)}</p> : null}
            <div className="pg-opt-group">
              <p className="pg-opt-label">{t('Blockchain EaaS')}</p>
              {GUARD_OPTIONS.filter((opt) => opt.paid).map((opt) => {
                const locked = !cryptoUnlocked
                const on = Boolean(options[opt.id]) && !locked
                return (
                  <div className={`pg-option${locked ? ' is-frozen' : ''}`} key={opt.id}>
                    <div>
                      <strong>{t(opt.label)}</strong>
                      <span>{t(opt.detail)}</span>
                    </div>
                    <button
                      type="button"
                      className={`pg-switch${on ? ' is-on' : ''}${locked ? ' is-frozen' : ''}`}
                      aria-pressed={on}
                      aria-disabled={locked}
                      onClick={() => toggleOption(opt.id, opt.paid)}
                      title={locked ? t('Activate from Marketplace') : on ? t('On') : t('Off')}
                    />
                  </div>
                )
              })}
            </div>
            {!cryptoUnlocked ? (
              <button type="button" className="pg-btn is-primary" onClick={() => setOptionsView('billing')}>
                {t('Open Marketplace')}
              </button>
            ) : null}
          </div>
        ) : null}

        {tab === 'log' ? (
          <>
            <div className="pg-section-head">
              <h2>{t('Live log')}</h2>
              <p>{t('Scan activity')}</p>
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
                  {t(line.text)}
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
              {t(item.label)}
            </button>
          )
        })}
      </nav>

      {sheet === 'features' ? (
        <div className="pg-modal" role="dialog" aria-modal="true" aria-label={t('Add a feature')}>
          <button type="button" className="pg-modal-scrim" aria-label={t('Close features')} onClick={() => setSheet(null)} />
          <div className="pg-modal-card">
            <div className="pg-modal-handle" aria-hidden />
            <div className="pg-modal-head">
              <div>
                <p className="pg-kicker">{t('Features')}</p>
                <h2>{t('Add features')}</h2>
              </div>
              <button type="button" className="pg-modal-close" onClick={() => setSheet(null)}>
                {t('Close')}
              </button>
            </div>
            <p className="pg-muted">{t('Turn a feature on for the Start tab')}</p>
            {addableFeatures.length ? (
              addableFeatures.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className="pg-country"
                  onClick={() => addFeature(opt.id, opt.paid)}
                >
                  <strong>{t(opt.label)}</strong>
                  <span>{opt.paid && !cryptoUnlocked ? t('Paid add-on') : t('Add')}</span>
                </button>
              ))
            ) : (
              <p className="pg-ok">{t('Every Guard feature is already on.')}</p>
            )}
          </div>
        </div>
      ) : null}

      {sheet === 'addons' ? (
        <div className="pg-modal" role="dialog" aria-modal="true" aria-label={t('Add-ons')}>
          <button type="button" className="pg-modal-scrim" aria-label={t('Close add-ons')} onClick={() => setSheet(null)} />
          <div className="pg-modal-card">
            <div className="pg-modal-handle" aria-hidden />
            <div className="pg-modal-head">
              <div>
                <p className="pg-kicker">{t('Add-ons')}</p>
                <h2>{t('Turn add-ons on')}</h2>
              </div>
              <button type="button" className="pg-modal-close" onClick={() => setSheet(null)}>
                {t('Close')}
              </button>
            </div>
            <p className="pg-muted">{t('Turn purchased add-ons on. Guard restarts if already on.')}</p>
            {(
              [
                { id: 'crypto' as const, name: 'Blockchain EaaS', owned: cryptoUnlocked, detail: 'Watch list', Icon: IconAlchemy },
                { id: 'brave' as const, name: BRAVE_ADDON.name, owned: addons.brave, detail: 'Encrypted browsing', Icon: IconBrave },
                { id: 'tor' as const, name: TOR_ADDON.name, owned: true, detail: 'Onion routing', Icon: IconTor },
              ] as const
            ).map((row) => (
              <button
                key={row.id}
                type="button"
                className="pg-addon-row"
                onClick={() => toggleAddon(row.id)}
              >
                <span className="pg-addon-icon pg-brand-icon" aria-hidden>
                  <row.Icon />
                </span>
                <span>
                  <strong>{t(row.name)}</strong>
                  <em>{t(row.detail)}</em>
                </span>
                <span>{row.owned ? (addonOn[row.id] ? t('On') : t('Off')) : t('Activate')}</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {payOpen ? (
        <div className="pg-modal" role="dialog" aria-modal="true" aria-label={t('Pay to unlock')}>
          <button type="button" className="pg-modal-scrim" aria-label={t('Close payment')} onClick={() => setPayOpen(false)} />
          <div className="pg-modal-card">
            <div className="pg-modal-handle" aria-hidden />
            <div className="pg-modal-head">
              <div>
                <p className="pg-kicker">
                  {payKind === 'subscription'
                    ? t('Subscription')
                    : payKind === 'brave'
                      ? t(BRAVE_ADDON.name)
                      : t('Blockchain EaaS')}
                </p>
                <h2>
                  {payKind === 'subscription'
                    ? `${subscription ? t('Renew') : t('Subscribe')} · ${GUARD_PLAN.label}`
                    : payKind === 'brave'
                      ? `${t('Activate')} · ${BRAVE_ADDON.label}`
                      : t('Activate with ETH')}
                </h2>
              </div>
              <button type="button" className="pg-modal-close" onClick={() => setPayOpen(false)}>
                {t('Close')}
              </button>
            </div>
            <p>
              {payKind === 'subscription'
                ? `${t('Send native ETH on Ethereum mainnet.')} ${
                    subscription
                      ? t('Renewal adds 3 months from the current due date. Each month is 28 days.')
                      : t('The plan activates after the payment is confirmed on chain. Each month is 28 days.')
                  }`
                : payKind === 'brave'
                  ? `${t('Send native ETH on Ethereum mainnet.')} ${t(BRAVE_ADDON.name)} (${BRAVE_ADDON.label}) ${t('unlocks after the payment is confirmed on chain.')}`
                  : `${t('Send native ETH on Ethereum mainnet.')} ${t('Blockchain EaaS activates after the payment is confirmed on chain.')}`}
            </p>
            <div className="pg-pay-amount">
              <span>{t('Amount due')}</span>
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
                <dt>{t('Network')}</dt>
                <dd>{offer?.networkLabel || 'Ethereum'} · {t('chain 1 · native ETH')}</dd>
              </div>
              <div>
                <dt>{t('Wallet address')}</dt>
                <dd>
                  <code>{offer?.payTo || t('Admin has not set a payment address yet.')}</code>
                </dd>
              </div>
            </dl>
            {offer?.payTo ? (
              <button
                type="button"
                className="pg-btn"
                onClick={() => void navigator.clipboard.writeText(offer.payTo)}
              >
                {t('Copy address')}
              </button>
            ) : null}
            <label className="pg-pay-label">
              {t('Transaction hash')}
              <input
                value={txHash}
                onChange={(e) => setTxHash(e.target.value)}
                placeholder={t('Optional 0x hash')}
                spellCheck={false}
              />
            </label>
            {invoice ? <p className="pg-muted">{t('Watching Ethereum for this invoice.')}</p> : null}
            {payError ? <p className="pg-bad">{t(payError)}</p> : null}
            <div className="pg-row pg-pay-actions">
              <button type="button" className="pg-btn" onClick={() => setPayOpen(false)}>
                {t('Cancel')}
              </button>
              <button
                type="button"
                className="pg-btn is-primary"
                disabled={payBusy || !offer?.configured}
                onClick={() => void verifyPay()}
              >
                {payBusy ? t('Checking chain…') : t('Check payment')}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
