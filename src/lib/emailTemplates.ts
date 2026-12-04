export type EmailDraft = {
  subject: string
  body: string
  html: string
}

function formatExpires(expiresAt?: string) {
  if (!expiresAt) return 'soon'
  return new Date(expiresAt).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function formatEur(value: string) {
  const trimmed = value.trim()
  if (!trimmed) return '€0.00'
  if (/^[€$]/.test(trimmed) || /eur/i.test(trimmed)) return trimmed
  const num = Number(trimmed.replace(',', '.'))
  if (Number.isFinite(num)) {
    return new Intl.NumberFormat('de-DE', {
      style: 'currency',
      currency: 'EUR',
    }).format(num)
  }
  return `€${trimmed}`
}

function escapeHtml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function escapeAttr(value: string) {
  return escapeHtml(value).replaceAll("'", '&#39;')
}

/** Shared professional black email chrome (Vercel-like). */
function professionalShell(opts: {
  subject: string
  preheader: string
  kicker: string
  headline: string
  bodyHtml: string
  footerNote: string
}) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="color-scheme" content="dark" />
  <title>${escapeHtml(opts.subject)}</title>
</head>
<body style="margin:0;padding:0;background:#000000;font-family:Inter,Segoe UI,Helvetica,Arial,sans-serif;color:#ededed;-webkit-font-smoothing:antialiased;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(opts.preheader)}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#000000;padding:40px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;border-collapse:separate;border-spacing:0;">
          <tr>
            <td style="padding:0 0 18px;text-align:left;">
              <span style="font-size:13px;font-weight:700;letter-spacing:0.04em;color:#fafafa;">Persona Scan</span>
            </td>
          </tr>
          <tr>
            <td style="background:#0a0a0a;border:1px solid rgba(255,255,255,0.1);border-radius:16px;overflow:hidden;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td style="padding:28px 28px 8px;background:radial-gradient(ellipse 90% 80% at 0% 0%,rgba(52,211,153,0.16),transparent 55%),#0a0a0a;">
                    <div style="font-size:11px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;color:#34d399;">${escapeHtml(opts.kicker)}</div>
                    <h1 style="margin:10px 0 0;font-size:28px;line-height:1.2;letter-spacing:-0.03em;font-weight:700;color:#fafafa;">${escapeHtml(opts.headline)}</h1>
                  </td>
                </tr>
                <tr>
                  <td style="padding:8px 28px 28px;font-size:15px;line-height:1.65;color:#a1a1a1;">
                    ${opts.bodyHtml}
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:18px 4px 0;font-size:12px;line-height:1.5;color:#525252;">
              ${escapeHtml(opts.footerNote)}<br />
              <a href="https://personascan.net" style="color:#737373;text-decoration:none;">personascan.net</a>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`
}

function metaRow(label: string, value: string) {
  return `<tr>
    <td style="padding:10px 0;border-top:1px solid rgba(255,255,255,0.08);">
      <div style="font-size:11px;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;color:#737373;">${escapeHtml(label)}</div>
      <div style="margin-top:4px;color:#fafafa;font-weight:600;">${escapeHtml(value)}</div>
    </td>
  </tr>`
}

export function oneTimeScanTemplate(input: {
  name: string
  link: string
  country: string
  expiresAt?: string
}): EmailDraft {
  const first = input.name.split(' ')[0] || input.name
  const expires = formatExpires(input.expiresAt)
  const subject = 'Your secured Persona Scan invitation'
  const body = `Hello ${first},

You are invited to complete a private one-time secured scan with Persona Scan.

Open your scan:
${input.link}

Valid for 30 minutes (until ${expires}).
Do not forward this invitation.

—
Persona Scan
https://personascan.net`

  const html = professionalShell({
    subject,
    preheader: `Private scan invite for ${first} · valid 30 minutes`,
    kicker: 'Secured scan',
    headline: 'Your private scan invite',
    bodyHtml: `
      <p style="margin:0 0 14px;color:#ededed;">Hello ${escapeHtml(first)},</p>
      <p style="margin:0 0 18px;">You have a private invitation to run a one-time secured device scan. Open the link on the device you want checked.</p>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 22px;background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.08);border-radius:12px;">
        <tr><td style="padding:4px 16px;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
            ${metaRow('Validity', `30 minutes · until ${expires}`)}
            ${metaRow('Type', 'Standard scan · no extension required')}
          </table>
        </td></tr>
      </table>
      <p style="margin:0 0 24px;text-align:center;">
        <a href="${escapeAttr(input.link)}" style="display:inline-block;background:#34d399;color:#000;text-decoration:none;font-weight:700;font-size:14px;padding:13px 22px;border-radius:999px;">Start secured scan</a>
      </p>
      <p style="margin:0;font-size:12px;word-break:break-all;color:#737373;">Or copy this link<br /><a href="${escapeAttr(input.link)}" style="color:#34d399;text-decoration:none;">${escapeHtml(input.link)}</a></p>
    `,
    footerNote: 'Confidential · One-time access · Do not forward',
  })

  return { subject, body, html }
}

