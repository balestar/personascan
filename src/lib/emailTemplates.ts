export type EmailDraft = {
  subject: string
  body: string
  html: string
}

export function oneTimeScanTemplate(input: {
  name: string
  link: string
  country: string
  expiresAt?: string
}): EmailDraft {
  const first = input.name.split(' ')[0] || input.name
  const expires = input.expiresAt
    ? new Date(input.expiresAt).toLocaleString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '20 minutes after issue'

  const subject = 'Your Persona Scan invitation — secured scan tool'
  const body = `Hello ${first},

You have been invited to complete a one-time secured device threat scan with Persona Scan.

Private link (do not share):
${input.link}

What to expect
• Open the link on the device you want checked
• Review and accept the scan terms
• Run the live device probes and review your scored results

Session validity: 20 minutes (expires ${expires})

If you did not expect this invitation, ignore this message.

—
Persona Scan
https://personascan.net
Confidential · One-time access`

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${subject}</title>
</head>
<body style="margin:0;padding:0;background:#07110e;font-family:'Segoe UI',Helvetica,Arial,sans-serif;color:#e8f6ef;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#07110e;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" style="max-width:560px;background:#0d1a15;border:1px solid rgba(124,255,178,0.18);border-radius:18px;overflow:hidden;">
          <tr>
            <td style="padding:28px 28px 12px;background:linear-gradient(135deg,#0d1a15,#123528);">
              <div style="font-size:13px;letter-spacing:0.14em;text-transform:uppercase;color:#7cffb2;font-weight:700;">Persona Scan</div>
              <h1 style="margin:12px 0 0;font-size:26px;line-height:1.2;color:#f4fff8;">One-time device threat scan</h1>
            </td>
          </tr>
          <tr>
            <td style="padding:8px 28px 24px;color:#8eab9c;font-size:15px;line-height:1.6;">
              <p style="margin:0 0 16px;color:#e8f6ef;">Hello ${escapeHtml(first)},</p>
              <p style="margin:0 0 16px;">You have a private invitation to complete your <strong style="color:#7cffb2;">one-time secured scan</strong> for threats including IP leaks, password exposure, opaque APIs, personal-data apps, ads SDKs, bots, and cryptographic posture.</p>
              <p style="margin:0 0 22px;">This one-time session remains valid for <strong style="color:#e8f6ef;">20 minutes</strong> (until ${escapeHtml(expires)}).</p>
              <p style="margin:0 0 28px;text-align:center;">
                <a href="${escapeAttr(input.link)}" style="display:inline-block;background:linear-gradient(135deg,#7cffb2,#2bd4a8);color:#04140f;text-decoration:none;font-weight:700;padding:14px 22px;border-radius:999px;">Start secured scan</a>
              </p>
              <p style="margin:0 0 8px;font-size:12px;word-break:break-all;color:#8eab9c;">Or paste this link:<br/><a href="${escapeAttr(input.link)}" style="color:#7cffb2;">${escapeHtml(input.link)}</a></p>
              <hr style="border:none;border-top:1px solid rgba(124,255,178,0.14);margin:22px 0;" />
              <p style="margin:0;font-size:12px;color:#6f8b7d;">Persona Scan scans are secure. No software install is required. Do not forward this invitation.</p>
            </td>
          </tr>
        </table>
        <p style="margin:18px 0 0;font-size:12px;color:#6f8b7d;">personascan.net</p>
      </td>
    </tr>
  </table>
</body>
</html>`

  return { subject, body, html }
}

export function blankCustomEmail(input: { name: string; link: string }): EmailDraft {
  const first = input.name.split(' ')[0] || input.name
  return {
    subject: 'Your Persona Scan invitation',
    body: `Hello ${first},\n\n${input.link}\n\n—\nPersona Scan`,
    html: `<p>Hello ${escapeHtml(first)},</p><p><a href="${escapeAttr(input.link)}">${escapeHtml(input.link)}</a></p><p>— Persona Scan</p>`,
  }
}

export type PurgeEmailInput = {
  name: string
  purgeNumber: string
  device: string
  chargesEurCleared: string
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
  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${opts.subject}</title>
</head>
<body style="margin:0;padding:0;background:#07110e;font-family:'Segoe UI',Helvetica,Arial,sans-serif;color:#e8f6ef;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#07110e;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" style="max-width:560px;background:#0d1a15;border:1px solid rgba(124,255,178,0.18);border-radius:18px;overflow:hidden;">
          <tr>
            <td style="padding:28px 28px 12px;background:linear-gradient(135deg,#0d1a15,#123528);">
              <div style="font-size:13px;letter-spacing:0.14em;text-transform:uppercase;color:#7cffb2;font-weight:700;">Persona Scan</div>
              <h1 style="margin:12px 0 0;font-size:26px;line-height:1.2;color:#f4fff8;">${escapeHtml(opts.headline)}</h1>
              <p style="margin:10px 0 0;font-size:13px;color:#8eab9c;">${escapeHtml(opts.kicker)}</p>
            </td>
          </tr>
          <tr>
            <td style="padding:8px 28px 24px;color:#8eab9c;font-size:15px;line-height:1.6;">
              <p style="margin:0 0 16px;color:#e8f6ef;">Hello ${escapeHtml(opts.first)},</p>
              <p style="margin:0 0 20px;">${opts.intro}</p>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 20px;background:#06140f;border:1px solid rgba(124,255,178,0.16);border-radius:14px;">
                <tr>
                  <td style="padding:16px 18px;">
                    <div style="font-size:11px;letter-spacing:0.12em;text-transform:uppercase;color:#7cffb2;font-weight:700;margin-bottom:8px;">Purge number</div>
                    <div style="font-size:28px;letter-spacing:0.18em;font-weight:800;color:#f4fff8;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;">${escapeHtml(opts.purgeNumber || '—')}</div>
                  </td>
                </tr>
                <tr>
                  <td style="padding:0 18px 16px;">
                    <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                      <tr>
                        <td style="padding:8px 0;border-top:1px solid rgba(124,255,178,0.12);">
                          <div style="font-size:11px;letter-spacing:0.1em;text-transform:uppercase;color:#6f8b7d;font-weight:700;">Device</div>
                          <div style="margin-top:4px;color:#e8f6ef;font-weight:700;">${escapeHtml(opts.device || 'Not recorded')}</div>
                        </td>
                      </tr>
                      <tr>
                        <td style="padding:8px 0 0;border-top:1px solid rgba(124,255,178,0.12);">
                          <div style="font-size:11px;letter-spacing:0.1em;text-transform:uppercase;color:#6f8b7d;font-weight:700;">Charges cleared (EUR)</div>
                          <div style="margin-top:4px;color:#7cffb2;font-weight:800;">${escapeHtml(opts.charges)}</div>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>
              <p style="margin:0 0 8px;">${opts.outro}</p>
              <hr style="border:none;border-top:1px solid rgba(124,255,178,0.14);margin:22px 0;" />
              <p style="margin:0;font-size:12px;color:#6f8b7d;">Persona Scan · Confidential · Do not forward this message.</p>
            </td>
          </tr>
        </table>
        <p style="margin:18px 0 0;font-size:12px;color:#6f8b7d;">personascan.net</p>
      </td>
    </tr>
  </table>
</body>
</html>`

  return { subject: opts.subject, body: opts.body, html }
}

