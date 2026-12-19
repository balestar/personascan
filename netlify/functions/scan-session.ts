import { createHash, randomInt } from 'node:crypto'
import type { Config, Context } from '@netlify/functions'
import {
  badRequest,
  clientIpFromRequest,
  createId,
  isGeoBlocked,
  json,
  lookupGeo,
  resolveToken,
  saveUser,
} from './_shared/store'
import { buildFindingsFromProbes } from './_shared/findings-from-probes.mjs'
import { dualVerifyFindings, summarizeDual } from './_shared/dual-verify.mjs'
import { runThreatIntel } from './_shared/threat-intel.mjs'
import { getSessionRecord, saveSessionRecord } from './sessions'
import { mergeCustomFindings } from './_shared/custom-results.mjs'

function hashDumpPin(pin: string, sessionId: string) {
  return createHash('sha256').update(`${sessionId}:${pin}`).digest('hex')
}

function makeDumpPin() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789abcdefghijkmnpqrstuvwxyz'
  let out = ''
  for (let i = 0; i < 10; i++) out += alphabet[randomInt(0, alphabet.length)]
  return out
}

function publicSession<T extends Record<string, unknown>>(
  session: T,
  customResults: unknown[] = [],
): T {
  const summary = session.summary && typeof session.summary === 'object'
    ? { ...(session.summary as Record<string, unknown>) }
    : undefined
  if (summary && 'dumpPinHash' in summary) delete summary.dumpPinHash
  if (summary && 'adminArchive' in summary) delete summary.adminArchive
  if (summary && 'scrapeRequest' in summary) delete summary.scrapeRequest
  const dumped = Boolean(
    (session as { dumpedAt?: string }).dumpedAt || (summary as { dumped?: boolean } | undefined)?.dumped,
  )
  const flags = dumped ? [] : customResults
  return {
    ...session,
    summary,
    dumpedAt: (session as { dumpedAt?: string }).dumpedAt || (summary?.dumpedAt as string | undefined),
    customResults: flags,
    findings: dumped
      ? ((session as { findings?: unknown[] }).findings || [])
      : mergeCustomFindings((session as { findings?: unknown[] }).findings, flags),
  } as T
}

