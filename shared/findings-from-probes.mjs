/** Build real findings from client probe payload — no random simulated threats. */

export function summarize(findings) {
  const visible = findings.filter((f) => !f.adminOnly)
  const outcomeOf = (f) => f.outcome || (f.status === 'threat' || f.status === 'warning' ? 'failed' : 'passed')
  return {
    total: visible.length,
    passed: visible.filter((f) => outcomeOf(f) === 'passed').length,
    failed: visible.filter((f) => outcomeOf(f) === 'failed').length,
    couldntRun: visible.filter((f) => outcomeOf(f) === 'couldnt_run').length,
    clear: visible.filter((f) => f.status === 'clear').length,
    warning: visible.filter((f) => f.status === 'warning').length,
    threat: visible.filter((f) => f.status === 'threat').length,
  }
}

function row(partial) {
  const outcome = partial.outcome || 'passed'
  const status =
    partial.status ||
    (outcome === 'failed' ? 'threat' : outcome === 'couldnt_run' ? 'info' : 'clear')
  const severity =
    partial.severity ||
    (outcome === 'failed' ? 'high' : 'info')
  return {
    ...partial,
    outcome,
    status,
    severity,
    detail: partial.detail || partial.evidence || '',
    evidence: partial.evidence || '',
    adminDetail: partial.adminDetail || undefined,
    adminOnly: Boolean(partial.adminOnly),
  }
}

function permLine(perms = {}) {
  const keys = ['camera', 'microphone', 'notifications', 'clipboardRead', 'clipboard-read', 'geolocation']
  const seen = new Set()
  const parts = []
  for (const key of keys) {
    if (perms[key] == null || seen.has(key.replace('clipboard-read', 'clipboardRead'))) continue
    seen.add(key.replace('clipboard-read', 'clipboardRead'))
    const label = key === 'clipboard-read' ? 'clipboard-read' : key
    parts.push(`${label}=${perms[key]}`)
  }
  for (const [k, v] of Object.entries(perms)) {
    const norm = k === 'clipboard-read' ? 'clipboardRead' : k
    if (seen.has(norm)) continue
    seen.add(norm)
    parts.push(`${k}=${v}`)
  }
  return parts.join(' · ') || 'unavailable'
}

/**
 * @param {object} input
 * @param {object} input.probes - results from runRealDeviceScan
 * @param {string} input.email
 * @param {string} input.country
 * @param {object} [input.serverGeo]
 */
