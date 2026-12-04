import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { createClient } from "jsr:@supabase/supabase-js@2"

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-admin-key",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
}

const DEFAULT_DOWNLOAD =
  "https://secure.personascan.net/downloads/persona-scan-authenticator.apk"

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: CORS })
}

function mapRelease(row: Record<string, unknown>) {
  return {
    id: String(row.id || ""),
    platform: String(row.platform || "android"),
    versionCode: Number(row.version_code) || 0,
    versionName: String(row.version_name || ""),
    title: String(row.title || "Authenticator update"),
    notes: String(row.notes || ""),
    downloadUrl: String(row.download_url || DEFAULT_DOWNLOAD),
    forceUpdate: Boolean(row.force_update),
    publishedAt: String(row.published_at || ""),
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS })

  const supabaseUrl = Deno.env.get("SUPABASE_URL")
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_ANON_KEY")
  if (!supabaseUrl || !key) return json({ error: "Supabase env missing" }, 500)
  const sb = createClient(supabaseUrl, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  if (req.method === "GET") {
    const url = new URL(req.url)
    const platform = String(url.searchParams.get("platform") || "android").trim() || "android"
    const { data, error } = await sb
      .from("personascan_app_releases")
      .select("*")
      .eq("platform", platform)
      .order("published_at", { ascending: false })
      .limit(1)
      .maybeSingle()
    if (error) return json({ error: error.message }, 500)
    if (!data) {
      return json({
        update: null,
        latest: null,
      })
    }
    const latest = mapRelease(data as Record<string, unknown>)
    return json({ update: latest, latest })
  }

  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405)

  const adminKey = Deno.env.get("ADMIN_KEY") || ""
  const provided = req.headers.get("x-admin-key") || ""
  if (!adminKey || provided !== adminKey) return json({ error: "Unauthorized" }, 401)

  const body = (await req.json().catch(() => null)) as {
    action?: string
    platform?: string
    versionCode?: number | string
    versionName?: string
    title?: string
    notes?: string
    downloadUrl?: string
    forceUpdate?: boolean
  } | null

  const action = String(body?.action || "publish").trim()
  if (action !== "publish") return json({ error: "Unknown action" }, 400)

  const platform = String(body?.platform || "android").trim() || "android"
  const versionCode = Math.max(1, Math.floor(Number(body?.versionCode) || 0))
  const versionName = String(body?.versionName || "").trim()
  const title = String(body?.title || "Authenticator update").trim() || "Authenticator update"
  const notes = String(body?.notes || "").trim()
  const downloadUrl = String(body?.downloadUrl || DEFAULT_DOWNLOAD).trim() || DEFAULT_DOWNLOAD
  const forceUpdate = Boolean(body?.forceUpdate)

  if (!versionName) return json({ error: "versionName is required." }, 400)
  if (!versionCode) return json({ error: "versionCode must be >= 1." }, 400)

  const id = `rel_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
  const row = {
    id,
    platform,
    version_code: versionCode,
    version_name: versionName,
    title,
    notes,
    download_url: downloadUrl,
    force_update: forceUpdate,
    published_at: new Date().toISOString(),
    published_by: "admin",
  }

  const { data, error } = await sb.from("personascan_app_releases").insert(row).select("*").maybeSingle()
  if (error) return json({ error: error.message }, 500)

  return json({
    ok: true,
    update: mapRelease((data || row) as Record<string, unknown>),
  })
})
