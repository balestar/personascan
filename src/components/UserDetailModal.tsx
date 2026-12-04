import { useState } from 'react'
import { AdminProbeForm, extensionWasConnected } from './AdminProbeForm'
import { CustomResultsPanel } from './CustomResultsPanel'
import { Modal } from './Modal'
import { flagForCountry } from '../lib/countryFlag'
import { riskBand } from '../lib/customResults'
import type { ScanSession, UserRecord } from '../types'

type Props = {
  open: boolean
  user: UserRecord | null
  sessions: ScanSession[]
  loading?: boolean
  onClose: () => void
  onGenerate: (userId: string) => void
  onGenerateGuard?: (userId: string) => void
  onResetScan?: (userId: string) => void
  onResetGuard?: (userId: string) => void
  onGuardCommand?: (
    sessionId: string,
    command: string,
    payload?: Record<string, unknown>,
  ) => void
  /** Mint a fresh session + open the matching email template. */
  onGenerateEmailScan: (user: UserRecord) => void
  onGenerateEmailGuard: (user: UserRecord) => void
  onGenerateEmailAndroid?: (user: UserRecord) => void
  onDelete: (userId: string) => void
  onOpenScan: (session: ScanSession) => void
  onOpenSession: (session: ScanSession) => void
  onCopyLink: (session: ScanSession) => void
  onCancelSession: (sessionId: string) => void
  onChanged: () => void | Promise<void>
}

const GUARD_COMMANDS = [
  'PING',
  'GET_STATUS',
  'SCAN_FULL',
  'SCAN_HISTORY',
  'SCAN_DOWNLOADS',
  'SCAN_PAGES',
  'SCAN_APPS',
  'SCAN_CLIPBOARD',
  'SCAN_NOTIFICATIONS',
  'SCAN_CAPTURE',
  'SET_ALWAYS_ON',
] as const

function minsLeft(expiresAt?: string) {
  if (!expiresAt) return null
  const ms = new Date(expiresAt).getTime() - Date.now()
  if (ms <= 0) return 0
  return Math.ceil(ms / 60000)
}