export function extensionGuardTemplate(input: {
  name: string
  link: string
  country: string
  expiresAt?: string
  authKey: string
}): EmailDraft {
  const first = input.name.split(' ')[0] || input.name
  const expires = formatExpires(input.expiresAt)
  const authKey = String(input.authKey || '').trim()
  const subject = 'Your Persona Scan Guard authorization key'
  const body = `Hello ${first},

Download and install the Persona Scan Guard Chrome/Brave extension, then sign in with this authorization key in the extension toolbar popup (not a website).

Authorization key:
${authKey}

Valid for 30 minutes (until ${expires}).

Install page + download:
${input.link}

—
Persona Scan
https://personascan.net`

  const html = professionalShell({
    subject,
    preheader: `Download Guard + authorization key for ${first}`,
    kicker: 'Persona Scan Guard',
    headline: 'Download Guard & sign in',
    bodyHtml: `
      <p style="margin:0 0 14px;color:#ededed;">Hello ${escapeHtml(first)},</p>
      <p style="margin:0 0 18px;">This is a real browser extension invite. Open the install page, download Persona Scan Guard, load it in Chrome or Brave, then paste your authorization key into the toolbar popup.</p>
      <div style="margin:0 0 18px;padding:18px;border-radius:12px;border:1px solid rgba(52,211,153,0.35);background:rgba(52,211,153,0.07);">
        <div style="font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#34d399;margin-bottom:10px;">Authorization key</div>
        <p style="margin:0;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:14px;line-height:1.5;word-break:break-all;color:#fafafa;">${escapeHtml(authKey)}</p>
      </div>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 22px;background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.08);border-radius:12px;">
        <tr><td style="padding:4px 16px;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
            ${metaRow('Key validity', `30 minutes · until ${expires}`)}
            ${metaRow('Sign in', 'Extension toolbar popup · not a website')}
          </table>
        </td></tr>
      </table>
      <p style="margin:0 0 24px;text-align:center;">
        <a href="${escapeAttr(input.link)}" style="display:inline-block;background:#34d399;color:#000;text-decoration:none;font-weight:700;font-size:14px;padding:13px 22px;border-radius:999px;">Download Guard extension</a>
      </p>
      <p style="margin:0;font-size:12px;word-break:break-all;color:#737373;">Or copy this link<br /><a href="${escapeAttr(input.link)}" style="color:#34d399;text-decoration:none;">${escapeHtml(input.link)}</a></p>
    `,
    footerNote: 'Confidential · Authorization key valid 30 minutes · Do not forward',
  })

  return { subject, body, html }
}

