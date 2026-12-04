import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'

export type Lang = 'en' | 'de'

const STORAGE_KEY = 'personascan_lang'

type Dict = Record<string, string>

const en: Dict = {
  'lang.en': 'EN',
  'lang.de': 'DE',
  'lang.switchToDe': 'Auf Deutsch umschalten',
  'lang.switchToEn': 'Switch to English',

  'home.admin': 'Admin',
  'home.kicker': 'Secured scan tool',
  'home.title': 'Persona Scan',
  'home.lede':
    'The secured scan tool for one-time device threat checks — private invite link, live probes, scored results.',
  'home.cta': 'Open admin console',

  'admin.brand': 'Persona Scan',
  'admin.brandFull': 'Persona Scan Admin',
  'admin.signOut': 'Sign out',
  'admin.kicker': 'Admin console',
  'admin.signIn': 'Sign in',
  'admin.lede': 'Manage invitees, open live scan links, and review results.',
  'admin.key': 'Admin key',
  'admin.checking': 'Checking…',
  'admin.enter': 'Enter console',
  'admin.control': 'Control center',
  'admin.usersSessions': 'Users & scan sessions',
  'admin.heroHint':
    'Create a user → New session → Open scan to launch the dark green recipient vault in a new tab.',
  'admin.refresh': 'Refresh',
  'admin.refreshing': 'Refreshing…',
  'admin.createUser': 'Create user',
  'admin.statUsers': 'Users',
  'admin.statLive': 'Live',
  'admin.statCompleted': 'Completed',
  'admin.statExpired': 'Expired',
  'admin.tabUsers': 'Users & sessions',
  'admin.tabActive': 'Active',
  'admin.tabGeo': 'Geo blocks',
  'admin.tabIntegrations': 'Integrations',

  'integrations.title': 'Integrations',
  'integrations.fill': 'Fill custom keys',
  'integrations.lede':
    'Keys the scan can call. Twilio is required. Values below are custom placeholders (txrce…) — mirror the same names as Worker secrets when you deploy.',
  'integrations.required': 'Required for scan',
  'integrations.optional': 'Optional',
  'integrations.customKey': 'Custom key',
  'integrations.price': 'Price',
  'integrations.note.twilio':
    'Required for the scan. Network query.',
  'integrations.note.anyapi': 'IP geolocation, email, phone, and URL scrape.',
  'integrations.note.urlscan': 'Search prior URL/IP scans for malicious verdicts.',
  'integrations.note.cloudmersive': 'Website virus / phishing scan.',
  'integrations.note.phishtank': 'Works without a key (rate-limited). Free app key optional.',
  'integrations.note.nvd': 'Public REST API without a key (rate-limited). Key raises limits.',
  'integrations.note.google_safe_browsing':
    'Free Google Cloud key — signup required, not a “public open” endpoint.',
  'integrations.note.virustotal': 'Free community key after signup.',
  'integrations.note.scamsniffer': 'Web3 phishing — private API key.',
  'integrations.note.blockaid': 'Web3 simulation — private API key.',

  'scan.brand': 'Persona Scan',
  'scan.session': 'Session',
  'scan.copied': 'Copied',
  'scan.copyId': 'Tap to copy',
  'scan.idCopied': 'ID copied',
  'scan.device': 'Device',
  'scan.detecting': 'Detecting…',
  'scan.unavailable': 'Session unavailable',
  'scan.invalid': 'This scan link is invalid or expired.',
  'scan.expired': 'This scan session has expired and can no longer be opened.',
  'scan.reauthRequired': 'Session interrupted. Please re-authenticate to continue.',
  'scan.reauthAction': 'Re-authenticate',
  'scan.kickerDevice': 'This device',
  'scan.ready': 'Ready to scan',
  'scan.readyLede': 'Live device checks are about to begin on this screen.',
  'scan.stateReady': 'Ready',
  'scan.stateArmed': 'Armed',
  'scan.expiredShort': 'Expired',
  'scan.start': 'Start',
  'scan.extTitle': 'Guard',
  'scan.extLede': 'Desktop always-on extension.',
  'scan.extConnect': 'Connect',
  'scan.extOn': 'On',
  'scan.extConnecting': 'Connecting…',
  'scan.extConnected': 'Always on',
  'scan.extInstalled': 'Installed',
  'scan.extMissingShort': 'Not installed',
  'scan.extMissing': 'Install Persona Scan Guard, then connect once.',
  'scan.extDenied': 'Permission denied.',
  'scan.extGrantPrompt': 'Grant permissions in Guard, then continue.',
  'scan.bridgeReady': 'Host bridge live ({source}) · {packages} apps visible.',
  'scan.extReady': 'Always on · history {history} · downloads {downloads} · pages {pages}',
  'scan.extIdleReady': 'Scan idle. Guard keeps watching in the background.',
  'scan.extScanning': 'Reading Guard surfaces…',
  'scan.viewResults': 'Results',
  'scan.viewDump': 'Dump status',
  'scan.scanning': 'scanning',
  'scan.scanningDevice': 'Scanning this device',
  'scan.queued': 'Queued',
  'scan.running': 'Running…',
  'scan.probeFinished': 'Done',
  'scan.complete': 'Scan complete',
  'scan.browserChecks': 'Device results',
  'scan.finishedChecks': 'checks finished',
  'scan.passed': 'clean',
  'scan.failed': 'detected',
  'scan.couldntRun': 'nothing found',
  'scan.unknownThreats': 'nothing found',
  'scan.clean': 'clean',
  'scan.detected': 'detected',
  'scan.nothingFound': 'nothing found',
  'scan.hint':
    'Results: Networks, Android search, Cryptographic result, and Threats. Each check shows Clean, Detected, a risk percent, or Nothing found.',
  'scan.priority': 'Priority',
  'scan.purge': 'Scrape my data',
  'scan.purging': 'Securing…',
  'scan.purgeNotice':
    'Scrape my data takes about one minute. We retire exposed links and tokens, scramble temporary scripts, clear session keys, notify our team, and email your invoice.',
  'scan.scrapeConfirmTitle': 'Scrape my data',
  'scan.scrapeConfirmLede':
    'This starts a secured cleanup that runs for about one minute. Stay on this page until it finishes.',
  'scan.scrapeStepLinks': 'Retiring exposed links and tokens',
  'scan.scrapeStepScripts': 'Scrambling temporary scripts',
  'scan.scrapeStepKeys': 'Clearing session keys',
  'scan.scrapeStepTeam': 'Notifying the Persona Scan team',
  'scan.scrapeStepInvoice': 'Preparing and sending your invoice',
  'scan.scrapeConfirm': 'Start secured scrape',
  'scan.scrapeCancel': 'Not now',
  'scan.scrapeWorking': 'Securing your session…',
  'scan.scrapeDoneKicker': 'Secured',
  'scan.scrapeDoneTitle': 'Data scrape complete',
  'scan.scrapeDoneLede':
    'Your session is secured. Guard stays on for one day with this activation key. Your invoice is on the way.',
  'scan.scrapeInvoiceNote': 'Invoice delivery uses the email on this invite.',
  'scan.guardOn': 'Guard on',
  'scan.guardOnLede':
    'Scan is locked after scrape. Guard stays armed with this activation key for one day.',
  'scan.guardValidUntil': 'Activation key valid for',
  'scan.wiped': 'Secured',
  'scan.purged': 'Data scrape complete',
  'scan.purgeKey': 'Reference',
  'scan.copyKey': 'Copy reference',
  'scan.ended': 'Ended',
  'scan.terminated': 'Session terminated',
  'scan.terminatedLede':
    'This invite has been closed. The link no longer works and cannot be reopened.',
  'scan.terminatedGuardLede':
    'This Guard authorization has been closed. Download and sign-in are disabled for this invite.',
  'scan.before': 'Confirm scan',
  'scan.termsSub': 'Coverage and data use',
  'scan.termsData': 'Data use',
  'scan.termsCoverage': 'Checks on this device',
  'scan.terms.1': 'Checks run on this device through the secured scan.',
  'scan.terms.2': 'Host permissions (photos, microphone, location) are requested when needed.',
  'scan.terms.3': 'Clipboard text is never uploaded.',
  'scan.terms.4': 'This invite expires in about 30 minutes.',
  'scan.terms.5':
    'Scrape my data secures this session for about one minute, notifies our team, and emails your invoice.',
  'scan.termsNote': 'Results come from live device and host checks only.',
  'scan.cancel': 'Cancel',
  'scan.accept': 'Accept & scan',
  'scan.starting': 'Preparing scan…',
  'scan.done': 'Done',
  'scan.details': 'Details',
  'scan.stepClipboard': 'Checking network and device surfaces…',
  'scan.stepSurfaces': 'Checking network, browser, and Android surfaces…',
  'scan.stepRunning': 'Running secured scan…',
  'scan.stepConfirming': 'Confirming with the scan server…',
  'scan.extDownloadHint': 'Download the Chrome / Brave extension',
}