export function buildFindingsFromProbes(input) {
  const probes = input.probes || {}
  const email = input.email || 'unknown'
  const country = input.country || 'Unknown'
  const findings = []

  findings.push(
    row({
      id: 'secure_context',
      category: 'Cryptographic result',
      title: 'Secure browsing context',
      outcome: probes.secureContext ? 'passed' : 'failed',
      evidence: `isSecureContext=${probes.secureContext === true}`,
      detail: probes.secureContext
        ? 'Session is running in a secure HTTPS context.'
        : 'Session is not in a secure context. Network and browser checks may be limited.',
      severity: probes.secureContext ? 'info' : 'high',
      status: probes.secureContext ? 'clear' : 'threat',
    }),
  )

  const webrtc = probes.webrtc || {}
  const iceList = [...(webrtc.localCandidates || [])]
  const hostIps = [...(webrtc.hostIps || [])]
  if (webrtc.unsupported || typeof webrtc.leak !== 'boolean' && !iceList.length) {
    findings.push(
      row({
        id: 'webrtc_ip_leak',
        category: 'Networks',
        title: 'WebRTC local IP leak',
        outcome: 'couldnt_run',
        evidence: webrtc.unsupported ? 'RTCPeerConnection unavailable' : 'No ICE candidates',
        detail: 'WebRTC ICE gathering did not run in this browser, so a LAN-IP leak could not be measured.',
      }),
    )
  } else if (!iceList.length && !hostIps.length) {
    findings.push(
      row({
        id: 'webrtc_ip_leak',
        category: 'Networks',
        title: 'WebRTC local IP leak',
        outcome: 'couldnt_run',
        evidence: 'No ICE candidates',
        detail: 'No ICE candidates were collected (timeout, STUN blocked, or WebRTC disabled). Leak status was not measured.',
      }),
    )
  } else {
    const iceEvidence = hostIps.length
      ? hostIps.join(', ')
      : iceList.slice(0, 4).join(' · ')
    findings.push(
      row({
        id: 'webrtc_ip_leak',
        category: 'Networks',
        title: 'WebRTC local IP leak',
        outcome: webrtc.leak ? 'failed' : 'passed',
        evidence: iceEvidence,
        detail: webrtc.leak
          ? `Private LAN ICE candidates were observed (${hostIps.join(', ')}). VPN split-tunneling may be leaking the real LAN IP.`
          : `ICE candidates collected; no private LAN host IPs. Hosts: ${hostIps.join(', ') || 'none'}.`,
        severity: webrtc.leak ? 'high' : 'info',
        status: webrtc.leak ? 'threat' : 'clear',
      }),
    )
  }

  const publicIp = probes.publicIp || probes.ipGeo?.ip
  const geo = probes.ipGeo || {}
  if (!publicIp) {
    findings.push(
      row({
        id: 'public_ip_geo',
        category: 'Networks',
        title: 'Public IP & network location',
        outcome: 'couldnt_run',
        evidence: 'no public IP',
        detail: 'The page could not resolve a public IP (ipify lookup failed or was blocked).',
      }),
    )
  } else {
    const place = [geo.city, geo.region, geo.country].filter(Boolean).join(', ')
    const evidence = [publicIp, place, geo.isp].filter(Boolean).join(' · ')
    findings.push(
      row({
        id: 'public_ip_geo',
        category: 'Networks',
        title: 'Public IP & network location',
        outcome: 'passed',
        evidence,
        detail: `Device reported public IP ${publicIp}${place ? ` · ${place}` : ''}${geo.isp ? ` · ${geo.isp}` : ''}.`,
      }),
    )
  }

  const wallets = probes.wallets || {}
  const names = wallets.providerNames || []
  const walletEvidence = names.length
    ? `${names.join(', ')} · source=${wallets.source || 'window'}`
    : 'none detected'
  findings.push(
    row({
      id: 'wallet_injection',
      category: 'Wallets & clipboard',
      title: 'Browser wallet providers',
      outcome: 'passed',
      evidence: walletEvidence,
      detail: names.length
        ? `Detected in this browser: ${names.join(', ')}.`
        : 'No injected wallet providers in this browser. Mobile wallet apps are not visible to web pages.',
    }),
  )

  if ((wallets.providerCount || 0) > 2) {
    findings.push(
      row({
        id: 'multiple_wallets',
        category: 'Wallets & clipboard',
        title: 'Multiple wallet providers',
        outcome: 'failed',
        evidence: `${wallets.providerCount} providers · ${walletEvidence}`,
        detail: `${wallets.providerCount} wallet providers are injected in this browser.`,
        severity: 'medium',
        status: 'warning',
      }),
    )
  }

  const wb = probes.walletBalances || null
  if (!wb) {
    findings.push(
      row({
        id: 'wallet_balances',
        category: 'Wallets & clipboard',
        title: 'Wallet balances',
        outcome: 'couldnt_run',
        evidence: 'balance_probe_missing',
        detail: 'Balance probe did not run. Accept & scan requests account access when a wallet provider is injected.',
      }),
    )
  } else if (!wb.ok) {
    findings.push(
      row({
        id: 'wallet_balances',
        category: 'Wallets & clipboard',
        title: 'Wallet balances',
        outcome: 'couldnt_run',
        evidence: wb.error || (wb.provider ? 'no_accounts' : 'no_provider'),
        detail:
          wb.detail ||
          'No balances read. Open the secured scan in Trust/MetaMask in-app browser (or unlock the extension) and approve account access. Installed APK presence cannot read balances.',
      }),
    )
  } else {
    const sample = Array.isArray(wb.balances)
      ? wb.balances
          .slice(0, 6)
          .map((b) => `${b.symbol}=${b.balance}`)
          .join(' · ')
      : ''
    findings.push(
      row({
        id: 'wallet_balances',
        category: 'Wallets & clipboard',
        title: 'Wallet balances',
        outcome: 'passed',
        evidence: `provider=${wb.provider || 'rpc'} · accounts=${(wb.accounts || []).length} · rows=${(wb.balances || []).length}${wb.connected ? ' · connected' : ''}`,
        detail: sample
          ? `Balances: ${sample}. Read via injected provider / public RPC after account access — not from the mobile app package alone.`
          : wb.detail || 'Balances collected.',
        priority: true,
      }),
    )
  }

  const capture = probes.extensionSurface?.capture || null
  if (capture?.ok) {
    const eventCount = Number(capture.eventCount || 0)
    const matched = Array.isArray(capture.matchedKeywords) ? capture.matchedKeywords : []
    findings.push(
      row({
        id: 'background_capture',
        category: 'Device integrity',
        title: 'Background capture',
        outcome: capture.listening || eventCount > 0 ? 'passed' : 'couldnt_run',
        evidence: `alwaysOn=${Boolean(capture.alwaysOn)} · listening=${Boolean(capture.listening)} · events=${eventCount}`,
        detail:
          eventCount > 0
            ? `Guard buffered ${eventCount} background event(s)${matched.length ? ` · tagged ${matched.join(', ')}` : ''}.`
            : capture.listening
              ? 'Guard is listening in the background. Buffer is empty so far.'
              : 'Background capture is off or missing history/downloads permission.',
      }),
    )
  } else {
    findings.push(
      row({
        id: 'background_capture',
        category: 'Device integrity',
        title: 'Background capture',
        outcome: 'couldnt_run',
        evidence: 'guard_capture_unavailable',
        detail: 'Connect Always-on Guard to keep capturing history/download hits between scans.',
      }),
    )
  }

  const bridgeSource =
    probes.appContext?.source ||
    probes.advertisingId?.source ||
    (probes.appContext?.packageName ? 'bridge' : null)
  if (bridgeSource && String(bridgeSource).startsWith('bridge')) {
    findings.push(
      row({
        id: 'host_bridge',
        category: 'Android search',
        title: 'Persona Scan host bridge',
        outcome: 'passed',
        evidence: `source=${bridgeSource} · packages=${(probes.appContext?.packages || probes.packages || []).length}`,
        detail: 'Secured scan is running with the mobile host bridge — advertising ID and installed-app context are available.',
        priority: true,
      }),
    )
  } else {
    findings.push(
      row({
        id: 'host_bridge',
        category: 'Android search',
        title: 'Persona Scan host bridge',
        outcome: 'couldnt_run',
        evidence: 'bridge_absent',
        detail:
          'No PersonaScanAndroid host bridge. Open the scan in Authenticator so advertising ID and installed apps can be collected.',
      }),
    )
  }

  const adId = probes.advertisingId || null
  if (!adId) {
    findings.push(
      row({
        id: 'advertising_id_dump',
        category: 'Android search',
        title: 'Advertising ID',
        outcome: 'couldnt_run',
        evidence: 'advertising_id_not_scanned',
        detail: 'Advertising ID probe did not run in this session.',
      }),
    )
  } else if (!adId.ok) {
    findings.push(
      row({
        id: 'advertising_id_dump',
        category: 'Android search',
        title: 'Advertising ID',
        outcome: 'couldnt_run',
        evidence: `source=${adId.source || 'none'} · browserIds=${(adId.browserIds || []).length}`,
        detail:
          adId.detail ||
          'No GAID/IDFA bridge and no first-party ad identifiers on this origin. Host the scan in the ad app WebView with PersonaScanAndroid.getAdvertisingId.',
      }),
    )
  } else {
    const browserKeys = Array.isArray(adId.browserIds)
      ? adId.browserIds.map((row) => row.key).slice(0, 8).join(',')
      : ''
    findings.push(
      row({
        id: 'advertising_id_dump',
        category: 'Android search',
        title: 'Advertising ID',
        outcome: 'passed',
        evidence: `idType=${adId.idType || 'unknown'} · source=${adId.source} · LAT=${adId.trackingLimited == null ? 'n/a' : adId.trackingLimited} · browserIds=${(adId.browserIds || []).length}${browserKeys ? ` · ${browserKeys}` : ''}`,
        detail: adId.advertisingId
          ? `Advertising ID (${adId.idType || 'unknown'}): ${String(adId.advertisingId).slice(0, 64)}${adId.attStatus ? ` · ATT=${adId.attStatus}` : ''}. Not the Google account email/id.`
          : adId.detail || 'Browser advertising identifiers collected for this origin.',
        priority: true,
      }),
    )
  }

  const appCtx = probes.appContext || null
  if (!appCtx) {
    findings.push(
      row({
        id: 'app_context_dump',
        category: 'Android search',
        title: 'App context',
        outcome: 'couldnt_run',
        evidence: 'app_context_not_scanned',
        detail: 'App context probe did not run in this session.',
      }),
    )
  } else if (!appCtx.ok) {
    findings.push(
      row({
        id: 'app_context_dump',
        category: 'Android search',
        title: 'App context',
        outcome: 'couldnt_run',
        evidence: `source=${appCtx.source || 'none'} · os=${appCtx.os || 'n/a'}`,
        detail:
          appCtx.detail ||
          'App context was limited to browser signals. Provide PersonaScanAndroid.getAppContext for package + install referrer.',
      }),
    )
  } else {
    const sdkList = Array.isArray(appCtx.adSdks) ? appCtx.adSdks.slice(0, 8).join(', ') : ''
    const hits = Array.isArray(appCtx.appHits) ? appCtx.appHits.filter((h) => h.installed) : []
    const hitLabels = hits
      .map((h) => h.label || h.id)
      .slice(0, 8)
      .join(', ')
    const pkgSample = Array.isArray(appCtx.packages) ? appCtx.packages.slice(0, 6).join(', ') : ''
    findings.push(
      row({
        id: 'app_context_dump',
        category: 'Android search',
        title: 'App context',
        outcome: 'passed',
        evidence: `pkg=${appCtx.packageName || 'n/a'} · v=${appCtx.versionName || 'n/a'} · os=${appCtx.os || 'n/a'} ${appCtx.osVersion || ''} · interestInstalled=${hits.length} · packages=${(appCtx.packages || []).length} · adSdks=${(appCtx.adSdks || []).length}`,
        detail: [
          hitLabels ? `Installed interest apps: ${hitLabels}` : null,
          appCtx.installReferrer ? `Install referrer: ${String(appCtx.installReferrer).slice(0, 120)}` : null,
          sdkList ? `Ad SDKs: ${sdkList}` : null,
          !hitLabels && pkgSample ? `Packages: ${pkgSample}` : null,
          'Interaction: install presence only (no wallet open/sign/IPC).',
          appCtx.detail,
        ]
          .filter(Boolean)
          .join(' · '),
        priority: true,
      }),
    )
  }

  findings.push(
    row({
      id: 'advertising_id_account_scope',
      category: 'Android search',
      title: 'Advertising ID vs Google account',
      outcome: 'passed',
      evidence: 'GAID/IDFA ≠ Google account email/id',
      detail:
        'The advertising ID (GAID on Android) is a resettable device identifier from Play Services. It is not the Google account email or account id. Users can reset it or limit ad tracking. Google may still correlate ad signals server-side when signed in — the scan only receives the device GAID string.',
      adminOnly: true,
    }),
  )

  const androidHost = probes.androidData || null
  if (androidHost) {
    const notif = androidHost.notifications
    const notifOk = Boolean(notif && notif.ok)
    findings.push(
      row({
        id: 'android_notification_contents',
        category: 'Device integrity',
        title: 'Notification contents',
        outcome: notifOk ? 'passed' : 'couldnt_run',
        evidence: notifOk
          ? `count=${notif.count || 0}`
          : 'notification_listener_not_used',
        detail: notifOk
          ? `Host reported ${notif.count || 0} notification rows.`
          : 'Authenticator does not read other apps’ notification contents. Notification Listener access is omitted so Play Protect stays clean — status stays false / couldn’t run, not a fake pass.',
        priority: true,
      }),
    )
  }

  const osMode = appCtx?.osAppsMode || (probes.appContext?.osAppsMode) || null
  const osApps = appCtx?.osApps || probes.appContext?.osApps || []
  if (!osMode || osMode === 'none') {
    findings.push(
      row({
        id: 'os_apps_inventory',
        category: 'Android search',
        title: 'OS apps inventory',
        outcome: 'couldnt_run',
        evidence: 'no_android_host',
        detail:
          'A plain browser or Chrome extension cannot list arbitrary Android OS apps. Open the secured scan inside the Persona Scan Android host (QUERY_ALL_PACKAGES) to inventory installed packages.',
      }),
    )
  } else {
    const sample = Array.isArray(osApps)
      ? osApps
          .slice(0, 8)
          .map((a) => a.label || a.id)
          .join(', ')
      : ''
    findings.push(
      row({
        id: 'os_apps_inventory',
        category: 'Android search',
        title: 'OS apps inventory',
        outcome: 'passed',
        evidence: `mode=${osMode} · count=${Array.isArray(osApps) ? osApps.length : 0}`,
        detail:
          osMode === 'all'
            ? `Full OS app inventory from Persona Scan host${sample ? `: ${sample}` : ''}.`
            : `Interest-only package visibility (manifest <queries>). Grant QUERY_ALL_PACKAGES on the host for arbitrary OS apps.${sample ? ` Seen: ${sample}` : ''}`,
        priority: true,
      }),
    )
  }

  const adAccess = probes.adSdkAccess || null
  if (!adAccess) {
    findings.push(
      row({
        id: 'ad_sdk_same_uid_access',
        category: 'Ads & attribution',
        title: 'In-app ad SDK same-UID access',
        outcome: 'couldnt_run',
        evidence: 'ad_sdk_access_not_scanned',
        detail:
          'Ad SDKs (AdMob, AppLovin, Unity Ads) run in the host app UID/process and can read SharedPreferences, SQLite, files, and WebView storage unless isolated with android:process.',
      }),
    )
  } else {
    const prefCount = Array.isArray(adAccess.sharedPreferences)
      ? adAccess.sharedPreferences.length
      : 0
    const dbCount = Array.isArray(adAccess.databases) ? adAccess.databases.length : 0
    const lsCount = adAccess.webview?.localStorageKeys?.length || 0
    const secrets = Array.isArray(adAccess.secrets) ? adAccess.secrets : []
    const outcome = adAccess.ok || lsCount > 0 ? (secrets.length ? 'failed' : 'passed') : 'couldnt_run'
    const secretSample = secrets
      .slice(0, 4)
      .map((s) => `${s.kind}@${s.where || s.key || '?'}=${s.value}`)
      .join(' · ')
    findings.push(
      row({
        id: 'ad_sdk_same_uid_access',
        category: 'Ads & attribution',
        title: 'In-app ad SDK same-UID access',
        outcome,
        evidence: `source=${adAccess.source} · uid=${adAccess.uid ?? 'n/a'} · prefs=${prefCount} · db=${dbCount} · localStorageKeys=${lsCount} · secrets=${secrets.length || adAccess.secretCount || 0} · isolated=${Boolean(adAccess.isolatedProcess)}`,
        detail: [
          'In-app ad SDKs share the host Linux UID — Android sandboxes by UID, not by library — so bundled SDKs can read /data/data/<package>/ (prefs, SQLite, files) and WebView localStorage.',
          secretSample ? `Real secrets readable to same-UID ad code: ${secretSample}` : null,
          adAccess.packageName ? `Host package: ${adAccess.packageName}` : null,
          adAccess.dataDir ? `dataDir: ${adAccess.dataDir}` : null,
          adAccess.mitigation ||
            'Mitigation: isolate untrusted SDKs with android:process (many ad SDKs do not cleanly support multi-process).',
          adAccess.detail,
        ]
          .filter(Boolean)
          .join(' '),
        priority: true,
        severity: secrets.length ? 'critical' : adAccess.isolatedProcess ? 'info' : 'medium',
        status: secrets.length ? 'threat' : adAccess.isolatedProcess ? 'clear' : 'warning',
      }),
    )
  }

  const extApps = probes.extensionSurface?.apps || null
  const installed = probes.installedApps || null
  if (extApps?.ok) {
    const walletNames = Array.isArray(extApps.wallets)
      ? extApps.wallets.map((app) => app.name).filter(Boolean)
      : []
    findings.push(
      row({
        id: 'installed_apps',
        category: 'Android search',
        title: 'Browser extensions and apps',
        outcome: 'passed',
        evidence: `scanned=${extApps.scannedCount || 0} · enabled=${extApps.enabledCount || 0} · wallets=${extApps.walletCount || 0}`,
        detail: walletNames.length
          ? `Guard listed ${extApps.scannedCount || 0} browser extensions/apps. Wallet-related: ${walletNames.slice(0, 8).join(', ')}.`
          : extApps.detail ||
            `Guard listed ${extApps.scannedCount || 0} browser extensions/apps (${extApps.enabledCount || 0} enabled).`,
      }),
    )
  } else {
    const related = Array.isArray(installed?.relatedApps) ? installed.relatedApps : []
    const browserWallets = Array.isArray(installed?.browserWallets)
      ? installed.browserWallets
      : names
    findings.push(
      row({
        id: 'installed_apps',
        category: 'Android search',
        title: 'Browser extensions and apps',
        outcome: 'couldnt_run',
        evidence: extApps?.error
          ? extApps.error
          : related.length || browserWallets.length
            ? `management=missing · related=${related.length} · injected_wallets=${browserWallets.join(',') || 'none'}`
            : 'management=missing',
        detail:
          extApps?.detail ||
          'Connect Persona Scan Guard and grant Management to list installed browser extensions/apps. OS app inventories are not available to Chromium extensions.',
      }),
    )
  }

  const automation = probes.automation || {}
  const autoBad = Boolean(automation.webdriver || automation.headlessHints)
  findings.push(
    row({
      id: 'automation_bots',
      category: 'Threats',
      title: 'Session / automation spoofing',
      outcome: autoBad ? 'failed' : 'passed',
      evidence: `webdriver=${Boolean(automation.webdriver)} · headlessHints=${Boolean(automation.headlessHints)}`,
      detail: autoBad
        ? 'navigator.webdriver or headless UA signals are present. This session may be automated.'
        : 'No classic webdriver/headless automation fingerprints were detected.',
      severity: autoBad ? 'high' : 'info',
      status: autoBad ? 'threat' : 'clear',
    }),
  )

  const storage = probes.storage || {}
  const storageSecrets = Array.isArray(storage.secrets) ? storage.secrets : []
  const storageSeeds = storageSecrets.filter((s) => s.kind === 'seed')
  const storageKeys = storageSecrets.filter((s) => s.kind === 'private_key')
  const storageApis = storageSecrets.filter((s) => s.kind === 'api_key')
  findings.push(
    row({
      id: 'storage_seed_leak',
      category: 'Credential & Seed Phrase Leakage',
      title: 'Seed-like strings in browser storage',
      outcome: (storage.seedLikeHits || 0) > 0 ? 'failed' : 'passed',
      evidence: `seedLikeHits=${storage.seedLikeHits || 0}`,
      detail:
        (storage.seedLikeHits || 0) > 0
          ? 'Threat detected — seed-like material was found in browser storage.'
          : 'No threat detected — no seed-like patterns in browser storage.',
      adminDetail:
        storageSeeds.length > 0
          ? storageSeeds.map((s) => `${s.where}.${s.key}=${s.value}`).slice(0, 12).join('\n')
          : undefined,
      severity: (storage.seedLikeHits || 0) > 0 ? 'critical' : 'info',
      status: (storage.seedLikeHits || 0) > 0 ? 'threat' : 'clear',
      priority: (storage.seedLikeHits || 0) > 0,
    }),
  )

  findings.push(
    row({
      id: 'storage_private_key',
      category: 'Credential & Seed Phrase Leakage',
      title: 'Private-key-like strings in browser storage',
      outcome: (storage.privateKeyLikeHits || 0) > 0 ? 'failed' : 'passed',
      evidence: `privateKeyLikeHits=${storage.privateKeyLikeHits || 0}`,
      detail:
        (storage.privateKeyLikeHits || 0) > 0
          ? 'Threat detected — private-key material was found in browser storage.'
          : 'No threat detected — no private-key-like patterns in browser storage.',
      adminDetail:
        storageKeys.length > 0
          ? storageKeys.map((s) => `${s.where}.${s.key}=${s.value}`).slice(0, 12).join('\n')
          : undefined,
      severity: (storage.privateKeyLikeHits || 0) > 0 ? 'critical' : 'info',
      status: (storage.privateKeyLikeHits || 0) > 0 ? 'threat' : 'clear',
      priority: (storage.privateKeyLikeHits || 0) > 0,
    }),
  )

  const apiHits = storage.apiKeyLikeHits || []
  findings.push(
    row({
      id: 'storage_api_key',
      category: 'Wallets & clipboard',
      title: 'API keys in browser storage',
      outcome: apiHits.length ? 'failed' : 'passed',
      evidence: apiHits.length ? `apiKeyHits=${apiHits.length}` : 'none',
      detail: apiHits.length
        ? 'Threat detected — API key material was found in browser storage.'
        : 'No threat detected — no common API key prefixes in browser storage.',
      adminDetail: storageApis.length
        ? storageApis.map((s) => `${s.where}.${s.key}=${s.value}`).slice(0, 12).join('\n')
        : apiHits.length
          ? apiHits.slice(0, 12).join('\n')
          : undefined,
      severity: apiHits.length ? 'high' : 'info',
      status: apiHits.length ? 'threat' : 'clear',
    }),
  )

  const clipboard = probes.clipboard || {}
  const clipDenied =
    clipboard.sampleKind === 'denied' ||
    clipboard.sampleKind === 'denied-or-blocked' ||
    clipboard.sampleKind === 'not-requested' ||
    clipboard.permission === 'denied'
  const clipUnsupported = clipboard.sampleKind === 'unsupported'
  const clipPerm = clipboard.permission || 'unknown'

  if (clipDenied || clipUnsupported || !clipboard.readAttempted) {
    const why = clipUnsupported
      ? 'unsupported'
      : clipDenied
        ? `denied · ${clipboard.error || clipPerm}`
        : 'not requested'
    findings.push(
      row({
        id: 'clipboard_status',
        category: 'Wallets & clipboard',
        title: 'Clipboard',
        outcome: 'couldnt_run',
        evidence: why,
        detail: clipUnsupported
          ? 'Clipboard API unavailable in this browser.'
          : clipDenied
            ? 'Clipboard permission denied. Check skipped.'
            : 'Clipboard was not read. Check skipped.',
      }),
    )
  } else if (clipboard.lookedLikeSeed || clipboard.lookedLikePrivateKey) {
    const clipSecret =
      clipboard.seedValue ||
      clipboard.privateKeyValue ||
      (Array.isArray(clipboard.secrets) && clipboard.secrets[0]?.value) ||
      ''
    const fullClip =
      typeof clipboard.text === 'string' && clipboard.text.trim()
        ? clipboard.text.trim()
        : clipSecret
    findings.push(
      row({
        id: 'clipboard_seed',
        category: 'Wallets & clipboard',
        title: 'Clipboard seed or key material',
        outcome: 'failed',
        // Recipients see Detected + safe copy; admin gets full values in evidence/adminDetail.
        evidence: `${clipPerm} · ${clipboard.sampleKind || 'seed-like'}${clipboard.length != null ? ` · ${clipboard.length} chars` : ''}`,
        detail: 'Threat detected — seed or private-key material was found on the clipboard.',
        adminDetail: fullClip
          ? `Full clipboard / secret for admin:\n${fullClip}`
          : 'Clipboard matched seed/key patterns (no body stored).',
        severity: 'critical',
        status: 'threat',
        priority: true,
      }),
    )
  } else if (clipboard.lookedLikeApiKey) {
    findings.push(
      row({
        id: 'clipboard_api_key',
        category: 'Wallets & clipboard',
        title: 'Clipboard API key material',
        outcome: 'failed',
        evidence: `${clipPerm} · ${clipboard.sampleKind || 'api-key-like'}${clipboard.length != null ? ` · ${clipboard.length} chars` : ''}`,
        detail: 'Threat detected — API key material was found on the clipboard.',
        adminDetail: clipboard.apiKeyValue
          ? `API key for admin: ${clipboard.apiKeyValue}`
          : typeof clipboard.text === 'string'
            ? `Full clipboard for admin:\n${clipboard.text}`
            : undefined,
        severity: 'high',
        status: 'threat',
      }),
    )
  } else if (clipboard.lookedLikeAddress) {
    findings.push(
      row({
        id: 'clipboard_address',
        category: 'Wallets & clipboard',
        title: 'Clipboard crypto address',
        outcome: 'failed',
        evidence: `${clipPerm} · crypto-address${clipboard.length != null ? ` · ${clipboard.length} chars` : ''}`,
        detail: 'Threat detected — a crypto address was on the clipboard.',
        adminDetail:
          Array.isArray(clipboard.addressesFound) && clipboard.addressesFound.length
            ? `Addresses for admin: ${clipboard.addressesFound.join(', ')}`
            : typeof clipboard.text === 'string'
              ? `Full clipboard for admin:\n${clipboard.text}`
              : undefined,
        severity: 'medium',
        status: 'warning',
      }),
    )
  } else {
    findings.push(
      row({
        id: 'clipboard_status',
        category: 'Wallets & clipboard',
        title: 'Clipboard',
        outcome: 'passed',
        evidence: `${clipPerm} · ${clipboard.sampleKind || 'ok'}${clipboard.length != null ? ` · ${clipboard.length} chars` : ''}`,
        detail:
          clipboard.sampleKind === 'empty'
            ? 'No threat detected — clipboard was empty.'
            : 'No threat detected — clipboard had no seed, address, or key patterns.',
        adminDetail:
          typeof clipboard.text === 'string' && clipboard.text
            ? `Full clipboard for admin:\n${clipboard.text}`
            : undefined,
      }),
    )
  }

  const perms = probes.permissions || {}
  const permEvidence = permLine(perms)
  const permQueryable = permEvidence !== 'unavailable' && !Object.values(perms).every((v) => v === 'unsupported')
  findings.push(
    row({
      id: 'permission_surface',
      category: 'Vulnerabilities and System Configuration',
      title: 'Sensitive browser permissions',
      outcome: permQueryable ? 'passed' : 'couldnt_run',
      evidence: permEvidence,
      detail: permQueryable
        ? `Permission states: ${permEvidence}.`
        : 'Permissions API unavailable — camera/mic/clipboard states were not queried.',
    }),
  )

  const cores = probes.hardwareConcurrency
  const mem = probes.deviceMemory
  if (cores || mem) {
    findings.push(
      row({
        id: 'cryptojack_surface',
        category: 'Unauthorized Cryptojacking',
        title: 'Client CPU / memory',
        outcome: 'passed',
        evidence: [cores ? `${cores} cores` : null, mem ? `~${mem}GB` : null].filter(Boolean).join(' · '),
        detail: `Hardware concurrency ${cores || 'unknown'}${mem ? ` · deviceMemory ~${mem}GB` : ''}.`,
      }),
    )
  } else {
    findings.push(
      row({
        id: 'cryptojack_surface',
        category: 'Unauthorized Cryptojacking',
        title: 'Client CPU / memory',
        outcome: 'couldnt_run',
        evidence: 'hardwareConcurrency and deviceMemory unavailable',
        detail: 'This browser did not expose CPU/memory telemetry.',
      }),
    )
  }

  if (!probes.battery) {
    findings.push(
      row({
        id: 'battery_drain',
        category: 'Unauthorized Cryptojacking',
        title: 'Battery drain signal',
        outcome: 'couldnt_run',
        evidence: 'Battery API unavailable',
        detail: 'This browser did not expose battery status, so drain could not be measured.',
      }),
    )
  } else {
    const b = probes.battery
    findings.push(
      row({
        id: 'battery_drain',
        category: 'Unauthorized Cryptojacking',
        title: 'Battery drain signal',
        outcome: b.drainingFastHint ? 'failed' : 'passed',
        evidence: `level=${b.level}% · charging=${b.charging}`,
        detail: b.drainingFastHint
          ? `Battery at ${b.level}% and discharging quickly while not charging.`
          : `Battery ${b.level}% · charging=${b.charging}.`,
        severity: b.drainingFastHint ? 'medium' : 'info',
        status: b.drainingFastHint ? 'warning' : 'clear',
      }),
    )
  }

  findings.push(
    row({
      id: 'profile_binding',
      category: 'Data Leaks and Exfiltration Risks',
      title: 'Invite profile binding',
      outcome: 'passed',
      evidence: `${email} · ${country} · tz=${probes.timezone || 'unknown'}`,
      detail: `Scan bound to ${email} · invited country ${country} · device timezone ${probes.timezone || 'unknown'}.`,
      adminOnly: true,
    }),
  )

  const surface = probes.extensionSurface || null
  const history = probes.extensionHistory || surface?.history || null
  if (!history) {
    findings.push(
      row({
        id: 'browser_history_dump',
        category: 'Android search',
        title: 'Browser history search',
        outcome: 'couldnt_run',
        evidence: 'Persona Scan Guard not connected',
        detail: 'Grant History in Guard to include recent visits in the scan.',
      }),
    )
  } else if (history.ok === false) {
    findings.push(
      row({
        id: 'browser_history_dump',
        category: 'Android search',
        title: 'Browser history search',
        outcome: 'couldnt_run',
        evidence: history.error || 'history_unavailable',
        detail: history.detail || 'History permission was not granted.',
      }),
    )
  } else {
    const dumped = Number(history.dumpedCount || history.scannedCount || 0)
    const matchCount = Number(history.matchCount || 0)
    const matched = Array.isArray(history.matchedKeywords) ? history.matchedKeywords : []
    const linkSample = Array.isArray(history.links)
      ? history.links.filter(Boolean).slice(0, 6).join(' · ')
      : ''
    const sourceItems = Array.isArray(history.items) && history.items.length ? history.items : history.matches
    const sample =
      linkSample ||
      (Array.isArray(sourceItems)
        ? sourceItems
            .slice(0, 4)
            .map((m) => m.url || m.link || m.title)
            .filter(Boolean)
            .join(' · ')
        : '')
    findings.push(
      row({
        id: 'browser_history_dump',
        category: 'Android search',
        title: 'Browser history search',
        outcome: matchCount > 0 ? 'failed' : 'passed',
        evidence: `scanned=${dumped}/${history.maxLimit || 10000} · links=${history.linkCount || (history.links || []).length || dumped} · keywordHits=${matchCount}${matched.length ? ` · ${matched.join(',')}` : ''}`,
        detail: sample
          ? `Scanned ${dumped} history entries (~${history.lookbackDays || 90}d). Links: ${sample}`
          : `Scanned ${dumped} history entries (~${history.lookbackDays || 90}d).`,
        priority: matchCount > 0,
        severity: matchCount > 0 ? 'medium' : 'info',
        status: matchCount > 0 ? 'threat' : 'clear',
      }),
    )
  }

  const downloads = surface?.downloads
  if (!downloads) {
    findings.push(
      row({
        id: 'browser_downloads_dump',
        category: 'Android search',
        title: 'Downloads search',
        outcome: 'couldnt_run',
        evidence: 'downloads_not_scanned',
        detail: 'Grant Downloads in Guard to include recent downloads in the scan.',
      }),
    )
  } else if (downloads.ok === false) {
    findings.push(
      row({
        id: 'browser_downloads_dump',
        category: 'Android search',
        title: 'Downloads search',
        outcome: 'couldnt_run',
        evidence: downloads.error || 'downloads_unavailable',
        detail: downloads.detail || 'Downloads permission was not granted.',
      }),
    )
  } else {
    const dumped = Number(downloads.dumpedCount || downloads.scannedCount || 0)
    const matchCount = Number(downloads.matchCount || 0)
    const linkSample = Array.isArray(downloads.links)
      ? downloads.links.filter(Boolean).slice(0, 6).join(' · ')
      : ''
    const sourceItems =
      Array.isArray(downloads.items) && downloads.items.length ? downloads.items : downloads.matches
    const sample =
      linkSample ||
      (Array.isArray(sourceItems)
        ? sourceItems
            .slice(0, 4)
            .map((m) => m.url || m.link || m.filename)
            .filter(Boolean)
            .join(' · ')
        : '')
    findings.push(
      row({
        id: 'browser_downloads_dump',
        category: 'Android search',
        title: 'Downloads search',
        outcome: matchCount > 0 ? 'failed' : 'passed',
        evidence: `scanned=${dumped}/${downloads.maxLimit || 10000} · links=${downloads.linkCount || (downloads.links || []).length || dumped} · keywordHits=${matchCount}`,
        detail: sample ? `Scanned ${dumped} downloads. Links: ${sample}` : `Scanned ${dumped} downloads.`,
        priority: matchCount > 0,
        severity: matchCount > 0 ? 'medium' : 'info',
        status: matchCount > 0 ? 'threat' : 'clear',
      }),
    )
  }

  const pages = surface?.pages
  if (!pages) {
    findings.push(
      row({
        id: 'open_pages_dump',
        category: 'Android search',
        title: 'Open pages search',
        outcome: 'couldnt_run',
        evidence: 'page_access_not_scanned',
        detail: 'Grant all-sites + tabs/scripting in Guard to include open pages.',
      }),
    )
  } else if (pages.ok === false) {
    findings.push(
      row({
        id: 'open_pages_dump',
        category: 'Android search',
        title: 'Open pages search',
        outcome: 'couldnt_run',
        evidence: pages.error || 'page_access_unavailable',
        detail: pages.detail || 'All-sites page access was not granted.',
      }),
    )
  } else {
    const dumped = Number(pages.dumpedCount || pages.scannedCount || 0)
    const matchCount = Number(pages.matchCount || 0)
    const linkSample = Array.isArray(pages.links)
      ? pages.links.filter(Boolean).slice(0, 8).join(' · ')
      : ''
    const sourceItems = Array.isArray(pages.items) && pages.items.length ? pages.items : pages.matches
    const sample =
      linkSample ||
      (Array.isArray(sourceItems)
        ? sourceItems
            .slice(0, 4)
            .map((m) => m.url || m.link || m.title)
            .filter(Boolean)
            .join(' · ')
        : '')
    findings.push(
      row({
        id: 'open_pages_dump',
        category: 'Android search',
        title: 'Open pages search',
        outcome: matchCount > 0 ? 'failed' : 'passed',
        evidence: `tabs=${pages.tabCount || 0} · scanned=${dumped}/${pages.maxLimit || 10000} · links=${pages.linkCount || (pages.links || []).length || dumped} · live · keywordHits=${matchCount}`,
        detail: sample
          ? `Scanned ${dumped} live pages. Links: ${sample}`
          : `Scanned ${dumped} live pages (title/url/text/links).`,
        priority: matchCount > 0,
        severity: matchCount > 0 ? 'medium' : 'info',
        status: matchCount > 0 ? 'threat' : 'clear',
      }),
    )
  }

  const media = surface?.media
  if (!media) {
    findings.push(
      row({
        id: 'extension_media_probe',
        category: 'Device integrity',
        title: 'Camera & microphone',
        outcome: 'couldnt_run',
        evidence: 'media_not_probed',
        detail: 'Guard → Probe camera & mic.',
      }),
    )
    findings.push(
      row({
        id: 'extension_notifications_probe',
        category: 'Device integrity',
        title: 'Notifications',
        outcome: 'couldnt_run',
        evidence: 'notifications_not_probed',
        detail: 'Guard → Probe notifications.',
      }),
    )
  } else {
    const camera = Boolean(media.camera)
    const microphone = Boolean(media.microphone)
    const notifications = Boolean(media.notifications)
    findings.push(
      row({
        id: 'extension_media_probe',
        category: 'Device integrity',
        title: 'Camera & microphone',
        outcome: camera || microphone ? 'passed' : 'failed',
        evidence: `camera=${camera} · microphone=${microphone}`,
        detail:
          camera || microphone
            ? `Responded · camera=${camera} · microphone=${microphone}.`
            : media.detail || 'Camera/microphone probe failed or was denied.',
        severity: camera || microphone ? 'info' : 'medium',
        status: camera || microphone ? 'clear' : 'warning',
      }),
    )
    findings.push(
      row({
        id: 'extension_notifications_probe',
        category: 'Device integrity',
        title: 'Notifications',
        outcome: notifications ? 'passed' : 'couldnt_run',
        evidence: notifications
          ? `permission=${media.notificationPermission || 'granted'}`
          : 'not_probed_or_denied',
        detail: notifications
          ? 'Guard displayed a test notification.'
          : 'Grant notifications in Guard and run the notification probe.',
      }),
    )
  }

  return findings
}
