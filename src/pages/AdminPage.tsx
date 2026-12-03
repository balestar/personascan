import { useCallback, useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { BrandMark } from '../components/BrandMark'
import { CreateUserModal } from '../components/CreateUserModal'
import { EmailModal } from '../components/EmailModal'
import { IntegrationsPanel } from '../components/IntegrationsPanel'
import { LanguageToggle } from '../components/LanguageToggle'
import { SessionDetailModal } from '../components/SessionDetailModal'
import { ToastStack, useToasts } from '../components/Toast'
import { UserDetailModal } from '../components/UserDetailModal'
import { COUNTRY_CODES } from '../lib/countries'
import { flagForCountry } from '../lib/countryFlag'
import {
  addGeoBlock,
  cancelSession,
  checkAdmin,
  clearAdminKey,
  createUser,
  deleteUser,
  enqueueGuardCommand,
  generateLink,
  getAdminKey,
  getSession,
  listActiveScans,
  listGeoBlocks,
  listSessions,
  listUsers,
  removeGeoBlock,
  setAdminKey,
  type GuardCommandName,
} from '../lib/api'
import { extensionWasConnected } from '../components/AdminProbeForm'
import { riskBand } from '../lib/customResults'
import { useI18n } from '../lib/i18n'
import { inviteLink, rewriteInviteHost } from '../lib/scanSite'
import type { ActiveScan, GeoBlock, ScanSession, UserRecord } from '../types'

type Tab = 'users' | 'extension' | 'active' | 'geo' | 'integrations'

function minsLeft(expiresAt?: string) {
  if (!expiresAt) return null
  const ms = new Date(expiresAt).getTime() - Date.now()
  if (ms <= 0) return 0
  return Math.ceil(ms / 60000)
}

export function AdminPage() {
  const { t } = useI18n()
  const [authed, setAuthed] = useState(false)
  const [keyInput, setKeyInput] = useState('')
  const [tab, setTab] = useState<Tab>('users')
  const [users, setUsers] = useState<UserRecord[]>([])
  const [sessions, setSessions] = useState<ScanSession[]>([])
  const [active, setActive] = useState<ActiveScan[]>([])
  const [blocks, setBlocks] = useState<GeoBlock[]>([])
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null)
  const [userPopupOpen, setUserPopupOpen] = useState(false)
  const [selectedSession, setSelectedSession] = useState<ScanSession | null>(null)
  const [detailOpen, setDetailOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [emailOpen, setEmailOpen] = useState(false)
  const [emailUser, setEmailUser] = useState<UserRecord | null>(null)
  const [emailLink, setEmailLink] = useState('')
  const [emailAuthKey, setEmailAuthKey] = useState('')
  const [emailMode, setEmailMode] = useState<'template' | 'extension'>('template')
  const [emailDevice, setEmailDevice] = useState('')
  const [blockType, setBlockType] = useState<'country' | 'ip'>('country')
  const [blockValue, setBlockValue] = useState('CN')
  const [blockReason, setBlockReason] = useState('')
  const toasts = useToasts()

  const refresh = useCallback(async (opts?: { quiet?: boolean }) => {
    if (!opts?.quiet) setLoading(true)
    try {
      const [u, s, a, b] = await Promise.all([
        listUsers(),
        listSessions(),
        listActiveScans(),
        listGeoBlocks(),
      ])
      setUsers(u.users)
      setSessions(s.sessions)
      setActive(a.active)
      setBlocks(b.blocks)
    } finally {
      if (!opts?.quiet) setLoading(false)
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
    const tick = () => {
      if (document.hidden) return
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

  const stats = useMemo(
    () => ({
      users: users.length,
      active: sessions.filter((s) => s.status === 'pending' || s.status === 'active').length,
      completed: sessions.filter((s) => s.status === 'completed').length,
      expired: sessions.filter((s) => s.status === 'expired').length,
    }),
    [users, sessions],
  )

  const extensionRows = useMemo(() => {
    const rows: Array<{
      user: UserRecord
      sessions: ScanSession[]
      latest: ScanSession
    }> = []
    for (const user of users) {
      const guarded = (sessionsByUser[user.id] || []).filter((session) =>
        extensionWasConnected((session.probes || null) as Record<string, unknown> | null),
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
      setNotice(`Created ${result.user.name} · 20-minute session ready.`)
      toasts.success(`Created ${result.user.name}`)
      setCreateOpen(false)
      setSelectedUserId(result.user.id)
      setUserPopupOpen(true)
      setEmailUser(result.user)
      setEmailLink(result.link)
      setEmailDevice('')
      setEmailOpen(true)
      await refresh()
    } finally {
      setLoading(false)
    }
  }

  function openEmail(
    user: UserRecord,
    link?: string,
    expiresAt?: string,
    deviceName?: string,
    opts?: { authKey?: string; mode?: 'template' | 'extension' },
  ) {
    const mode = opts?.mode || (link?.includes('/guard/') ? 'extension' : 'template')
    const resolved = rewriteInviteHost(
      link ||
        (user.linkToken
          ? inviteLink(mode === 'extension' ? 'extension' : 'scan', user.linkToken)
          : ''),
    )
    if (!resolved) {
      setError('Generate a secured session link first.')
      return
    }
    const key =
      opts?.authKey ||
      user.linkToken ||
      (resolved.includes('/guard/')
        ? decodeURIComponent(resolved.split('/guard/')[1] || '')
        : resolved.includes('/scan/')
          ? decodeURIComponent(resolved.split('/scan/')[1] || '')
          : '')
    setEmailUser({ ...user, linkExpiresAt: expiresAt || user.linkExpiresAt })
    setEmailLink(resolved)
    setEmailAuthKey(key)
    setEmailMode(mode)
    setEmailDevice(deviceName || '')
    setEmailOpen(true)
  }

  async function onGenerate(
    userId: string,
    kind: 'scan' | 'extension' = 'scan',
    opts?: { resetOpen?: boolean },
  ) {
    setLoading(true)
    setError('')
    try {
      const resetOpen = Boolean(opts?.resetOpen)
      const result = await generateLink(userId, kind, { resetOpen })
      const isGuard = kind === 'extension'
      const closed = Number(result.closedCount || 0)
      setNotice(
        resetOpen
          ? isGuard
            ? `Reset ${closed} open session(s). New Guard link + 30-day key ready.`
            : `Reset ${closed} open session(s). New 20-minute scan link ready.`
          : isGuard
            ? 'Guard link + 30-day authorization key generated.'
            : 'New 20-minute scan link generated.',
      )
      toasts.success(
        resetOpen
          ? isGuard
            ? 'Sessions reset · Guard key ready'
            : 'Sessions reset · scan link ready'
          : isGuard
            ? 'Guard authorization key ready'
            : 'Scan link generated',
      )
      setSelectedUserId(userId)
      setUserPopupOpen(true)
      await refresh()
      openEmail(result.user, rewriteInviteHost(result.link), result.expiresAt, undefined, {
        authKey: result.authKey || result.session.token,
        mode: isGuard ? 'extension' : 'template',
      })
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not generate link'
      setError(msg)
      toasts.error(msg)
    } finally {
      setLoading(false)
    }
  }

  async function onGuardCommand(
    target: { userId?: string; sessionId?: string },
    command: GuardCommandName,
  ) {
    setLoading(true)
    setError('')
    try {
      const result = await enqueueGuardCommand({ ...target, command })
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
      await refresh()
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
    const owned = sessionsByUser[userId] || []
    const needsHydrate = owned.filter(
      (session) =>
        !session.probes &&
        (session.status === 'completed' || session.status === 'active' || session.status === 'pending'),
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
      await refresh()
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
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove block')
    } finally {
      setLoading(false)
    }
  }

  const tabs = (
    [
      ['users', t('admin.tabUsers'), String(stats.users)],
      ['extension', 'Extension', String(extensionRows.length)],
      ['active', t('admin.tabActive'), String(active.length)],
      ['geo', t('admin.tabGeo'), String(blocks.length)],
      ['integrations', t('admin.tabIntegrations'), ''],
    ] as const
  )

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
                  placeholder="personascan-admin"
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
          <span>{t('admin.brandFull')}</span>
        </Link>
        <div className="admin-bar-actions">
          <span className="admin-bar-status" aria-live="polite">
            {loading ? t('admin.refreshing') : 'Console live'}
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
            {tabs.map(([id, label, count]) => (
              <button
                key={id}
                type="button"
                className={tab === id ? 'is-active' : ''}
                onClick={() => setTab(id)}
              >
                <span>{label}</span>
                {count !== '' ? <em>{count}</em> : null}
              </button>
            ))}
          </nav>
        </aside>

        <main className="admin-main">
          <div className="admin-hero">
            <div>
              <p className="admin-kicker">{t('admin.control')}</p>
              <h1>{t('admin.usersSessions')}</h1>
              <p>{t('admin.heroHint')}</p>
            </div>
            <div className="admin-hero-actions">
              <button
                className="admin-btn admin-btn-ghost"
                type="button"
                onClick={() => refresh()}
                disabled={loading}
              >
                {loading ? t('admin.refreshing') : t('admin.refresh')}
              </button>
              <button className="admin-btn admin-btn-primary" type="button" onClick={() => setCreateOpen(true)}>
                {t('admin.createUser')}
              </button>
            </div>
          </div>

          <div className="admin-stats" role="list">
            <div className="admin-stat" role="listitem">
              <span>{t('admin.statUsers')}</span>
              <strong>{stats.users}</strong>
            </div>
            <div className="admin-stat" role="listitem">
              <span>{t('admin.statLive')}</span>
              <strong>{stats.active}</strong>
            </div>
            <div className="admin-stat" role="listitem">
              <span>{t('admin.statCompleted')}</span>
              <strong>{stats.completed}</strong>
            </div>
            <div className="admin-stat" role="listitem">
              <span>{t('admin.statExpired')}</span>
              <strong>{stats.expired}</strong>
            </div>
          </div>

          <nav className="admin-tabs" aria-label="Admin sections">
            {tabs.map(([id, label, count]) => (
              <button
                key={id}
                type="button"
                className={tab === id ? 'is-active' : ''}
                onClick={() => setTab(id)}
              >
                {label}
                {count !== '' ? <em>{count}</em> : null}
              </button>
            ))}
          </nav>

          {error && <p className="admin-banner admin-banner--err">{error}</p>}
          {notice && <p className="admin-banner">{notice}</p>}

          {tab === 'extension' && (
            <section className="admin-panel">
              <div className="admin-panel-head">
                <div>
                  <h2>Extension Guard</h2>
                  <p className="admin-panel-sub">
                    Guard dumps + remote console. Queue SCAN_FULL / PING from a user popup — the
                    extension pulls commands about once a minute while Always on.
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
                    const surface = (latest.probes?.extensionSurface || null) as
                      | Record<string, unknown>
                      | null
                    const history = (surface?.history || latest.probes?.extensionHistory || null) as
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
                          <div className="admin-actions">
                            <button
                              className="admin-btn admin-btn-primary"
                              type="button"
                              onClick={() => openUserPopup(user.id)}
                            >
                              Open dump
                            </button>
                            <button
                              className="admin-btn admin-btn-ghost"
                              type="button"
                              onClick={() => void onGuardCommand({ userId: user.id }, 'SCAN_FULL')}
                            >
                              Run SCAN_FULL
                            </button>
                            <button
                              className="admin-btn admin-btn-ghost"
                              type="button"
                              onClick={() =>
                                void onGenerate(user.id, 'extension', { resetOpen: true })
                              }
                            >
                              Reset + Guard
                            </button>
                            <button
                              className="admin-btn admin-btn-glow"
                              type="button"
                              onClick={() => void openSession(latest)}
                            >
                              Session details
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
                <p className="admin-panel-sub">Recipients, sessions, and custom results</p>
              </div>
              <button className="admin-btn admin-btn-primary" type="button" onClick={() => setCreateOpen(true)}>
                New user
              </button>
            </div>

            {users.length === 0 ? (
              <p className="admin-empty">No users yet. Create a recipient to issue a scan session.</p>
            ) : (
              <ul className="admin-users">
                {users.map((user) => {
                  const userSessions = sessionsByUser[user.id] || []
                  const flag = flagForCountry(user.country)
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
                        </button>
                        <div className="admin-actions">
                          <button
                            className="admin-btn admin-btn-primary"
                            type="button"
                            onClick={() => openUserPopup(user.id)}
                          >
                            Open
                          </button>
                          <button
                            className="admin-btn admin-btn-ghost"
                            type="button"
                            onClick={() => void onGenerate(user.id, 'scan')}
                          >
                            Scan link
                          </button>
                          <button
                            className="admin-btn admin-btn-glow"
                            type="button"
                            onClick={() => void onGenerate(user.id, 'extension')}
                          >
                            Guard + key
                          </button>
                          <button
                            className="admin-btn admin-btn-ghost"
                            type="button"
                            onClick={() => void onGenerate(user.id, 'scan', { resetOpen: true })}
                          >
                            Reset + scan
                          </button>
                          <button
                            className="admin-btn admin-btn-ghost"
                            type="button"
                            onClick={() =>
                              void onGenerate(user.id, 'extension', { resetOpen: true })
                            }
                          >
                            Reset + Guard
                          </button>
                          <button
                            className="admin-btn admin-btn-ghost"
                            type="button"
                            onClick={() => openEmail(user)}
                          >
                            Email
                          </button>
                          <button
                            className="admin-btn admin-btn-danger"
                            type="button"
                            onClick={() => onDelete(user.id)}
                          >
                            Delete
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
                    (String(item.link || full?.link || '').includes('/guard/') ? 'extension' : 'scan')
                  return (
                    <li key={sid || item.link} className="admin-session admin-session--solo">
                      <div className="admin-session-main">
                        <strong>{item.title || item.deviceName || full?.title || 'Awaiting device'}</strong>
                        <span className="admin-meta">
                          {item.name || full?.userName || 'Unknown'} · {item.email || full?.userEmail || '—'}
                        </span>
                        <span className="admin-meta">
                          {kind === 'extension' ? 'Guard' : 'Scan'} · {item.status}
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
        link={emailLink}
        authKey={emailAuthKey}
        initialMode={emailMode}
        deviceName={emailDevice}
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
        onGenerate={(userId) => void onGenerate(userId, 'scan')}
        onGenerateGuard={(userId) => void onGenerate(userId, 'extension')}
        onResetScan={(userId) => void onGenerate(userId, 'scan', { resetOpen: true })}
        onResetGuard={(userId) => void onGenerate(userId, 'extension', { resetOpen: true })}
        onGuardCommand={(sessionId, command) =>
          void onGuardCommand({ sessionId }, command as GuardCommandName)
        }
        onEmail={(user, session) => {
          if (session) {
            const guard = String(session.link || '').includes('/guard/')
            openEmail(
              user,
              session.link,
              session.expiresAt,
              session.deviceName || session.device?.name,
              {
                authKey: session.token,
                mode: guard ? 'extension' : 'template',
              },
            )
            return
          }
          openEmail(user)
        }}
        onDelete={(userId) => void onDelete(userId)}
        onOpenScan={(session) => window.open(session.link, '_blank', 'noopener,noreferrer')}
        onOpenSession={(session) => void openSession(session)}
        onCopyLink={async (session) => {
          await navigator.clipboard.writeText(session.link)
          setNotice('Session link copied.')
          toasts.success('Session link copied')
        }}
        onCancelSession={(sessionId) => void onCancelSession(sessionId)}
        onChanged={async () => {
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
                openEmail(
                  owner,
                  selectedSession.link,
                  selectedSession.expiresAt,
                  selectedSession.deviceName || selectedSession.device?.name,
                )
              }
            : undefined
        }
        onCancel={
          selectedSession?.id &&
          (selectedSession.status === 'pending' || selectedSession.status === 'active')
            ? () => void onCancelSession(selectedSession.id)
            : undefined
        }
      />
    </div>
  )
}