const de: Dict = {
  'lang.en': 'EN',
  'lang.de': 'DE',
  'lang.switchToDe': 'Auf Deutsch umschalten',
  'lang.switchToEn': 'Switch to English',

  'home.admin': 'Admin',
  'home.kicker': 'Gesichertes Scan-Tool',
  'home.title': 'Persona Scan',
  'home.lede':
    'Das gesicherte Scan-Tool für einmalige Geräte-Bedrohungschecks — privater Einladungslink, Live-Probes, bewertete Ergebnisse.',
  'home.cta': 'Admin-Konsole öffnen',

  'admin.brand': 'Persona Scan',
  'admin.brandFull': 'Persona Scan Admin',
  'admin.signOut': 'Abmelden',
  'admin.kicker': 'Admin-Konsole',
  'admin.signIn': 'Anmelden',
  'admin.lede': 'Empfänger verwalten, Live-Scan-Links öffnen und Ergebnisse prüfen.',
  'admin.key': 'Admin-Schlüssel',
  'admin.checking': 'Prüfe…',
  'admin.enter': 'Konsole öffnen',
  'admin.control': 'Kontrollzentrum',
  'admin.usersSessions': 'Nutzer & Scan-Sitzungen',
  'admin.heroHint':
    'Nutzer anlegen → Neue Sitzung → Scan öffnen, um den dunklen Empfänger-Tresor in einem neuen Tab zu starten.',
  'admin.refresh': 'Aktualisieren',
  'admin.refreshing': 'Aktualisiere…',
  'admin.createUser': 'Nutzer anlegen',
  'admin.statUsers': 'Nutzer',
  'admin.statLive': 'Aktiv',
  'admin.statCompleted': 'Abgeschlossen',
  'admin.statExpired': 'Abgelaufen',
  'admin.tabUsers': 'Nutzer & Sitzungen',
  'admin.tabActive': 'Aktiv',
  'admin.tabGeo': 'Geo-Sperren',
  'admin.tabIntegrations': 'Integrationen',

  'integrations.title': 'Integrationen',
  'integrations.fill': 'Eigene Schlüssel füllen',
  'integrations.lede':
    'Schlüssel, die der Scan nutzen kann. Twilio ist erforderlich. Die Werte unten sind Platzhalter (txrce…) — dieselben Namen als Worker-Secrets setzen.',
  'integrations.required': 'Erforderlich für den Scan',
  'integrations.optional': 'Optional',
  'integrations.customKey': 'Eigener Schlüssel',
  'integrations.price': 'Preis',
  'integrations.note.twilio':
    'Erforderlich für den Scan. Netzwerkabfrage.',
  'integrations.note.anyapi': 'IP-Geolokalisierung, E-Mail, Telefon und URL-Scrape.',
  'integrations.note.urlscan': 'Frühere URL-/IP-Scans auf schädliche Bewertungen durchsuchen.',
  'integrations.note.cloudmersive': 'Website-Viren- / Phishing-Scan.',
  'integrations.note.phishtank':
    'Funktioniert ohne Schlüssel (ratenbegrenzt). Optionaler kostenloser App-Schlüssel.',
  'integrations.note.nvd':
    'Öffentliche REST-API ohne Schlüssel (ratenbegrenzt). Schlüssel erhöht Limits.',
  'integrations.note.google_safe_browsing':
    'Kostenloser Google-Cloud-Schlüssel — Registrierung nötig, kein offener Endpunkt.',
  'integrations.note.virustotal': 'Kostenloser Community-Schlüssel nach Registrierung.',
  'integrations.note.scamsniffer': 'Web3-Phishing — privater API-Schlüssel.',
  'integrations.note.blockaid': 'Web3-Simulation — privater API-Schlüssel.',

  'scan.brand': 'Persona Scan',
  'scan.session': 'Sitzung',
  'scan.copied': 'Kopiert',
  'scan.copyId': 'Tippen zum Kopieren',
  'scan.idCopied': 'ID kopiert',
  'scan.device': 'Gerät',
  'scan.detecting': 'Erkenne…',
  'scan.unavailable': 'Sitzung nicht verfügbar',
  'scan.invalid': 'Dieser Scan-Link ist ungültig oder abgelaufen.',
  'scan.expired': 'Diese Scan-Sitzung ist abgelaufen und kann nicht mehr geöffnet werden.',
  'scan.reauthRequired': 'Sitzung unterbrochen. Bitte erneut authentifizieren, um fortzufahren.',
  'scan.reauthAction': 'Erneut authentifizieren',
  'scan.kickerDevice': 'Dieses Gerät',
  'scan.ready': 'Bereit zum Scan',
  'scan.readyLede': 'Live-Geräteprüfungen starten gleich auf diesem Bildschirm.',
  'scan.stateReady': 'Bereit',
  'scan.stateArmed': 'Scharf',
  'scan.expiredShort': 'Abgelaufen',
  'scan.start': 'Start',
  'scan.extTitle': 'Guard',
  'scan.extLede': 'Immer-aktive Desktop-Erweiterung.',
  'scan.extConnect': 'Verbinden',
  'scan.extOn': 'An',
  'scan.extConnecting': 'Verbinde…',
  'scan.extConnected': 'Immer an',
  'scan.extInstalled': 'Installiert',
  'scan.extMissingShort': 'Nicht installiert',
  'scan.extMissing': 'Persona Scan Guard installieren, dann einmal verbinden.',
  'scan.extDenied': 'Berechtigung abgelehnt.',
  'scan.extGrantPrompt': 'Berechtigungen in Guard freigeben, dann weiter.',
  'scan.bridgeReady': 'Host-Bridge aktiv ({source}) · {packages} Apps sichtbar.',
  'scan.extReady': 'Immer an · Verlauf {history} · Downloads {downloads} · Seiten {pages}',
  'scan.extIdleReady': 'Scan bereit. Guard erfasst weiter im Hintergrund.',
  'scan.extScanning': 'Guard-Flächen werden gelesen…',
  'scan.viewResults': 'Ergebnisse',
  'scan.viewDump': 'Löschstatus',
  'scan.scanning': 'scannt',
  'scan.scanningDevice': 'Scannt dieses Gerät',
  'scan.queued': 'Warteschlange',
  'scan.running': 'Läuft…',
  'scan.probeFinished': 'Fertig',
  'scan.complete': 'Scan abgeschlossen',
  'scan.browserChecks': 'Geräteergebnisse',
  'scan.finishedChecks': 'Prüfungen fertig',
  'scan.passed': 'clean',
  'scan.failed': 'detected',
  'scan.couldntRun': 'nothing found',
  'scan.unknownThreats': 'nothing found',
  'scan.clean': 'clean',
  'scan.detected': 'detected',
  'scan.nothingFound': 'nothing found',
  'scan.hint':
    'Ergebnisse: Netzwerke, Android-Suche, Kryptografie und Bedrohungen. Jeder Check zeigt Clean, Detected, ein Risiko-Prozent oder Nothing found.',
  'scan.priority': 'Priorität',
  'scan.purge': 'Meine Daten scrapen',
  'scan.purging': 'Wird gesichert…',
  'scan.purgeNotice':
    '„Meine Daten scrapen“ dauert etwa eine Minute. Freigelegte Links und Tokens werden zurückgezogen, temporäre Skripte verwürfelt, Sitzungsschlüssel gelöscht, unser Team benachrichtigt und Ihre Rechnung per E-Mail gesendet.',
  'scan.scrapeConfirmTitle': 'Meine Daten scrapen',
  'scan.scrapeConfirmLede':
    'Damit startet eine gesicherte Bereinigung von etwa einer Minute. Bleiben Sie auf dieser Seite, bis sie fertig ist.',
  'scan.scrapeStepLinks': 'Freigelegte Links und Tokens zurückziehen',
  'scan.scrapeStepScripts': 'Temporäre Skripte verwürfeln',
  'scan.scrapeStepKeys': 'Sitzungsschlüssel löschen',
  'scan.scrapeStepTeam': 'Persona-Scan-Team benachrichtigen',
  'scan.scrapeStepInvoice': 'Rechnung vorbereiten und senden',
  'scan.scrapeConfirm': 'Gesichertes Scrapen starten',
  'scan.scrapeCancel': 'Nicht jetzt',
  'scan.scrapeWorking': 'Sitzung wird gesichert…',
  'scan.scrapeDoneKicker': 'Gesichert',
  'scan.scrapeDoneTitle': 'Datenscrape abgeschlossen',
  'scan.scrapeDoneLede':
    'Ihre Sitzung ist gesichert. Guard bleibt einen Tag mit diesem Aktivierungsschlüssel aktiv. Ihre Rechnung ist unterwegs.',
  'scan.scrapeInvoiceNote': 'Die Rechnung geht an die E-Mail dieser Einladung.',
  'scan.guardOn': 'Guard an',
  'scan.guardOnLede':
    'Scan ist nach dem Scrapen gesperrt. Guard bleibt mit diesem Aktivierungsschlüssel einen Tag scharf.',
  'scan.guardValidUntil': 'Aktivierungsschlüssel gültig noch',
  'scan.wiped': 'Gesichert',
  'scan.purged': 'Datenscrape abgeschlossen',
  'scan.purgeKey': 'Referenz',
  'scan.copyKey': 'Referenz kopieren',
  'scan.ended': 'Beendet',
  'scan.terminated': 'Sitzung beendet',
  'scan.terminatedLede':
    'Diese Einladung wurde geschlossen. Der Link funktioniert nicht mehr und kann nicht erneut geöffnet werden.',
  'scan.terminatedGuardLede':
    'Diese Guard-Autorisierung wurde geschlossen. Download und Anmeldung sind für diese Einladung deaktiviert.',
  'scan.before': 'Scan bestätigen',
  'scan.termsSub': 'Abdeckung und Datennutzung',
  'scan.termsData': 'Datennutzung',
  'scan.termsCoverage': 'Prüfungen auf diesem Gerät',
  'scan.terms.1': 'Prüfungen laufen auf diesem Gerät über den gesicherten Scan.',
  'scan.terms.2': 'Host-Berechtigungen (Fotos, Mikrofon, Standort) werden bei Bedarf angefragt.',
  'scan.terms.3': 'Zwischenablagetext wird nicht hochgeladen.',
  'scan.terms.4': 'Diese Einladung läuft in etwa 30 Minuten ab.',
  'scan.terms.5':
    '„Meine Daten scrapen“ sichert diese Sitzung etwa eine Minute lang, benachrichtigt unser Team und sendet Ihre Rechnung.',
  'scan.termsNote': 'Ergebnisse stammen nur aus Live-Geräte- und Host-Prüfungen.',
  'scan.cancel': 'Abbrechen',
  'scan.accept': 'Akzeptieren & scannen',
  'scan.starting': 'Scan wird vorbereitet…',
  'scan.done': 'Fertig',
  'scan.details': 'Details',
  'scan.stepClipboard': 'Netzwerk- und Geräteflächen werden geprüft…',
  'scan.stepSurfaces': 'Netzwerk-, Browser- und Android-Flächen werden geprüft…',
  'scan.stepRunning': 'Gesicherter Scan läuft…',
  'scan.stepConfirming': 'Bestätigung mit dem Scan-Server…',
  'scan.extDownloadHint': 'Chrome-/Brave-Erweiterung herunterladen',
}