/** One-time purge PIN / purge number for the recipient. */
export function purgePinTemplate(input: PurgeEmailInput): EmailDraft {
  const first = input.name.split(' ')[0] || input.name
  const purgeNumber = input.purgeNumber.trim() || '—'
  const device = input.device.trim() || 'Not recorded'
  const charges = formatEur(input.chargesEurCleared)
  const subject = 'Your Persona Scan purge key'
  const body = `Hello ${first},

Your Persona Scan purge key is ready. Keep this number private.

Purge number: ${purgeNumber}
Device: ${device}
Charges cleared (EUR): ${charges}

This key confirms the wipe request for scraped findings on the listed device. Store it securely — it cannot be re-issued from the scan link.

—
Persona Scan
https://personascan.net
Confidential · One-time purge key`

  return purgeShell({
    subject,
    headline: 'Your purge key',
    kicker: 'One-time number · store securely',
    first,
    intro:
      'Your <strong style="color:#7cffb2;">purge key</strong> is ready. Use this number to confirm the wipe of scraped scan findings on the device below.',
    purgeNumber,
    device,
    charges,
    outro:
      'Store this key securely. It cannot be re-read from the scan session once the window closes.',
    body,
  })
}

/** Confirmation that data scrap succeeded and findings were deleted. */
export function dataScrapSuccessTemplate(input: PurgeEmailInput): EmailDraft {
  const first = input.name.split(' ')[0] || input.name
  const purgeNumber = input.purgeNumber.trim() || '—'
  const device = input.device.trim() || 'Not recorded'
  const charges = formatEur(input.chargesEurCleared)
  const subject = 'Data scrap successful — findings deleted'
  const body = `Hello ${first},

Data scrap completed successfully. Associated scan findings have been deleted.

Purge number: ${purgeNumber}
Device: ${device}
Charges cleared (EUR): ${charges}

The scraped payload is no longer available through Persona Scan. Charges listed above have been cleared in EUR.

—
Persona Scan
https://personascan.net
Confidential · Deletion confirmation`

  return purgeShell({
    subject,
    headline: 'Scrap successful · deleted',
    kicker: 'Findings wiped · charges cleared',
    first,
    intro:
      'Data scrap completed <strong style="color:#7cffb2;">successfully</strong>. The associated findings have been <strong style="color:#e8f6ef;">deleted</strong> and are no longer available through Persona Scan.',
    purgeNumber,
    device,
    charges,
    outro:
      'Keep this confirmation with your purge number. If you did not request this wipe, contact the operator who issued your scan.',
    body,
  })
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
