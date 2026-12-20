import { useEffect, useMemo, useState } from 'react'
import { sendInviteEmail } from '../lib/api'
import {
  blankCustomEmail,
  dataScrapSuccessTemplate,
  extensionGuardTemplate,
  oneTimeScanTemplate,
  paymentRequestTemplate,
  personaGuardTemplate,
  purgePinTemplate,
  scanAuthenticatorTemplate,
} from '../lib/emailTemplates'
import {
  AUTHENTICATOR_APP_VERSION,
  authenticatorInviteUrl,
  inviteLink,
  personaGuardInviteUrl,
  rewriteInviteHost,
} from '../lib/scanSite'
import type { UserRecord } from '../types'
import { Modal } from './Modal'
import { ToastStack, useToasts } from './Toast'

type EmailMode =
  | 'template'
  | 'extension'
  | 'android'
  | 'personaGuard'
  | 'purge'
  | 'scrap'
  | 'payment'
  | 'custom'

export type EmailInvite = {
  link: string
  expiresAt?: string
  authKey?: string
}

type Props = {
  open: boolean
  user: UserRecord | null
  /** Prefill compose mode when opening. */
  initialMode?: EmailMode
  /** Latest /scan/ invite — used only by Scan invite mode. */
  scanInvite?: EmailInvite | null
  /** Latest /guard/ invite — used only by Guard + auth key mode. */
  guardInvite?: EmailInvite | null
  /** Latest /persona-guard/ invite — used only by Persona Guard mode. */
  personaGuardInvite?: EmailInvite | null
  /** Prefill device from the selected session when available. */
  deviceName?: string
  /** Mint a fresh session for the active invite template (Scan / Guard / Authenticator / Persona Guard). */
  onGenerateInvite?: (mode: 'template' | 'extension' | 'android' | 'personaGuard') => void
  generatingInvite?: boolean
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

function tokenFromLink(link: string) {
  try {
    const path = new URL(link).pathname
    const parts = path.split('/').filter(Boolean)
    const idx = parts.findIndex((p) => p === 'scan' || p === 'guard' || p === 'authenticator' || p === 'persona-guard')
    if (idx >= 0 && parts[idx + 1]) return decodeURIComponent(parts[idx + 1])
  } catch {
    /* ignore */
  }
  return ''
}

function normalizeScanInvite(invite?: EmailInvite | null): EmailInvite | null {
  if (!invite?.link) return null
  const link = rewriteInviteHost(invite.link)
  if (link.includes('/guard/')) {
    const token = invite.authKey || tokenFromLink(link)
    if (!token) return null
    return {
      link: inviteLink('scan', token),
      expiresAt: invite.expiresAt,
      authKey: token,
    }
  }
  const token = String(invite.authKey || '').trim() || tokenFromLink(link)
  return { ...invite, link, authKey: token || invite.authKey }
}

function normalizeGuardInvite(invite?: EmailInvite | null): EmailInvite | null {
  if (!invite?.link && !invite?.authKey) return null
  const linkRaw = invite.link ? rewriteInviteHost(invite.link) : ''
  const token =
    String(invite.authKey || '').trim() ||
    (linkRaw.includes('/guard/') ? tokenFromLink(linkRaw) : '')
  if (!token) return null
  // Always force /guard/ + auth key — never reuse a /scan/ URL as the install page.
  return {
    link: inviteLink('extension', token),
    expiresAt: invite.expiresAt,
    authKey: token,
  }
}

export function EmailModal({
  open,
  user,
  initialMode = 'template',
  scanInvite = null,
  guardInvite = null,
  personaGuardInvite = null,
  deviceName = '',
  onGenerateInvite,
  generatingInvite = false,
  onClose,
}: Props) {
  const [mode, setMode] = useState<EmailMode>('template')
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [purgeNumber, setPurgeNumber] = useState('')
  const [device, setDevice] = useState('')
  const [chargesEurCleared, setChargesEurCleared] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [paymentNote, setPaymentNote] = useState('')
  const [sending, setSending] = useState(false)
  const toasts = useToasts()

  const scan = useMemo(() => normalizeScanInvite(scanInvite), [scanInvite])
  const guard = useMemo(() => normalizeGuardInvite(guardInvite), [guardInvite])
  const personaGuard = useMemo(() => {
    if (!personaGuardInvite?.link && !personaGuardInvite?.authKey) return null
    const linkRaw = personaGuardInvite.link ? rewriteInviteHost(personaGuardInvite.link) : ''
    const token =
      String(personaGuardInvite.authKey || '').trim() ||
      (linkRaw.includes('/persona-guard/') ? tokenFromLink(linkRaw) : '')
    if (!token) return null
    return {
      link: personaGuardInviteUrl(token),
      expiresAt: personaGuardInvite.expiresAt,
      authKey: token,
    }
  }, [personaGuardInvite])

  const purgeFields = useMemo(
    () => ({
      name: user?.name || '',
      purgeNumber,
      device,
      chargesEurCleared,
    }),
    [user?.name, purgeNumber, device, chargesEurCleared],
  )

  const paymentFields = useMemo(
    () => ({
      name: user?.name || '',
      invoiceNumber: purgeNumber,
      device,
      amountEur: chargesEurCleared,
      dueDate,
      paymentInstructions: paymentNote,
    }),
    [user?.name, purgeNumber, device, chargesEurCleared, dueDate, paymentNote],
  )

  const androidAuthKey =
    String(scan?.authKey || '').trim() || tokenFromLink(scan?.link || '') || String(user?.linkToken || '').trim()

  const missingInvite =
    (mode === 'template' && !scan?.link) ||
    (mode === 'extension' && (!guard?.link || !guard?.authKey)) ||
    (mode === 'android' && !androidAuthKey) ||
    (mode === 'personaGuard' && (!personaGuard?.link || !personaGuard.authKey))

  const template = useMemo(() => {
    if (!user) return null
    if (mode === 'purge') return purgePinTemplate(purgeFields)
    if (mode === 'scrap') return dataScrapSuccessTemplate(purgeFields)
    if (mode === 'payment') return paymentRequestTemplate(paymentFields)
    if (mode === 'extension') {
      if (!guard?.link || !guard.authKey) return null
      return extensionGuardTemplate({
        name: user.name,
        link: guard.link,
        country: user.country,
        expiresAt: guard.expiresAt || user.linkExpiresAt,
        authKey: guard.authKey,
      })
    }
    if (mode === 'android') {
      if (!androidAuthKey) return null
      return scanAuthenticatorTemplate({
        name: user.name,
        link: authenticatorInviteUrl(androidAuthKey),
        authKey: androidAuthKey,
        expiresAt: scan?.expiresAt || user.linkExpiresAt,
        appVersion: AUTHENTICATOR_APP_VERSION,
      })
    }
    if (mode === 'personaGuard') {
      if (!personaGuard?.link || !personaGuard.authKey) return null
      return personaGuardTemplate({
        name: user.name,
        link: personaGuard.link,
        authKey: personaGuard.authKey,
        expiresAt: personaGuard.expiresAt || user.linkExpiresAt,
      })
    }
    if (mode === 'template') {
      if (!scan?.link) return null
      return oneTimeScanTemplate({
        name: user.name,
        link: scan.link,
        country: user.country,
        expiresAt: scan.expiresAt || user.linkExpiresAt,
      })
    }
    return null
  }, [user, mode, purgeFields, paymentFields, scan, guard, personaGuard, androidAuthKey])

  function draftForMode(next: EmailMode) {
    if (!user) return null
    if (next === 'extension') {
      if (!guard?.link || !guard.authKey) {
        return {
          subject: 'Generate a Guard link first',
          body: 'Generate Guard + key in the user popup first.',
        }
      }
      return extensionGuardTemplate({
        name: user.name,
        link: guard.link,
        country: user.country,
        expiresAt: guard.expiresAt || user.linkExpiresAt,
        authKey: guard.authKey,
      })
    }
    if (next === 'android') {
      const key =
        String(scan?.authKey || '').trim() ||
        tokenFromLink(scan?.link || '') ||
        String(user.linkToken || '').trim()
      if (!key) {
        return {
          subject: 'Generate a scan link first',
          body: 'Generate a Scan link in the user popup first — that key opens Scan Authenticator.',
        }
      }
      return scanAuthenticatorTemplate({
        name: user.name,
        link: authenticatorInviteUrl(key),
        authKey: key,
        expiresAt: scan?.expiresAt || user.linkExpiresAt,
        appVersion: AUTHENTICATOR_APP_VERSION,
      })
    }
    if (next === 'personaGuard') {
      if (!personaGuard?.link || !personaGuard.authKey) {
        return {
          subject: 'Generate a Persona Guard session first',
          body: 'Generate a Persona Guard session in the user popup first.',
        }
      }
      return personaGuardTemplate({
        name: user.name,
        link: personaGuard.link,
        authKey: personaGuard.authKey,
        expiresAt: personaGuard.expiresAt || user.linkExpiresAt,
      })
    }
    if (next === 'template') {
      if (!scan?.link) {
        return {
          subject: 'Generate a scan link first',
          body: 'Generate a Scan link in the user popup first.',
        }
      }
      return oneTimeScanTemplate({
        name: user.name,
        link: scan.link,
        country: user.country,
        expiresAt: scan.expiresAt || user.linkExpiresAt,
      })
    }
    if (next === 'purge') {
      return purgePinTemplate({
        name: user.name,
        purgeNumber,
        device,
        chargesEurCleared,
      })
    }
    if (next === 'scrap') {
      return dataScrapSuccessTemplate({
        name: user.name,
        purgeNumber,
        device,
        chargesEurCleared,
      })
    }
    if (next === 'payment') {
      return paymentRequestTemplate({
        name: user.name,
        invoiceNumber: purgeNumber,
        device,
        amountEur: chargesEurCleared,
        dueDate,
        paymentInstructions: paymentNote,
      })
    }
    return blankCustomEmail({
      name: user.name,
      link: scan?.link || guard?.link || '',
    })
  }

  useEffect(() => {
    if (!open || !user) return
    const startMode: EmailMode =
      initialMode === 'extension' ||
      initialMode === 'android' ||
      initialMode === 'personaGuard' ||
      initialMode === 'template' ||
      initialMode === 'purge' ||
      initialMode === 'scrap' ||
      initialMode === 'payment' ||
      initialMode === 'custom'
        ? initialMode
        : guard && !scan
          ? 'extension'
          : 'template'
    setMode(startMode)
    setPurgeNumber('')
    setDevice(deviceName || '')
    setChargesEurCleared('')
    setDueDate('')
    setPaymentNote('')
    const draft = draftForMode(startMode)
    if (draft) {
      setSubject(draft.subject)
      setBody(draft.body)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, user, scanInvite, guardInvite, personaGuardInvite, deviceName, initialMode])

  function applyMode(next: EmailMode) {
    if (!user) return
    setMode(next)
    const draft = draftForMode(next)
    if (draft) {
      setSubject(draft.subject)
      setBody(draft.body)
    }
  }

  useEffect(() => {
    if (!user || (mode !== 'purge' && mode !== 'scrap' && mode !== 'payment')) return
    const draft =
      mode === 'purge'
        ? purgePinTemplate(purgeFields)
        : mode === 'scrap'
          ? dataScrapSuccessTemplate(purgeFields)
          : paymentRequestTemplate(paymentFields)
    setSubject(draft.subject)
    setBody(draft.body)
  }, [user, mode, purgeFields, paymentFields])

  const previewHtml = useMemo(() => {
    if (
      (mode === 'template' ||
        mode === 'extension' ||
        mode === 'android' ||
        mode === 'personaGuard' ||
        mode === 'purge' ||
        mode === 'scrap' ||
        mode === 'payment') &&
      template
    ) {
      return template.html
    }
    if ((mode === 'template' || mode === 'extension' || mode === 'android' || mode === 'personaGuard') && missingInvite) {
      return customPreviewHtml(subject, body)
    }
    return customPreviewHtml(subject, body)
  }, [mode, template, subject, body, missingInvite])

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
    if (mode === 'template' && !scan?.link) {
      toasts.error('Generate a Scan link first — do not send a Guard URL as a scan invite')
      return
    }
    if (mode === 'extension' && (!guard?.link || !guard.authKey)) {
      toasts.error('Generate Guard + key first — scan session links cannot authorize the extension')
      return
    }
    if (mode === 'android' && !androidAuthKey) {
      toasts.error('Generate a Scan link first — Authenticator needs that authorization key')
      return
    }
    if (mode === 'personaGuard' && (!personaGuard?.link || !personaGuard.authKey)) {
      toasts.error('Generate a Persona Guard session first')
      return
    }
    if ((mode === 'purge' || mode === 'scrap' || mode === 'payment') && !purgeNumber.trim()) {
      toasts.error(
        mode === 'payment'
          ? 'Add an invoice number before sending'
          : 'Add a purge number before sending',
      )
      return
    }
    if (mode === 'payment' && !chargesEurCleared.trim()) {
      toasts.error('Add the amount due before sending')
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
        : mode === 'payment'
          ? 'PAYMENT REQUEST invoice · invoice number, device, amount due, optional due date'
          : mode === 'extension'
          ? guard?.authKey
            ? 'Guard · install page + 30-minute key'
            : 'Missing Guard invite — generate Guard + key in the user popup first'
          : mode === 'android'
            ? androidAuthKey
              ? 'Authenticator · install page + 30-minute key'
              : 'Missing scan key — generate Scan link first'
            : mode === 'personaGuard'
              ? personaGuard?.authKey
                ? 'Persona Guard · download page + 3-month authentication key'
                : 'Missing Persona Guard session — generate one for this template'
            : mode === 'template'
              ? scan?.link
                ? 'Scan · 30-minute link'
                : 'Missing scan invite — generate Scan link in the user popup first'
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
              disabled={!user || sending || Boolean(missingInvite)}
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
                aria-selected={mode === 'android'}
                className={mode === 'android' ? 'is-active' : ''}
                onClick={() => applyMode('android')}
              >
                Scan Authenticator
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'personaGuard'}
                className={mode === 'personaGuard' ? 'is-active' : ''}
                onClick={() => applyMode('personaGuard')}
              >
                Persona Guard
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
                aria-selected={mode === 'payment'}
                className={mode === 'payment' ? 'is-active' : ''}
                onClick={() => applyMode('payment')}
              >
                Payment request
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

            {(mode === 'template' || mode === 'extension' || mode === 'android' || mode === 'personaGuard') &&
            onGenerateInvite ? (
              <div className="mail-generate-bar">
                <p className={missingInvite ? 'admin-banner admin-banner--err' : 'mail-generate-hint'}>
                  {missingInvite
                    ? mode === 'extension'
                      ? 'No Guard session yet — generate one for this template.'
                      : mode === 'android'
                        ? 'No scan key yet — generate one for Authenticator.'
                        : mode === 'personaGuard'
                          ? 'No Persona Guard session yet — generate one for this template.'
                          : 'No scan session yet — generate one for this template.'
                    : mode === 'personaGuard'
                      ? 'Need a fresh key? Mint a new 3-month Persona Guard authentication key.'
                      : 'Need a fresh key? Mint a new 30-minute session for this template.'}
                </p>
                <button
                  type="button"
                  className="admin-btn admin-btn-primary"
                  disabled={generatingInvite || !user}
                  onClick={() => onGenerateInvite(mode)}
                >
                  {generatingInvite ? 'Generating…' : 'Generate new session'}
                </button>
              </div>
            ) : missingInvite ? (
              <p className="admin-banner admin-banner--err" style={{ margin: '0 0 0.75rem' }}>
                {mode === 'extension'
                  ? 'Generate Guard + key first.'
                  : mode === 'android'
                    ? 'Generate a Scan link first — Authenticator uses that key.'
                    : mode === 'personaGuard'
                      ? 'Generate a Persona Guard session first.'
                      : 'Generate a Scan link first.'}
              </p>
            ) : null}

            <div className="mail-grid">
              <section className="mail-editor" aria-label="Compose">
                <label className="mail-field">
                  <span>To</span>
                  <input value={user.email} readOnly />
                </label>

                {(mode === 'purge' || mode === 'scrap' || mode === 'payment') && (
                  <div className="mail-form-grid">
                    <label className="mail-field">
                      <span>{mode === 'payment' ? 'Invoice number' : 'Purge number'}</span>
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
                        placeholder="e.g. Pixel 8 · Samsung S24"
                        autoComplete="off"
                      />
                    </label>
                    <label className="mail-field mail-field--full">
                      <span>{mode === 'payment' ? 'Amount due (EUR)' : 'Charges cleared (EUR)'}</span>
                      <input
                        value={chargesEurCleared}
                        onChange={(e) => setChargesEurCleared(e.target.value)}
                        placeholder="e.g. 49.90"
                        inputMode="decimal"
                        autoComplete="off"
                      />
                    </label>
                    {mode === 'payment' ? (
                      <>
                        <label className="mail-field">
                          <span>Due date</span>
                          <input
                            value={dueDate}
                            onChange={(e) => setDueDate(e.target.value)}
                            placeholder="e.g. Upon receipt · 7 days"
                            autoComplete="off"
                          />
                        </label>
                        <label className="mail-field mail-field--full">
                          <span>Payment instructions</span>
                          <input
                            value={paymentNote}
                            onChange={(e) => setPaymentNote(e.target.value)}
                            placeholder="Optional bank / transfer note"
                            autoComplete="off"
                          />
                        </label>
                      </>
                    ) : null}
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
                  disabled={!user || sending || Boolean(missingInvite)}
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
                          : mode === 'payment'
                            ? 'PAYMENT REQUEST invoice'
                            : mode === 'extension'
                              ? 'Guard download + key'
                              : mode === 'android'
                                ? 'Authenticator download + key'
                                : mode === 'personaGuard'
                                  ? 'Persona Guard download page'
                                  : 'Scan invite HTML'}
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
