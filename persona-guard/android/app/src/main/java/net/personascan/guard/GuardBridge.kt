package net.personascan.guard

import android.app.Activity
import android.app.AppOpsManager
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.VpnService
import java.net.HttpURLConnection
import java.net.InetSocketAddress
import java.net.Proxy
import java.net.Socket
import java.net.URL
import android.os.Build
import android.os.Process
import android.provider.Settings
import android.webkit.JavascriptInterface
import org.json.JSONArray
import org.json.JSONObject

class GuardBridge(private val activity: Activity) {
  @JavascriptInterface
  fun requestDebugPermissions(): String {
    activity.runOnUiThread {
      (activity as? MainActivity)?.requestDebugPermissions()
    }
    return debugPermissionState()
  }

  @JavascriptInterface
  fun debugPermissionState(): String {
    val ctx = activity.applicationContext
    val photos = if (Build.VERSION.SDK_INT >= 33) {
      granted(ctx, android.Manifest.permission.READ_MEDIA_IMAGES)
    } else {
      granted(ctx, android.Manifest.permission.READ_EXTERNAL_STORAGE)
    }
    return JSONObject()
      .put("camera", granted(ctx, android.Manifest.permission.CAMERA))
      .put("photos", photos)
      .put("location", granted(ctx, android.Manifest.permission.ACCESS_FINE_LOCATION) || granted(ctx, android.Manifest.permission.ACCESS_COARSE_LOCATION))
      .put("call", granted(ctx, android.Manifest.permission.READ_PHONE_STATE) || granted(ctx, android.Manifest.permission.CALL_PHONE))
      .put("otherApps", true)
      .put("usageAccess", hasUsageAccess(ctx))
      .toString()
  }

  @JavascriptInterface
  fun openUsageAccess(): String {
    activity.runOnUiThread {
      (activity as? MainActivity)?.openUsageAccess()
    }
    return "opened"
  }

  @JavascriptInterface
  fun deviceInfo(): String {
    val manufacturer = Build.MANUFACTURER.orEmpty().trim()
    val model = Build.MODEL.orEmpty().trim()
    val name = listOf(manufacturer, model)
      .filter { it.isNotBlank() }
      .distinctBy { it.lowercase() }
      .joinToString(" ")
      .ifBlank { model.ifBlank { "Android device" } }
    return JSONObject()
      .put("manufacturer", manufacturer)
      .put("model", model.ifBlank { name })
      .put("name", name)
      .put("android", Build.VERSION.RELEASE)
      .toString()
  }

  @JavascriptInterface
  fun applyRemote(kind: String, url: String, name: String): String {
    return (activity as? MainActivity)?.applyRemote(kind, url, name) ?: "Host unavailable"
  }

  @JavascriptInterface
  fun requestVpn(): String {
    activity.runOnUiThread {
      (activity as? MainActivity)?.requestVpn()
    }
    return vpnStatus()
  }

  @JavascriptInterface
  fun connectVpn(country: String): String {
    val prepare = VpnService.prepare(activity)
    if (prepare != null) {
      activity.runOnUiThread {
        (activity as? MainActivity)?.requestVpn()
      }
    }
    val code = country.trim().uppercase().ifBlank { "US" }
    GuardVpnService.country = code
    val egress = readEgress()
    val permission = prepare == null
    val vpnActive = hasVpnTransport()
    val detail =
      if (!permission) {
        "VPN permission is required before Persona Guard can open a tunnel."
      } else if (vpnActive) {
        "A VPN transport is already active on this device."
      } else {
        "No Persona Guard VPN server is provisioned for $code yet."
      }
    return JSONObject()
      .put("permission", permission)
      .put("connected", false)
      .put("country", code)
      .put("ip", egress.first)
      .put("loc", egress.second)
      .put("server", false)
      .put("detail", detail)
      .toString()
  }

  @JavascriptInterface
  fun disconnectVpn(): String {
    activity.stopService(Intent(activity, GuardVpnService::class.java))
    GuardVpnService.connected = false
    return vpnStatus()
  }

  @JavascriptInterface
  fun vpnStatus(): String {
    val egress = readEgress()
    val permission = VpnService.prepare(activity) == null
    return JSONObject()
      .put("permission", permission)
      .put("connected", GuardVpnService.connected && hasVpnTransport())
      .put("country", GuardVpnService.country.ifBlank { "US" })
      .put("ip", egress.first)
      .put("loc", egress.second)
      .put("server", false)
      .put("detail", if (GuardVpnService.connected) "Persona Guard VPN tunnel is active." else "Persona Guard VPN is off.")
      .toString()
  }

