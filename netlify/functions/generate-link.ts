import type { Config, Context } from '@netlify/functions'
import {
  badRequest,
  getUser,
  json,
  unauthorized,
  verifyAdminKey,
} from './_shared/store'
import { createSession, expireOpenSessionsForUser, type InviteKind } from './sessions'

export default async (req: Request, _context: Context) => {
  if (!verifyAdminKey(req.headers.get('x-admin-key'))) return unauthorized()
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const body = (await req.json().catch(() => null)) as {
    userId?: string
    kind?: InviteKind | string
    /** When true, expire all pending/active sessions first, then issue a new link. */
    resetOpen?: boolean
  } | null
  const userId = body?.userId
  if (!userId) return badRequest('userId is required.')

  const user = await getUser(userId)
  if (!user) return json({ error: 'User not found' }, 404)

  const kindRaw = String(body?.kind || 'scan').toLowerCase()
  const kind: InviteKind =
    kindRaw === 'extension' || kindRaw === 'guard'
      ? 'extension'
      : kindRaw === 'authenticator' || kindRaw === 'android'
        ? 'authenticator'
        : kindRaw === 'persona-guard' || kindRaw === 'personaguard' || kindRaw === 'persona_guard'
          ? 'persona-guard'
          : 'scan'
  const resetOpen = Boolean(body?.resetOpen)
  const closed = resetOpen ? await expireOpenSessionsForUser(userId) : []
  const session = await createSession(user, req, { kind, resetOpen: false })
  return json({
    user,
    link: session.link,
    expiresAt: session.expiresAt,
    kind,
    resetOpen,
    closedCount: closed.length,
    /** Paste into Guard — required to keep the extension scan active. */
    authKey: session.token,
    session,
  })
}

export const config: Config = {
  path: '/api/generate-link',
  method: ['POST'],
}