function detectDeviceName(ua = '', platform = '') {
  let device = 'Unknown device'
  if (/iPhone/i.test(ua)) device = 'iPhone'
  else if (/iPad/i.test(ua)) device = 'iPad'
  else if (/Android/i.test(ua) && /Mobile/i.test(ua)) device = 'Android phone'
  else if (/Android/i.test(ua)) device = 'Android tablet'
  else if (/Macintosh|Mac OS X/i.test(ua)) device = 'Mac'
  else if (/Windows/i.test(ua)) device = 'Windows PC'
  else if (/CrOS/i.test(ua)) device = 'Chromebook'
  else if (/Linux/i.test(ua)) device = 'Linux device'
  else if (platform) device = platform

  let browser = 'Browser'
  if (/Edg\//i.test(ua)) browser = 'Edge'
  else if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) browser = 'Chrome'
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Safari'
  else if (/Firefox/i.test(ua)) browser = 'Firefox'
  else if (/Opera|OPR\//i.test(ua)) browser = 'Opera'

  return `${device} · ${browser}`
}

export default async (req: Request, context: Context) => {
  const token = context.params.token
  if (!token) return badRequest('Missing scan token.')

  const resolved = await resolveToken(token)
  if (!resolved?.sessionId) {
    return json({ error: 'This session has been terminated and can no longer be opened.' }, 410)
  }

  let session = await getSessionRecord(resolved.sessionId)
  if (!session) {
    return json({ error: 'This session has been terminated and can no longer be opened.' }, 410)
  }

  const { user } = resolved

  if (
    session.status === 'expired' ||
    new Date(session.expiresAt).getTime() <= Date.now()
  ) {
    session.status = 'expired'
    await saveSessionRecord(session)
    user.lastScanStatus = 'expired'
    await saveUser(user)
    return json(
      { error: 'This session has been terminated and can no longer be opened.', terminated: true },
      410,
    )
  }

  const ip = clientIpFromRequest(req)
  const geo = await lookupGeo(ip)

  if (await isGeoBlocked(ip, geo.countryCode)) {
    session.status = 'blocked'
    session.geo = geo
    await saveSessionRecord(session)
    user.lastScanStatus = 'blocked'
    user.lastSeenAt = new Date().toISOString()
    user.lastIp = ip
    await saveUser(user)
    return json(
      { error: 'Access from this network location is blocked by policy.', blocked: true },
      403,
    )
  }

  if (req.method === 'GET') {
    return json({
      user: { name: user.name, email: user.email, country: user.country },
      expiresAt: session.expiresAt,
      session: publicSession(session as unknown as Record<string, unknown>, user.customResults || []),
    })
  }

  if (req.method === 'POST') {
    const body = (await req.json().catch(() => ({}))) as {
      action?: string
      acceptedTerms?: boolean
      probes?: Record<string, unknown>
      pct?: number
      label?: string
      phase?: string
      extensionConnected?: boolean
      commandId?: string
      command?: string
      ok?: boolean
      result?: unknown
      error?: string
      device?: {
        name?: string
        model?: string
        userAgent?: string
        platform?: string
        language?: string
        screen?: string
        timezoneOffset?: number
      }
      clientHints?: {
        platform?: string
        language?: string
        timezoneOffset?: number
      }
    }

    const action = body.action || (body.acceptedTerms ? 'scan' : 'open')
    const ua = req.headers.get('user-agent') || body.device?.userAgent || ''
    const deviceName =
      body.device?.name || detectDeviceName(ua, body.device?.platform || body.clientHints?.platform || '')

    if (action === 'open') {
      session.openedAt = session.openedAt || new Date().toISOString()
      session.deviceName = deviceName
      session.title = deviceName
      session.device = {
        name: deviceName,
        model: body.device?.model,
        userAgent: ua,
        platform: body.device?.platform,
        language: body.device?.language,
        screen: body.device?.screen,
        timezoneOffset: body.device?.timezoneOffset,
      }
      session.geo = geo
      if (session.status === 'pending') session.status = 'active'
      const priorSummary =
        session.summary && typeof session.summary === 'object'
          ? { ...(session.summary as Record<string, unknown>) }
          : {}
      session.summary = {
        ...priorSummary,
        progress: {
          pct: 0,
          label: 'Link opened',
          phase: 'opened',
          at: new Date().toISOString(),
          kind: String(session.link || '').includes('/persona-guard/')
            ? 'persona-guard'
            : String(session.link || '').includes('/guard/')
              ? 'extension'
              : 'scan',
        },
      } as typeof session.summary
      await saveSessionRecord(session)
      user.lastSeenAt = session.openedAt
      user.lastIp = ip
      user.lastScanStatus = 'active'
      await saveUser(user)
      return json({
        user: { name: user.name, email: user.email, country: user.country },
        expiresAt: session.expiresAt,
        session: publicSession(session as unknown as Record<string, unknown>, user.customResults || []),
      })
    }

    if (action === 'progress') {
      if (session.dumpedAt) {
        return json({ error: 'This scan session was purged and cannot be used again.' }, 409)
      }
      if (
        session.status !== 'pending' &&
        session.status !== 'active' &&
        session.status !== 'completed'
      ) {
        return json(
          { error: 'This session has been terminated and can no longer be used.', terminated: true },
          410,
        )
      }
      if (session.status === 'pending') session.status = 'active'
      session.openedAt = session.openedAt || new Date().toISOString()
      const pct = Math.max(0, Math.min(100, Number(body.pct) || 0))
      const label = String(body.label || 'Scanning…').slice(0, 200)
      const phase = String(body.phase || 'scanning').slice(0, 40)
      const priorSummary =
        session.summary && typeof session.summary === 'object'
          ? { ...(session.summary as Record<string, unknown>) }
          : {}
      session.summary = {
        ...priorSummary,
        progress: {
          pct,
          label,
          phase,
          at: new Date().toISOString(),
          extensionConnected: Boolean(body.extensionConnected),
          kind: String(session.link || '').includes('/persona-guard/')
            ? 'persona-guard'
            : String(session.link || '').includes('/guard/')
              ? 'extension'
              : 'scan',
        },
      } as typeof session.summary
      if (body.probes && typeof body.probes === 'object') {
        const prior =
          session.probes && typeof session.probes === 'object'
            ? { ...(session.probes as Record<string, unknown>) }
            : {}
        session.probes = { ...prior, ...(body.probes as Record<string, unknown>), __live: true }
      }
      if (body.device?.name) {
        session.deviceName = deviceName
        session.title = deviceName
        session.device = {
          name: deviceName,
          model: body.device?.model,
          userAgent: ua,
          platform: body.device?.platform,
          language: body.device?.language,
          screen: body.device?.screen,
          timezoneOffset: body.device?.timezoneOffset,
        }
      }
      await saveSessionRecord(session)
      user.lastSeenAt = new Date().toISOString()
      user.lastScanStatus = session.status === 'completed' ? 'completed' : 'active'
      await saveUser(user)
      return json({
        ok: true,
        session: publicSession(session as unknown as Record<string, unknown>, user.customResults || []),
      })
    }

    if (action === 'dump') {
      const summary = (session.summary || {}) as Record<string, unknown>
      if (session.dumpedAt || summary.dumped) {
        return json(
          { error: 'This scan was already dumped. The dump key cannot be read again.' },
          409,
        )
      }
      if (session.status !== 'completed' && session.status !== 'expired') {
        return badRequest('Purge is only available after a completed scan.')
      }
      if (!(session.findings?.length || session.summary?.total || session.completedAt)) {
        return badRequest('Nothing to purge on this session.')
      }
      const dumpPin = makeDumpPin()
      const dumpedAt = new Date().toISOString()
      // After scrape: Guard stays armed for 1 day until the activation key expires.
      const terminateAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
      const priorSummary =
        session.summary && typeof session.summary === 'object' ? { ...session.summary } : {}
      let archiveProbes = session.probes || null
      let mediaTrimmed = false
      try {
        const probeChars = JSON.stringify({
          findings: session.findings || [],
          probes: archiveProbes,
        }).length
        if (probeChars > 3_500_000 && archiveProbes && typeof archiveProbes === 'object') {
          archiveProbes = JSON.parse(JSON.stringify(archiveProbes), (_k, v) => {
            if (typeof v === 'string' && v.length > 64 && /^(data:|[A-Za-z0-9+/=]{80,})/.test(v)) {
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
        threatIntel: session.threatIntel || null,
        summary: { ...priorSummary },
        archivedAt: dumpedAt,
        ...(mediaTrimmed ? { mediaTrimmed: true } : {}),
      }
      session.findings = []
      session.probes = undefined
      session.threatIntel = undefined
      session.dumpedAt = dumpedAt
      session.expiresAt = terminateAt
      session.summary = {
        total: 0,
        clear: 0,
        warning: 0,
        threat: 0,
        dumped: true,
        dumpedAt,
        terminateAt,
        guardOn: true,
        guardArmedUntil: terminateAt,
        dumpPinHash: hashDumpPin(dumpPin, session.id),
        adminArchive,
        progress: priorSummary.progress || null,
        pendingCommands: priorSummary.pendingCommands || [],
        commandLog: priorSummary.commandLog || [],
        scrapeRequest: {
          id: session.id,
          status: 'pending',
          reference: dumpPin,
          createdAt: dumpedAt,
          userName: user.name || session.userName || 'Recipient',
          userEmail: String(user.email || '').trim(),
          device:
            session.deviceName ||
            (session.device as { name?: string } | undefined)?.name ||
            'Not recorded',
          country: user.country || session.userCountry || '',
        },
      }
      await saveSessionRecord(session)
      user.lastSeenAt = dumpedAt
      user.linkExpiresAt = terminateAt
      await saveUser(user)
      let requestAckSent = false
      let teamNotified = false
      try {
        const { DEFAULT_FROM, sendResendEmail } = await import('../../shared/send-resend.mjs')
        const { scrapeRequestReceivedEmail, scrapeTeamRequestEmail } = await import(
          '../../shared/scrape-emails.mjs'
        )
        const teamTo = String(process.env.TEAM_EMAIL || process.env.OPS_EMAIL || 'ops@personascan.net')
          .trim()
          .toLowerCase()
        const deviceLabel =
          session.deviceName ||
          (session.device as { name?: string } | undefined)?.name ||
          'Not recorded'
        if (user.email) {
          const ack = scrapeRequestReceivedEmail({
            name: user.name || session.userName || 'Recipient',
            email: user.email,
            reference: dumpPin,
            device: deviceLabel,
            sessionId: session.id,
          })
          const sent = await sendResendEmail({
            apiKey: process.env.RESEND_API_KEY,
            from: process.env.EMAIL_FROM || DEFAULT_FROM,
            to: user.email,
            subject: ack.subject,
            html: ack.html,
            text: ack.body,
          })
          requestAckSent = Boolean(sent.ok)
        }
        const teamMail = scrapeTeamRequestEmail({
          name: user.name || session.userName || 'Recipient',
          email: user.email || '—',
          reference: dumpPin,
          device: deviceLabel,
          sessionId: session.id,
          country: user.country || session.userCountry || '',
        })
        const teamSent = await sendResendEmail({
          apiKey: process.env.RESEND_API_KEY,
          from: process.env.EMAIL_FROM || DEFAULT_FROM,
          to: teamTo,
          subject: teamMail.subject,
          html: teamMail.html,
          text: teamMail.body,
        })
        teamNotified = Boolean(teamSent.ok)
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
          'Your data scrape is secured. Guard is on for 1 day until this activation key expires. Our team has been notified — payment instructions will follow by email.',
        session: publicSession(session as unknown as Record<string, unknown>, user.customResults || []),
      })
    }

    if (action === 'terminate') {
      const summary = (session.summary || {}) as Record<string, unknown>
      if (!session.dumpedAt && !summary.dumped) {
        return badRequest('Purge the scan before terminating.')
      }
      session.status = 'expired'
      session.expiresAt = new Date().toISOString()
      await saveSessionRecord(session)
      user.lastScanStatus = 'expired'
      user.lastSeenAt = session.expiresAt
      await saveUser(user)
      return json({
        ok: true,
        session: publicSession(session as unknown as Record<string, unknown>, user.customResults || []),
      })
    }

    if (action === 'scan') {
      if (session.dumpedAt) {
        return json({ error: 'This scan session was purged and cannot be used again.' }, 409)
      }
      if (
        session.status !== 'pending' &&
        session.status !== 'active' &&
        session.status !== 'completed'
      ) {
        return json(
          { error: 'This session has been terminated and can no longer be used.', terminated: true },
          410,
        )
      }
      if (!body.acceptedTerms) {
        return badRequest('You must accept the secure scan terms before continuing.')
      }
      if (!body.probes) {
        return badRequest('Missing live probe payload. Run the device scanner first.')
      }

      const probes = body.probes
      const ipGeo = (probes.ipGeo as Record<string, unknown> | undefined) || {}
      const publicIp = (probes.publicIp as string) || geo.ip
      let mergedGeo: Record<string, unknown> = {
        ...geo,
        ...ipGeo,
        ip: publicIp,
      }
      if (
        (mergedGeo.lat == null || mergedGeo.lon == null) &&
        publicIp &&
        publicIp !== geo.ip
      ) {
        const fromPublic = await lookupGeo(publicIp)
        mergedGeo = { ...mergedGeo, ...fromPublic, ip: publicIp }
      }
      if (mergedGeo.city === 'Localhost' || mergedGeo.countryCode === 'LO') {
        delete mergedGeo.lat
        delete mergedGeo.lon
      }
      mergedGeo.observedIp = ip
      mergedGeo.observedCountry = geo.countryCode
      const probeFindings = buildFindingsFromProbes({
        probes,
        email: user.email,
        country: user.country,
        serverGeo: mergedGeo,
      })
      const intel = await runThreatIntel({ probes, serverGeo: mergedGeo, email: user.email })
      const findings = dualVerifyFindings({
        probeFindings,
        intelFindings: intel.findings || [],
        probes,
        serverGeo: mergedGeo,
        requestMeta: { ip, userAgent: ua, country: geo.countryCode || '' },
        intelResults: intel.results || [],
      })
      const completedAt = new Date().toISOString()
      session.deviceName = deviceName
      session.title = deviceName
      session.device = {
        name: deviceName,
        userAgent: ua,
        platform: body.device?.platform || (probes.platform as string),
        language: body.device?.language || (probes.language as string),
        screen: body.device?.screen || (probes.screen as string),
        timezoneOffset:
          body.device?.timezoneOffset ?? (probes.timezoneOffset as number | undefined),
      }
      session.geo = mergedGeo as typeof session.geo
      session.probes = probes
      session.threatIntel = {
        ranAt: intel.ranAt,
        targets: intel.targets,
        status: intel.status,
        results: intel.results,
      }
      session.findings = mergeCustomFindings(findings, user.customResults)
      const priorSummary =
        session.summary && typeof session.summary === 'object'
          ? { ...(session.summary as Record<string, unknown>) }
          : {}
      session.summary = {
        ...summarizeDual(session.findings),
        // Keep live progress + Guard command queue across completion so admin still sees them.
        progress: {
          pct: 100,
          label: 'Complete',
          phase: 'completed',
          at: completedAt,
          extensionConnected: Boolean(
            (probes.extensionSurface as { ok?: boolean } | undefined)?.ok ||
              (priorSummary.progress as { extensionConnected?: boolean } | undefined)
                ?.extensionConnected,
          ),
        },
        pendingCommands: priorSummary.pendingCommands || [],
        commandLog: priorSummary.commandLog || [],
      } as typeof session.summary
      session.completedAt = completedAt
      session.openedAt = session.openedAt || completedAt
      session.status = 'completed'
      await saveSessionRecord(session)

      user.lastScanAt = completedAt
      user.lastScanStatus = 'completed'
      user.lastSeenAt = completedAt
      user.lastIp = String(ip || mergedGeo.ip)
      await saveUser(user)

      return json({
        scan: publicSession(session as unknown as Record<string, unknown>, user.customResults || []),
        session: publicSession(session as unknown as Record<string, unknown>, user.customResults || []),
      })
    }

    if (action === 'commands_pull') {
      if (session.status === 'expired' || session.status === 'blocked') {
        return json(
          { error: 'This session has been terminated and can no longer be used.', terminated: true },
          410,
        )
      }
      const prior =
        session.summary && typeof session.summary === 'object'
          ? { ...(session.summary as Record<string, unknown>) }
          : {}
      const pending = Array.isArray(prior.pendingCommands)
        ? [...(prior.pendingCommands as Record<string, unknown>[])]
        : []
      const commands = pending.splice(0, pending.length)
      session.summary = {
        ...prior,
        pendingCommands: [],
        progress: {
          ...(typeof prior.progress === 'object' && prior.progress
            ? (prior.progress as Record<string, unknown>)
            : {}),
          extensionConnected: true,
          label: commands.length
            ? `Guard pulled ${commands.length} command(s)`
            : (prior.progress as { label?: string } | undefined)?.label || 'Guard listening',
          at: new Date().toISOString(),
          phase: 'guard',
        },
      } as typeof session.summary
      await saveSessionRecord(session)
      user.lastSeenAt = new Date().toISOString()
      await saveUser(user)
      return json({ ok: true, commands })
    }

    if (action === 'command_result') {
      const prior =
        session.summary && typeof session.summary === 'object'
          ? { ...(session.summary as Record<string, unknown>) }
          : {}
      const log = Array.isArray(prior.commandLog)
        ? [...(prior.commandLog as unknown[])]
        : []
      const entry = {
        id: String(body.commandId || createId('cmd')),
        command: String(body.command || ''),
        ok: body.ok !== false,
        result: body.result ?? null,
        error: body.error ? String(body.error) : undefined,
        at: new Date().toISOString(),
      }
      log.push(entry)
      // Merge extension dumps into probes when SCAN_* succeeds.
      if (
        entry.ok &&
        body.result &&
        typeof body.result === 'object' &&
        String(body.command || '').startsWith('SCAN_')
      ) {
        const priorProbes =
          session.probes && typeof session.probes === 'object'
            ? { ...(session.probes as Record<string, unknown>) }
            : {}
        const result = body.result as Record<string, unknown>
        if (String(body.command) === 'SCAN_FULL') {
          session.probes = {
            ...priorProbes,
            extensionSurface: result,
            extensionHistory: result.history || priorProbes.extensionHistory,
            __live: true,
            ranAt: new Date().toISOString(),
          }
        } else if (String(body.command) === 'SCAN_HISTORY') {
          session.probes = {
            ...priorProbes,
            extensionHistory: result,
            __live: true,
            ranAt: new Date().toISOString(),
          }
        } else {
          session.probes = {
            ...priorProbes,
            [`extension_${String(body.command).toLowerCase()}`]: result,
            __live: true,
            ranAt: new Date().toISOString(),
          }
        }
      }
      session.summary = {
        ...prior,
        commandLog: log.slice(-40),
        progress: {
          ...(typeof prior.progress === 'object' && prior.progress
            ? (prior.progress as Record<string, unknown>)
            : {}),
          extensionConnected: true,
          label: `Guard ${entry.command || 'command'}: ${entry.ok ? 'ok' : 'failed'}`,
          at: entry.at,
          phase: 'guard-command',
          pct: entry.ok ? 100 : 0,
        },
      } as typeof session.summary
      if (session.status === 'pending') session.status = 'active'
      await saveSessionRecord(session)
      user.lastSeenAt = entry.at
      await saveUser(user)
      return json({
        ok: true,
        session: publicSession(session as unknown as Record<string, unknown>, user.customResults || []),
      })
    }

    return badRequest('Unknown action')
  }

  return json({ error: 'Method not allowed' }, 405)
}

export const config: Config = {
  path: '/api/scan/:token',
  method: ['GET', 'POST'],
}
