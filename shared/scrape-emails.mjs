/**
 * Professional emails for the recipient "Scrape my data" flow.
 * Used by Worker / Netlify / local API after a successful dump / payment approve.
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
    <td style="padding:6px 0;font-size:13px;color:#ededed;word-break:break-all;">${escapeHtml(value)}</td>
  </tr>`
}

function formatDueDate(raw) {
  const v = String(raw || '').trim()
  if (!v) return 'Upon receipt'
  if (/^\d{4}-\d{2}-\d{2}/.test(v)) {
    const d = new Date(`${v.slice(0, 10)}T12:00:00Z`)
    if (!Number.isNaN(d.getTime())) {
      return d.toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        timeZone: 'UTC',
      })
    }
  }
  return v
}

/**
 * Ack emailed to the recipient when scrape completes (before admin sets payment).
 * @param {{ name: string, email: string, reference: string, device?: string, sessionId?: string }} input
 */
export function scrapeRequestReceivedEmail(input) {
  const first = firstName(input.name)
  const purgePin = String(input.reference || '').trim() || '—'
  const device = String(input.device || '').trim() || 'Not recorded'
  const subject = `Scrape secured · Purge pin ${purgePin}`
  const body = `Hello ${first},

Your data scrape is complete and secured. We received your request.

Purge pin: ${purgePin}
Device: ${device}

Keep this purge pin. Payment instructions will follow by email once our team confirms the fee and pay-to details.

—
Persona Scan`

  const html = shell({
    subject,
    preheader: `Scrape secured · purge pin ${purgePin}`,
    kicker: 'Request received',
    headline: 'Data scrape secured',
    footerNote: 'Confidential · Keep your purge pin with your records',
    bodyHtml: `
      <p style="margin:0 0 14px;color:#ededed;">Hello ${escapeHtml(first)},</p>
      <p style="margin:0 0 18px;">Your secured data scrape is complete. We have your request and will email payment instructions shortly.</p>
      <div style="margin:0 0 18px;padding:18px;border-radius:12px;border:1px solid rgba(52,211,153,0.35);background:rgba(52,211,153,0.06);">
        <div style="font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#34d399;margin-bottom:8px;">Purge pin</div>
        <div style="font-size:26px;letter-spacing:0.14em;font-weight:700;color:#fafafa;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;">${escapeHtml(purgePin)}</div>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:10px;">
          ${metaRow('Service', 'Data scrape & session securing')}
          ${metaRow('Device', device)}
          ${metaRow('Status', 'Awaiting payment instructions')}
          ${input.sessionId ? metaRow('Session', String(input.sessionId).slice(0, 18)) : ''}
        </table>
      </div>
      <p style="margin:0;color:#a1a1a1;font-size:13px;">Keep this purge pin. Exposed invite links and tokens for this session were retired.</p>
    `,
  })

  return { subject, body, html }
}

/**
 * Legacy alias — prefer scrapeRequestReceivedEmail until admin approves payment.
 * @param {{ name: string, email: string, reference: string, device?: string, sessionId?: string, amountLabel?: string }} input
 */
export function scrapeInvoiceEmail(input) {
  return scrapeRequestReceivedEmail(input)
}

/**
 * PAYMENT REQUEST emailed when admin approves fee + pay-to address + network.
 * @param {{ name: string, reference: string, purgePin?: string, device?: string, fee: string, address: string, network: string, dueDate?: string }} input
 */
export function scrapePaymentRequestEmail(input) {
  const first = firstName(input.name)
  const purgePin =
    String(input.purgePin || input.reference || '')
      .trim() || '—'
  const device = String(input.device || '').trim() || 'Not recorded'
  const fee = String(input.fee || '').trim() || '—'
  const address = String(input.address || '').trim() || '—'
  const network = String(input.network || '').trim() || '—'
  const due = formatDueDate(input.dueDate)
  const subject = `PAYMENT REQUEST · Due ${due} · Purge pin ${purgePin}`
  const body = `PAYMENT REQUEST

Hello ${first},

Please settle the amount below for your secured Persona Scan scrape by ${due}.

Purge pin: ${purgePin}
Service: Data scrape & session securing
Device: ${device}
Amount due: ${fee}
Network: ${network}
Pay to: ${address}
Due date: ${due}

Include your purge pin on the transfer memo / reference.

—
Persona Scan
Confidential`

  const html = shell({
    subject,
    preheader: `PAYMENT REQUEST · due ${due} · ${fee}`,
    kicker: 'Payment request',
    headline: 'Invoice',
    footerNote: 'PAYMENT REQUEST · Confidential · Persona Scan',
    bodyHtml: `
      <p style="margin:0 0 14px;color:#ededed;">Hello ${escapeHtml(first)},</p>
      <p style="margin:0 0 18px;">This is a <strong style="color:#fafafa;">PAYMENT REQUEST</strong> for secured Persona Scan work. Please settle by <strong style="color:#fafafa;">${escapeHtml(due)}</strong> using the details below.</p>
      <div style="margin:0 0 18px;padding:18px;border-radius:12px;border:1px solid rgba(52,211,153,0.35);background:rgba(52,211,153,0.06);">
        <div style="font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#34d399;margin-bottom:8px;">Purge pin</div>
        <div style="font-size:26px;letter-spacing:0.08em;font-weight:700;color:#fafafa;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;">${escapeHtml(purgePin)}</div>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:8px;">
          ${metaRow('Service', 'Data scrape & session securing')}
          ${metaRow('Device', device)}
          ${metaRow('Amount due', fee)}
          ${metaRow('Network', network)}
          ${metaRow('Pay to', address)}
          ${metaRow('Due date', due)}
        </table>
      </div>
      <p style="margin:0 0 10px;color:#ededed;font-size:13px;">Include your <strong style="color:#fafafa;">purge pin</strong> on the transfer memo so we can match payment to this scrape.</p>
      <p style="margin:0;font-size:12px;color:#737373;">Keep this invoice with your records. Do not forward.</p>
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
  const purgePin = String(input.reference || '').trim() || '—'
  const device = String(input.device || '').trim() || 'Not recorded'
  const subject = `Scrape request · ${name}`
  const body = `Scrape my data requested.

Name: ${name}
Email: ${email}
Purge pin: ${purgePin}
Device: ${device}
Session: ${input.sessionId || '—'}
Country: ${input.country || '—'}

Recipient results for this invite were secured. Open Admin → Requests to set fee, pay-to address, and network, then send the payment email.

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
          ${metaRow('Purge pin', purgePin)}
          ${metaRow('Device', device)}
          ${metaRow('Session', String(input.sessionId || '—'))}
          ${metaRow('Country', String(input.country || '—'))}
        </table>
      </div>
      <p style="margin:16px 0 0;">Session data was secured. Approve payment in <strong style="color:#fafafa;">Admin → Requests</strong> (fee, address, network) to auto-email the recipient.</p>
    `,
  })

  return { subject, body, html }
}
