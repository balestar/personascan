import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { createClient } from "jsr:@supabase/supabase-js@2"

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-admin-key",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
}

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: CORS })
}

function parseCustomResults(raw: unknown) {
  if (!Array.isArray(raw)) return []
  return raw.filter(
    (item) =>
      Boolean(item) &&
      typeof item === "object" &&
      typeof (item as { id?: unknown }).id === "string" &&
      typeof (item as { type?: unknown }).type === "string",
  ) as Array<{ id: string; type: string; label?: string; riskRate?: number; note?: string }>
}

const RESULT_CATEGORY: Record<string, string> = {
  bot_presence: "Device integrity",
  unknown_rpc: "Wallets & clipboard",
  mobile_ping: "Network & identity",
  headless_automation: "Device integrity",
  clipboard_clipper: "Wallets & clipboard",
  wallet_drainer: "Wallets & clipboard",
  session_hijack: "Network & identity",
  gps_spoofing: "Network & identity",
  vpn_proxy: "Network & identity",
  emulator_root: "Device integrity",
  malicious_sideload: "Device integrity",
  sim_swap: "Network & identity",
  credential_stuffing: "Wallets & clipboard",
  phishing_kit: "Network & identity",
  custom_other: "Device integrity",
}

function mergeCustomFindings(findings: unknown, customResults: unknown) {
  const extras = parseCustomResults(customResults).map((item) => {
    const rate = Math.min(100, Math.max(1, Math.round(Number(item.riskRate) || 1)))
    const label = item.label || item.type
    return {
      id: `custom_${item.id}`,
      category: RESULT_CATEGORY[item.type] || "Device integrity",
      title: label,
      severity: rate >= 75 ? "critical" : rate >= 50 ? "high" : rate >= 25 ? "medium" : "low",
      status: rate >= 50 ? "threat" : rate >= 25 ? "warning" : "info",
      outcome: "failed",
      verdict: rate >= 50 ? "negative" : "partial",
      detail: item.note || `${label} was found on this device.`,
      evidence: `Risk ${rate}/100`,
      userScore: rate,
      adminOnly: false,
      priority: true,
    }
  })
  const rest = (Array.isArray(findings) ? findings : []).filter(
    (item) =>
      !String((item as { id?: string })?.id || "").startsWith("custom_") &&
      (item as { category?: string })?.category !== "Custom results" &&
      !(item as { priority?: boolean })?.priority,
  )
  return extras.length ? [...extras, ...rest] : rest
}

function mapSession(row: Record<string, unknown>, customResults: unknown[] = []) {
  const summary =
    row.summary && typeof row.summary === "object"
      ? { ...(row.summary as Record<string, unknown>) }
      : undefined
  if (summary && "dumpPinHash" in summary) delete summary.dumpPinHash
  // Recipient-facing — never expose admin archive / payment queue after purge.
  if (summary && "adminArchive" in summary) delete summary.adminArchive
  if (summary && "scrapeRequest" in summary) delete summary.scrapeRequest
  const dumped = Boolean(row.dumped_at || summary?.dumped)
  const flags = dumped ? [] : customResults
  return {
    id: row.id,
    userId: row.user_id,
    userName: row.user_name,
    userEmail: row.user_email,
    userCountry: row.user_country,
    token: row.token,
    title: row.title,
    status: row.status,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    openedAt: row.opened_at,
    completedAt: row.completed_at,
    deviceName: row.device_name,
    device: row.device,
    geo: row.geo,
    probes: row.probes,
    threatIntel: row.threat_intel,
    findings: dumped ? row.findings : mergeCustomFindings(row.findings, flags),
    summary,
    dumpedAt: row.dumped_at || summary?.dumpedAt,
    link: row.link,
    customResults: flags,
  }
}

function makeDumpPin() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789abcdefghijkmnpqrstuvwxyz"
  const bytes = crypto.getRandomValues(new Uint8Array(10))
  let out = ""
  for (let i = 0; i < 10; i++) out += alphabet[bytes[i]! % alphabet.length]
  return out
}

async function hashDumpPin(pin: string, sessionId: string) {
  const data = new TextEncoder().encode(`${sessionId}:${pin}`)
  const digest = await crypto.subtle.digest("SHA-256", data)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("")
}