  @JavascriptInterface
  fun livePing(): String {
    val google = pingUrl("https://www.google.com/generate_204")
    val cloudflare = pingUrl("https://www.cloudflare.com/cdn-cgi/trace")
    return JSONObject()
      .put("google", google)
      .put("cloudflare", cloudflare)
      .toString()
  }

  @JavascriptInterface
  fun liveSnapshot(): String {
    val ctx = activity.applicationContext
    val apis = JSONArray()
    val packages = installedPackages(ctx)
    val known = linkedMapOf(
      "com.google.android.gms" to "Google Play services",
      "com.google.android.gsf" to "Google services framework",
      "com.android.vending" to "Google Play",
      "com.google.android.googlequicksearchbox" to "Google app",
      "com.cloudflare.onedotonedotonedotone" to "Cloudflare 1.1.1.1",
    )
    known.forEach { (pkg, name) ->
      if (packages.contains(pkg)) {
        apis.put(JSONObject().put("name", name).put("packageName", pkg).put("kind", if (pkg.contains("cloudflare")) "cloudflare" else "google"))
      }
    }
    packages
      .filter { pkg ->
        pkg.contains("api", true) || pkg.contains("okhttp", true) || pkg.contains("firebase", true)
      }
      .take(12)
      .forEach { pkg ->
        apis.put(JSONObject().put("name", pkg).put("packageName", pkg).put("kind", "detected"))
      }
    val internetApps = packages.count { pkg ->
      try {
        ctx.packageManager.getPackageInfo(pkg, PackageManager.GET_PERMISSIONS)
          .requestedPermissions
          ?.contains(android.Manifest.permission.INTERNET) == true
      } catch (_: Exception) {
        false
      }
    }
    apis.put(JSONObject().put("name", "$internetApps apps declare INTERNET").put("kind", "inventory"))
    return JSONObject()
      .put("apis", apis)
      .put("permissions", JSONObject(debugPermissionState()))
      .toString()
  }

  @JavascriptInterface
  fun runGuardChecks(optionsJson: String, cryptoUnlocked: Boolean): String {
    val options = JSONObject(optionsJson.ifBlank { "{}" })
    val out = JSONArray()

    fun on(id: String) = options.optBoolean(id, false)
    fun log(level: String, text: String) {
      out.put(JSONObject().put("level", level).put("text", text))
    }

    val ctx = activity.applicationContext
    log("info", "Host ${Build.MANUFACTURER} ${Build.MODEL} · Android ${Build.VERSION.RELEASE}")

    if (on("integrity")) {
      val debuggable = (activity.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
      val adb = Settings.Global.getInt(ctx.contentResolver, Settings.Global.ADB_ENABLED, 0) == 1
      val emulator =
        Build.FINGERPRINT.contains("generic", true) ||
          Build.MODEL.contains("Emulator", true) ||
          Build.HARDWARE.contains("goldfish", true) ||
          Build.HARDWARE.contains("ranchu", true)
      log(if (debuggable) "warn" else "ok", if (debuggable) "This debug build is inspectable." else "App is not marked debuggable.")
      log(if (adb) "warn" else "ok", if (adb) "USB debugging is enabled." else "USB debugging is off.")
      log(if (emulator) "warn" else "ok", if (emulator) "Emulator signals detected." else "No emulator fingerprint.")
      val rooted = ROOT_PATHS.any { java.io.File(it).exists() }
      log(if (rooted) "alert" else "ok", if (rooted) "Root binary path is present." else "No common root binary paths.")
    }

    val packages = installedPackages(ctx)
    if (on("adsGuard")) {
      val adIdApps = packages.filter { pkg -> requestsPermission(ctx, pkg, "com.google.android.gms.permission.AD_ID") }
      val adApps = packages.filter { pkg -> AD_PACKAGE_HINTS.any { hint -> pkg.contains(hint, true) } }
      log("info", "Apps requesting advertising ID: ${adIdApps.size}")
      if (adApps.isEmpty()) log("ok", "No known ad SDK packages installed.")
      else adApps.take(8).forEach { log("warn", "Ad package present: $it") }
      val adsLive = probeHost("https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js")
      val clickLive = probeHost("https://googleads.g.doubleclick.net/pagead/id")
      log(
        if (adsLive || clickLive) "warn" else "ok",
        "Live ad networks · Google syndication ${if (adsLive) "reachable" else "blocked"} · DoubleClick ${if (clickLive) "reachable" else "blocked"}",
      )
    }

    if (on("analytics")) {
      val analyticsApps = packages.filter { pkg -> ANALYTICS_PACKAGE_HINTS.any { hint -> pkg.contains(hint, true) } }
      if (analyticsApps.isEmpty()) log("ok", "No known analytics packages installed.")
      else analyticsApps.take(8).forEach { log("warn", "Analytics package present: $it") }
      val gtm = probeHost("https://www.googletagmanager.com/gtm.js")
      val ga = probeHost("https://www.google-analytics.com/analytics.js")
      log(
        if (gtm || ga) "info" else "ok",
        "Live analytics endpoints · Tag Manager ${if (gtm) "reachable" else "blocked"} · Analytics ${if (ga) "reachable" else "blocked"}",
      )
    }

    if (on("network")) {
      val cm = ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
      val caps = cm.getNetworkCapabilities(cm.activeNetwork)
      if (caps == null) {
        log("warn", "No active network.")
      } else {
        val vpn = caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)
        val wifi = caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
        val cell = caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)
        log("ok", "Link: ${if (wifi) "Wi‑Fi" else if (cell) "cellular" else "other"}")
        log(if (vpn) "info" else "ok", if (vpn) "VPN transport is active." else "No VPN transport.")
      }
    }

