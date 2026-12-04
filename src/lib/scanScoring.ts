import type { FindingOutcome, ScanFinding } from '../types'
import { isUserFacingFinding, SCAN_COVERAGE } from './scanCoverage'

export type ScanModule = {
  id: string
  title: string
  items: string[]
  findings: ScanFinding[]
  score: number
  status: 'pending' | 'running' | 'done'
  probeLabel?: string
}

const CATEGORY_HINTS: Record<string, string[]> = {
  Networks: [
    'Networks',
    'Network & DNS',
    'Network & identity',
    'Data Leaks',
    'network',
    'DNS',
    'IP',
    'WebRTC',
    'geo',
    'VPN',
    'proxy',
    'mobile ping',
  ],
  'Android search': [
    'Android search',
    'Browser search',
    'Browser history',
    'history',
    'Downloads',
    'Open webpage',
    'Open pages',
    'Installed applications',
    'installed apps',
    'Browser extensions',
    'extensions and apps',
  ],
  'Cryptographic result': [
    'Cryptographic result',
    'Secure browsing',
    'secure_context',
    'TLS',
    'transport integrity',
    'Wallets & clipboard',
    'clipboard',
    'seed',
    'mnemonic',
    'private key',
    'storage',
  ],
  Threats: [
    'Threats',
    'Bots',
    'automation',
    'session',
    'spoof',
    'hijack',
    'phishing',
    'injection',
    'custom',
    'Device integrity',
    'Ads risk',
    'Ad injection',
    'headless',
    'emulator',
    'sideload',
    'SIM swap',
    'credential stuffing',
    'wallet drainer',
    'clipper',
  ],
}

const SEARCH_FINDING_IDS = new Set([
  'browser_history_dump',
  'browser_downloads_dump',
  'open_pages_dump',
  'installed_apps',
])

export function outcomeOf(finding: ScanFinding): FindingOutcome {
  if (finding.outcome === 'passed' || finding.outcome === 'failed' || finding.outcome === 'couldnt_run') {
    return finding.outcome
  }
  if (finding.verdict === 'negative' || finding.status === 'threat') return 'failed'
  if (finding.verdict === 'partial' || finding.status === 'partial' || finding.status === 'warning') {
    return 'failed'
  }
  return 'passed'
}

export function outcomeLabel(outcome: FindingOutcome): string {
  if (outcome === 'passed') return 'Clean'
  if (outcome === 'failed') return 'Detected'
  return 'Nothing found'
}

/**
 * Recipient status chip:
 * - risk percent when scored (custom red flags)
 * - Detected when a threat failed
 * - Nothing found for clean search-style checks
 * - Clean for other passed checks
 */
export function userOutcomeLabel(finding: ScanFinding): string {
  const outcome = outcomeOf(finding)
  if (outcome === 'couldnt_run') return 'Nothing found'
  if (outcome === 'failed') {
    if (typeof finding.userScore === 'number' && Number.isFinite(finding.userScore)) {
      return `${Math.round(finding.userScore)}%`
    }
    return 'Detected'
  }
  if (SEARCH_FINDING_IDS.has(finding.id) || /search/i.test(finding.title || '')) {
    return 'Nothing found'
  }
  return 'Clean'
}

/** @deprecated Prefer userOutcomeLabel(finding) — kept for older call sites. */
export function userOutcomeLabelFromOutcome(outcome: FindingOutcome): string {
  return outcomeLabel(outcome)
}

export function countOutcomes(findings: ScanFinding[]) {
  const counts = {
    passed: 0,
    failed: 0,
    couldntRun: 0,
    unknownThreats: 0,
    clean: 0,
    detected: 0,
    nothingFound: 0,
  }
  for (const f of findings) {
    const o = outcomeOf(f)
    if (o === 'passed') {
      counts.passed += 1
      if (SEARCH_FINDING_IDS.has(f.id) || /search/i.test(f.title || '')) counts.nothingFound += 1
      else counts.clean += 1
    } else if (o === 'failed') {
      counts.failed += 1
      counts.detected += 1
    } else {
      counts.couldntRun += 1
      counts.unknownThreats += 1
      counts.nothingFound += 1
    }
  }
  return counts
}

