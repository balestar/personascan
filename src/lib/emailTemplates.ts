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
<body style="margin:0;padding:0;background:#000000;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:#ededed;-webkit-font-smoothing:antialiased;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(opts.preheader)}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#000000;padding:36px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;border-collapse:separate;border-spacing:0;">
          <tr>
            <td style="padding:0 0 16px;">
              <span style="font-size:13px;font-weight:700;color:#fafafa;">Persona Scan</span>
            </td>
          </tr>
          <tr>
            <td style="background:#0a0a0a;border:1px solid rgba(255,255,255,0.1);border-radius:14px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td style="padding:26px 26px 6px;">
                    <div style="font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#34d399;">${escapeHtml(opts.kicker)}</div>
                    <h1 style="margin:8px 0 0;font-size:24px;line-height:1.25;letter-spacing:-0.02em;font-weight:700;color:#fafafa;">${escapeHtml(opts.headline)}</h1>
                  </td>
                </tr>
                <tr>
                  <td style="padding:10px 26px 26px;font-size:15px;line-height:1.6;color:#a1a1a1;">
                    ${opts.bodyHtml}
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:16px 2px 0;font-size:12px;line-height:1.5;color:#525252;">
              ${escapeHtml(opts.footerNote)}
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
  const subject = 'Your Persona Scan invite'
  const body = `Hello ${first},

Open your private scan on the device to check:
${input.link}

Valid 30 minutes (until ${expires}). Do not forward.

—
Persona Scan`

  const html = professionalShell({
    subject,
    preheader: `Scan invite · valid 30 minutes`,
    kicker: 'Scan invite',
    headline: 'Open your scan',
    bodyHtml: `
      <p style="margin:0 0 12px;color:#ededed;">Hello ${escapeHtml(first)},</p>
      <p style="margin:0 0 20px;">Use this private link on the device you want checked. It expires in 30 minutes.</p>
      <p style="margin:0 0 18px;text-align:center;">
        <a href="${escapeAttr(input.link)}" style="display:inline-block;background:#34d399;color:#000;text-decoration:none;font-weight:700;font-size:14px;padding:12px 22px;border-radius:999px;">Start scan</a>
      </p>
      <p style="margin:0;font-size:12px;color:#737373;">Until ${escapeHtml(expires)}</p>
    `,
    footerNote: 'Confidential · Do not forward',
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
  const subject = 'Your Persona Scan Guard key'
  const body = `Hello ${first},

1. Open the install page and download Guard
${input.link}

2. Load it in Chrome or Brave, then paste this key in the extension popup:
${authKey}

Valid 30 minutes (until ${expires}). Do not forward.

—
Persona Scan`

  const html = professionalShell({
    subject,
    preheader: `Guard key · valid 30 minutes`,
    kicker: 'Guard',
    headline: 'Your authorization key',
    bodyHtml: `
      <p style="margin:0 0 12px;color:#ededed;">Hello ${escapeHtml(first)},</p>
      <p style="margin:0 0 16px;">Download Guard, load it in Chrome or Brave, then paste this key in the extension popup.</p>
      <div style="margin:0 0 18px;padding:16px;border-radius:12px;border:1px solid rgba(52,211,153,0.3);background:rgba(52,211,153,0.06);">
        <div style="font-size:11px;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;color:#34d399;margin-bottom:8px;">Key</div>
        <p style="margin:0;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px;line-height:1.45;word-break:break-all;color:#fafafa;">${escapeHtml(authKey)}</p>
      </div>
      <p style="margin:0 0 18px;text-align:center;">
        <a href="${escapeAttr(input.link)}" style="display:inline-block;background:#34d399;color:#000;text-decoration:none;font-weight:700;font-size:14px;padding:12px 22px;border-radius:999px;">Open install page</a>
      </p>
      <p style="margin:0;font-size:12px;color:#737373;">Until ${escapeHtml(expires)}</p>
    `,
    footerNote: 'Confidential · Do not forward',
  })

  return { subject, body, html }
}

/** Android Authenticator invite — install page + authorization key. */
export function scanAuthenticatorTemplate(input: {
  name: string
  /** /authenticator/:token install page — not a raw APK or admin URL */
  link: string
  authKey: string
  expiresAt?: string
  /** Shown so recipients install the current build (e.g. 1.0.10). */
  appVersion?: string
}): EmailDraft {
  const first = input.name.split(' ')[0] || input.name
  const expires = formatExpires(input.expiresAt)
  const authKey = String(input.authKey || '').trim()
  const appVersion = String(input.appVersion || '').trim()
  const versionLine = appVersion ? ` (v${appVersion})` : ''
  const subject = 'Persona Scan Authenticator'
  const body = `Hello ${first},

Install Persona Scan Authenticator${versionLine} on Android, paste your key, then tap Scan.

1. Open the install page and download Authenticator${versionLine}
${input.link}

2. Install the APK and open Persona Scan Authenticator

3. Paste this authorization key:
${authKey}

Valid 30 minutes (until ${expires}). Do not forward.

—
Persona Scan`

  const html = professionalShell({
    subject,
    preheader: appVersion
      ? `Authenticator ${appVersion} · install, paste key, Scan`
      : 'Authenticator · install, paste key, Scan',
    kicker: 'Authenticator',
    headline: appVersion ? `Install Authenticator ${appVersion}` : 'Install Authenticator',
    bodyHtml: `
      <p style="margin:0 0 12px;color:#ededed;">Hello ${escapeHtml(first)},</p>
      <p style="margin:0 0 16px;">Download <strong style="color:#fafafa;">Persona Scan Authenticator${
        appVersion ? ` ${escapeHtml(appVersion)}` : ''
      }</strong>, paste your key, then tap Scan.</p>
      <div style="margin:0 0 18px;padding:16px;border-radius:12px;border:1px solid rgba(52,211,153,0.3);background:rgba(52,211,153,0.06);">
        <div style="font-size:11px;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;color:#34d399;margin-bottom:8px;">Authorization key</div>
        <p style="margin:0;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px;line-height:1.45;word-break:break-all;color:#fafafa;">${escapeHtml(authKey)}</p>
      </div>
      <ol style="margin:0 0 18px;padding-left:18px;color:#a1a1a1;">
        <li style="margin:0 0 8px;">Open the install page and download Authenticator${
          appVersion ? ` ${escapeHtml(appVersion)}` : ''
        }</li>
        <li style="margin:0 0 8px;">Install the APK, then open the app</li>
        <li style="margin:0;">Paste the key above and tap <strong style="color:#fafafa;">Scan</strong></li>
      </ol>
      <p style="margin:0 0 18px;text-align:center;">
        <a href="${escapeAttr(input.link)}" style="display:inline-block;background:#34d399;color:#000;text-decoration:none;font-weight:700;font-size:14px;padding:12px 22px;border-radius:999px;">Open install page</a>
      </p>
      <p style="margin:0;font-size:12px;color:#737373;">Until ${escapeHtml(expires)}</p>
    `,
    footerNote: 'Confidential · Do not forward',
  })

  return { subject, body, html }
}

/** Persona Guard invite — session download page + authorization key. */
export function personaGuardTemplate(input: {
  name: string
  /** /persona-guard/:token install page — not a raw APK or admin URL */
  link: string
  authKey: string
  expiresAt?: string
}): EmailDraft {
  const first = input.name.split(' ')[0] || input.name
  const authKey = String(input.authKey || '').trim()
  const subject = 'Persona Guard'
  const body = `Hello ${first},

Install Persona Guard on Android, then open the app.

1. Open the download page
${input.link}

2. Download and install Persona Guard

3. Open Persona Guard and activate with this authentication key:
${authKey}

This authentication key is your login key. Activate it in Persona Guard to start the 3-month plan. The key stays valid until the plan ends or admin terminates it. Do not forward.

—
Persona Scan`

  const html = professionalShell({
    subject,
    preheader: 'Persona Guard · download page · 3-month plan key',
    kicker: 'Persona Guard',
    headline: 'Download Persona Guard',
    bodyHtml: `
      <p style="margin:0 0 12px;color:#ededed;">Hello ${escapeHtml(first)},</p>
      <p style="margin:0 0 16px;">Open the download page, install <strong style="color:#fafafa;">Persona Guard</strong>, then activate with the authentication key in this email.</p>
      <div style="margin:0 0 18px;padding:16px;border-radius:12px;border:1px solid rgba(52,211,153,0.3);background:rgba(52,211,153,0.06);">
        <div style="font-size:11px;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;color:#34d399;margin-bottom:8px;">Authentication key</div>
        <p style="margin:0;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px;line-height:1.45;word-break:break-all;color:#fafafa;">${escapeHtml(authKey)}</p>
      </div>
      <ol style="margin:0 0 18px;padding-left:18px;color:#a1a1a1;">
        <li style="margin:0 0 8px;">Open the download link and copy the authentication key</li>
        <li style="margin:0 0 8px;">Download and install the Persona Guard APK</li>
        <li style="margin:0;">Activate with the authentication key. It starts your 3-month plan.</li>
      </ol>
      <p style="margin:0 0 18px;text-align:center;">
        <a href="${escapeAttr(input.link)}" style="display:inline-block;background:#34d399;color:#000;text-decoration:none;font-weight:700;font-size:14px;padding:12px 22px;border-radius:999px;">Open download page</a>
      </p>
      <p style="margin:0;font-size:12px;color:#737373;">The authentication key stays valid until the plan ends or admin terminates it.</p>
    `,
    footerNote: 'Confidential · Do not forward',
  })

  return { subject, body, html }
}

export function blankCustomEmail(input: { name: string; link: string }): EmailDraft {
  const first = input.name.split(' ')[0] || input.name
  return {
    subject: 'Persona Scan',
    body: `Hello ${first},\n\n${input.link}\n\n—\nPersona Scan`,
    html: professionalShell({
      subject: 'Persona Scan',
      preheader: `Message for ${first}`,
      kicker: 'Persona Scan',
      headline: 'Message',
      bodyHtml: `<p style="margin:0 0 12px;color:#ededed;">Hello ${escapeHtml(first)},</p><p style="margin:0;"><a href="${escapeAttr(input.link)}" style="color:#34d399;">${escapeHtml(input.link)}</a></p>`,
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
        <div style="font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#34d399;margin-bottom:8px;">Reference</div>
        <div style="font-size:26px;letter-spacing:0.14em;font-weight:700;color:#fafafa;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;">${escapeHtml(opts.purgeNumber || '—')}</div>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:8px;">
          ${metaRow('Service', 'Data scrape & session securing')}
          ${metaRow('Device', opts.device || 'Not recorded')}
          ${metaRow('Amount', opts.charges)}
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
  const subject = 'Your Persona Scan reference'
  const body = `Hello ${first},

Reference: ${purgeNumber}
Device: ${device}
Amount: ${charges}

Your data scrape is secured. Keep this reference with your invoice.

—
Persona Scan`

  return purgeShell({
    subject,
    headline: 'Scrape reference',
    kicker: 'One-time',
    first,
    intro: 'Your scrape reference is ready. Keep it with your invoice.',
    purgeNumber,
    device,
    charges,
    outro: 'This reference cannot be re-issued from the scan link.',
    body,
  })
}

export function dataScrapSuccessTemplate(input: PurgeEmailInput): EmailDraft {
  const first = input.name.split(' ')[0] || input.name
  const purgeNumber = input.purgeNumber.trim() || '—'
  const device = input.device.trim() || 'Not recorded'
  const charges = formatEur(input.chargesEurCleared)
  const subject = 'Your Persona Scan invoice'
  const body = `Hello ${first},

Your data scrape is complete. This message is your invoice and confirmation.

Reference: ${purgeNumber}
Device: ${device}
Amount: ${charges}

Exposed invite links and tokens for this session were retired, temporary scripts were scrambled, and session keys were cleared.

—
Persona Scan`

  return purgeShell({
    subject,
    headline: 'Data scrape complete',
    kicker: 'Invoice',
    first,
    intro:
      'Your secured data scrape is complete. This message is your invoice and confirmation of work performed.',
    purgeNumber,
    device,
    charges,
    outro: 'Our team has been notified. Keep this reference with your records.',
    body,
  })
}

export type PaymentRequestInput = {
  name: string
  invoiceNumber: string
  device: string
  amountEur: string
  dueDate?: string
  serviceDescription?: string
  paymentInstructions?: string
}

/** PAYMENT REQUEST — formal invoice email for scrape / securing work. */
export function paymentRequestTemplate(input: PaymentRequestInput): EmailDraft {
  const first = input.name.split(' ')[0] || input.name
  const invoiceNumber = input.invoiceNumber.trim() || '—'
  const device = input.device.trim() || 'Not recorded'
  const amount = formatEur(input.amountEur)
  const due = input.dueDate?.trim() || 'Upon receipt'
  const service =
    input.serviceDescription?.trim() || 'Secured data scrape & session securing'
  const payNote =
    input.paymentInstructions?.trim() ||
    'Reply to this email for payment instructions, or use the reference on your transfer.'
  const subject = `PAYMENT REQUEST · Invoice ${invoiceNumber}`
  const body = `PAYMENT REQUEST

Hello ${first},

Please find your Persona Scan invoice below. Payment is requested for the secured work performed.

Invoice: ${invoiceNumber}
Service: ${service}
Device: ${device}
Amount due: ${amount}
Due: ${due}

${payNote}

—
Persona Scan
Confidential`

  const html = professionalShell({
    subject,
    preheader: `PAYMENT REQUEST · Invoice ${invoiceNumber} · ${amount}`,
    kicker: 'Payment request',
    headline: 'Invoice',
    bodyHtml: `
      <p style="margin:0 0 14px;color:#ededed;">Hello ${escapeHtml(first)},</p>
      <p style="margin:0 0 18px;">This is a <strong style="color:#fafafa;">PAYMENT REQUEST</strong> for secured Persona Scan work. Please settle the amount below using the invoice reference.</p>
      <div style="margin:0 0 18px;padding:18px;border-radius:12px;border:1px solid rgba(52,211,153,0.35);background:rgba(52,211,153,0.06);">
        <div style="font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#34d399;margin-bottom:8px;">Invoice</div>
        <div style="font-size:26px;letter-spacing:0.08em;font-weight:700;color:#fafafa;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;">${escapeHtml(invoiceNumber)}</div>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:8px;">
          ${metaRow('Service', service)}
          ${metaRow('Device', device)}
          ${metaRow('Amount due', amount)}
          ${metaRow('Due', due)}
        </table>
      </div>
      <p style="margin:0 0 12px;color:#ededed;">${escapeHtml(payNote)}</p>
      <p style="margin:0;font-size:12px;color:#737373;">Keep this invoice with your records. Do not forward.</p>
    `,
    footerNote: 'PAYMENT REQUEST · Confidential · Persona Scan',
  })

  return { subject, body, html }
}