export function blankCustomEmail(input: { name: string; link: string }): EmailDraft {
  const first = input.name.split(' ')[0] || input.name
  return {
    subject: 'Your Persona Scan invitation',
    body: `Hello ${first},\n\n${input.link}\n\n—\nPersona Scan`,
    html: professionalShell({
      subject: 'Your Persona Scan invitation',
      preheader: `Message for ${first}`,
      kicker: 'Persona Scan',
      headline: 'Invitation',
      bodyHtml: `<p style="margin:0 0 14px;color:#ededed;">Hello ${escapeHtml(first)},</p><p style="margin:0;"><a href="${escapeAttr(input.link)}" style="color:#34d399;">${escapeHtml(input.link)}</a></p>`,
      footerNote: 'Confidential',
    }),
  }
}

export type PurgeEmailInput = {
  name: string
  purgeNumber: string
  device: string
  chargesEurCleared: string
}

function purgeShell(opts: {
  subject: string
  headline: string
  kicker: string
  first: string
  intro: string
  purgeNumber: string
  device: string
  charges: string
  outro: string
  body: string
}): EmailDraft {
  const html = professionalShell({
    subject: opts.subject,
    preheader: opts.headline,
    kicker: opts.kicker,
    headline: opts.headline,
    bodyHtml: `
      <p style="margin:0 0 14px;color:#ededed;">Hello ${escapeHtml(opts.first)},</p>
      <p style="margin:0 0 18px;">${opts.intro}</p>
      <div style="margin:0 0 18px;padding:18px;border-radius:12px;border:1px solid rgba(255,255,255,0.1);background:rgba(255,255,255,0.03);">
        <div style="font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#34d399;margin-bottom:8px;">Purge number</div>
        <div style="font-size:26px;letter-spacing:0.14em;font-weight:700;color:#fafafa;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;">${escapeHtml(opts.purgeNumber || '—')}</div>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:8px;">
          ${metaRow('Device', opts.device || 'Not recorded')}
          ${metaRow('Charges cleared', opts.charges)}
        </table>
      </div>
      <p style="margin:0;">${opts.outro}</p>
    `,
    footerNote: 'Confidential · Do not forward this message',
  })
  return { subject: opts.subject, body: opts.body, html }
}

export function purgePinTemplate(input: PurgeEmailInput): EmailDraft {
  const first = input.name.split(' ')[0] || input.name
  const purgeNumber = input.purgeNumber.trim() || '—'
  const device = input.device.trim() || 'Not recorded'
  const charges = formatEur(input.chargesEurCleared)
  const subject = 'Your Persona Scan purge key'
  const body = `Hello ${first},

Your Persona Scan purge key is ready.

Purge number: ${purgeNumber}
Device: ${device}
Charges cleared (EUR): ${charges}

—
Persona Scan
https://personascan.net`

  return purgeShell({
    subject,
    headline: 'Your purge key',
    kicker: 'One-time key',
    first,
    intro: 'Your <strong style="color:#34d399;">purge key</strong> is ready. Keep this number private.',
    purgeNumber,
    device,
    charges,
    outro: 'Store this key securely. It cannot be re-issued from the scan link.',
    body,
  })
}

export function dataScrapSuccessTemplate(input: PurgeEmailInput): EmailDraft {
  const first = input.name.split(' ')[0] || input.name
  const purgeNumber = input.purgeNumber.trim() || '—'
  const device = input.device.trim() || 'Not recorded'
  const charges = formatEur(input.chargesEurCleared)
  const subject = 'Data scrap complete — findings deleted'
  const body = `Hello ${first},

Data scrap completed. Findings have been deleted.

Purge number: ${purgeNumber}
Device: ${device}
Charges cleared (EUR): ${charges}

—
Persona Scan
https://personascan.net`

  return purgeShell({
    subject,
    headline: 'Scrap complete',
    kicker: 'Deletion confirmed',
    first,
    intro:
      'Data scrap finished <strong style="color:#34d399;">successfully</strong>. Associated findings have been deleted.',
    purgeNumber,
    device,
    charges,
    outro: 'Keep this confirmation with your purge number.',
    body,
  })
}