/** Findings the recipient should see listed (hide couldn’t-run rows). */
export function visibleUserFindings(findings: ScanFinding[]) {
  return findings.filter((f) => outcomeOf(f) !== 'couldnt_run')
}

export function moduleTone(findings: ScanFinding[]): 'ok' | 'warn' | 'bad' {
  const c = countOutcomes(findings)
  if (c.detected > 0) return 'bad'
  if (c.couldntRun > 0 && c.clean === 0 && c.nothingFound === 0) return 'warn'
  return 'ok'
}

export function formatOutcomeCounts(findings: ScanFinding[]): string {
  const c = countOutcomes(findings)
  if (!findings.length) return 'Nothing found'
  const parts: string[] = []
  if (c.clean) parts.push(`${c.clean} clean`)
  if (c.detected) parts.push(`${c.detected} detected`)
  if (c.nothingFound) parts.push(`${c.nothingFound} nothing found`)
  return parts.length ? parts.join(' · ') : 'Nothing found'
}

/** Average only checks that finished. Skipped/denied checks are not scored. */
export function scoreFindings(findings: ScanFinding[]): number {
  const finished = findings.filter((f) => outcomeOf(f) !== 'couldnt_run')
  if (!finished.length) return 100
  const scored = finished.map((f) =>
    typeof f.userScore === 'number' ? f.userScore : findingScore(f),
  )
  return Math.round(scored.reduce((n, s) => n + s, 0) / scored.length)
}

export function scoreLabel(score: number): string {
  if (score >= 70) return 'Clean'
  if (score >= 55) return 'Partial'
  if (score >= 40) return 'At risk'
  return 'Detected'
}

export function scoreTone(score: number): 'ok' | 'warn' | 'bad' {
  if (score >= 70) return 'ok'
  if (score >= 55) return 'warn'
  return 'bad'
}

function matchesGroup(finding: ScanFinding, groupTitle: string): boolean {
  const hints = CATEGORY_HINTS[groupTitle] || [groupTitle]
  const hay = `${finding.category} ${finding.title} ${finding.id}`.toLowerCase()
  return hints.some((h) => hay.includes(h.toLowerCase()))
}

export function buildModulesFromCoverage(): ScanModule[] {
  return SCAN_COVERAGE.map((g) => ({
    id: g.group,
    title: g.group,
    items: [...g.items],
    findings: [],
    score: 0,
    status: 'pending' as const,
  }))
}

export function assignFindingsToModules(
  modules: ScanModule[],
  findings: ScanFinding[],
): ScanModule[] {
  const visible = findings.filter((f) => isUserFacingFinding(f) && !(f as { adminOnly?: boolean }).adminOnly)
  const used = new Set<string>()
  const next = modules.map((mod) => {
    const matched = visible.filter((f) => !used.has(f.id) && matchesGroup(f, mod.title))
    matched.forEach((f) => used.add(f.id))
    matched.sort((a, b) => Number(Boolean(b.priority)) - Number(Boolean(a.priority)))
    return {
      ...mod,
      findings: matched,
      score: scoreFindings(matched),
      status: 'done' as const,
    }
  })

  // Orphans land in Threats when possible, else last roll.
  const orphan = visible.filter((f) => !used.has(f.id))
  if (orphan.length) {
    const threatsIdx = next.findIndex((m) => m.title === 'Threats')
    const idx = threatsIdx >= 0 ? threatsIdx : next.length - 1
    const target = next[idx]
    if (target) {
      const merged = [...target.findings, ...orphan]
      next[idx] = {
        ...target,
        findings: merged,
        score: scoreFindings(merged),
      }
    }
  }
  // Always keep the four result rolls — empty ones read as “Nothing found”.
  return next
}

export function findingScore(finding: ScanFinding): number {
  if (outcomeOf(finding) === 'couldnt_run') return 0
  if (typeof finding.userScore === 'number') return finding.userScore
  if (finding.verdict === 'positive' || finding.outcome === 'passed') return 70
  if (finding.verdict === 'negative' || finding.status === 'threat' || finding.outcome === 'failed') {
    if (finding.severity === 'critical') return 15
    if (finding.severity === 'high') return 28
    return 40
  }
  if (finding.status === 'clear' || finding.status === 'info') return 70
  return 40
}

export function verdictLabel(finding: ScanFinding): string {
  return userOutcomeLabel(finding)
}
