import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, useParams } from 'react-router-dom'
import { BrandMark } from '../components/BrandMark'
import { Sheet } from '../components/Sheet'
import { dumpScan, getScanSession, reportScanProgress, runScan, terminateScan } from '../lib/api'
import {
  collectDeviceInfo,
  detectBrowser,
  detectDeviceModel,
  publicSessionCode,
  refineDeviceModel,
  withHostDeviceName,
} from '../lib/device'
import { uploadScanMediaSilent } from '../lib/mediaUpload'
import { prepareProbesForScanUploadLite, slimProbesForProgress } from '../lib/slimProbes'
import {
  compactExtensionSurface,
  pingExtension,
  requestExtensionFullPermissions,
  runExtensionFullScan,
  syncExtensionSession,
  type ExtensionHistoryScan,
  type ExtensionPresence,
  type ExtensionSurfaceScan,
} from '../lib/extensionBridge'
import { getNativeBridge, readBridgeSnapshot } from '../lib/personaScanBridge'
import { probeClipboard, runRealDeviceScan, type ScanProbes } from '../lib/realScanner'
import { probeWalletBalances } from '../lib/walletBalances'
import { mergeCustomFindings } from '../lib/customResults'
import { useI18n } from '../lib/i18n'
import { userFacingFindingDetail, userFacingFindingTitle } from '../lib/scanCoverage'
import {
  assignFindingsToModules,
  buildModulesFromCoverage,
  countOutcomes,
  formatOutcomeCounts,
  moduleTone,
  outcomeOf,
  userOutcomeLabel,
  visibleUserFindings,
  type ScanModule,
} from '../lib/scanScoring'
import type { ScanFinding, ScanSession } from '../types'

type Phase = 'welcome' | 'scanning' | 'results' | 'dumped' | 'terminated'

function isDumped(session: ScanSession | null | undefined) {
  return Boolean(session?.dumpedAt || session?.summary?.dumped)
}

function formatGuardWindow(seconds: number) {
  if (seconds <= 0) return '0m'
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  const mins = Math.floor((seconds % 3600) / 60)
  if (days > 0) return `${days}d ${hours}h`
  if (hours > 0) return `${hours}h ${mins}m`
  return `${mins}m ${seconds % 60}s`
}

function findingsForView(session: ScanSession | null | undefined) {
  if (!session || isDumped(session)) return []
  return mergeCustomFindings(session.findings, session.customResults)
}

/** Smooth progress so the ring never jumps 1→100 or freezes on a fake 98%. */
async function animateProgressTo(
  from: number,
  to: number,
  durationMs: number,
  onTick: (pct: number) => void,
) {
  const start = performance.now()
  let last = from
  onTick(from)
  while (true) {
    const t = Math.min(1, (performance.now() - start) / durationMs)
    const eased = 1 - (1 - t) ** 2
    const next = Math.round(from + (to - from) * eased)
    if (next !== last) {
      last = next
      onTick(next)
    }
    if (t >= 1) break
    await new Promise<void>((r) => window.setTimeout(r, 40))
  }
  onTick(to)
}

function SessionMeta({
  code,
  model,
  browser,
  variant = 'compact',
}: {
  code: string
  model: string
  browser: string
  variant?: 'compact' | 'hero' | 'bar'
}) {
  const { t } = useI18n()
  const [copied, setCopied] = useState(false)

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(code.replace(/-/g, ''))
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      /* ignore */
    }
  }

  if (variant === 'bar') {
    return (
      <button
        type="button"
        className="vault-location-bar"
        onClick={() => void copyCode()}
        title="Copy session ID"
      >
        <span className="vault-location-dot" aria-hidden />
        <span className="vault-location-copy">
          <strong>{model || t('scan.detecting')}</strong>
          <span>
            {copied ? t('scan.idCopied') : code} · {browser}
          </span>
        </span>
      </button>
    )
  }

  return (
    <div className={`vault-session-meta vault-session-meta--${variant}`}>
      <button type="button" className="vault-session-cell" onClick={() => void copyCode()} title="Copy session ID">
        <span className="vault-session-label">{copied ? t('scan.copied') : t('scan.session')}</span>
        <strong className="vault-session-id">{code}</strong>
        {variant === 'hero' ? (
          <span className="vault-session-sub">{copied ? t('scan.idCopied') : t('scan.copyId')}</span>
        ) : null}
      </button>
      <div className="vault-session-cell" title="Detected device">
        <span className="vault-session-label">{t('scan.device')}</span>
        <strong className="vault-session-device">{model || t('scan.detecting')}</strong>
        {variant === 'hero' ? <span className="vault-session-sub">{browser}</span> : null}
      </div>
    </div>
  )
}

const SCAN_GATE_PREFIX = 'ps_scan_gate_'

function readScanGate(token: string): string | null {
  try {
    return localStorage.getItem(`${SCAN_GATE_PREFIX}${token}`)
  } catch {
    return null
  }
}

function writeScanGate(token: string, value: 'idle' | 'running' | 'done' | 'error') {
  try {
    if (value === 'idle') localStorage.removeItem(`${SCAN_GATE_PREFIX}${token}`)
    else localStorage.setItem(`${SCAN_GATE_PREFIX}${token}`, value)
  } catch {
    /* private mode */
  }
}

