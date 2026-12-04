package net.personascan.bridge

import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.view.View
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import java.net.URLDecoder
import net.personascan.authenticator.R

/**
 * Windscribe-simple host:
 * 1) Paste authorization key / scan link
 * 2) Tap Scan
 * 3) Secured scan runs in WebView with PersonaScanAndroid bridge (GAID, apps, media)
 *
 * Deep links with /scan/<token> skip the gate and start immediately.
 */
class PersonaScanWebViewHost : AppCompatActivity() {
  private lateinit var webView: WebView
  private lateinit var gate: View
  private lateinit var authKeyInput: EditText
  private lateinit var errorView: TextView
  private lateinit var scanBtn: Button
  private lateinit var bridge: PersonaScanBridge

  private var scanStarted = false
  private var guardArmedUntil: String? = null

  @SuppressLint("SetJavaScriptEnabled")
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val guard = HostGuard.evaluate(this)
    if (!guard.ok) {
      // Fail closed when a debugger / instrumentation hook is attached.
      finishAndRemoveTask()
      return
    }
    setContentView(R.layout.activity_host)

    webView = findViewById(R.id.web)
    gate = findViewById(R.id.gate)
    authKeyInput = findViewById(R.id.authKey)
    errorView = findViewById(R.id.error)
    scanBtn = findViewById(R.id.scanBtn)

    bridge = PersonaScanBridge(this)
    bridge.onGuardArmed = { untilIso ->
      guardArmedUntil = untilIso
      applyGateMode()
    }
    PersonaScanBridge.attach(webView, this, bridge)
    // Ask for notification permission early so update alerts can show.
    bridge.requestAllPermissions()
    bridge.checkForAppUpdateAsync()

    val prefs = getSharedPreferences(PREFS, MODE_PRIVATE)
    guardArmedUntil = prefs.getString(KEY_GUARD_UNTIL, null)
    applyGateMode()

