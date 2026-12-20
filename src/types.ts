export type CustomResult = {
  id: string
  type: string
  label: string
  riskRate: number
  note?: string
  createdAt: string
}

export type UserRecord = {
  id: string
  name: string
  email: string
  country: string
  createdAt: string
  linkToken?: string
  linkExpiresAt?: string
  lastScanAt?: string
  lastScanStatus?: 'pending' | 'active' | 'completed' | 'failed' | 'blocked' | 'expired'
  lastSeenAt?: string
  lastIp?: string
  sessionCount?: number
  /** Admin-authored flags that follow this user across every session. */
  customResults?: CustomResult[]
}

export type FindingOutcome = 'passed' | 'failed' | 'couldnt_run'

export type DualSideResult = {
  passed: boolean | null
  detail: string
  failed?: boolean
  skipped?: boolean
  ms?: number
  source?: string
  title?: string
  /** Measured value: IP, UA, ICE list, permission state, wallet names. */
  value?: string
}

export type ScanFinding = {
  id: string
  category: string
  title: string
  severity: 'low' | 'medium' | 'high' | 'critical' | 'info'
  status: 'clear' | 'warning' | 'threat' | 'info' | 'partial'
  detail: string
  /** Passed / failed / couldn’t run — only finished checks are scored. */
  outcome?: FindingOutcome
  /** Measured value shown on the recipient results (IP, wallets, ICE, permission). */
  evidence?: string
  /** Admin dual-verify wording; recipients should prefer `detail` + `evidence`. */
  adminDetail?: string
  /** Hide from recipient scan UI (intel / ops-only rows). */
  adminOnly?: boolean
  /** Dual-verify outcome for the user score */
  verdict?: 'positive' | 'negative' | 'partial'
  /** User-facing check score — omitted when the check could not run. */
  userScore?: number
  /** Device probe claim — admin always sees this */
  deviceResult?: DualSideResult
  /** Server confirm and/or threat API — admin always sees this */
  apiResult?: DualSideResult
  /** Optional threat-intel feed name when this row came from a configured provider. */
  checkedAgainst?: string
  /** ISO timestamp when a threat-intel feed was queried. */
  checkedAt?: string
  /** Recipient sees this as a Priority finding mixed into normal results. */
  priority?: boolean
}

export type GeoInfo = {
  ip: string
  country?: string
  countryCode?: string
  region?: string
  city?: string
  lat?: number
  lon?: number
  isp?: string
  /** Worker / edge observed client IP (independent of the page’s ipify lookup). */
  observedIp?: string
  observedCountry?: string
}

export type DeviceInfo = {
  name: string
  model?: string
  userAgent?: string
  platform?: string
  language?: string
  screen?: string
  timezoneOffset?: number
}

export type ScrapePaymentRequest = {
  id?: string
  status: 'pending' | 'approved' | string
  reference?: string
  createdAt?: string
  approvedAt?: string
  userName?: string
  userEmail?: string
  device?: string
  country?: string
  fee?: string
  address?: string
  network?: string
  dueDate?: string
  emailSent?: boolean
}

export type ScanSession = {
  id: string
  userId: string
  userName: string
  userEmail: string
  userCountry: string
  token: string
  title: string
  status: 'pending' | 'active' | 'completed' | 'expired' | 'blocked'
  createdAt: string
  expiresAt: string
  openedAt?: string
  completedAt?: string
  deviceName?: string
  device?: DeviceInfo
  geo?: GeoInfo
  findings?: ScanFinding[]
  summary?: {
    total: number
    clear: number
    warning: number
    threat: number
    positive?: number
    negative?: number
    partial?: number
    passed?: number
    failed?: number
    couldntRun?: number
    scored?: number
    avgUserScore?: number | null
    dumped?: boolean
    dumpedAt?: string
    terminateAt?: string
    terminatedByAdmin?: boolean
    loginKey?: boolean
    /** After scrape, Guard stays armed until the activation key expires. */
    guardOn?: boolean
    guardArmedUntil?: string
    progress?: ScanProgress | null
    pendingCommands?: Array<Record<string, unknown>>
    commandLog?: Array<Record<string, unknown>>
    /** Private admin copy of probes/findings kept after recipient purge. */
    adminArchive?: {
      findings?: ScanFinding[]
      probes?: Record<string, unknown> | null
      threatIntel?: Record<string, unknown> | null
      summary?: Record<string, unknown>
      archivedAt?: string
    }
    /** Pending/approved scrape payment request (admin Approves in Requests tab). */
    scrapeRequest?: ScrapePaymentRequest
  }
  probes?: Record<string, unknown>
  threatIntel?: Record<string, unknown>
  dumpedAt?: string
  link: string
  /** Copied from the user record so every session shows the same admin flags. */
  customResults?: CustomResult[]
  /** List endpoint omits heavy media/findings — hydrate via getSession. */
  listSlim?: boolean
}

/** @deprecated prefer ScanSession — kept for result list compatibility */
export type ScanResult = {
  id: string
  userId: string
  userName?: string
  userEmail?: string
  token: string
  startedAt: string
  completedAt: string
  findings: ScanFinding[]
  summary: {
    total: number
    clear: number
    warning: number
    threat: number
  }
  geo?: GeoInfo
  sessionId?: string
  deviceName?: string
}

export type GeoBlock = {
  id: string
  type: 'country' | 'ip'
  value: string
  label?: string
  createdAt: string
  reason?: string
}

export type ScanProgress = {
  pct: number
  label: string
  at: string
  phase?: string
  extensionConnected?: boolean
  kind?: 'scan' | 'extension' | string
}

export type ActiveScan = {
  userId: string
  name: string
  email: string
  country: string
  status: string
  link: string
  linkExpiresAt?: string
  lastSeenAt?: string
  lastIp?: string
  sessionId?: string
  title?: string
  deviceName?: string
  /** Live in-scan progress pushed from the recipient page. */
  progress?: ScanProgress | null
  kind?: 'scan' | 'extension' | string
  openedAt?: string
}
