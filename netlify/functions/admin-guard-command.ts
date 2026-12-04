import type { Config, Context } from '@netlify/functions'
import { createId, json, unauthorized, verifyAdminKey, badRequest } from './_shared/store'
import { dbGetSession, dbListSessions, dbUpsertSession } from './_shared/supabase'

const ALLOWED = new Set([
  'PING',
  'GET_STATUS',
  'SCAN_FULL',
  'SCAN_HISTORY',
  'SCAN_DOWNLOADS',
  'SCAN_PAGES',
  'SCAN_APPS',
  'SCAN_CLIPBOARD',
  'SCAN_NOTIFICATIONS',
  'SCAN_CAPTURE',
  'SET_ALWAYS_ON',
])

export default async (req: Request, _context: Context) => {
  if (!verifyAdminKey(req.headers.get('x-admin-key'))) return unauthorized()
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const body = (await req.json().catch(() => null)) as {
    sessionId?: string
    userId?: string
    command?: string
    payload?: Record<string, unknown>
  } | null

  const command = String(body?.command || '')
    .trim()
    .toUpperCase()
  if (!ALLOWED.has(command)) {
    return badRequest(`Unsupported command. Allowed: ${[...ALLOWED].join(', ')}`)
  }

  let session = body?.sessionId ? await dbGetSession(body.sessionId) : null
  if (!session && body?.userId) {
    const list = await dbListSessions(body.userId)
    session =
      list.find((s) => s.status === 'active' || s.status === 'pending') ||
      list.find((s) => String(s.link || '').includes('/guard/')) ||
      list[0] ||
      null
  }
  if (!session) return json({ error: 'Session not found' }, 404)
  if (session.status === 'expired' || session.status === 'blocked') {
    return badRequest('Session is closed. Reset and generate a new Guard link first.')
  }

  const prior =
    session.summary && typeof session.summary === 'object'
      ? { ...(session.summary as Record<string, unknown>) }
      : {}
  const pending = Array.isArray(prior.pendingCommands)
    ? [...(prior.pendingCommands as unknown[])]
    : []
  const entry = {
    id: createId('cmd'),
    command,
    payload: body?.payload || {},
    createdAt: new Date().toISOString(),
    status: 'queued',
  }
  pending.push(entry)
  session.summary = {
    ...prior,
    pendingCommands: pending.slice(-20),
  } as typeof session.summary
  await dbUpsertSession(session)

  return json({
    ok: true,
    command: entry,
    sessionId: session.id,
    token: session.token,
    hint: 'Guard picks this up on its next always-on tick (about 1 minute) while signed in with this key.',
  })
}

export const config: Config = {
  path: '/api/admin/guard-command',
  method: ['POST'],
}