    webView.webChromeClient = WebChromeClient()
    webView.webViewClient =
      object : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
          // Keep Persona Scan origins inside the WebView.
          return false
        }
      }

    scanBtn.setOnClickListener { startFromInput() }
    authKeyInput.setOnEditorActionListener { _, actionId, _ ->
      if (actionId == EditorInfo.IME_ACTION_DONE || actionId == EditorInfo.IME_ACTION_GO) {
        startFromInput()
        true
      } else {
        false
      }
    }

    // Prefill last key for this short-lived install (cleared when app is uninstalled).
    val remembered = prefs.getString(KEY_AUTH, "").orEmpty()
    if (remembered.isNotBlank()) authKeyInput.setText(remembered)

    // Restore in-progress scan after sleep / process death instead of resetting to the key gate.
    val restoredBundle = savedInstanceState?.getBundle(STATE_WEB)
    val deep = resolveScanUrl(intent)
    val resumeUrl =
      deep
        ?: savedInstanceState?.getString(STATE_SCAN_URL)?.trim().orEmpty().ifBlank { null }
        ?: prefs.getString(KEY_SCAN_URL, null)?.trim()?.ifBlank { null }
    if (restoredBundle != null && !resumeUrl.isNullOrBlank()) {
      scanStarted = true
      gate.visibility = View.GONE
      webView.visibility = View.VISIBLE
      keepAwake(true)
      webView.restoreState(restoredBundle)
    } else if (!resumeUrl.isNullOrBlank()) {
      startScan(resumeUrl)
    } else if (deep != null) {
      startScan(deep)
    }
  }

  override fun onSaveInstanceState(outState: Bundle) {
    super.onSaveInstanceState(outState)
    if (!scanStarted || !::webView.isInitialized) return
    val webState = Bundle()
    webView.saveState(webState)
    outState.putBundle(STATE_WEB, webState)
    val url = webView.url?.takeIf { it.startsWith("http") } ?: prefsScanUrl()
    if (!url.isNullOrBlank()) outState.putString(STATE_SCAN_URL, url)
  }

  override fun onPause() {
    // Pausing JS timers mid-scan freezes progress and looks like a reset after sleep.
    if (::webView.isInitialized && !scanStarted) {
      webView.onPause()
      webView.pauseTimers()
    }
    super.onPause()
  }

  private fun startFromInput() {
    errorView.visibility = View.GONE
    val raw = authKeyInput.text?.toString().orEmpty().trim()
    if (raw.isBlank()) {
      showError(getString(R.string.gate_error_empty))
      return
    }
    val url = normalizeToScanUrl(raw)
    if (url == null) {
      showError(getString(R.string.gate_error_bad))
      return
    }
    getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(KEY_AUTH, raw).apply()
    startScan(url)
  }

  private fun startScan(url: String) {
    // Same scan already loaded — do not loadUrl again (remounts React and restarts the scan).
    if (scanStarted && ::webView.isInitialized) {
      val current = webView.url?.trim().orEmpty()
      if (current.isNotEmpty() && sameScanTarget(current, url)) {
        keepAwake(true)
        gate.visibility = View.GONE
        webView.visibility = View.VISIBLE
        return
      }
    }
    scanStarted = true
    gate.visibility = View.GONE
    webView.visibility = View.VISIBLE
    keepAwake(true)
    getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(KEY_SCAN_URL, url).apply()
    // Ask for standard runtime permissions (media / mic / notifications / location).
    bridge.requestAllPermissions()
    webView.loadUrl(url)
  }

  /** Match scan URLs ignoring trailing slash / fragment noise. */
  private fun sameScanTarget(a: String, b: String): Boolean {
    fun norm(raw: String): String {
      val noHash = raw.substringBefore('#').trim().trimEnd('/')
      return noHash.lowercase()
    }
    return norm(a) == norm(b)
  }

  private fun keepAwake(on: Boolean) {
    if (on) {
      window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    } else {
      window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }
  }

  private fun prefsScanUrl(): String? =
    getSharedPreferences(PREFS, MODE_PRIVATE).getString(KEY_SCAN_URL, null)?.trim()?.ifBlank { null }

  private fun showError(message: String) {
    errorView.text = message
    errorView.visibility = View.VISIBLE
  }

  private fun applyGateMode() {
    val untilMs = runCatching { java.time.Instant.parse(guardArmedUntil).toEpochMilli() }.getOrNull()
    val armed = untilMs != null && untilMs > System.currentTimeMillis()
    if (armed) {
      getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(KEY_GUARD_UNTIL, guardArmedUntil).apply()
      scanBtn.text = getString(R.string.gate_guard_on)
    } else {
      guardArmedUntil = null
      getSharedPreferences(PREFS, MODE_PRIVATE).edit().remove(KEY_GUARD_UNTIL).apply()
      scanBtn.text = getString(R.string.gate_scan)
    }
  }

  private fun showGate() {
    webView.stopLoading()
    webView.loadUrl("about:blank")
    webView.visibility = View.GONE
    gate.visibility = View.VISIBLE
    scanStarted = false
    keepAwake(false)
    getSharedPreferences(PREFS, MODE_PRIVATE).edit().remove(KEY_SCAN_URL).apply()
    applyGateMode()
  }

  private fun resolveScanUrl(intent: Intent?): String? {
    if (intent == null) return null
    val fromExtra = intent.getStringExtra(EXTRA_SCAN_URL)?.trim().orEmpty()
    if (fromExtra.isNotBlank()) return normalizeToScanUrl(fromExtra)
    val data = intent.data?.toString()?.trim().orEmpty()
    if (data.isNotBlank()) return normalizeToScanUrl(data)
    return null
  }

  /**
   * Accepts:
   * - raw token / auth key
   * - https://secure.personascan.net/scan/<token>
   * - https://secure.personascan.net/authenticator/<token>
   * - https://secure.personascan.net/guard/<token> (same session token → open scan surface)
   * - personascan://scan/<token>
   */
  private fun normalizeToScanUrl(raw: String): String? {
    val value = raw.trim()
    if (value.isEmpty()) return null

    if (value.startsWith("http://") || value.startsWith("https://") || value.startsWith("personascan://")) {
      return try {
        val uri = android.net.Uri.parse(value)
        val path = uri.path.orEmpty()
        val host = uri.host.orEmpty()
        val token =
          when {
            path.startsWith("/scan/") ||
              path.startsWith("/guard/") ||
              path.startsWith("/authenticator/") ->
              path.substringAfterLast('/').let { URLDecoder.decode(it, "UTF-8") }
            host == "scan" || host == "guard" || host == "authenticator" ->
              path.trim('/').let { URLDecoder.decode(it, "UTF-8") }
            else -> null
          }
        if (token.isNullOrBlank()) null else "$SCAN_BASE/${encodeToken(token)}"
      } catch (_: Exception) {
        null
      }
    }

    // Raw key: reject whitespace / obvious junk
    if (value.contains(' ') || value.length < 16) return null
    return "$SCAN_BASE/${encodeToken(value)}"
  }

  private fun encodeToken(token: String): String =
    android.net.Uri.encode(token.trim())

  override fun onResume() {
    super.onResume()
    if (::webView.isInitialized) {
      webView.resumeTimers()
      webView.onResume()
    }
    if (scanStarted) keepAwake(true)
    if (::bridge.isInitialized) bridge.checkForAppUpdateAsync()
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    val deep = resolveScanUrl(intent) ?: return
    startScan(deep)
  }

  override fun onRequestPermissionsResult(
    requestCode: Int,
    permissions: Array<out String>,
    grantResults: IntArray,
  ) {
    super.onRequestPermissionsResult(requestCode, permissions, grantResults)
    if (requestCode != PersonaScanBridge.REQ_MEDIA && requestCode != PersonaScanBridge.REQ_ALL) {
      return
    }
    val granted =
      (grantResults.isNotEmpty() &&
        grantResults.any { it == PackageManager.PERMISSION_GRANTED }) ||
        bridge.hasMediaPermission() == "true"

    val js =
      """
      (function(){
        try {
          var detail = { granted: ${if (granted) "true" else "false"}, requestCode: $requestCode };
          window.dispatchEvent(new CustomEvent('personascan-media-permission', { detail: detail }));
          window.dispatchEvent(new CustomEvent('personascan-host-permissions', { detail: detail }));
          if (typeof window.__psMediaPermissionResolve === 'function') {
            window.__psMediaPermissionResolve(detail.granted);
            window.__psMediaPermissionResolve = null;
          }
          if (typeof window.__psHostPermissionResolve === 'function') {
            window.__psHostPermissionResolve(detail);
            window.__psHostPermissionResolve = null;
          }
        } catch (e) {}
      })();
      """.trimIndent()
    if (::webView.isInitialized) webView.evaluateJavascript(js, null)
  }

  @Deprecated("Deprecated in Java")
  override fun onBackPressed() {
    if (webView.visibility == View.VISIBLE && webView.canGoBack()) {
      webView.goBack()
      return
    }
    if (webView.visibility == View.VISIBLE) {
      // Return to key gate instead of exiting — user may retry.
      showGate()
      return
    }
    super.onBackPressed()
  }

  override fun onDestroy() {
    try {
      bridge.bindActivity(null)
      if (::webView.isInitialized) webView.destroy()
    } catch (_: Exception) {
      /* ignore */
    }
    super.onDestroy()
  }

  companion object {
    const val EXTRA_SCAN_URL = "scan_url"
    private const val SCAN_BASE = "https://secure.personascan.net/scan"
    private const val PREFS = "persona_scan_host"
    private const val KEY_AUTH = "auth_key"
    private const val KEY_GUARD_UNTIL = "guard_armed_until"
    private const val KEY_SCAN_URL = "scan_url"
    private const val STATE_WEB = "ps_webview_state"
    private const val STATE_SCAN_URL = "ps_scan_url"
  }
}