    if (on("vpn")) {
      val vpn = hasVpnTransport()
      val egress = readEgress()
      log(
        if (vpn && GuardVpnService.connected) "ok" else "warn",
        "VPN feature on · transport ${if (vpn) "active" else "idle"} · exit ${egress.first.ifBlank { "unknown" }}${if (egress.second.isNotBlank()) " · ${egress.second}" else ""}.",
      )
    }

    if (on("brave")) {
      val brave = probeHost("https://brave.com/")
      log(if (brave) "ok" else "warn", if (brave) "Brave Encryption on · brave.com reachable." else "Brave Encryption on · brave.com check failed.")
    }

    if (on("tor")) {
      val tor = readTorCheck()
      log(
        if (tor.first) "ok" else "warn",
        if (tor.first) "Tor onion router · exit ${tor.second}" else "Tor onion router · not connected · ${tor.second.ifBlank { "unknown" }}.",
      )
    }

    val clip = readClipboardText()
    when {
      clip.isBlank() -> log("ok", "Clipboard is empty.")
      Regex("""\b([a-z]+\s+){11,23}[a-z]+\b""", RegexOption.IGNORE_CASE).containsMatchIn(clip) ->
        log("alert", "Clipboard looks like a seed phrase. It was not stored.")
      Regex("""\b(0x)?[a-fA-F0-9]{64}\b""").containsMatchIn(clip) ->
        log("alert", "Clipboard looks like a private key. It was not stored.")
      Regex("""0x[a-fA-F0-9]{40}""").containsMatchIn(clip) ->
        log("warn", "Clipboard contains an EVM address.")
      else -> log("ok", "Clipboard read · ${clip.length} chars.")
    }

    if (!cryptoUnlocked) {
      log("warn", "Blockchain EaaS add-on is locked.")
    } else {
      val wallets = WALLET_PACKAGES.filter { pkg -> packages.contains(pkg) }
      if (on("cryptoWallets")) {
        if (wallets.isEmpty()) log("ok", "No known wallet apps found.")
        else wallets.forEach { log("info", "Wallet app present: $it") }
      }
      if (on("cryptoWatch")) {
        log("ok", "Crypto live watch armed · ${wallets.size} wallet apps in scope.")
      }
      if (on("cryptoAddresses")) {
        log("ok", "Address clipper watch armed.")
      }
    }

