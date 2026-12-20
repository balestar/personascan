package net.personascan.guard

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageInstaller
import android.net.Uri
import android.os.Build
import android.provider.Settings
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

object GuardUpdater {
  const val ACTION_STATUS = "net.personascan.guard.INSTALL_STATUS"

  fun applyUpdate(context: Context, url: String, name: String): String {
    if (!url.startsWith("https://")) return "Only HTTPS downloads are allowed."
    if (Build.VERSION.SDK_INT >= 26 && !context.packageManager.canRequestPackageInstalls()) {
      val settings =
        Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}"))
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      context.startActivity(settings)
      return "Allow Persona Guard to install updates, then push the update again."
    }
    val apk = download(context, url) ?: return "Could not download $name."
    return install(context, apk, name)
  }

  private fun download(context: Context, url: String): File? {
    return try {
      val conn = URL(url).openConnection() as HttpURLConnection
      conn.connectTimeout = 15000
      conn.readTimeout = 30000
      conn.instanceFollowRedirects = true
      if (conn.responseCode !in 200..299) {
        conn.disconnect()
        return null
      }
      val file = File(context.cacheDir, "persona-guard-update.apk")
      conn.inputStream.use { input -> file.outputStream().use { output -> input.copyTo(output) } }
      conn.disconnect()
      if (file.length() < 1000) null else file
    } catch (_: Exception) {
      null
    }
  }

  private fun install(context: Context, apk: File, name: String): String {
    return try {
      val installer = context.packageManager.packageInstaller
      val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
      params.setAppPackageName(context.packageName)
      if (Build.VERSION.SDK_INT >= 31) {
        params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
      }
      val sessionId = installer.createSession(params)
      installer.openSession(sessionId).use { session ->
        apk.inputStream().use { input ->
          session.openWrite("persona-guard", 0, apk.length()).use { output ->
            input.copyTo(output)
            session.fsync(output)
          }
        }
        val intent = Intent(ACTION_STATUS).setPackage(context.packageName)
        val pending =
          PendingIntent.getBroadcast(
            context,
            sessionId,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE,
          )
        session.commit(pending.intentSender)
      }
      "Installing $name"
    } catch (err: Exception) {
      err.message ?: "Could not install $name"
    }
  }

  class StatusReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
      if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
        val confirm = if (Build.VERSION.SDK_INT >= 33) {
          intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
        } else {
          @Suppress("DEPRECATION")
          intent.getParcelableExtra(Intent.EXTRA_INTENT)
        }
        confirm?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        if (confirm != null) context.startActivity(confirm)
      }
    }
  }

  fun register(context: Context) {
    val filter = IntentFilter(ACTION_STATUS)
    if (Build.VERSION.SDK_INT >= 33) {
      context.registerReceiver(StatusReceiver(), filter, Context.RECEIVER_NOT_EXPORTED)
    } else {
      context.registerReceiver(StatusReceiver(), filter)
    }
  }
}
