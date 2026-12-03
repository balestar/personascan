import { useEffect, useMemo, useState } from 'react'
import { sendInviteEmail } from '../lib/api'
import {
  blankCustomEmail,
  dataScrapSuccessTemplate,
  extensionGuardTemplate,
  oneTimeScanTemplate,
  purgePinTemplate,
} from '../lib/emailTemplates'
import type { UserRecord } from '../types'
import { Modal } from './Modal'
import { ToastStack, useToasts } from './Toast'

type EmailMode = 'template' | 'extension' | 'purge' | 'scrap' | 'custom'

type Props = {
  open: boolean
  user: UserRecord | null
  link: string
  /** Guard authorization key (required for extension invites). */
  authKey?: string
  /** Prefill compose mode when opening (e.g. after generating a Guard link). */
  initialMode?: EmailMode
  /** Prefill device from the selected session when available. */
  deviceName?: string
  onClose: () => void
}

function customPreviewHtml(subject: string, body: string) {
  const safe = body
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('\n', '<br/>')
  return `<!DOCTYPE html><html><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/></head>
<body style="margin:0;padding:24px;background:#000;font-family:Inter,Segoe UI,Helvetica,Arial,sans-serif;color:#ededed;">
  <div style="max-width:520px;margin:0 auto;background:#0a0a0a;border:1px solid rgba(255,255,255,0.1);border-radius:16px;padding:22px;">
    <div style="font-size:11px;letter-spacing:0.12em;text-transform:uppercase;color:#34d399;font-weight:700;margin-bottom:10px;">Preview</div>
    <h1 style="margin:0 0 14px;font-size:18px;color:#fafafa;">${subject
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')}</h1>
    <div style="font-size:14px;line-height:1.55;color:#a1a1a1;">${safe}</div>
  </div>
</body></html>`
}