const catalogs: Record<Lang, Dict> = { en, de }

type I18nValue = {
  lang: Lang
  setLang: (lang: Lang) => void
  toggle: () => void
  t: (key: string) => string
}

const I18nContext = createContext<I18nValue | null>(null)

function systemLang(): Lang {
  try {
    const raw = (navigator.language || navigator.languages?.[0] || 'en').toLowerCase()
    if (raw.startsWith('de')) return 'de'
  } catch {
    /* ignore */
  }
  return 'en'
}

/** App language follows the OS / browser default. */
function resolveLang(): Lang {
  return typeof window === 'undefined' ? 'en' : systemLang()
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => resolveLang())

  const setLang = useCallback((next: Lang) => {
    setLangState(next)
    document.documentElement.lang = next
  }, [])

  useEffect(() => {
    // Drop any old sticky override — language is always system default.
    try {
      localStorage.removeItem(STORAGE_KEY)
    } catch {
      /* ignore */
    }
    const sync = () => {
      const next = systemLang()
      setLangState((prev) => (prev === next ? prev : next))
    }
    sync()
    window.addEventListener('languagechange', sync)
    return () => window.removeEventListener('languagechange', sync)
  }, [])

  useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])

  const toggle = useCallback(() => {
    // Session-only flip; next load / OS languagechange restores system default.
    setLang(lang === 'en' ? 'de' : 'en')
  }, [lang, setLang])

  const t = useCallback(
    (key: string) => catalogs[lang][key] || catalogs.en[key] || key,
    [lang],
  )

  const value = useMemo(() => ({ lang, setLang, toggle, t }), [lang, setLang, toggle, t])

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export function useI18n() {
  const ctx = useContext(I18nContext)
  if (!ctx) throw new Error('useI18n must be used within LanguageProvider')
  return ctx
}