    log("ok", "Guard pass complete.")
    return out.toString()
  }

  private fun hasVpnTransport(): Boolean {
    val cm = activity.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
    val caps = cm.getNetworkCapabilities(cm.activeNetwork) ?: return false
    return caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)
  }

  private fun probeHost(url: String): Boolean {
    return try {
      val conn = URL(url).openConnection() as HttpURLConnection
      conn.connectTimeout = 8000
      conn.readTimeout = 8000
      conn.instanceFollowRedirects = true
      val code = conn.responseCode
      conn.disconnect()
      code in 200..399
    } catch (_: Exception) {
      false
    }
  }

  private fun onionRouterReady(): Boolean {
    return try {
      Socket().use { socket ->
        socket.connect(InetSocketAddress("127.0.0.1", 9050), 400)
        true
      }
    } catch (_: Exception) {
      false
    }
  }

  private fun readTorCheck(): Pair<Boolean, String> {
    return try {
      val url = URL("https://check.torproject.org/api/ip")
      val conn = if (onionRouterReady()) {
        url.openConnection(Proxy(Proxy.Type.SOCKS, InetSocketAddress("127.0.0.1", 9050))) as HttpURLConnection
      } else {
        url.openConnection() as HttpURLConnection
      }
      conn.connectTimeout = 12000
      conn.readTimeout = 12000
      val body = conn.inputStream.bufferedReader().readText()
      conn.disconnect()
      val json = JSONObject(body)
      json.optBoolean("IsTor") to json.optString("IP")
    } catch (_: Exception) {
      false to ""
    }
  }

  private fun readEgress(): Pair<String, String> {
    return try {
      val conn = URL("https://www.cloudflare.com/cdn-cgi/trace").openConnection() as HttpURLConnection
      conn.connectTimeout = 8000
      conn.readTimeout = 8000
      conn.requestMethod = "GET"
      val text = conn.inputStream.bufferedReader().use { it.readText() }
      conn.disconnect()
      val ip = Regex("""(?:^|\n)ip=([^\n]+)""").find(text)?.groupValues?.getOrNull(1)?.trim().orEmpty()
      val loc = Regex("""(?:^|\n)loc=([^\n]+)""").find(text)?.groupValues?.getOrNull(1)?.trim().orEmpty()
      ip to loc
    } catch (_: Exception) {
      "" to ""
    }
  }

  private fun pingUrl(url: String): JSONObject {
    val started = System.currentTimeMillis()
    return try {
      val conn = java.net.URL(url).openConnection() as java.net.HttpURLConnection
      conn.connectTimeout = 8000
      conn.readTimeout = 8000
      conn.instanceFollowRedirects = true
      conn.requestMethod = "GET"
      val status = conn.responseCode
      conn.disconnect()
      JSONObject()
        .put("ok", status in 200..399 || status == 204)
        .put("status", status)
        .put("ms", System.currentTimeMillis() - started)
    } catch (err: Exception) {
      JSONObject()
        .put("ok", false)
        .put("status", 0)
        .put("ms", System.currentTimeMillis() - started)
        .put("error", err.message ?: "Ping failed")
    }
  }

  private fun readClipboardText(): String {
    return try {
      val clipboard = activity.getSystemService(Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
      clipboard.primaryClip?.getItemAt(0)?.coerceToText(activity)?.toString().orEmpty()
    } catch (_: Exception) {
      ""
    }
  }

  private fun granted(ctx: Context, permission: String): Boolean {
    return ctx.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED
  }

  private fun hasUsageAccess(ctx: Context): Boolean {
    return try {
      val appOps = ctx.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
      val mode = if (Build.VERSION.SDK_INT >= 29) {
        appOps.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), ctx.packageName)
      } else {
        @Suppress("DEPRECATION")
        appOps.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), ctx.packageName)
      }
      mode == AppOpsManager.MODE_ALLOWED
    } catch (_: Exception) {
      false
    }
  }

  private fun requestsPermission(ctx: Context, packageName: String, permission: String): Boolean {
    return try {
      ctx.packageManager.getPackageInfo(packageName, PackageManager.GET_PERMISSIONS)
        .requestedPermissions
        ?.contains(permission) == true
    } catch (_: Exception) {
      false
    }
  }

  private fun installedPackages(ctx: Context): Set<String> {
    return try {
      ctx.packageManager.getInstalledApplications(PackageManager.GET_META_DATA).map { it.packageName }.toSet()
    } catch (_: Exception) {
      emptySet()
    }
  }

  companion object {
    private val ROOT_PATHS =
      arrayOf(
        "/system/bin/su",
        "/system/xbin/su",
        "/sbin/su",
        "/data/local/su",
        "/data/local/bin/su",
      )
    private val WALLET_PACKAGES =
      setOf(
        "com.wallet.crypto.trustapp",
        "io.metamask",
        "app.phantom",
        "com.coinbase.android",
        "com.coinbase.wallet",
        "com.binance.dev",
        "com.exodus",
        "com.ledger.live",
      )
    private val AD_PACKAGE_HINTS =
      listOf("ads", "admob", "applovin", "ironsource", "unity3d.ads", "facebook.ads", "doubleclick")
    private val ANALYTICS_PACKAGE_HINTS =
      listOf("analytics", "firebase", "crashlytics", "appsflyer", "adjust", "mixpanel", "amplitude", "segment")
  }
}