export function EmailModal({
  open,
  user,
  link,
  authKey = '',
  initialMode = 'template',
  deviceName = '',
  onClose,
}: Props) {
  const [mode, setMode] = useState<EmailMode>('template')
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [purgeNumber, setPurgeNumber] = useState('')
  const [device, setDevice] = useState('')
  const [chargesEurCleared, setChargesEurCleared] = useState('')
  const [sending, setSending] = useState(false)
  const toasts = useToasts()

  const resolvedAuthKey = authKey || (link.includes('/guard/') ? link.split('/guard/')[1] || '' : '')

  const purgeFields = useMemo(
    () => ({
      name: user?.name || '',
      purgeNumber,
      device,
      chargesEurCleared,
    }),
    [user?.name, purgeNumber, device, chargesEurCleared],
  )

  const template = useMemo(() => {
    if (!user) return null
    if (mode === 'purge') return purgePinTemplate(purgeFields)
    if (mode === 'scrap') return dataScrapSuccessTemplate(purgeFields)
    if (mode === 'extension') {
      return extensionGuardTemplate({
        name: user.name,
        link,
        country: user.country,
        expiresAt: user.linkExpiresAt,
        authKey: resolvedAuthKey,
      })
    }
    if (mode === 'template') {
      return oneTimeScanTemplate({
        name: user.name,
        link,
        country: user.country,
        expiresAt: user.linkExpiresAt,
      })
    }
    return null
  }, [user, link, mode, purgeFields, resolvedAuthKey])

  useEffect(() => {
    if (!open || !user) return
    const startMode: EmailMode =
      initialMode === 'extension' || link.includes('/guard/') ? 'extension' : initialMode
    setMode(startMode)
    setPurgeNumber('')
    setDevice(deviceName || '')
    setChargesEurCleared('')
    const key =
      authKey || (link.includes('/guard/') ? decodeURIComponent(link.split('/guard/')[1] || '') : '')
    const draft =
      startMode === 'extension'
        ? extensionGuardTemplate({
            name: user.name,
            link,
            country: user.country,
            expiresAt: user.linkExpiresAt,
            authKey: key,
          })
        : oneTimeScanTemplate({
            name: user.name,
            link,
            country: user.country,
            expiresAt: user.linkExpiresAt,
          })
    setSubject(draft.subject)
    setBody(draft.body)
  }, [open, user, link, deviceName, authKey, initialMode])

  function applyMode(next: EmailMode) {
    if (!user) return
    setMode(next)
    if (next === 'template') {
      const draft = oneTimeScanTemplate({
        name: user.name,
        link,
        country: user.country,
        expiresAt: user.linkExpiresAt,
      })
      setSubject(draft.subject)
      setBody(draft.body)
      return
    }
    if (next === 'extension') {
      const draft = extensionGuardTemplate({
        name: user.name,
        link,
        country: user.country,
        expiresAt: user.linkExpiresAt,
        authKey: resolvedAuthKey,
      })
      setSubject(draft.subject)
      setBody(draft.body)
      return
    }
    if (next === 'purge') {
      const draft = purgePinTemplate({
        name: user.name,
        purgeNumber,
        device,
        chargesEurCleared,
      })
      setSubject(draft.subject)
      setBody(draft.body)
      return
    }
    if (next === 'scrap') {
      const draft = dataScrapSuccessTemplate({
        name: user.name,
        purgeNumber,
        device,
        chargesEurCleared,
      })
      setSubject(draft.subject)
      setBody(draft.body)
      return
    }
    const draft = blankCustomEmail({ name: user.name, link })
    setSubject(draft.subject)
    setBody(draft.body)
  }

  useEffect(() => {
    if (!user || (mode !== 'purge' && mode !== 'scrap')) return
    const draft =
      mode === 'purge' ? purgePinTemplate(purgeFields) : dataScrapSuccessTemplate(purgeFields)
    setSubject(draft.subject)
    setBody(draft.body)
  }, [user, mode, purgeFields])

  const previewHtml = useMemo(() => {
    if (
      (mode === 'template' || mode === 'extension' || mode === 'purge' || mode === 'scrap') &&
      template
    ) {
      return template.html
    }
    return customPreviewHtml(subject, body)
  }, [mode, template, subject, body])

  async function copyBody() {
    await navigator.clipboard.writeText(body)
    toasts.success('Message text copied')
  }

  function openMailClient() {
    if (!user) return
    const href = `mailto:${encodeURIComponent(user.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
    window.location.href = href
    toasts.info('Opening mail app…')
  }

  async function sendEmail() {
    if (!user || sending) return
    if (!user.email) {
      toasts.error('Recipient email is missing')
      return
    }
    if ((mode === 'purge' || mode === 'scrap') && !purgeNumber.trim()) {
      toasts.error('Add a purge number before sending')
      return
    }
    if (!subject.trim() || !previewHtml.trim()) {
      toasts.error('Subject and message are required')
      return
    }

    setSending(true)
    try {
      const result = await sendInviteEmail({
        to: user.email,
        subject: subject.trim(),
        html: previewHtml,
        text: body,
      })
      toasts.success(`Email sent to ${result.to} from ${result.from}`)
    } catch (err) {
      toasts.error(err instanceof Error ? err.message : 'Send failed')
    } finally {
      setSending(false)
    }
  }

  const modeHint =
    mode === 'purge'
      ? 'Purge PIN template · admin fills purge number, device, EUR cleared'
      : mode === 'scrap'
        ? 'Scrap success · deleted confirmation · EUR charges cleared'
        : mode === 'extension'
          ? 'Guard invite · authorization key required · valid 30 days'
          : mode === 'template'
            ? 'From noreply@personascan.net · private one-time link · 20-minute session'
            : 'Custom plain message'

  return (
    <>
      <ToastStack toasts={toasts.toasts} onDismiss={toasts.dismiss} />
      <Modal
        open={open}
        onClose={onClose}
        wide
        variant="vault"
        title="Compose email"
        subtitle={user ? `${user.name} · ${user.email}` : undefined}
        footer={
          <div className="vault-sheet-actions mail-send-actions">
            <button type="button" className="vault-btn vault-btn-ghost" onClick={() => void copyBody()}>
              Copy text
            </button>
            <button type="button" className="vault-btn vault-btn-ghost" onClick={openMailClient} disabled={!user}>
              Mail app
            </button>
            <button
              type="button"
              className="vault-btn vault-btn-glow mail-send-primary"
              onClick={() => void sendEmail()}
              disabled={!user || sending}
            >
              {sending ? 'Sending…' : 'Send email'}
            </button>
          </div>
        }
      >
        {!user ? (
          <p className="vault-hint">No recipient selected.</p>
        ) : (
          <div className="mail-compose">
            <div className="mail-seg mail-seg--wrap" role="tablist" aria-label="Email type">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'template'}
                className={mode === 'template' ? 'is-active' : ''}
                onClick={() => applyMode('template')}
              >
                Scan invite
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'extension'}
                className={mode === 'extension' ? 'is-active' : ''}
                onClick={() => applyMode('extension')}
              >
                Guard + auth key
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'purge'}
                className={mode === 'purge' ? 'is-active' : ''}
                onClick={() => applyMode('purge')}
              >
                Purge PIN
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'scrap'}
                className={mode === 'scrap' ? 'is-active' : ''}
                onClick={() => applyMode('scrap')}
              >
                Scrap deleted
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'custom'}
                className={mode === 'custom' ? 'is-active' : ''}
                onClick={() => applyMode('custom')}
              >
                Custom
              </button>
            </div>

            <div className="mail-grid">
              <section className="mail-editor" aria-label="Compose">
                <label className="mail-field">
                  <span>To</span>
                  <input value={user.email} readOnly />
                </label>

                {(mode === 'purge' || mode === 'scrap') && (
                  <div className="mail-form-grid">
                    <label className="mail-field">
                      <span>Purge number</span>
                      <input
                        value={purgeNumber}
                        onChange={(e) => setPurgeNumber(e.target.value)}
                        placeholder="e.g. 482917"
                        autoComplete="off"
                        required
                      />
                    </label>
                    <label className="mail-field">
                      <span>Device</span>
                      <input
                        value={device}
                        onChange={(e) => setDevice(e.target.value)}
                        placeholder="e.g. iPhone 15 Pro"
                        autoComplete="off"
                      />
                    </label>
                    <label className="mail-field mail-field--full">
                      <span>Charges cleared (EUR)</span>
                      <input
                        value={chargesEurCleared}
                        onChange={(e) => setChargesEurCleared(e.target.value)}
                        placeholder="e.g. 49.90"
                        inputMode="decimal"
                        autoComplete="off"
                      />
                    </label>
                  </div>
                )}

                <label className="mail-field">
                  <span>Subject</span>
                  <input value={subject} onChange={(e) => setSubject(e.target.value)} />
                </label>
                <label className="mail-field mail-field--grow">
                  <span>Message</span>
                  <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={12} />
                </label>
                <p className="mail-hint">{modeHint}</p>
                <button
                  type="button"
                  className="vault-btn vault-btn-glow mail-send-inline"
                  onClick={() => void sendEmail()}
                  disabled={!user || sending}
                >
                  {sending ? 'Sending…' : 'Send email'}
                </button>
              </section>

              <section className="mail-preview" aria-label="Email preview">
                <div className="mail-preview-head">
                  <strong>Live preview</strong>
                  <span>
                    {mode === 'custom'
                      ? 'Plain message'
                      : mode === 'purge'
                        ? 'Purge PIN HTML'
                        : mode === 'scrap'
                          ? 'Scrap deleted HTML'
                          : 'Invite HTML'}
                  </span>
                </div>
                <iframe title="Email preview" className="mail-frame" srcDoc={previewHtml} sandbox="" />
              </section>
            </div>
          </div>
        )}
      </Modal>
    </>
  )
}
