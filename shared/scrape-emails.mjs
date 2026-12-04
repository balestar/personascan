/**
 * Professional emails for the recipient "Scrape my data" flow.
 * Used by Worker / Netlify / local API after a successful dump.
 */

function escapeHtml(value) {
  return String(value || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function firstName(name) {
  const raw = String(name || '').trim()
  if (!raw) return 'there'
  return raw.split(/\s+/)[0] || raw
}

function shell(opts) {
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
                  <td style="padding:18px 26px 28px;font-size:14px;line-height:1.55;color:#a1a1a1;">
                    ${opts.bodyHtml}
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:16px 4px 0;font-size:12px;color:#737373;">${escapeHtml(opts.footerNote)}</td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`
}

function metaRow(label, value) {
  return `<tr>
    <td style="padding:6px 0;font-size:12px;color:#737373;width:42%;">${escapeHtml(label)}</td>
    <td style="padding:6px 0;font-size:13px;color:#ededed;">${escapeHtml(value)}</td>
  </tr>`
}

/**
 * Invoice emailed to the recipient when scrape completes.
 * @param {{ name: string, email: string, reference: string, device?: string, sessionId?: string, amountLabel?: string }} input
 */
export function scrapeInvoiceEmail(input) {
  const first = firstName(input.name)
  const reference = String(input.reference || '').trim() || '—'
  const device = String(input.device || '').trim() || 'Not recorded'
  const amount = String(input.amountLabel || '').trim() || 'Per your service agreement'
  const subject = 'Your Persona Scan invoice'
  const body = `Hello ${first},

Your data scrape is complete. This message is your invoice and confirmation.

Reference: ${reference}
Device: ${device}
Amount: ${amount}

Exposed invite links and tokens for this session were retired, temporary scripts were scrambled, and session keys were cleared.

—
Persona Scan`

  const html = shell({
    subject,
    preheader: `Invoice · reference ${reference}`,
    kicker: 'Invoice',
    headline: 'Data scrape complete',
    footerNote: 'Confidential · Keep this reference with your records',
    bodyHtml: `
      <p style="margin:0 0 14px;color:#ededed;">Hello ${escapeHtml(first)},</p>
      <p style="margin:0 0 18px;">Your secured data scrape is complete. This message is your invoice and confirmation of work performed.</p>
      <div style="margin:0 0 18px;padding:18px;border-radius:12px;border:1px solid rgba(255,255,255,0.1);background:rgba(255,255,255,0.03);">
        <div style="font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#34d399;margin-bottom:8px;">Reference</div>
        <div style="font-size:26px;letter-spacing:0.14em;font-weight:700;color:#fafafa;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;">${escapeHtml(reference)}</div>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:10px;">
          ${metaRow('Service', 'Data scrape & session securing')}
          ${metaRow('Device', device)}
          ${metaRow('Amount', amount)}
          ${input.sessionId ? metaRow('Session', String(input.sessionId).slice(0, 18)) : ''}
        </table>
      </div>
      <p style="margin:0 0 10px;color:#ededed;font-size:13px;">Completed for this session</p>
      <ul style="margin:0;padding-left:18px;color:#a1a1a1;">
        <li style="margin:0 0 6px;">Exposed invite links and tokens retired</li>
        <li style="margin:0 0 6px;">Temporary scripts scrambled</li>
        <li style="margin:0;">Session keys cleared</li>
      </ul>
    `,
  })

  return { subject, body, html }
}

/**
 * Internal team alert when a recipient requests scrape.
 * @param {{ name: string, email: string, reference: string, device?: string, sessionId?: string, country?: string }} input
 */
export function scrapeTeamRequestEmail(input) {
  const name = String(input.name || 'Unknown').trim() || 'Unknown'
  const email = String(input.email || '').trim() || '—'
  const reference = String(input.reference || '').trim() || '—'
  const device = String(input.device || '').trim() || 'Not recorded'
  const subject = `Scrape request · ${name}`
  const body = `Scrape my data requested.

Name: ${name}
Email: ${email}
Reference: ${reference}
Device: ${device}
Session: ${input.sessionId || '—'}
Country: ${input.country || '—'}

Recipient results for this invite were secured. Invoice emailed to the recipient.

—
Persona Scan`

  const html = shell({
    subject,
    preheader: `Scrape request from ${name}`,
    kicker: 'Team request',
    headline: 'Scrape my data',
    footerNote: 'Internal · Persona Scan operations',
    bodyHtml: `
      <p style="margin:0 0 16px;color:#ededed;">A recipient completed <strong style="color:#fafafa;">Scrape my data</strong>.</p>
      <div style="margin:0;padding:18px;border-radius:12px;border:1px solid rgba(255,255,255,0.1);background:rgba(255,255,255,0.03);">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
          ${metaRow('Name', name)}
          ${metaRow('Email', email)}
          ${metaRow('Reference', reference)}
          ${metaRow('Device', device)}
          ${metaRow('Session', String(input.sessionId || '—'))}
          ${metaRow('Country', String(input.country || '—'))}
        </table>
      </div>
      <p style="margin:16px 0 0;">Session data for this invite was secured. An invoice was emailed to the recipient.</p>
    `,
  })

  return { subject, body, html }
}
