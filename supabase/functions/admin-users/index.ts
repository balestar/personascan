import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { createClient } from "jsr:@supabase/supabase-js@2"

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-admin-key",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
}

const CUSTOM_RESULT_TYPES = [
  { id: "ads_risk", label: "Ads risk" },
  { id: "ad_injection", label: "Ad injection" },
  { id: "bot_presence", label: "Bot presence" },
  { id: "unknown_rpc", label: "Unknown RPC calls" },
  { id: "mobile_ping", label: "Mobile ping" },
  { id: "headless_automation", label: "Headless automation" },
  { id: "clipboard_clipper", label: "Clipboard clipper" },
  { id: "wallet_drainer", label: "Wallet drainer" },
  { id: "session_hijack", label: "Session hijack" },
  { id: "gps_spoofing", label: "GPS spoofing" },
  { id: "vpn_proxy", label: "VPN / proxy" },
  { id: "emulator_root", label: "Emulator / rooted device" },
  { id: "malicious_sideload", label: "Malicious sideload" },
  { id: "sim_swap", label: "SIM swap risk" },
  { id: "credential_stuffing", label: "Credential stuffing" },
  { id: "phishing_kit", label: "Phishing kit" },
  { id: "custom_other", label: "Custom / other" },
] as const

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
  ) as Array<{
    id: string
    type: string
    label?: string
    riskRate?: number
    note?: string
    createdAt?: string
  }>
}

function makeId(prefix: string) {
  const bytes = crypto.getRandomValues(new Uint8Array(8))
  return `${prefix}_${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`
}

function buildCustomResult(body: Record<string, unknown> | null) {
  const type = CUSTOM_RESULT_TYPES.find((t) => t.id === body?.type)
  if (!type) return { error: "Pick a custom result type from the list." }
  const risk = Math.round(Number(body?.riskRate))
  if (!Number.isFinite(risk) || risk < 1 || risk > 100) {
    return { error: "Risk rate must be between 1 and 100." }
  }
  const note = String(body?.note || "").trim().slice(0, 280)
  const customLabel = String(body?.label || "").trim().slice(0, 80)
  return {
    item: {
      id: makeId("cr"),
      type: type.id,
      label: customLabel || type.label,
      riskRate: risk,
      note: note || undefined,
      createdAt: new Date().toISOString(),
    },
  }
}

function buildCustomResults(body: Record<string, unknown> | null) {
  const sharedNote = typeof body?.note === "string" ? body.note : undefined
  const rawItems = Array.isArray(body?.items)
    ? (body!.items as Record<string, unknown>[])
    : body?.type
      ? [body]
      : []
  if (!rawItems.length) return { error: "Select at least one result type." }
  const items = []
  const seen = new Set<string>()
  for (const row of rawItems) {
    const payload = { ...row, note: row?.note || sharedNote }
    const built = buildCustomResult(payload)
    if ("error" in built) return built
    if (seen.has(built.item.type)) continue
    seen.add(built.item.type)
    items.push(built.item)
  }
  if (!items.length) return { error: "Select at least one result type." }
  return { items }
}

function mergeCustomResults(
  existing: ReturnType<typeof parseCustomResults>,
  incoming: Array<{ type: string }>,
) {
  const types = new Set(incoming.map((item) => item.type))
  return [...incoming, ...existing.filter((item) => !types.has(item.type))]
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

  const url = new URL(req.url)
  const userId = String(url.searchParams.get("userId") || "").trim()
  if (!userId) return json({ error: "userId is required." }, 400)

  const { data: user, error } = await sb
    .from("personascan_users")
    .select("id, custom_results")
    .eq("id", userId)
    .limit(1)
    .maybeSingle()
  if (error) return json({ error: error.message }, 500)
  if (!user) return json({ error: "User not found" }, 404)
  const existing = parseCustomResults(user.custom_results)

  if (req.method === "GET") return json({ customResults: existing })

  if (req.method === "POST") {
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const built = buildCustomResults(body)
    if ("error" in built) return json({ error: built.error }, 400)
    const next = mergeCustomResults(existing, built.items)
    const upd = await sb
      .from("personascan_users")
      .update({ custom_results: next })
      .eq("id", userId)
    if (upd.error) return json({ error: upd.error.message }, 500)
    return json({ ok: true, customResults: next }, 201)
  }

  if (req.method === "DELETE") {
    const rid = String(url.searchParams.get("id") || "").trim()
    if (!rid) return json({ error: "Result id is required." }, 400)
    const next = existing.filter((item) => item.id !== rid)
    const upd = await sb
      .from("personascan_users")
      .update({ custom_results: next })
      .eq("id", userId)
    if (upd.error) return json({ error: upd.error.message }, 500)
    return json({ ok: true, customResults: next })
  }

  return json({ error: "Method not allowed" }, 405)
})