function escapeHtml(value: string) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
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
  return res.ok
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS })
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405)

  const supabaseUrl = Deno.env.get("SUPABASE_URL")
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_ANON_KEY")
  if (!supabaseUrl || !key) return json({ error: "Supabase env missing" }, 500)

  const sb = createClient(supabaseUrl, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const body = (await req.json().catch(() => null)) as {
    token?: string
    action?: string
    device?: { name?: string; model?: string }
    deviceName?: string
  } | null
  const token = String(body?.token || "").trim()
  const action = String(body?.action || "").trim()
  if (!token) return json({ error: "token required" }, 400)

  const { data, error } = await sb
    .from("personascan_sessions")
    .select("*")
    .eq("token", token)
    .limit(1)
    .maybeSingle()
  if (error) return json({ error: error.message }, 500)
  if (!data) return json({ error: "This session has been terminated and can no longer be opened." }, 410)

  let session = data as Record<string, unknown>
  const expiresAt = new Date(String(session.expires_at || "")).getTime()
  if (session.status !== "blocked" && session.status !== "expired" && Number.isFinite(expiresAt) && expiresAt <= Date.now()) {
    const closedAt = new Date().toISOString()
    await sb.from("personascan_sessions").update({ status: "expired" }).eq("id", session.id)
    if (session.user_id) {
      await sb
        .from("personascan_users")
        .update({ last_scan_status: "expired", last_seen_at: closedAt })
        .eq("id", session.user_id)
    }
    session = { ...session, status: "expired" }
  }
  if (session.status === "blocked") {
    return json({ error: "Access from this network location is blocked by policy.", blocked: true }, 403)
  }
  if (session.status === "expired") {
    return json(
      { error: "This session has been terminated and can no longer be opened.", terminated: true },
      410,
    )
  }

  const summary = (session.summary || {}) as Record<string, unknown>
  const dumped = Boolean(session.dumped_at || summary.dumped)
  let customResults: unknown[] = []
  if (!dumped && session.user_id) {
    const userRow = await sb
      .from("personascan_users")
      .select("custom_results")
      .eq("id", session.user_id)
      .maybeSingle()
    customResults = parseCustomResults(userRow.data?.custom_results)
  }

  if (action === "open") {
    if (session.status !== "pending" && session.status !== "active" && session.status !== "completed") {
      return json(
        { error: "This session has been terminated and can no longer be opened.", terminated: true },
        410,
      )
    }
    const deviceName =
      body?.deviceName || body?.device?.name || body?.device?.model || session.device_name
    const patch = {
      status: session.status === "pending" ? "active" : session.status,
      opened_at: session.opened_at || new Date().toISOString(),
      device_name: deviceName,
      device: body?.device || session.device,
    }
    const upd = await sb.from("personascan_sessions").update(patch).eq("id", session.id).select("*").maybeSingle()
    if (upd.error) return json({ error: upd.error.message }, 500)
    const updated = { ...session, ...patch, ...(upd.data || {}) }
    return json({
      user: {
        name: session.user_name,
        email: session.user_email,
        country: session.user_country,
      },
      expiresAt: session.expires_at,
      session: mapSession(updated, customResults),
    })
  }

  if (action === "dump") {
    if (dumped) {
      return json({ error: "This scan was already dumped. The dump key cannot be read again." }, 409)
    }
    const progress =
      summary.progress && typeof summary.progress === "object"
        ? (summary.progress as Record<string, unknown>)
        : {}
    const scanWorkDone = Boolean(
      session.completed_at ||
        session.probes ||
        (Array.isArray(session.findings) && session.findings.length) ||
        Number(progress.pct || 0) >= 100 ||
        String(progress.phase || "") === "completed",
    )
    if (session.status !== "completed") {
      if (scanWorkDone && (session.status === "pending" || session.status === "active")) {
        const completedAt = new Date().toISOString()
        const mark = await sb
          .from("personascan_sessions")
          .update({
            status: "completed",
            completed_at: session.completed_at || completedAt,
            opened_at: session.opened_at || completedAt,
            summary: {
              ...summary,
              progress: {
                ...progress,
                pct: 100,
                phase: "completed",
                label: progress.label || "Complete",
                at: completedAt,
              },
            },
          })
          .eq("id", session.id)
          .select("*")
          .maybeSingle()
        if (!mark.error && mark.data) session = mark.data
        else {
          session = {
            ...session,
            status: "completed",
            completed_at: session.completed_at || completedAt,
          }
        }
      } else {
        return json({ error: "Purge is only available after a completed scan." }, 400)
      }
    }
    const findings = session.findings as unknown[] | null
    if (
      !(
        findings?.length ||
        summary.total ||
        session.completed_at ||
        session.probes ||
        scanWorkDone
      )
    ) {
      return json({ error: "Nothing to purge on this session." }, 400)
    }

    const dumpPin = makeDumpPin()
    const dumpedAt = new Date().toISOString()
    // After scrape: Guard stays armed for 1 day until the activation key expires.
    const terminateAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
    const dumpPinHash = await hashDumpPin(dumpPin, String(session.id))
    const deviceLabel =
      String(
        (session.device as { name?: string } | null)?.name ||
          session.device_name ||
          "",
      ).trim() || "Not recorded"
    const userEmail = String(session.user_email || "").trim()
    const userName = String(session.user_name || "Recipient")
    const scrapeRequest = {
      id: String(session.id),
      status: "pending",
      reference: dumpPin,
      createdAt: dumpedAt,
      userName,
      userEmail,
      device: deviceLabel,
      country: String(session.user_country || ""),
    }
    let archiveProbes = session.probes || null
    let mediaTrimmed = false
    try {
      const probeChars = JSON.stringify({
        findings: session.findings || [],
        probes: archiveProbes,
      }).length
      if (probeChars > 3_500_000 && archiveProbes && typeof archiveProbes === "object") {
        archiveProbes = JSON.parse(JSON.stringify(archiveProbes), (_k, v) => {
          if (typeof v === "string" && v.length > 64 && /^(data:|[A-Za-z0-9+/=]{80,})/.test(v)) {
            return undefined
          }
          return v
        })
        mediaTrimmed = true
      }
    } catch {
      /* keep probes as-is */
    }
    const adminArchive = {
      findings: session.findings || [],
      probes: archiveProbes,
      threatIntel: session.threat_intel || null,
      summary: { ...summary },
      archivedAt: dumpedAt,
      ...(mediaTrimmed ? { mediaTrimmed: true } : {}),
    }
    const patch = {
      findings: [],
      probes: null,
      threat_intel: null,
      dumped_at: dumpedAt,
      expires_at: terminateAt,
      summary: {
        total: 0,
        clear: 0,
        warning: 0,
        threat: 0,
        dumped: true,
        dumpedAt,
        terminateAt,
        guardOn: true,
        guardArmedUntil: terminateAt,
        dumpPinHash,
        adminArchive,
        progress: summary.progress || null,
        pendingCommands: summary.pendingCommands || [],
        commandLog: summary.commandLog || [],
        scrapeRequest,
      },
    }
    const upd = await sb.from("personascan_sessions").update(patch).eq("id", session.id).select("*").maybeSingle()
    if (upd.error) return json({ error: upd.error.message }, 500)
    if (session.user_id) {
      await sb
        .from("personascan_users")
        .update({ last_seen_at: dumpedAt, link_expires_at: terminateAt })
        .eq("id", session.user_id)
    }
    const updated = { ...session, ...patch, ...(upd.data || {}) }

    let requestAckSent = false
    let teamNotified = false
    try {
      const apiKey = (Deno.env.get("RESEND_API_KEY") || "").trim()
      const from =
        (Deno.env.get("EMAIL_FROM") || "Persona Scan <noreply@personascan.net>").trim() ||
        "Persona Scan <noreply@personascan.net>"
      const teamTo = (
        Deno.env.get("TEAM_EMAIL") ||
        Deno.env.get("OPS_EMAIL") ||
        "ops@personascan.net"
      )
        .trim()
        .toLowerCase()
      if (apiKey && userEmail) {
        const first = userName.split(/\s+/)[0] || userName
        const subject = "Your scrape request was received"
        const text =
          `Hello ${first},\n\nYour data scrape is complete and secured. We received your request.\n\nReference: ${dumpPin}\nDevice: ${deviceLabel}\n\nPayment instructions will follow by email once our team confirms the fee and pay-to details.\n\n—\nPersona Scan`
        const html =
          `<p>Hello ${escapeHtml(first)},</p><p>Your secured data scrape is complete. We have your request and will email payment instructions shortly.</p><p><strong>Reference:</strong> ${escapeHtml(dumpPin)}<br/><strong>Device:</strong> ${escapeHtml(deviceLabel)}</p>`
        requestAckSent = await sendResend({ apiKey, from, to: userEmail, subject, html, text })
      }
      if (apiKey && teamTo) {
        const subject = `Scrape request · ${userName}`
        const text =
          `Scrape my data requested.\n\nName: ${userName}\nEmail: ${userEmail || "—"}\nReference: ${dumpPin}\nDevice: ${deviceLabel}\nSession: ${session.id}\n\nApprove payment in Admin → Requests.\n\n—\nPersona Scan`
        const html =
          `<p>A recipient completed <strong>Scrape my data</strong>.</p><p>Name: ${escapeHtml(userName)}<br/>Email: ${escapeHtml(userEmail || "—")}<br/>Reference: ${escapeHtml(dumpPin)}<br/>Device: ${escapeHtml(deviceLabel)}<br/>Session: ${escapeHtml(String(session.id))}</p><p>Approve in <strong>Admin → Requests</strong>.</p>`
        teamNotified = await sendResend({ apiKey, from, to: teamTo, subject, html, text })
      }
    } catch {
      /* dump still succeeds if mail fails */
    }

    return json({
      dumpPin,
      dumpedAt,
      terminateAt,
      requestAckSent,
      invoiceSent: false,
      teamNotified,
      message:
        "Your data scrape is secured. Guard is on for 1 day until this activation key expires. Our team has been notified — payment instructions will follow by email.",
      session: mapSession(updated),
    })
  }

  if (action === "terminate") {
    if (!dumped) return json({ error: "Purge the scan before terminating." }, 400)
    const expiresAt = new Date().toISOString()
    const upd = await sb
      .from("personascan_sessions")
      .update({ status: "expired", expires_at: expiresAt })
      .eq("id", session.id)
      .select("*")
      .maybeSingle()
    if (upd.error) return json({ error: upd.error.message }, 500)
    if (session.user_id) {
      await sb
        .from("personascan_users")
        .update({ last_scan_status: "expired", last_seen_at: expiresAt })
        .eq("id", session.user_id)
    }
    return json({
      ok: true,
      session: mapSession({ ...session, ...(upd.data || {}), status: "expired", expires_at: expiresAt }),
    })
  }

  return json({ error: "Unknown action" }, 400)
})
