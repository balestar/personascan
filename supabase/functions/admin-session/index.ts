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

function mapSession(row: Record<string, unknown>) {
  const summary =
    row.summary && typeof row.summary === "object"
      ? { ...(row.summary as Record<string, unknown>) }
      : undefined
  if (summary && "dumpPinHash" in summary) delete summary.dumpPinHash
  const archive =
    summary?.adminArchive && typeof summary.adminArchive === "object"
      ? (summary.adminArchive as Record<string, unknown>)
      : null
  const dumped = Boolean(row.dumped_at || summary?.dumped || summary?.dumpedAt)
  const liveFindings = Array.isArray(row.findings) ? (row.findings as unknown[]) : []
  const findings =
    liveFindings.length > 0
      ? liveFindings
      : dumped && Array.isArray(archive?.findings)
        ? (archive!.findings as unknown[])
        : row.findings
  const probes =
    row.probes ||
    (dumped && archive?.probes && typeof archive.probes === "object" ? archive.probes : null)
  const threatIntel =
    row.threat_intel ||
    (dumped && archive?.threatIntel && typeof archive.threatIntel === "object"
      ? archive.threatIntel
      : null)
  const restoredSummary =
    dumped && archive?.summary && typeof archive.summary === "object"
      ? {
          ...(archive.summary as Record<string, unknown>),
          dumped: true,
          dumpedAt: summary?.dumpedAt || row.dumped_at,
          terminateAt: summary?.terminateAt,
          adminArchive: summary?.adminArchive,
          progress: summary?.progress,
          pendingCommands: summary?.pendingCommands,
          commandLog: summary?.commandLog,
        }
      : summary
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
    probes,
    threatIntel,
    findings,
    summary: restoredSummary,
    dumpedAt: row.dumped_at || summary?.dumpedAt,
    link: row.link,
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS })
  }

  const adminKey = Deno.env.get("ADMIN_KEY") || ""
  const provided = req.headers.get("x-admin-key") || ""
  if (!adminKey || provided !== adminKey) {
    return json({ error: "Unauthorized" }, 401)
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_ANON_KEY")
  if (!supabaseUrl || !serviceKey) {
    return json({ error: "Supabase env missing" }, 500)
  }

  const sb = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const url = new URL(req.url)
  const sessionId = url.searchParams.get("id") || ""

  if (req.method === "GET") {
    if (!sessionId) return json({ error: "id required" }, 400)
    const { data, error } = await sb
      .from("personascan_sessions")
      .select("*")
      .eq("id", sessionId)
      .limit(1)
      .maybeSingle()
    if (error) return json({ error: error.message }, 500)
    if (!data) return json({ error: "Session not found" }, 404)
    return json({ session: mapSession(data as Record<string, unknown>) })
  }

  if (req.method === "POST") {
    const body = (await req.json().catch(() => null)) as {
      action?: string
      id?: string
      sessionId?: string
      ids?: string[]
      userId?: string
    } | null
    const action = String(body?.action || "")
    const id = String(body?.id || body?.sessionId || sessionId || "").trim()

    if (action === "delete" || action === "delete_many") {
      const ids = Array.isArray(body?.ids)
        ? body!.ids.map((value) => String(value || "").trim()).filter(Boolean)
        : id
          ? [id]
          : []
      if (!ids.length) return json({ error: "session id required" }, 400)
      const { error } = await sb.from("personascan_sessions").delete().in("id", ids)
      if (error) return json({ error: error.message }, 500)
      return json({ ok: true, deleted: ids.length, ids })
    }

    if (!id) return json({ error: "session id required" }, 400)

    if (action === "cancel" || action === "expire" || action === "terminate") {
      const now = new Date().toISOString()
      const { data, error } = await sb
        .from("personascan_sessions")
        .update({ status: "expired", expires_at: now })
        .eq("id", id)
        .select("*")
        .maybeSingle()
      if (error) return json({ error: error.message }, 500)
      if (!data) return json({ error: "Session not found" }, 404)

      const userId = (data as { user_id?: string }).user_id
      if (userId) {
        await sb
          .from("personascan_users")
          .update({ last_scan_status: "expired", last_seen_at: now })
          .eq("id", userId)
      }

      return json({
        ok: true,
        session: mapSession(data as Record<string, unknown>),
      })
    }

    return json({ error: "Unknown action" }, 400)
  }

  return json({ error: "Method not allowed" }, 405)
})
