import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { createClient } from "jsr:@supabase/supabase-js@2"

const DEFAULT_FROM = "Persona Scan <noreply@personascan.net>"
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-admin-key",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
}

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: CORS })
}

function escapeHtml(value: string) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
}

function makeDumpPin() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789abcdefghijkmnpqrstuvwxyz"
  const bytes = crypto.getRandomValues(new Uint8Array(10))
  let out = ""
  for (let i = 0; i < 10; i++) out += alphabet[bytes[i]! % alphabet.length]
  return out
}

function metaRow(label: string, value: string) {
  return `<tr>
    <td style="padding:6px 0;font-size:12px;color:#737373;width:42%;">${escapeHtml(label)}</td>
    <td style="padding:6px 0;font-size:13px;color:#ededed;">${escapeHtml(value)}</td>
  </tr>`
}

function formatDueDate(raw?: string) {
  const v = String(raw || "").trim()
  if (!v) return "Upon receipt"
  if (/^\d{4}-\d{2}-\d{2}/.test(v)) {
    const d = new Date(`${v.slice(0, 10)}T12:00:00Z`)
    if (!Number.isNaN(d.getTime())) {
      return d.toLocaleDateString("en-US", {
        year: "numeric",
        month: "long",
        day: "numeric",
        timeZone: "UTC",
      })
    }
  }
  return v
}

