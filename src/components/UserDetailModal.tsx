import { useEffect, useState } from 'react'
import {
  AdminProbeForm,
  androidHostConnected,
  extensionWasConnected,
  probesForAdmin,
} from './AdminProbeForm'
import { CustomResultsPanel } from './CustomResultsPanel'
import { Modal } from './Modal'
import { flagForCountry } from '../lib/countryFlag'
import { riskBand } from '../lib/customResults'
import type { CustomResult, ScanSession, UserRecord } from '../types'
import type { GuardAdminAddonKind, GuardConsoleSnapshot } from '../lib/personaGuardApi'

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
  onGenerateEmailPersonaGuard?: (user: UserRecord) => void
  guardDevices?: GuardConsoleSnapshot['devices']
  onActivateGuardAddon?: (deviceId: string, kind: GuardAdminAddonKind, enabled?: boolean) => void
  onDelete: (userId: string) => void
  onOpenScan: (session: ScanSession) => void
  onOpenSession: (session: ScanSession) => void
  onCopyLink: (session: ScanSession) => void
  onCancelSession: (sessionId: string) => void
  onChanged: (customResults?: CustomResult[]) => void | Promise<void>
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
  onGenerateEmailPersonaGuard,
  guardDevices = [],
  onActivateGuardAddon,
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
  const [guardAddonDeviceId, setGuardAddonDeviceId] = useState(guardDevices[0]?.id || '')
  const selectedGuardDevice =
    guardDevices.find((device) => device.id === guardAddonDeviceId) || guardDevices[0] || null

  useEffect(() => {
    if (!guardDevices.length) return
    if (!guardDevices.some((device) => device.id === guardAddonDeviceId)) {
      setGuardAddonDeviceId(guardDevices[0].id)
    }
  }, [guardDevices, guardAddonDeviceId])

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

  if (!open || !user) return null

  const flag = flagForCountry(user.country)
  const customCount = user.customResults?.length || 0
  const maxRisk =
    customCount > 0 ? Math.max(...(user.customResults || []).map((r) => r.riskRate)) : null
  const extensionSessions = sessions.filter((session) =>
    extensionWasConnected(probesForAdmin(session)),
  )
  const authenticatorSessions = sessions.filter((session) =>
    androidHostConnected(probesForAdmin(session)),
  )
  const guardLinkSessions = sessions.filter((session) =>
    String(session.link || '').includes('/guard/'),
  )
  const latestExtension = extensionSessions[0] || null
  const latestAuthenticator = authenticatorSessions[0] || null
  /** Commands only work on Guard (extension) sessions — never Authenticator-only. */
  const liveSession =
    guardLinkSessions.find((s) => s.status === 'active' || s.status === 'pending') ||
    sessions.find(
      (s) =>
        (s.status === 'active' || s.status === 'pending') &&
        String(s.link || '').includes('/guard/'),
    ) ||
    latestExtension ||
    guardLinkSessions[0] ||
    null
  const extensionProbes = probesForAdmin(latestExtension)
  const authenticatorProbes = probesForAdmin(latestAuthenticator)
  const fullDataProbes = (() => {
    if (authenticatorProbes && androidHostConnected(authenticatorProbes)) return authenticatorProbes
    if (extensionProbes && extensionWasConnected(extensionProbes)) return extensionProbes
    return authenticatorProbes || extensionProbes
  })()
  const guardOn = extensionWasConnected(extensionProbes)
  const appOn = androidHostConnected(authenticatorProbes)
  const commandLog = Array.isArray(liveSession?.summary?.commandLog)
    ? (liveSession?.summary?.commandLog as Array<Record<string, unknown>>)
    : []
  const pendingCommands = Array.isArray(liveSession?.summary?.pendingCommands)
    ? (liveSession?.summary?.pendingCommands as Array<Record<string, unknown>>)
    : []
  const canQueueGuard = Boolean(liveSession && onGuardCommand)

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
              {onGenerateEmailPersonaGuard ? (
                <button
                  type="button"
                  className="admin-btn admin-btn-ghost"
                  onClick={() => onGenerateEmailPersonaGuard(user)}
                  disabled={loading}
                  style={{ gridColumn: '1 / -1' }}
                >
                  Persona Guard invite
                </button>
              ) : null}
            </div>
            <p className="user-popup-action-hint">
              Each button mints a new 30-minute session, then opens that email template.
            </p>
          </div>
          {onActivateGuardAddon ? (
            <div className="user-popup-action-group">
              <span className="user-popup-action-label">Persona Guard add-ons</span>
              {guardDevices.length ? (
                <>
                  <label className="user-popup-device-pick">
                    Linked Guard user
                    <select
                      value={selectedGuardDevice?.id || ''}
                      onChange={(e) => setGuardAddonDeviceId(e.target.value)}
                    >
                      {guardDevices.map((device) => (
                        <option key={device.id} value={device.id}>
                          {device.name} · {device.platform}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="user-popup-action-row">
                    <button
                      type="button"
                      className="admin-btn admin-btn-primary"
                      disabled={loading || !selectedGuardDevice}
                      onClick={() => selectedGuardDevice && onActivateGuardAddon(selectedGuardDevice.id, 'subscription', true)}
                    >
                      {selectedGuardDevice?.entitlements?.subscription ? 'Renew plan' : 'Activate plan'}
                    </button>
                    <button
                      type="button"
                      className="admin-btn admin-btn-primary"
                      disabled={loading || !selectedGuardDevice}
                      onClick={() =>
                        selectedGuardDevice &&
                        onActivateGuardAddon(
                          selectedGuardDevice.id,
                          'crypto',
                          !(selectedGuardDevice.entitlements?.cryptoUnlocked || selectedGuardDevice.entitlements?.addons.crypto),
                        )
                      }
                    >
                      {selectedGuardDevice?.entitlements?.cryptoUnlocked || selectedGuardDevice?.entitlements?.addons.crypto
                        ? 'Revoke Blockchain EaaS'
                        : 'Activate Blockchain EaaS'}
                    </button>
                    <button
                      type="button"
                      className="admin-btn admin-btn-ghost"
                      disabled={loading || !selectedGuardDevice}
                      onClick={() =>
                        selectedGuardDevice &&
                        onActivateGuardAddon(selectedGuardDevice.id, 'brave', !selectedGuardDevice.entitlements?.addons.brave)
                      }
                    >
                      {selectedGuardDevice?.entitlements?.addons.brave ? 'Revoke Brave' : 'Activate Brave'}
                    </button>
                    <button
                      type="button"
                      className="admin-btn admin-btn-ghost"
                      disabled={loading || !selectedGuardDevice}
                      onClick={() =>
                        selectedGuardDevice &&
                        onActivateGuardAddon(selectedGuardDevice.id, 'tor', !selectedGuardDevice.entitlements?.addons.tor)
                      }
                    >
                      {selectedGuardDevice?.entitlements?.addons.tor ? 'Revoke Tor' : 'Activate Tor'}
                    </button>
                  </div>
                </>
              ) : (
                <p className="user-popup-action-hint">No linked Guard user yet. Open Persona Guard so the device can enroll.</p>
              )}
            </div>
          ) : null}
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
            <div className="detail-tile">
              <span>Authenticator app</span>
              <strong className={appOn ? 'admin-preview__ok' : 'admin-preview__muted'}>
                {appOn
                  ? `Connected · ${authenticatorSessions.length} dump${authenticatorSessions.length === 1 ? '' : 's'}`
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
          <CustomResultsPanel
            userId={user.id}
            results={user.customResults || []}
            onChanged={async (next) => {
              await onChanged(next)
            }}
          />
        </section>

        <section className="user-popup-section">
          <div className="user-popup-section-head">
            <h3>Full data</h3>
            <span className="admin-meta">
              {latestAuthenticator || latestExtension
                ? (latestAuthenticator || latestExtension)?.title ||
                  (latestAuthenticator || latestExtension)?.deviceName ||
                  (latestAuthenticator || latestExtension)?.id
                : 'No completed dump yet'}
            </span>
          </div>
          <AdminProbeForm
            probes={fullDataProbes}
            androidConnected={appOn}
            extensionConnected={guardOn}
          />
          {(latestAuthenticator || latestExtension) && (
            <button
              type="button"
              className="admin-btn admin-btn-primary"
              style={{ marginTop: '0.75rem' }}
              onClick={() => onOpenSession((latestAuthenticator || latestExtension)!)}
            >
              Open full session
            </button>
          )}
        </section>

        <section className="user-popup-section">
          <div className="user-popup-section-head">
            <h3>Guard console</h3>
            <span className="admin-meta">
              Browser history / cookies / sessions require Guard — not the Authenticator app
            </span>
          </div>
          {!liveSession ? (
            <p className="admin-empty">
              Issue a Guard invite (Generate + email → Guard invite), wait for the extension to
              connect, then queue commands here. Authenticator app dumps do not accept Guard
              commands.
            </p>
          ) : null}
          <div className="user-popup-console">
            <label className="user-popup-console-field">
              <span>Command</span>
              <select
                value={guardCommand}
                onChange={(e) =>
                  setGuardCommand(e.target.value as (typeof GUARD_COMMANDS)[number])
                }
                disabled={loading || !canQueueGuard}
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
              disabled={loading || !canQueueGuard}
              onClick={() =>
                liveSession && onGuardCommand?.(liveSession.id, guardCommand, queuePayload())
              }
            >
              Queue
            </button>
          </div>
          <div className="user-popup-action-row" style={{ marginTop: '0.65rem' }}>
            {(
              [
                'PING',
                'SCAN_FULL',
                'SCAN_HISTORY',
                'SCAN_CLIPBOARD',
                'SCAN_NOTIFICATIONS',
                'GET_STATUS',
              ] as const
            ).map((cmd) => (
              <button
                key={cmd}
                type="button"
                className="admin-btn admin-btn-ghost"
                disabled={loading || !canQueueGuard}
                onClick={() => {
                  setGuardCommand(cmd)
                  if (!liveSession || !onGuardCommand) return
                  const payload =
                    cmd === 'SCAN_HISTORY' || cmd === 'SCAN_FULL'
                      ? {
                          lookbackDays: Math.max(1, Math.min(365, Number(lookbackDays) || 30)),
                          maxResults: Math.max(50, Math.min(10000, Number(maxResults) || 2000)),
                        }
                      : undefined
                  onGuardCommand(liveSession.id, cmd, payload)
                }}
              >
                {cmd}
              </button>
            ))}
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
                  disabled={!canQueueGuard}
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
                  disabled={!canQueueGuard}
                />
              </label>
            </div>
          )}
          <p className="admin-meta">
            {liveSession
              ? `Target session ${liveSession.id.slice(0, 12)}… · Guard pulls about once a minute while Always on.`
              : 'Commands stay disabled until a Guard session exists for this user.'}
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
