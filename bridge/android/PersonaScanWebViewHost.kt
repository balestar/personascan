package net.personascan.bridge

import android.annotation.SuppressLint
import android.os.Bundle
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.appcompat.app.AppCompatActivity

/**
 * Drop-in host Activity: loads a secured Persona Scan invite inside a WebView
 * with the functional PersonaScanAndroid bridge attached.
 *
 * Intent extra: scan_url = https://secure.personascan.net/scan/<token>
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
    // Optional: bridge.setInstallReferrer(referrerFromPlayApi)
    PersonaScanBridge.attach(webView, this, bridge)

    webView.webViewClient = WebViewClient()
    webView.webChromeClient = WebChromeClient()

    val url =
      intent.getStringExtra(EXTRA_SCAN_URL)
        ?: "https://secure.personascan.net/"
    webView.loadUrl(url)
  }

  override fun onDestroy() {
    webView.destroy()
    super.onDestroy()
  }

  companion object {
    const val EXTRA_SCAN_URL = "scan_url"
  }
}