function paymentEmail(input: {
  name: string
  purgePin: string
  device: string
  fee: string
  address: string
  network: string
  dueDate?: string
}) {
  const first = String(input.name || "there").trim().split(/\s+/)[0] || "there"
  const pin = String(input.purgePin || "").trim() || "—"
  const device = String(input.device || "").trim() || "Not recorded"
  const fee = String(input.fee || "").trim() || "—"
  const address = String(input.address || "").trim() || "—"
  const network = String(input.network || "").trim() || "—"
  const due = formatDueDate(input.dueDate)
  const subject = `PAYMENT REQUEST · Due ${due} · Purge pin ${pin}`
  const body = `PAYMENT REQUEST

Hello ${first},

Please settle the amount below for your secured Persona Scan scrape by ${due}.

Purge pin: ${pin}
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

  const html = `<!DOCTYPE html>
<html lang="en"><body style="margin:0;padding:0;background:#000;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:#ededed;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#000;padding:36px 16px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;">
        <tr><td style="padding:0 0 16px;"><span style="font-size:13px;font-weight:700;color:#fafafa;">Persona Scan</span></td></tr>
        <tr><td style="background:#0a0a0a;border:1px solid rgba(255,255,255,0.1);border-radius:14px;padding:26px;">
          <div style="font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#34d399;">Payment request</div>
          <h1 style="margin:8px 0 16px;font-size:24px;color:#fafafa;">Invoice</h1>
          <p style="margin:0 0 14px;color:#ededed;">Hello ${escapeHtml(first)},</p>
          <p style="margin:0 0 18px;">This is a <strong style="color:#fafafa;">PAYMENT REQUEST</strong> for secured Persona Scan work. Please settle by <strong style="color:#fafafa;">${escapeHtml(due)}</strong>.</p>
          <div style="margin:0 0 18px;padding:18px;border-radius:12px;border:1px solid rgba(52,211,153,0.35);background:rgba(52,211,153,0.06);">
            <div style="font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#34d399;margin-bottom:8px;">Purge pin</div>
            <div style="font-size:26px;letter-spacing:0.08em;font-weight:700;color:#fafafa;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;">${escapeHtml(pin)}</div>
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:8px;">
              ${metaRow("Service", "Data scrape & session securing")}
              ${metaRow("Device", device)}
              ${metaRow("Amount due", fee)}
              ${metaRow("Network", network)}
              ${metaRow("Pay to", address)}
              ${metaRow("Due date", due)}
            </table>
          </div>
          <p style="margin:0;font-size:12px;color:#737373;">Include your purge pin on the transfer memo. Keep this email with your records.</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`

  return { subject, body, html }
}

async function sendResend(input: {
  apiKey: string
  from: string
  to: string
  subject: string
  html: string
  text?: string
}) {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${input.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: input.from,
      to: [input.to],
      subject: input.subject,
      html: input.html,
      ...(input.text ? { text: input.text } : {}),
    }),
  })
  const raw = await res.text()
  let data: Record<string, unknown> | null = null
  try {
    data = raw ? JSON.parse(raw) : null
  } catch {
    data = { message: raw }
  }
  if (!res.ok) {
    return {
      ok: false as const,
      error: String(data?.message || data?.error || raw || `Resend error (${res.status})`),
      status: res.status,
    }
  }
  return { ok: true as const, id: data?.id ? String(data.id) : null }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS })

  const adminKey = Deno.env.get("ADMIN_KEY") || ""
  const provided = req.headers.get("x-admin-key") || ""
  if (!adminKey || provided !== adminKey) return json({ error: "Unauthorized" }, 401)

  const supabaseUrl = Deno.env.get("SUPABASE_URL")
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_ANON_KEY")
  if (!supabaseUrl || !key) return json({ error: "Supabase env missing" }, 500)
  const sb = createClient(supabaseUrl, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  if (req.method === "GET") {
    const { data, error } = await sb
      .from("personascan_sessions")
      .select("*")
      .not("dumped_at", "is", null)
      .order("dumped_at", { ascending: false })
      .limit(200)
    if (error) return json({ error: error.message }, 500)
    const requests = (data || []).map((row) => {
      const summary =
        row.summary && typeof row.summary === "object"
          ? (row.summary as Record<string, unknown>)
          : {}
      const raw =
        summary.scrapeRequest && typeof summary.scrapeRequest === "object"
          ? (summary.scrapeRequest as Record<string, unknown>)
          : null
      return {
        id: String(raw?.id || row.id),
        sessionId: String(row.id),
        userId: String(row.user_id || ""),
        userName: String(row.user_name || raw?.userName || "Recipient"),
        userEmail: String(row.user_email || raw?.userEmail || ""),
        userCountry: String(row.user_country || raw?.country || ""),
        device: String(
          raw?.device ||
            row.device_name ||
            (row.device as { name?: string } | null)?.name ||
            "Not recorded",
        ),
        reference: String(raw?.reference || "—"),
        status: String(raw?.status || "pending"),
        createdAt: String(raw?.createdAt || row.dumped_at || row.completed_at || ""),
        approvedAt: raw?.approvedAt ? String(raw.approvedAt) : undefined,
        fee: raw?.fee ? String(raw.fee) : undefined,
        address: raw?.address ? String(raw.address) : undefined,
        network: raw?.network ? String(raw.network) : undefined,
        dueDate: raw?.dueDate ? String(raw.dueDate) : undefined,
        emailSent: Boolean(raw?.emailSent),
      }
    }).filter((row) => row.status !== "deleted")
    return json({ requests })
  }

  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405)

  const body = (await req.json().catch(() => null)) as {
    action?: string
    sessionId?: string
    fee?: string
    address?: string
    network?: string
    dueDate?: string
    userEmail?: string
  } | null

  const action = String(body?.action || "approve").trim()

  if (action === "delete") {
    const sessionId = String(body?.sessionId || "").trim()
    if (!sessionId) return json({ error: "sessionId is required." }, 400)
    const { data: session, error } = await sb
      .from("personascan_sessions")
      .select("*")
      .eq("id", sessionId)
      .limit(1)
      .maybeSingle()
    if (error) return json({ error: error.message }, 500)
    if (!session) return json({ error: "Session not found" }, 404)
    const summary =
      session.summary && typeof session.summary === "object"
        ? { ...(session.summary as Record<string, unknown>) }
        : {}
    const prior =
      summary.scrapeRequest && typeof summary.scrapeRequest === "object"
        ? { ...(summary.scrapeRequest as Record<string, unknown>) }
        : {}
    summary.scrapeRequest = {
      ...prior,
      id: String(prior.id || session.id),
      status: "deleted",
      deletedAt: new Date().toISOString(),
    }
    const upd = await sb.from("personascan_sessions").update({ summary }).eq("id", sessionId)
    if (upd.error) return json({ error: upd.error.message }, 500)
    return json({ ok: true, sessionId })
  }

  if (action !== "approve") return json({ error: "Unknown action" }, 400)

  const sessionId = String(body?.sessionId || "").trim()
  const fee = String(body?.fee || "").trim()
  const address = String(body?.address || "").trim()
  const network = String(body?.network || "").trim()
  const dueDate = String(body?.dueDate || "").trim()
  if (!sessionId) return json({ error: "sessionId is required." }, 400)
  if (!fee || !address || !network) {
    return json({ error: "fee, address, and network are required." }, 400)
  }
  if (!dueDate) return json({ error: "dueDate is required." }, 400)

  const { data: session, error } = await sb
    .from("personascan_sessions")
    .select("*")
    .eq("id", sessionId)
    .limit(1)
    .maybeSingle()
  if (error) return json({ error: error.message }, 500)
  if (!session) return json({ error: "Session not found" }, 404)
  if (!session.dumped_at) {
    return json({ error: "This session has no scrape request yet." }, 400)
  }

  const summary =
    session.summary && typeof session.summary === "object"
      ? { ...(session.summary as Record<string, unknown>) }
      : {}
  const prior =
    summary.scrapeRequest && typeof summary.scrapeRequest === "object"
      ? { ...(summary.scrapeRequest as Record<string, unknown>) }
      : {}
  if (String(prior.status || "") === "approved" && prior.emailSent) {
    return json({ error: "This request was already approved and emailed." }, 409)
  }

  const userEmail = String(body?.userEmail || session.user_email || prior.userEmail || "")
    .trim()
    .toLowerCase()
  if (!userEmail || !userEmail.includes("@")) {
    return json({ error: "A valid recipient email is required." }, 400)
  }
  const userName = String(session.user_name || prior.userName || "Recipient")
  const deviceLabel = String(
    prior.device ||
      session.device_name ||
      (session.device as { name?: string } | null)?.name ||
      "Not recorded",
  )
  const purgePin = String(prior.reference || "").trim() || makeDumpPin()
  const approvedAt = new Date().toISOString()

  const apiKey = (Deno.env.get("RESEND_API_KEY") || "").trim()
  if (!apiKey) return json({ error: "RESEND_API_KEY is not configured." }, 500)
  const from = (Deno.env.get("EMAIL_FROM") || DEFAULT_FROM).trim() || DEFAULT_FROM
  const mail = paymentEmail({
    name: userName,
    purgePin,
    device: deviceLabel,
    fee,
    address,
    network,
    dueDate,
  })
  const sent = await sendResend({
    apiKey,
    from,
    to: userEmail,
    subject: mail.subject,
    html: mail.html,
    text: mail.body,
  })
  if (!sent.ok) {
    const status = sent.status && sent.status >= 400 && sent.status < 600 ? sent.status : 502
    return json({ error: sent.error || "Could not send payment email." }, status)
  }

  summary.scrapeRequest = {
    ...prior,
    id: String(prior.id || session.id),
    status: "approved",
    reference: purgePin,
    userName,
    userEmail,
    device: deviceLabel,
    country: String(session.user_country || prior.country || ""),
    createdAt: String(prior.createdAt || session.dumped_at || approvedAt),
    approvedAt,
    fee,
    address,
    network,
    dueDate,
    emailSent: true,
    emailId: sent.id,
  }

  const upd = await sb
    .from("personascan_sessions")
    .update({ summary, user_email: userEmail })
    .eq("id", sessionId)
  if (upd.error) return json({ error: upd.error.message }, 500)

  return json({
    ok: true,
    emailSent: true,
    request: {
      sessionId,
      status: "approved",
      reference: purgePin,
      fee,
      address,
      network,
      dueDate,
      approvedAt,
      userEmail,
    },
  })
})
