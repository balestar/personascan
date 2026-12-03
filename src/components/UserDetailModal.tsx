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
  onEmail: (user: UserRecord, session?: ScanSession) => void
  onDelete: (userId: string) => void
  onOpenScan: (session: ScanSession) => void
  onOpenSession: (session: ScanSession) => void
  onCopyLink: (session: ScanSession) => void
  onCancelSession: (sessionId: string) => void
  onChanged: () => void | Promise<void>
}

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
  onEmail,
  onDelete,
  onOpenScan,
  onOpenSession,
  onCopyLink,
  onCancelSession,
  onChanged,
}: Props) {
  if (!user) return null

  const flag = flagForCountry(user.country)
  const customCount = user.customResults?.length || 0
  const maxRisk =
    customCount > 0 ? Math.max(...(user.customResults || []).map((r) => r.riskRate)) : null
  const extensionSessions = sessions.filter((session) =>
    extensionWasConnected((session.probes || null) as Record<string, unknown> | null),
  )
  const latestExtension = extensionSessions[0] || null
  const extensionProbes = (latestExtension?.probes || null) as Record<string, unknown> | null
  const guardOn = extensionWasConnected(extensionProbes)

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
          <button
            type="button"
            className="admin-btn admin-btn-danger"
            onClick={() => onDelete(user.id)}
            disabled={loading}
          >
            Delete user
          </button>
          <button type="button" className="admin-btn admin-btn-ghost" onClick={onClose}>
            Close
          </button>
          <button
            type="button"
            className="admin-btn admin-btn-ghost"
            onClick={() => onEmail(user)}
            disabled={loading}
          >
            Email
          </button>
          <button
            type="button"
            className="admin-btn admin-btn-ghost"
            onClick={() => onGenerate(user.id)}
            disabled={loading}
          >
            Scan link
          </button>
          <button
            type="button"
            className="admin-btn admin-btn-glow"
            onClick={() => (onGenerateGuard || onGenerate)(user.id)}
            disabled={loading}
          >
            Guard + key
          </button>
        </div>
      }
    >
      <div className="user-popup">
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
            <p className="admin-empty">No sessions yet. Issue a new session from the footer.</p>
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
                    <div className="admin-actions">
                      <button
                        className="admin-btn admin-btn-glow"
                        type="button"
                        onClick={() => onOpenScan(session)}
                      >
                        Open scan
                      </button>
                      <button
                        className="admin-btn admin-btn-ghost"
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
                        onClick={() => onEmail(user, session)}
                      >
                        Email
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