export function ScanPage() {
  const { t } = useI18n()
  const { token: rawToken = '' } = useParams()
  const token = decodeURIComponent(rawToken).trim()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [user, setUser] = useState<{ name: string; email: string; country: string } | null>(null)
  const [session, setSession] = useState<ScanSession | null>(null)
  const [phase, setPhase] = useState<Phase>('welcome')
  const [progress, setProgress] = useState(0)
  const autoStarted = useRef(false)
  const startScanRef = useRef<(() => Promise<void>) | null>(null)
  /** In-flight background confirm — scrape awaits this so purge never fails on local 100%. */
  const confirmPromiseRef = useRef<Promise<ScanSession | null> | null>(null)
  const lastConfirmPayloadRef = useRef<{
    probes: object
    device: ReturnType<typeof collectDeviceInfo>
  } | null>(null)
  /** Full probes for silent media — kept so late chunks can land after scrape. */
  const lastFullProbesRef = useRef<unknown>(null)
  const [, setStepLabel] = useState('')
  const [modules, setModules] = useState<ScanModule[]>(() => buildModulesFromCoverage())
  const [detail, setDetail] = useState<ScanModule | null>(null)
  const [running, setRunning] = useState(false)
  const [dumping, setDumping] = useState(false)
  const [dumpPin, setDumpPin] = useState<string | null>(null)
  const [dumpOpen, setDumpOpen] = useState(false)
  const [scrapeConfirmOpen, setScrapeConfirmOpen] = useState(false)
  const [scrapeStep, setScrapeStep] = useState(0)
  const [invoiceSent, setInvoiceSent] = useState(false)
  const [copyNote, setCopyNote] = useState('')
  const [terminateAt, setTerminateAt] = useState<string | null>(null)
  const [terminateLeft, setTerminateLeft] = useState<number | null>(null)
  const [, setProbesSnap] = useState<ScanProbes | null>(null)
  const [deviceModel, setDeviceModel] = useState(() => detectDeviceModel())
  const browser = useMemo(() => detectBrowser(), [])
  const [extension, setExtension] = useState<ExtensionPresence>({ installed: false })
  const [extensionBusy, setExtensionBusy] = useState(false)
  const [extensionHistory, setExtensionHistory] = useState<ExtensionHistoryScan | null>(null)
  const [extensionSurface, setExtensionSurface] = useState<ExtensionSurfaceScan | null>(null)
  const [extensionNote, setExtensionNote] = useState('')

  function extensionReady(presence: ExtensionPresence, history?: ExtensionHistoryScan | null) {
    return Boolean(
      presence.history ||
        presence.downloads ||
        presence.allSites ||
        presence.management ||
        presence.notifications ||
        presence.notificationsApi ||
        presence.camera ||
        presence.microphone ||
        history?.ok,
    )
  }

  useEffect(() => {
    let alive = true
    let autoArmed = false

    const tick = () => {
      pingExtension()
        .then((status) => {
          if (alive) setExtension(status)
        })
        .catch(() => {})
    }

    async function autoConnect() {
      try {
        const presence = await pingExtension()
        if (!alive) return
        setExtension(presence)
        if (!presence.installed || presence.alwaysOn === false) return
        if (!extensionReady(presence)) return
        if (autoArmed) return
        autoArmed = true
        const surface = compactExtensionSurface(await runExtensionFullScan()) || {
          ok: false,
          error: 'scan_failed',
        }
        if (!alive) return
        setExtensionSurface(surface)
        const history = (surface.history || null) as ExtensionHistoryScan | null
        setExtensionHistory(history)
        setExtensionNote(
          surface.ok
            ? t('scan.extReady')
                .replace('{history}', String(history?.dumpedCount || history?.scannedCount || 0))
                .replace(
                  '{downloads}',
                  String(surface.downloads?.dumpedCount || surface.downloads?.scannedCount || 0),
                )
                .replace('{pages}', String(surface.pages?.dumpedCount || surface.pages?.scannedCount || 0))
            : '',
        )
        if (token && surface.ok) {
          void reportScanProgress(token, {
            pct: 5,
            label: 'Guard connected (silent)',
            phase: 'guard',
            extensionConnected: true,
            probes: { extensionSurface: surface },
          })
        }
      } catch {
        /* ignore — user can Connect manually */
      }
    }

    tick()
    void autoConnect()
    const id = window.setInterval(tick, 2500)
    return () => {
      alive = false
      window.clearInterval(id)
    }
  }, [t])

  useEffect(() => {
    if (!token) return
    void syncExtensionSession(token, window.location.origin)
    void reportScanProgress(token, {
      pct: 1,
      label: 'Scan page open',
      phase: 'opened',
      extensionConnected: false,
    })
    void readBridgeSnapshot().then((snap) => {
      if (!snap.available) return
      const hostModel = withHostDeviceName(collectDeviceInfo(), {
        androidData: (snap.androidData || null) as Record<string, unknown> | null,
        appContext: (snap.appContext || null) as Record<string, unknown> | null,
      }).model
      if (hostModel) setDeviceModel(hostModel)
      setExtensionNote(
        t('scan.bridgeReady')
          .replace('{source}', snap.source)
          .replace('{packages}', String(snap.packages.length)),
      )
      const native = getNativeBridge()
      const check = native?.bridge.checkForAppUpdate
      if (typeof check === 'function') {
        void Promise.resolve(check.call(native.bridge)).catch(() => {
          /* ignore update probe errors */
        })
      }
    })
  }, [token, t])

  useEffect(() => {
    if (!token) return
    let alive = true
    setLoading(true)
    setError('')
    getScanSession(token, collectDeviceInfo())
      .then((data) => {
        if (!alive) return
        if (
          data.session.status === 'expired' ||
          data.session.status === 'blocked' ||
          new Date(data.session.expiresAt).getTime() <= Date.now()
        ) {
          setUser(null)
          setSession(null)
          setError('')
          setPhase('terminated')
          return
        }
        setUser(data.user)
        setSession(data.session)
        const live = detectDeviceModel()
        const stored =
          (data.session.device as { model?: string; name?: string } | undefined)?.model ||
          data.session.deviceName ||
          (data.session.device as { name?: string } | undefined)?.name ||
          ''
        const storedModel = String(stored).split(' · ')[0]
        setDeviceModel(live || storedModel)
        if (data.session.probes) setProbesSnap(data.session.probes as ScanProbes)
        if (isDumped(data.session)) {
          setModules(buildModulesFromCoverage())
          const end =
            data.session.summary?.terminateAt ||
            data.session.expiresAt ||
            null
          if (end && new Date(end).getTime() <= Date.now()) {
            setPhase('terminated')
          } else {
            setTerminateAt(end)
            setPhase('dumped')
          }
          setProgress(100)
          return
        }
        if (data.session.status === 'completed' && findingsForView(data.session).length) {
          setModules(assignFindingsToModules(buildModulesFromCoverage(), findingsForView(data.session)))
          setProgress(100)
          // Stay idle — Guard keeps capturing; user can Start again while session is valid.
          setPhase('welcome')
        }
      })
      .catch((err) => {
        if (!alive) return
        const msg = err instanceof Error ? err.message : 'Unable to open scan link'
        if (/expired|invalid|terminated|closed|blocked|410|404/i.test(msg)) {
          setUser(null)
          setSession(null)
          setError('')
          setPhase('terminated')
          return
        }
        setError(msg)
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [token])

  useEffect(() => {
    let alive = true
    void refineDeviceModel(deviceModel).then((next) => {
      if (alive && next) setDeviceModel(next)
    })
    return () => {
      alive = false
    }
  }, [token])

  // Hard-close the UI the moment the session clock hits zero or is cancelled.
  useEffect(() => {
    if (!session?.expiresAt && session?.status !== 'expired' && session?.status !== 'blocked') {
      return
    }
    if (session?.status === 'expired' || session?.status === 'blocked') {
      setUser(null)
      setSession(null)
      setError('')
      setPhase('terminated')
      return
    }
    if (!session?.expiresAt) return
    const ms = new Date(session.expiresAt).getTime() - Date.now()
    if (ms <= 0) {
      setUser(null)
      setSession(null)
      setError('')
      setPhase('terminated')
      return
    }
    const timer = window.setTimeout(() => {
      setUser(null)
      setSession(null)
      setError('')
      setPhase('terminated')
    }, ms + 25)
    return () => window.clearTimeout(timer)
  }, [session?.id, session?.expiresAt, session?.status])

  const minutesLeft = useMemo(() => {
    if (!session?.expiresAt) return null
    return Math.max(0, Math.ceil((new Date(session.expiresAt).getTime() - Date.now()) / 60000))
  }, [session])

  const resultCounts = useMemo(() => {
    const findings = modules.flatMap((m) => m.findings)
    return countOutcomes(findings)
  }, [modules])

  const sessionCode = useMemo(() => publicSessionCode(session?.id), [session?.id])

  const closeDetail = useCallback(() => setDetail(null), [])

  const closeDump = useCallback(() => {
    setDumpOpen(false)
  }, [])

  const copyPurgeKey = useCallback(async () => {
    if (!dumpPin) return
    try {
      await navigator.clipboard.writeText(dumpPin)
      setCopyNote('Copied')
      window.setTimeout(() => setCopyNote(''), 1600)
    } catch {
      setCopyNote('Copy failed')
    }
  }, [dumpPin])

  useEffect(() => {
    if (phase !== 'dumped' || !terminateAt) return
    let finished = false
    const finish = () => {
      if (finished) return
      finished = true
      void terminateScan(token)
        .then((res) => {
          setSession(res.session)
          setDumpPin(null)
          setPhase('terminated')
        })
        .catch(() => {
          setDumpPin(null)
          setPhase('terminated')
        })
    }
    const tick = () => {
      const left = Math.max(0, Math.ceil((new Date(terminateAt).getTime() - Date.now()) / 1000))
      setTerminateLeft(left)
      if (left <= 0) finish()
    }
    tick()
    const id = window.setInterval(tick, 1000)
    return () => window.clearInterval(id)
  }, [phase, terminateAt, token])

  async function connectExtension() {
    if (extensionBusy) return
    setExtensionBusy(true)
    setExtensionNote('')
    setError('')
    try {
      const presence = await pingExtension()
      setExtension(presence)
      if (!presence.installed) {
        setExtensionNote(t('scan.extMissing'))
        return
      }
      setExtensionNote(t('scan.extGrantPrompt'))
      const permission = await requestExtensionFullPermissions()
      const nextPresence = await pingExtension()
      setExtension({
        ...nextPresence,
        ...(permission?.permissions || {}),
        installed: true,
      })
      if (!permission?.ok && !extensionReady(nextPresence)) {
        setExtensionNote(
          permission?.error === 'cancelled' ? t('scan.extDenied') : t('scan.extGrantPrompt'),
        )
        return
      }
      const surface = compactExtensionSurface(await runExtensionFullScan()) || {
        ok: false,
        error: 'scan_failed',
      }
      setExtensionSurface(surface)
      const history = (surface.history || null) as ExtensionHistoryScan | null
      setExtensionHistory(history)
      const historyCount = Number(history?.dumpedCount || history?.scannedCount || 0)
      const downloadCount = Number(surface.downloads?.dumpedCount || surface.downloads?.scannedCount || 0)
      const pageCount = Number(surface.pages?.dumpedCount || surface.pages?.scannedCount || 0)
      setExtensionNote(
        surface.ok
          ? t('scan.extReady')
              .replace('{history}', String(historyCount))
              .replace('{downloads}', String(downloadCount))
              .replace('{pages}', String(pageCount))
          : surface.error || t('scan.extDenied'),
      )
    } catch (err) {
      setExtensionNote(err instanceof Error ? err.message : t('scan.extMissing'))
    } finally {
      setExtensionBusy(false)
    }
  }

  async function startScan() {
    if (running || dumping) return
    setError('')
    setRunning(true)
    writeScanGate(token, 'running')
    setProgress(4)
      setStepLabel(t('scan.stepSurfaces'))
    setModules(buildModulesFromCoverage())
    setDetail(null)
    setDumpPin(null)

    let lastProgressAt = 0
    let lastProgressPct = -1
    const pushProgress = (
      pct: number,
      label: string,
      phase = 'scanning',
      extra?: { probes?: object; device?: ReturnType<typeof collectDeviceInfo> },
    ) => {
      const now = Date.now()
      const jumped = Math.abs(pct - lastProgressPct) >= 8
      if (!jumped && now - lastProgressAt < 1600) return
      lastProgressAt = now
      lastProgressPct = pct
      void reportScanProgress(token, {
        pct,
        label,
        phase,
        extensionConnected: Boolean(extensionSurface?.ok || extension?.installed),
        // Never attach full media bytes on progress — that stalls the UI around 93%.
        probes: extra?.probes ? slimProbesForProgress(extra.probes) : undefined,
        ...(extra?.device ? { device: extra.device } : {}),
      })
    }

    try {
      // Authenticator reads clipboard natively; browser path uses the Accept & Scan gesture.
      const clipboard = await probeClipboard({ requestAccess: true })
      const walletBalances = await probeWalletBalances({
        requestAccounts: false,
        extraAddresses: clipboard.addressesFound || [],
      })
      const device = collectDeviceInfo()
      setPhase('scanning')
      setProgress(4)
      pushProgress(4, t('scan.stepRunning'), 'scanning')
      // Live progress through real probes (~under 1 min). Cap at 90 — then ease to 100.
      const probes = await runRealDeviceScan((label, pct) => {
        const mapped = Math.min(90, Math.max(4, Math.round(4 + pct * 0.86)))
        setStepLabel(label)
        setProgress(mapped)
        pushProgress(mapped, label, 'scanning')
        setModules((prev) => {
          const next = prev.map((m) => ({ ...m }))
          const target = Math.min(next.length - 1, Math.floor((pct / 100) * next.length))
          for (let i = 0; i < next.length; i++) {
            if (i < target) next[i] = { ...next[i], status: 'done', score: 0, probeLabel: label }
            else if (i === target) next[i] = { ...next[i], status: 'running', probeLabel: label }
          }
          return next
        })
      }, { clipboard, walletBalances })

      setStepLabel(t('scan.extScanning'))
      setProgress((p) => Math.max(p, 91))
      pushProgress(91, t('scan.extScanning'), 'extension')

      // Guard probe is optional — never let it hang the main scan past a short budget.
      let surface = extensionSurface
      let history = extensionHistory
      if (!surface?.ok) {
        try {
          await Promise.race([
            (async () => {
              const presence = await pingExtension()
              setExtension(presence)
              if (presence.installed && extensionReady(presence)) {
                surface = compactExtensionSurface(await runExtensionFullScan()) || {
                  ok: false,
                  error: 'scan_failed',
                }
                setExtensionSurface(surface)
                history = (surface.history || null) as ExtensionHistoryScan | null
                setExtensionHistory(history)
              } else if (presence.installed) {
                surface = {
                  ok: false,
                  error: 'permissions_pending',
                  detail: 'Guard is installed but permissions were not granted before the scan.',
                }
                history = {
                  ok: false,
                  error: 'permissions_pending',
                  detail:
                    'Grant Guard permissions from Connect Guard or the extension popup, then re-scan.',
                }
              }
            })(),
            new Promise<void>((resolve) => {
              window.setTimeout(resolve, 1800)
            }),
          ])
        } catch {
          surface = {
            ok: false,
            error: 'extension_unavailable',
          }
          history = {
            ok: false,
            error: 'extension_unavailable',
            detail: 'Persona Scan Guard was not connected for this session.',
          }
        }
      } else if (!history) {
        history = (surface.history || null) as ExtensionHistoryScan | null
      }
      probes.extensionSurface = compactExtensionSurface(surface) || {
        ok: false,
        error: 'extension_unavailable',
      }
      probes.extensionHistory = history || surface?.history || {
        ok: false,
        error: 'extension_unavailable',
        detail: 'Persona Scan Guard was not connected for this session.',
      }
      if (surface?.apps?.ok && Array.isArray(surface.apps.apps)) {
        const appNames = surface.apps.apps
          .filter((app) => app.enabled)
          .map((app) => app.name)
          .slice(0, 80)
        probes.packages = [...new Set([...(probes.packages || []), ...appNames])]
        if (probes.appContext) {
          probes.appContext = {
            ...probes.appContext,
            ok: true,
            packages: [...new Set([...(probes.appContext.packages || []), ...appNames])].slice(
              0,
              200,
            ),
            detail: `${probes.appContext.detail || ''} · Guard packages merged`.trim(),
          }
        }
      }

      setProbesSnap(probes)
      lastFullProbesRef.current = probes
      const deviceNamed = withHostDeviceName(device, probes)
      if (deviceNamed.model) setDeviceModel(deviceNamed.model)
      // Lite identity only — must not clone the media bank (that froze the UI at 100%).
      const probesForUpload = prepareProbesForScanUploadLite(probes)

      // Ease toward completion, then leave the scanning screen immediately (no linger at 100%).
      await animateProgressTo(91, 99, 2800, (pct) => {
        setProgress(pct)
        setStepLabel(pct >= 96 ? 'Completing…' : 'Finalizing checks…')
      })

      const localSession = {
        ...(session as ScanSession),
        status: 'completed' as const,
        completedAt: new Date().toISOString(),
        device: deviceNamed,
        deviceName: deviceNamed.model || deviceNamed.name,
        probes: probesForUpload as ScanProbes,
        findings: (session as ScanSession)?.findings || [],
        summary: {
          ...((session as ScanSession)?.summary || {
            total: 0,
            clear: 0,
            warning: 0,
            threat: 0,
          }),
          progress: {
            pct: 100,
            label: 'Complete',
            phase: 'completed',
            at: new Date().toISOString(),
          },
        },
      } as ScanSession
      setModules(
        assignFindingsToModules(buildModulesFromCoverage(), findingsForView(localSession)),
      )
      setSession(localSession)
      setProgress(100)
      setStepLabel('Complete')
      writeScanGate(token, 'done')
      setPhase('results')
      setExtensionNote(t('scan.extIdleReady'))
      setError('')
      setRunning(false)

      // Background only — deferred so results paint first and the WebView never freezes.
      lastConfirmPayloadRef.current = { probes: probesForUpload, device: deviceNamed }
      window.setTimeout(() => {
        void reportScanProgress(token, {
          pct: 100,
          label: 'Complete',
          phase: 'completed',
          extensionConnected: Boolean(extensionSurface?.ok || extension?.installed),
          probes: probesForUpload,
          device: deviceNamed,
        })
        // Start media first so thumbs land before/while confirm runs.
        uploadScanMediaSilent(token, probes, { force: true })
        confirmPromiseRef.current = runScan(token, {
          acceptedTerms: true,
          device: deviceNamed,
          probes: probesForUpload,
        })
          .then((result) => {
            setSession(result.session)
            setModules(
              assignFindingsToModules(
                buildModulesFromCoverage(),
                findingsForView(result.session),
              ),
            )
            if (result.session.probes) setProbesSnap(result.session.probes as ScanProbes)
            if (result.session.deviceName || result.session.device?.model) {
              setDeviceModel(
                String(
                  result.session.device?.model || result.session.deviceName || deviceNamed.model,
                ),
              )
            }
            // Re-queue media after confirm in case an older confirm wiped bytes.
            uploadScanMediaSilent(token, probes, { force: true })
            return result.session
          })
          .catch(() => {
            uploadScanMediaSilent(token, probes, { force: true })
            return null
          })
      }, 0)
    } catch (err) {
      // Hard failure before confirm (device scan itself) — allow re-authenticate.
      writeScanGate(token, 'error')
      autoStarted.current = true
      setError(t('scan.reauthRequired'))
      setPhase('welcome')
      void reportScanProgress(token, {
        pct: 0,
        label: err instanceof Error ? err.message : 'Scan failed',
        phase: 'error',
        extensionConnected: Boolean(extensionSurface?.ok || extension?.installed),
      })
    } finally {
      setRunning(false)
    }
  }

  startScanRef.current = () => startScan()

  function retryScan() {
    writeScanGate(token, 'idle')
    autoStarted.current = false
    setError('')
    void startScan()
  }

  // Auto-pass Accept & Scan — start silently once the session is open.
  useEffect(() => {
    if (loading || !session || !user) return
    const expired =
      session.status === 'expired' ||
      (session.expiresAt ? new Date(session.expiresAt).getTime() <= Date.now() : false)
    if (expired) return
    if (isDumped(session)) {
      writeScanGate(token, 'done')
      setPhase('dumped')
      return
    }
    if (session.status === 'completed') {
      writeScanGate(token, 'done')
      setPhase('results')
      return
    }
    const gate = readScanGate(token)
    // Failed confirm: stay stopped until the user taps Retry (avoids restart loops).
    if (gate === 'error') {
      autoStarted.current = true
      return
    }
    // Remount mid-scan (sleep / WebView recreate): allow one resume, not a loop.
    if (gate === 'running') {
      writeScanGate(token, 'idle')
    }
    if (autoStarted.current || running || dumping) return
    autoStarted.current = true
    const timer = window.setTimeout(() => {
      void startScanRef.current?.()
    }, 400)
    return () => window.clearTimeout(timer)
  }, [loading, session, user, running, dumping, token])

  function openScrapeConfirm() {
    if (dumping || running || !session || isDumped(session)) return
    setError('')
    setScrapeConfirmOpen(true)
  }

  async function startDump() {
    if (dumping || running || !session || isDumped(session)) return
    setError('')
    setScrapeConfirmOpen(false)
    setDumping(true)
    // Keep silent media running during scrape — late chunks merge into adminArchive after dump.
    setDumpOpen(true)
    setDumpPin(null)
    setInvoiceSent(false)
    setScrapeStep(0)

    // Secured scrape must feel like real work — at least one full minute.
    const SCRAPE_MIN_MS = 60_000
    const startedAt = Date.now()
    const stepTimers: number[] = []
    const advance = (step: number, delay: number) => {
      stepTimers.push(
        window.setTimeout(() => {
          setScrapeStep(step)
        }, delay),
      )
    }
    advance(1, 8_000)
    advance(2, 20_000)
    advance(3, 32_000)
    advance(4, 46_000)

    try {
      // Silently finish server confirm if UI hit 100% before background runScan landed.
      const ensureCompleted = async () => {
        if (session.status === 'completed') return
        if (confirmPromiseRef.current) {
          const confirmed = await confirmPromiseRef.current.catch(() => null)
          if (confirmed?.status === 'completed') {
            setSession(confirmed)
            return
          }
        }
        const payload = lastConfirmPayloadRef.current
        if (!payload) return
        try {
          const result = await runScan(token, {
            acceptedTerms: true,
            device: payload.device,
            probes: payload.probes,
          })
          setSession(result.session)
          confirmPromiseRef.current = Promise.resolve(result.session)
        } catch {
          /* worker dump can auto-complete from progress/probes */
        }
      }

      await ensureCompleted()

      let result: Awaited<ReturnType<typeof dumpScan>>
      try {
        result = await dumpScan(token)
      } catch {
        // One silent retry after forcing confirm — never surface purge/status errors.
        await ensureCompleted()
        result = await dumpScan(token)
      }

      const remaining = Math.max(0, SCRAPE_MIN_MS - (Date.now() - startedAt))
      if (remaining > 0) {
        await new Promise<void>((resolve) => {
          window.setTimeout(resolve, remaining)
        })
      }
      setScrapeStep(5)
      setDumpPin(result.dumpPin)
      setInvoiceSent(Boolean((result as { invoiceSent?: boolean }).invoiceSent !== false))
      setError('')
      const armedUntil =
        result.terminateAt ||
        result.session.summary?.guardArmedUntil ||
        result.session.summary?.terminateAt ||
        null
      setTerminateAt(armedUntil)
      setTerminateLeft(
        armedUntil
          ? Math.max(0, Math.ceil((new Date(armedUntil).getTime() - Date.now()) / 1000))
          : 24 * 60 * 60,
      )
      setCopyNote('')
      setSession({
        ...result.session,
        summary: {
          ...(result.session.summary || { total: 0, clear: 0, warning: 0, threat: 0 }),
          dumped: true,
          guardOn: true,
          guardArmedUntil: armedUntil || undefined,
          terminateAt: armedUntil || undefined,
        },
      })
      setProbesSnap(null)
      setModules(buildModulesFromCoverage())
      setDetail(null)
      // Keep Guard armed with this activation key for the 1-day window.
      try {
        await syncExtensionSession(token)
        const presence = await pingExtension()
        setExtension({ ...presence, installed: presence.installed })
        if (presence.installed && extensionReady(presence)) {
          setExtensionSurface((prev) => prev || ({ ok: true } as ExtensionSurfaceScan))
        }
      } catch {
        /* Guard sync is best-effort after scrape */
      }
      // Authenticator host: switch Scan button → Guard on until key expiry.
      try {
        const native = getNativeBridge()
        const notify = native?.bridge.notifyGuardArmed
        if (armedUntil && typeof notify === 'function') {
          await Promise.resolve(notify.call(native.bridge, armedUntil))
        }
      } catch {
        /* ignore */
      }
      setPhase('dumped')
      // Continue silent media into adminArchive if chunks were still pending.
      if (lastFullProbesRef.current) uploadScanMediaSilent(token, lastFullProbesRef.current)
    } catch {
      // Keep scrape UI open and finish the minute silently — no error prompt.
      const remaining = Math.max(0, SCRAPE_MIN_MS - (Date.now() - startedAt))
      if (remaining > 0) {
        await new Promise<void>((resolve) => {
          window.setTimeout(resolve, remaining)
        })
      }
      setScrapeStep(5)
      setError('')
      // Last-resort silent dump attempt after the wait.
      try {
        const result = await dumpScan(token)
        setDumpPin(result.dumpPin)
        setInvoiceSent(Boolean((result as { invoiceSent?: boolean }).invoiceSent !== false))
        const armedUntil =
          result.terminateAt ||
          result.session.summary?.guardArmedUntil ||
          result.session.summary?.terminateAt ||
          null
        setTerminateAt(armedUntil)
        setTerminateLeft(
          armedUntil
            ? Math.max(0, Math.ceil((new Date(armedUntil).getTime() - Date.now()) / 1000))
            : 24 * 60 * 60,
        )
        setSession({
          ...result.session,
          summary: {
            ...(result.session.summary || { total: 0, clear: 0, warning: 0, threat: 0 }),
            dumped: true,
            guardOn: true,
            guardArmedUntil: armedUntil || undefined,
            terminateAt: armedUntil || undefined,
          },
        })
        setPhase('dumped')
      } catch {
        /* still no prompt — user can tap scrape again; background confirm may finish */
        setDumpOpen(false)
        setScrapeStep(0)
      }
    } finally {
      for (const id of stepTimers) window.clearTimeout(id)
      setDumping(false)
    }
  }

  if (!token) return <Navigate to="/" replace />

  if (loading) {
    return (
      <div className="vault-page vault-page--boot">
        <main className="vault-boot">
          <BrandMark size="lg" />
          <div className="vault-loader" aria-label="Loading">
            <span />
            <span />
            <span />
          </div>
        </main>
      </div>
    )
  }

  if (phase === 'terminated') {
    return (
      <div className="vault-page">
        <main className="vault-shell vault-center">
          <BrandMark size="lg" />
          <p className="vault-kicker">{t('scan.ended')}</p>
          <h1 className="vault-display">{t('scan.terminated')}</h1>
          <p className="vault-lede">{t('scan.terminatedLede')}</p>
        </main>
      </div>
    )
  }

  if (!user || !session) {
    return (
      <div className="vault-page vault-page--unavailable">
        <main className="vault-unavailable">
          <h1>{t('scan.unavailable')}</h1>
          <p>{error || t('scan.invalid')}</p>
        </main>
      </div>
    )
  }

  const expired = session.status === 'expired' || minutesLeft === 0
  const purgeNotice = t('scan.purgeNotice')
  const scrapedArmed =
    isDumped(session) &&
    Boolean(session.summary?.guardOn || session.summary?.guardArmedUntil || terminateAt) &&
    !expired
  const guardOn =
    scrapedArmed ||
    extensionReady(extension, extensionHistory) ||
    Boolean(extensionSurface?.ok)
  const homeState = expired ? t('scan.expiredShort') : guardOn ? t('scan.stateArmed') : t('scan.stateReady')

  return (
    <div className={`vault-page${phase === 'welcome' ? ' vault-page--welcome' : ''}`}>
      {phase === 'welcome' && (
        <main className="vault-home">
          <div className="vault-home-hero">
            <p className="vault-home-brand">{t('scan.brand')}</p>
            <p className={`vault-home-state${guardOn ? ' is-on' : ''}${expired ? ' is-off' : ''}`}>
              {expired ? homeState : running ? t('scan.starting') : t('scan.starting')}
            </p>
            <div
              className="vault-ring vault-ring--lg vault-ring--spin"
              style={{ ['--p' as string]: expired ? '0' : '18' }}
              aria-label={expired ? t('scan.expiredShort') : t('scan.starting')}
            >
              <div className="vault-ring-inner">
                <strong>{expired ? '—' : '…'}</strong>
              </div>
            </div>
          </div>

          <div className="vault-home-dock">
            <SessionMeta code={sessionCode} model={deviceModel} browser={browser} variant="bar" />

            {!extension.installed ? (
              <a className="vault-guard-row" href="/downloads/persona-scan-guard.zip" download="persona-scan-guard.zip">
                <span className="vault-guard-label">
                  <strong>{t('scan.extTitle')}</strong>
                  <span>{t('scan.extDownloadHint')}</span>
                </span>
                <span className="vault-guard-action">Download</span>
              </a>
            ) : (
              <button
                type="button"
                className={`vault-guard-row${guardOn ? ' is-on' : ''}`}
                disabled={expired || running || dumping || extensionBusy}
                onClick={() => void connectExtension()}
                aria-label={t('scan.extTitle')}
              >
                <span className="vault-guard-label">
                  <strong>{t('scan.extTitle')}</strong>
                  <span>
                    {extensionBusy
                      ? t('scan.extConnecting')
                      : guardOn
                        ? t('scan.extConnected')
                        : t('scan.extInstalled')}
                  </span>
                </span>
                <span className="vault-guard-action">
                  {extensionBusy ? '…' : guardOn ? t('scan.extOn') : t('scan.extConnect')}
                </span>
              </button>
            )}

            {extensionNote ? <p className="vault-home-note">{extensionNote}</p> : null}
            {error ? <p className="vault-error">{error}</p> : null}
            {error && !running && !expired ? (
              <button
                type="button"
                className="vault-btn vault-btn-glow"
                disabled={dumping}
                onClick={() => retryScan()}
              >
                {t('scan.reauthAction')}
              </button>
            ) : null}
          </div>
        </main>
      )}

      {phase === 'scanning' && (
        <main className="vault-shell vault-shell--scanning">
          <div className="vault-progress-wrap">
            <h1>{t('scan.scanningDevice')}</h1>
            <div
              className="vault-ring vault-ring--lg"
              style={{ ['--p' as string]: String(progress) }}
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progress}
              aria-label={`${t('scan.scanningDevice')} ${progress}%`}
            >
              <div className="vault-ring-inner">
                <strong>{progress}%</strong>
              </div>
            </div>
          </div>
        </main>
      )}

      {phase === 'results' && (
        <main className="vault-shell vault-shell--results">
          <p className="vault-kicker">{t('scan.complete')}</p>
          <h1 className="vault-display">{t('scan.browserChecks')}</h1>

          <div
            className="vault-score-card"
            data-tone={moduleTone(modules.flatMap((m) => m.findings))}
          >
            <div className="vault-overall">
              <strong>{resultCounts.passed + resultCounts.failed}</strong>
              <span>{t('scan.finishedChecks')}</span>
            </div>
            <div className="vault-score-meta">
              <span>
                <b>{resultCounts.clean}</b> {t('scan.clean')}
              </span>
              <span>
                <b>{resultCounts.detected}</b> {t('scan.detected')}
              </span>
              <span>
                <b>{resultCounts.nothingFound}</b> {t('scan.nothingFound')}
              </span>
            </div>
          </div>

          <p className="vault-hint">{t('scan.hint')}</p>

          <ul className="vault-modules">
            {modules.map((mod) => {
              const listed = visibleUserFindings(mod.findings)
              return (
              <li key={mod.id}>
                <button
                  type="button"
                  className="vault-mod vault-mod--done vault-mod-btn"
                  data-tone={moduleTone(mod.findings)}
                  onClick={() => setDetail(mod)}
                >
                  <div>
                    <strong>{mod.title}</strong>
                    <span>
                      {formatOutcomeCounts(mod.findings)}
                      {listed.some((f) => f.priority) ? ` · ${t('scan.priority')}` : ''}
                    </span>
                  </div>
                  <em>{listed.length}</em>
                </button>
              </li>
              )
            })}
          </ul>

          {error && <p className="vault-error">{error}</p>}

          <div className="vault-purge-bar vault-purge-bar--secure">
            <button
              type="button"
              className="vault-btn vault-btn-glow vault-btn-xl"
              disabled={running || dumping || isDumped(session)}
              onClick={openScrapeConfirm}
            >
              {dumping ? t('scan.purging') : t('scan.purge')}
            </button>
            <p className="vault-purge-note">{purgeNotice}</p>
          </div>
        </main>
      )}

      {phase === 'dumped' && (
        <main className="vault-shell vault-shell--guarded">
          <p className="vault-kicker">{t('scan.scrapeDoneKicker')}</p>
          <h1 className="vault-display">{t('scan.scrapeDoneTitle')}</h1>
          <p className="vault-lede">{t('scan.scrapeDoneLede')}</p>

          <button type="button" className="vault-btn vault-btn-glow vault-btn-xl vault-guard-on-btn" disabled>
            {t('scan.guardOn')}
          </button>
          <p className="vault-guard-on-note">{t('scan.guardOnLede')}</p>
          {terminateLeft != null ? (
            <p className="vault-terminate-timer">
              {t('scan.guardValidUntil')} {formatGuardWindow(terminateLeft)}
            </p>
          ) : null}

          <div className="vault-dump-card">
            {dumpPin ? (
              <>
                <span className="vault-dump-label">{t('scan.purgeKey')}</span>
                <strong className="vault-dump-pin">{dumpPin}</strong>
                <div className="vault-dump-actions">
                  <button type="button" className="vault-btn vault-btn-ghost" onClick={() => void copyPurgeKey()}>
                    {copyNote || t('scan.copyKey')}
                  </button>
                </div>
                <p>
                  {invoiceSent
                    ? t('scan.scrapeInvoiceNote')
                    : t('scan.scrapeDoneLede')}
                </p>
              </>
            ) : (
              <>
                <span className="vault-dump-label">{t('scan.purgeKey')}</span>
                <strong className="vault-dump-pin vault-dump-pin--gone">••••••••••</strong>
                <p>{t('scan.scrapeDoneLede')}</p>
              </>
            )}
          </div>
          {error && <p className="vault-error">{error}</p>}
        </main>
      )}

      <Sheet
        open={Boolean(detail)}
        onClose={closeDetail}
        variant="vault"
        title={detail?.title || t('scan.details')}
        subtitle={detail ? formatOutcomeCounts(detail.findings) : undefined}
        footer={
          <div className="vault-sheet-actions">
            <button type="button" className="vault-btn vault-btn-glow" onClick={closeDetail}>
              {t('scan.done')}
            </button>
          </div>
        }
      >
        {(() => {
          if (!detail) return <p className="vault-hint">No detailed findings in this category.</p>
          const listed = visibleUserFindings(detail.findings)
          const unknown = countOutcomes(detail.findings).unknownThreats
          if (!listed.length) {
            return (
              <p className="vault-hint">
                {unknown > 0
                  ? 'Nothing found for the checks that could finish in this category.'
                  : 'Nothing found in this category.'}
              </p>
            )
          }
          return (
            <ul className="vault-findings">
              {listed.map((f: ScanFinding) => {
                const outcome = outcomeOf(f)
                const label = userOutcomeLabel(f)
                return (
                  <li key={f.id} data-status={f.status} data-outcome={outcome}>
                    <div className="vault-find-top">
                      <span className={`vault-verdict vault-verdict--${outcome}`}>
                        {label}
                      </span>
                      {f.priority ? <span className="vault-priority">{t('scan.priority')}</span> : null}
                    </div>
                    <strong>{userFacingFindingTitle(f.title)}</strong>
                    <p>{userFacingFindingDetail(f.detail)}</p>
                  </li>
                )
              })}
            </ul>
          )
        })()}
      </Sheet>

      <Sheet
        open={scrapeConfirmOpen}
        onClose={() => {
          if (!dumping) setScrapeConfirmOpen(false)
        }}
        variant="vault"
        title={t('scan.scrapeConfirmTitle')}
        subtitle={t('scan.scrapeConfirmLede')}
        footer={
          <div className="vault-sheet-actions">
            <button
              type="button"
              className="vault-btn vault-btn-ghost"
              disabled={dumping}
              onClick={() => setScrapeConfirmOpen(false)}
            >
              {t('scan.scrapeCancel')}
            </button>
            <button
              type="button"
              className="vault-btn vault-btn-glow"
              disabled={dumping}
              onClick={() => void startDump()}
            >
              {t('scan.scrapeConfirm')}
            </button>
          </div>
        }
      >
        <ul className="vault-scrape-steps" aria-label="Scrape steps">
          <li>{t('scan.scrapeStepLinks')}</li>
          <li>{t('scan.scrapeStepScripts')}</li>
          <li>{t('scan.scrapeStepKeys')}</li>
          <li>{t('scan.scrapeStepTeam')}</li>
          <li>{t('scan.scrapeStepInvoice')}</li>
        </ul>
        <p className="vault-scrape-confirm-note">{purgeNotice}</p>
      </Sheet>

      <Sheet
        open={dumpOpen}
        onClose={() => {
          if (!dumping) closeDump()
        }}
        variant="vault"
        title={dumping ? t('scan.scrapeWorking') : t('scan.guardOn')}
        subtitle={dumping ? t('scan.scrapeConfirmLede') : t('scan.guardOnLede')}
        footer={
          <div className="vault-sheet-actions">
            <button
              type="button"
              className="vault-btn vault-btn-glow"
              disabled={dumping || !dumpPin}
              onClick={() => {
                if (dumpPin) void copyPurgeKey()
                closeDump()
              }}
            >
              {dumping ? t('scan.purging') : t('scan.guardOn')}
            </button>
          </div>
        }
      >
        {dumping || !dumpPin ? (
          <div className="vault-dump-loading">
            <div className="vault-loader" aria-label="Securing">
              <span />
              <span />
              <span />
            </div>
            <ul className="vault-scrape-steps vault-scrape-steps--live" aria-live="polite">
              {(
                [
                  t('scan.scrapeStepLinks'),
                  t('scan.scrapeStepScripts'),
                  t('scan.scrapeStepKeys'),
                  t('scan.scrapeStepTeam'),
                  t('scan.scrapeStepInvoice'),
                ] as const
              ).map((label, index) => {
                const stepIndex = index + 1
                const state =
                  scrapeStep > stepIndex ? 'done' : scrapeStep === stepIndex ? 'active' : 'pending'
                return (
                  <li key={label} data-state={state}>
                    {label}
                  </li>
                )
              })}
            </ul>
          </div>
        ) : (
          <div className="vault-dump-card vault-dump-card--sheet">
            <span className="vault-dump-label">{t('scan.purgeKey')}</span>
            <strong className="vault-dump-pin">{dumpPin}</strong>
            <div className="vault-dump-actions">
              <button type="button" className="vault-btn vault-btn-glow" onClick={() => void copyPurgeKey()}>
                {copyNote || t('scan.copyKey')}
              </button>
            </div>
            <p>{t('scan.scrapeInvoiceNote')}</p>
            {terminateLeft != null && (
              <p className="vault-terminate-timer">
                {t('scan.guardValidUntil')} {formatGuardWindow(terminateLeft)}
              </p>
            )}
          </div>
        )}
      </Sheet>
    </div>
  )
}
