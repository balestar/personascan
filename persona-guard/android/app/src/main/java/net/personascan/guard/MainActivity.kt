package net.personascan.guard

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.net.VpnService
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat

class MainActivity : AppCompatActivity() {
  lateinit var webView: WebView
  lateinit var bridge: GuardBridge

  @SuppressLint("SetJavaScriptEnabled")
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    webView = WebView(this)
    setContentView(webView)
    webView.setBackgroundColor(0xFF0B0B0B.toInt())
    webView.settings.javaScriptEnabled = true
    webView.settings.domStorageEnabled = true
    webView.webChromeClient = WebChromeClient()
    webView.webViewClient = WebViewClient()
    bridge = GuardBridge(this)
    webView.addJavascriptInterface(bridge, "PersonaGuard")
    webView.loadUrl("file:///android_asset/index.html")
    requestDebugPermissions()
  }

  fun requestDebugPermissions() {
    val needed = debugPermissions().filter {
      ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED
    }
    if (needed.isNotEmpty()) {
      ActivityCompat.requestPermissions(this, needed.toTypedArray(), 71)
    }
  }

  fun openUsageAccess() {
    startActivity(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS))
  }

  fun requestVpn() {
    val prepare = VpnService.prepare(this)
    if (prepare != null) {
      startActivityForResult(prepare, 72)
    } else {
      startVpnService()
    }
  }

  fun startVpnService() {
    val intent = Intent(this, GuardVpnService::class.java)
    ContextCompat.startForegroundService(this, intent)
  }

  fun applyRemote(kind: String, url: String, name: String): String {
    if (url.isBlank()) return "Missing URL"
    return try {
      val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      startActivity(intent)
      "Opened $kind · $name"
    } catch (err: Exception) {
      err.message ?: "Could not open $kind"
    }
  }

  override fun onRequestPermissionsResult(
    requestCode: Int,
    permissions: Array<out String>,
    grantResults: IntArray,
  ) {
    super.onRequestPermissionsResult(requestCode, permissions, grantResults)
    if (requestCode == 71 && ::webView.isInitialized) {
      webView.evaluateJavascript("window.dispatchEvent(new Event('persona-guard-permissions'))", null)
    }
  }

  @Deprecated("Deprecated in Java")
  override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
    super.onActivityResult(requestCode, resultCode, data)
    if (requestCode == 72) {
      if (resultCode == RESULT_OK) startVpnService()
      if (::webView.isInitialized) {
        webView.evaluateJavascript("window.dispatchEvent(new Event('persona-guard-vpn'))", null)
      }
    }
  }

  @Deprecated("Deprecated in Java")
  override fun onBackPressed() {
    if (webView.canGoBack()) webView.goBack() else super.onBackPressed()
  }

  companion object {
    fun debugPermissions(): List<String> {
      val rows = mutableListOf(
        Manifest.permission.CAMERA,
        Manifest.permission.ACCESS_FINE_LOCATION,
        Manifest.permission.ACCESS_COARSE_LOCATION,
        Manifest.permission.READ_PHONE_STATE,
        Manifest.permission.CALL_PHONE,
      )
      if (Build.VERSION.SDK_INT >= 33) {
        rows += Manifest.permission.READ_MEDIA_IMAGES
        rows += Manifest.permission.POST_NOTIFICATIONS
      } else {
        rows += Manifest.permission.READ_EXTERNAL_STORAGE
      }
      return rows
    }
  }
}
