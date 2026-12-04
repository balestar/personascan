package net.personascan.bridge

import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.appcompat.app.AppCompatActivity

/**
 * Drop-in host Activity: loads a secured Persona Scan invite inside a WebView
 * with the functional PersonaScanAndroid bridge attached.
 *
 * Launch:
 *   Intent extra `scan_url` = https://secure.personascan.net/scan/<token>
 *   or VIEW https://secure.personascan.net/scan/<token>
 */
class PersonaScanWebViewHost : AppCompatActivity() {
  private lateinit var webView: WebView
  private lateinit var bridge: PersonaScanBridge

  @SuppressLint("SetJavaScriptEnabled")
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    webView = WebView(this)
    setContentView(webView)

    bridge = PersonaScanBridge(this)
    PersonaScanBridge.attach(webView, this, bridge)

    webView.webChromeClient = WebChromeClient()
    webView.webViewClient =
      object : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
          val host = request.url.host ?: return false
          // Keep secured scan + Persona Scan origins inside the WebView.
          if (
            host == "secure.personascan.net" ||
              host.endsWith(".personascan.net") ||
              host == "localhost" ||
              host == "127.0.0.1"
          ) {
            return false
          }
          return false
        }
      }

    // Ask for photos early so getAndroidData() can succeed on first scan.
    val status = bridge.requestMediaPermission()
    if (status == "granted") {
      loadScanUrl()
    } else {
      // Still load the scan; JS will call requestMediaPermission() and wait.
      loadScanUrl()
    }
  }

  private fun loadScanUrl() {
    val fromExtra = intent.getStringExtra(EXTRA_SCAN_URL)
    val fromView = intent.data?.toString()?.takeIf { it.startsWith("http") }
    val url = fromExtra ?: fromView ?: DEFAULT_URL
    webView.loadUrl(url)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    loadScanUrl()
  }

  override fun onRequestPermissionsResult(
    requestCode: Int,
    permissions: Array<out String>,
    grantResults: IntArray,
  ) {
    super.onRequestPermissionsResult(requestCode, permissions, grantResults)
    if (requestCode != PersonaScanBridge.REQ_MEDIA) return
    val granted =
      (grantResults.isNotEmpty() &&
        grantResults.any { it == PackageManager.PERMISSION_GRANTED }) ||
        bridge.hasMediaPermission() == "true"

    // Notify the secured scan page so probeAndroidData can continue.
    val js =
      """
      (function(){
        try {
          var detail = { granted: ${if (granted) "true" else "false"} };
          window.dispatchEvent(new CustomEvent('personascan-media-permission', { detail: detail }));
          if (typeof window.__psMediaPermissionResolve === 'function') {
            window.__psMediaPermissionResolve(detail.granted);
            window.__psMediaPermissionResolve = null;
          }
        } catch (e) {}
      })();
      """.trimIndent()
    webView.evaluateJavascript(js, null)
  }

  override fun onDestroy() {
    try {
      bridge.bindActivity(null)
      webView.destroy()
    } catch (_: Exception) {
      /* ignore */
    }
    super.onDestroy()
  }

  companion object {
    const val EXTRA_SCAN_URL = "scan_url"
    private const val DEFAULT_URL = "https://secure.personascan.net/"
  }
}