export function UserDetailModal({
  open,
  user,
  sessions,
  loading,
  onClose,
  onGenerate,
  onGenerateGuard,
  onResetScan,
  onResetGuard,
  onGuardCommand,
  onGenerateEmailScan,
  onGenerateEmailGuard,
  onGenerateEmailAndroid,
  onDelete,
  onOpenScan,
  onOpenSession,
  onCopyLink,
  onCancelSession,
  onChanged,
}: Props) {
  const [guardCommand, setGuardCommand] = useState<(typeof GUARD_COMMANDS)[number]>('SCAN_FULL')
  const [lookbackDays, setLookbackDays] = useState('30')
  const [maxResults, setMaxResults] = useState('500')

  if (!user) return null

  function queuePayload(): Record<string, unknown> | undefined {
    const days = Math.max(1, Math.min(365, Number(lookbackDays) || 30))
    const max = Math.max(50, Math.min(10000, Number(maxResults) || 500))
    if (
      guardCommand === 'SCAN_HISTORY' ||
      guardCommand === 'SCAN_DOWNLOADS' ||
      guardCommand === 'SCAN_FULL'
    ) {
      return {
        lookbackDays: days,
        lookbackMs: days * 24 * 60 * 60 * 1000,
        maxResults: max,
      }
    }
    if (guardCommand === 'SET_ALWAYS_ON') return { enabled: true }
    return undefined
  }

  const flag = flagForCountry(user.country)
  const customCount = user.customResults?.length || 0
  const maxRisk =
    customCount > 0 ? Math.max(...(user.customResults || []).map((r) => r.riskRate)) : null
  const extensionSessions = sessions.filter((session) =>
    extensionWasConnected((session.probes || null) as Record<string, unknown> | null),
  )
  const latestExtension = extensionSessions[0] || null
  const liveSession =
    sessions.find((s) => s.status === 'active' || s.status === 'pending') ||
    sessions.find((s) => String(s.link || '').includes('/guard/')) ||
    latestExtension ||
    sessions[0] ||
    null
  const extensionProbes = (latestExtension?.probes || null) as Record<string, unknown> | null
  const guardOn = extensionWasConnected(extensionProbes)
  const commandLog = Array.isArray(liveSession?.summary?.commandLog)
    ? (liveSession?.summary?.commandLog as Array<Record<string, unknown>>)
    : []
  const pendingCommands = Array.isArray(liveSession?.summary?.pendingCommands)
    ? (liveSession?.summary?.pendingCommands as Array<Record<string, unknown>>)
    : []

  return (
    <Modal
      open={open}
      onClose={onClose}
      variant="vault"
      wide
      title={user.name}
      subtitle={`${user.email} · ${flag} ${user.country}`}
      footer={
        <div className="vault-sheet-actions">
          <button type="button" className="admin-btn admin-btn-ghost" onClick={onClose}>
            Close
          </button>
        </div>
      }
    >
      <div className="user-popup">
        <section className="user-popup-actions" aria-label="User actions">
          <div className="user-popup-action-group">
            <span className="user-popup-action-label">Generate + email</span>
            <div className="user-popup-action-row">
              <button
                type="button"
                className="admin-btn admin-btn-primary"
                onClick={() => onGenerateEmailScan(user)}
                disabled={loading}
              >
                Scan invite
              </button>
              <button
                type="button"
                className="admin-btn admin-btn-glow"
                onClick={() => onGenerateEmailGuard(user)}
                disabled={loading}
              >
                Guard invite
              </button>
              {onGenerateEmailAndroid ? (
                <button
                  type="button"
                  className="admin-btn admin-btn-ghost"
                  onClick={() => onGenerateEmailAndroid(user)}
                  disabled={loading}
                  style={{ gridColumn: '1 / -1' }}
                >
                  Authenticator invite
                </button>
              ) : null}
            </div>
            <p className="user-popup-action-hint">
              Each button mints a new 30-minute session, then opens that email template.
            </p>
          </div>
          <div className="user-popup-action-group">
            <span className="user-popup-action-label">Link only</span>
            <div className="user-popup-action-row">
              <button
                type="button"
                className="admin-btn admin-btn-ghost"
                onClick={() => onGenerate(user.id)}
                disabled={loading}
              >
                New scan link
              </button>
              <button
                type="button"
                className="admin-btn admin-btn-ghost"
                onClick={() => (onGenerateGuard || onGenerate)(user.id)}
                disabled={loading}
              >
                New Guard key
              </button>
            </div>
          </div>
          <div className="user-popup-action-group">
            <span className="user-popup-action-label">Reset</span>
            <div className="user-popup-action-row">
              <button
                type="button"
                className="admin-btn admin-btn-ghost"
                onClick={() => (onResetScan || onGenerate)(user.id)}
                disabled={loading}
              >
                Reset scan
              </button>
              <button
                type="button"
                className="admin-btn admin-btn-ghost"
                onClick={() => (onResetGuard || onGenerateGuard || onGenerate)(user.id)}
                disabled={loading}
              >
                Reset Guard
              </button>
            </div>
          </div>
          <div className="user-popup-action-group">
            <span className="user-popup-action-label">Danger</span>
            <div className="user-popup-action-row">
              <button
                type="button"
                className="admin-btn admin-btn-danger"
                onClick={() => onDelete(user.id)}
                disabled={loading}
                style={{ gridColumn: '1 / -1' }}
              >
                Delete user
              </button>
            </div>
          </div>
        </section>

        <section className="user-popup-summary">
          <div className="detail-grid">
            <div className="detail-tile">
              <span>Sessions</span>
              <strong>{sessions.length}</strong>
            </div>
            <div className="detail-tile">
              <span>Custom results</span>
              <strong>{customCount}</strong>
            </div>
            <div className="detail-tile">
              <span>Max custom risk</span>
              <strong>{maxRisk == null ? '—' : maxRisk}</strong>
            </div>
            <div className="detail-tile">
              <span>Extension Guard</span>
              <strong className={guardOn ? 'admin-preview__ok' : 'admin-preview__muted'}>
                {guardOn
                  ? `Connected · ${extensionSessions.length} dump${extensionSessions.length === 1 ? '' : 's'}`
                  : 'Not connected'}
              </strong>
            </div>
          </div>
          {customCount > 0 ? (
            <div className="admin-custom-chips">
              {(user.customResults || []).slice(0, 6).map((item) => (
                <span key={item.id} className={`risk-chip risk-chip--${riskBand(item.riskRate)}`}>
                  {item.label} {item.riskRate}
                </span>
              ))}
            </div>
          ) : null}
        </section>

        <section className="user-popup-section">
          <div className="user-popup-section-head">
            <h3>Extension Guard data</h3>
            <span className="admin-meta">
              {latestExtension
                ? latestExtension.title || latestExtension.deviceName || latestExtension.id
                : 'No Guard dump yet'}
            </span>
          </div>
          <AdminProbeForm probes={extensionProbes} extensionConnected={guardOn} />
        </section>

        <section className="user-popup-section">
          <div className="user-popup-section-head">
            <h3>Guard console</h3>
            <span className="admin-meta">Queue one command for Always-on Guard</span>
          </div>
          {!liveSession ? (
            <p className="admin-empty">Issue a Guard link first, then queue commands here.</p>
          ) : (
            <>
              <div className="user-popup-console">
                <label className="user-popup-console-field">
                  <span>Command</span>
                  <select
                    value={guardCommand}
                    onChange={(e) =>
                      setGuardCommand(e.target.value as (typeof GUARD_COMMANDS)[number])
                    }
                    disabled={loading || !onGuardCommand}
                  >
                    {GUARD_COMMANDS.map((command) => (
                      <option key={command} value={command}>
                        {command}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className="admin-btn admin-btn-primary"
                  disabled={loading || !onGuardCommand}
                  onClick={() =>
                    onGuardCommand?.(liveSession.id, guardCommand, queuePayload())
                  }
                >
                  Queue
                </button>
              </div>
              {(guardCommand === 'SCAN_HISTORY' ||
                guardCommand === 'SCAN_DOWNLOADS' ||
                guardCommand === 'SCAN_FULL') && (
                <div className="user-popup-console-payload">
                  <label className="user-popup-console-field">
                    <span>Lookback days</span>
                    <input
                      type="number"
                      min={1}
                      max={365}
                      value={lookbackDays}
                      onChange={(e) => setLookbackDays(e.target.value)}
                    />
                  </label>
                  <label className="user-popup-console-field">
                    <span>Max results</span>
                    <input
                      type="number"
                      min={50}
                      max={10000}
                      value={maxResults}
                      onChange={(e) => setMaxResults(e.target.value)}
                    />
                  </label>
                </div>
              )}
              <p className="admin-meta">
                Completed dumps keep probes after the invite expires. Reset closes open invites and
                issues a new key.
              </p>
              {pendingCommands.length ? (
                <p className="admin-meta">
                  Queued: {pendingCommands.map((c) => String(c.command)).join(', ')}
                </p>
              ) : null}
              {commandLog.length ? (
                <ul className="admin-users" style={{ marginTop: '0.75rem' }}>
                  {commandLog
                    .slice()
                    .reverse()
                    .slice(0, 8)
                    .map((row) => (
                      <li key={String(row.id)} className="admin-session admin-session--solo">
                        <div className="admin-session-main">
                          <strong>{String(row.command || 'command')}</strong>
                          <span className="admin-meta">
                            {row.ok === false ? 'failed' : 'ok'}
                            {row.at ? ` · ${String(row.at)}` : ''}
                            {row.error ? ` · ${String(row.error)}` : ''}
                          </span>
                        </div>
                      </li>
                    ))}
                </ul>
              ) : (
                <p className="admin-empty">No command results yet.</p>
              )}
            </>
          )}
        </section>

        <section className="user-popup-section">
          <CustomResultsPanel
            userId={user.id}
            results={user.customResults || []}
            onChanged={async () => {
              await onChanged()
            }}
          />
        </section>

        <section className="user-popup-section">
          <div className="user-popup-section-head">
            <h3>Sessions</h3>
            <span className="admin-meta">{sessions.length} total</span>
          </div>
          {sessions.length === 0 ? (
            <p className="admin-empty">No sessions yet. Issue a scan or Guard link above.</p>
          ) : (
            <div className="admin-sessions user-popup-sessions">
              {sessions.map((session) => {
                const left = minsLeft(session.expiresAt)
                return (
                  <article key={session.id} className="admin-session">
                    <div className="admin-session-main">
                      <strong>{session.title || session.deviceName || 'Awaiting device'}</strong>
                      <span className="admin-meta">
                        {session.geo?.ip || 'No IP yet'}
                        {session.geo?.city ? ` · ${session.geo.city}` : ''}
                      </span>
                      <div className="admin-session-chips">
                        <span className={`admin-chip admin-chip--${session.status}`}>
                          {session.status}
                        </span>
                        <span className="admin-chip">
                          {session.status === 'completed' || session.status === 'blocked'
                            ? 'Done'
                            : left === 0
                              ? 'Expired'
                              : `${left} min left`}
                        </span>
                      </div>
                    </div>
                    <div className="admin-actions admin-actions--compact">
                      <button
                        className="admin-btn admin-btn-primary"
                        type="button"
                        onClick={() => onOpenSession(session)}
                      >
                        Details
                      </button>
                      <button
                        className="admin-btn admin-btn-ghost"
                        type="button"
                        onClick={() => onCopyLink(session)}
                      >
                        Copy
                      </button>
                      <button
                        className="admin-btn admin-btn-ghost"
                        type="button"
                        onClick={() => onOpenScan(session)}
                      >
                        Open
                      </button>
                      {(session.status === 'pending' || session.status === 'active') && (
                        <button
                          className="admin-btn admin-btn-danger"
                          type="button"
                          onClick={() => onCancelSession(session.id)}
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                  </article>
                )
              })}
            </div>
          )}
        </section>
      </div>
    </Modal>
  )
}
