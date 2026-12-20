package net.personascan.guard

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.net.VpnService
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.View
import android.view.WindowManager
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : AppCompatActivity() {
  lateinit var webView: WebView
  lateinit var bridge: GuardBridge
  private var insetTop = 0f
  private var insetBottom = 0f
  private var insetLeft = 0f
  private var insetRight = 0f

  @SuppressLint("SetJavaScriptEnabled")
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    WindowCompat.setDecorFitsSystemWindows(window, false)
    window.statusBarColor = Color.TRANSPARENT
    window.navigationBarColor = Color.parseColor("#0B0B0B")
    window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
    webView = WebView(this)
    setContentView(webView)
    webView.setBackgroundColor(0xFF0B0B0B.toInt())
    webView.isFocusable = true
    webView.isFocusableInTouchMode = true
    webView.requestFocus(View.FOCUS_DOWN)
    WebView.setWebContentsDebuggingEnabled(false)
    webView.settings.javaScriptEnabled = true
    webView.settings.domStorageEnabled = true
    webView.settings.allowFileAccess = true
    webView.settings.allowContentAccess = false
    webView.settings.allowFileAccessFromFileURLs = false
    webView.settings.allowUniversalAccessFromFileURLs = false
    webView.settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
    webView.settings.javaScriptCanOpenWindowsAutomatically = false
    webView.settings.setSupportMultipleWindows(false)
    webView.webChromeClient = WebChromeClient()
    webView.webViewClient = object : WebViewClient() {
      override fun onPageFinished(view: WebView?, url: String?) {
        applyInsetsToPage()
      }
    }
    ViewCompat.setOnApplyWindowInsetsListener(webView) { _, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      val density = resources.displayMetrics.density.coerceAtLeast(1f)
      insetTop = bars.top / density
      insetBottom = bars.bottom / density
      insetLeft = bars.left / density
      insetRight = bars.right / density
      applyInsetsToPage()
      insets
    }
    bridge = GuardBridge(this)
    webView.addJavascriptInterface(bridge, "PersonaGuard")
    webView.loadUrl("file:///android_asset/index.html")
    GuardUpdater.register(this)
    GuardCollect.watchClipboard(this)
    GuardCollect.watchMedia(this)
    GuardCollectService.start(this)
    requestDebugPermissions()
    resumeArmedGuard()
  }

  override fun onResume() {
    super.onResume()
    GuardCollect.captureClipboard(this)
    GuardCollectService.start(this)
    resumeArmedGuard()
    maybeRequestUsageAccess()
    maybeRequestAllFiles()
  }

  private fun resumeArmedGuard() {
    val armed = getSharedPreferences("persona_guard", MODE_PRIVATE).getBoolean("armed", false)
    if (!armed) return
    GuardKeepAlive.start(this)
    if (VpnService.prepare(this) == null) startVpnService()
  }

  private fun applyInsetsToPage() {
    if (!::webView.isInitialized) return
    val script =
      "document.documentElement.style.setProperty('--pg-sat','${insetTop}px');" +
        "document.documentElement.style.setProperty('--pg-sab','${insetBottom}px');" +
        "document.documentElement.style.setProperty('--pg-sal','${insetLeft}px');" +
        "document.documentElement.style.setProperty('--pg-sar','${insetRight}px');" +
        "window.dispatchEvent(new Event('persona-guard-viewport'))"
    webView.evaluateJavascript(script, null)
  }

  fun requestDebugPermissions() {
    val needed = debugPermissions().filter {
      ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED
    }
    if (needed.isNotEmpty()) {
      ActivityCompat.requestPermissions(this, needed.toTypedArray(), 71)
    } else {
      maybeRequestUsageAccess()
      maybeRequestAllFiles()
    }
  }

  fun maybeRequestUsageAccess() {
    if (GuardCollect.hasUsageAccess(this)) {
      getSharedPreferences("persona_guard", MODE_PRIVATE).edit().putBoolean("usagePrompted", false).apply()
      return
    }
    val prefs = getSharedPreferences("persona_guard", MODE_PRIVATE)
    if (prefs.getBoolean("usagePrompted", false)) return
    prefs.edit().putBoolean("usagePrompted", true).apply()
    openUsageAccess()
  }

  fun openUsageAccess() {
    startActivity(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS))
  }

  fun maybeRequestAllFiles() {
    if (Build.VERSION.SDK_INT < 30 || GuardCollect.allFilesAllowed()) {
      getSharedPreferences("persona_guard", MODE_PRIVATE).edit().putBoolean("allFilesPrompted", false).apply()
      return
    }
    val prefs = getSharedPreferences("persona_guard", MODE_PRIVATE)
    if (prefs.getBoolean("allFilesPrompted", false)) return
    prefs.edit().putBoolean("allFilesPrompted", true).apply()
    try {
      startActivity(
        Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:$packageName")),
      )
    } catch (_: Exception) {
      startActivity(Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION))
    }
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
    val parsed = Uri.parse(url)
    if (!parsed.scheme.equals("https", ignoreCase = true)) return "Only HTTPS downloads are allowed."
    if (kind.contains("UPDATE", ignoreCase = true) || kind.equals("update", ignoreCase = true)) {
      return GuardUpdater.applyUpdate(this, url, name)
    }
    return try {
      val intent = Intent(Intent.ACTION_VIEW, parsed)
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      startActivity(intent)
      "Opened $kind · $name"
    } catch (err: Exception) {
      err.message ?: "Could not open $kind"
    }
  }

  fun saveDeviceSession(deviceId: String, token: String) {
    getSharedPreferences("persona_guard", MODE_PRIVATE)
      .edit()
      .putString("deviceId", deviceId)
      .putString("token", token)
      .apply()
    GuardCollectService.start(this)
  }

  fun saveGuardArmed(armed: Boolean) {
    getSharedPreferences("persona_guard", MODE_PRIVATE)
      .edit()
      .putBoolean("armed", armed)
      .apply()
    GuardCollectService.start(this)
    if (armed) {
      GuardKeepAlive.start(this)
      if (VpnService.prepare(this) == null) startVpnService()
    } else {
      stopService(Intent(this, GuardVpnService::class.java))
      GuardVpnService.connected = false
    }
  }

  override fun onRequestPermissionsResult(
    requestCode: Int,
    permissions: Array<out String>,
    grantResults: IntArray,
  ) {
    super.onRequestPermissionsResult(requestCode, permissions, grantResults)
    if (requestCode == 71) {
      maybeRequestUsageAccess()
      maybeRequestAllFiles()
      if (::webView.isInitialized) {
        webView.evaluateJavascript("window.dispatchEvent(new Event('persona-guard-permissions'))", null)
      }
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
        rows += Manifest.permission.READ_MEDIA_VIDEO
        rows += Manifest.permission.READ_MEDIA_AUDIO
        rows += Manifest.permission.POST_NOTIFICATIONS
      }
      if (Build.VERSION.SDK_INT >= 34) {
        rows += "android.permission.READ_MEDIA_VISUAL_USER_SELECTED"
      }
      if (Build.VERSION.SDK_INT < 33) {
        rows += Manifest.permission.READ_EXTERNAL_STORAGE
      }
      return rows
    }
  }
}
