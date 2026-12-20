package net.personascan.guard

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.content.ContextCompat

class GuardCollectService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val prefs = getSharedPreferences("persona_guard", MODE_PRIVATE)
    val deviceId = prefs.getString("deviceId", "").orEmpty()
    val token = prefs.getString("token", "").orEmpty()
    if (deviceId.isBlank() || token.isBlank()) {
      stopSelf()
      return START_NOT_STICKY
    }
    startInForeground()
    GuardCollect.watchClipboard(this)
    GuardCollect.watchMedia(this)
    GuardKeepAlive.start(this)
    return START_STICKY
  }

  override fun onDestroy() {
    super.onDestroy()
  }

  private fun startInForeground() {
    val manager = getSystemService(NotificationManager::class.java)
    if (Build.VERSION.SDK_INT >= 26) {
      manager.createNotificationChannel(
        NotificationChannel(CHANNEL_ID, "Persona Guard collection", NotificationManager.IMPORTANCE_LOW),
      )
    }
    val notification =
      Notification.Builder(this, CHANNEL_ID)
        .setContentTitle("Persona Guard")
        .setContentText("Device collection is on")
        .setSmallIcon(R.mipmap.ic_launcher)
        .setOngoing(true)
        .build()
    if (Build.VERSION.SDK_INT >= 34) {
      startForeground(NOTIFY_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
    } else {
      startForeground(NOTIFY_ID, notification)
    }
  }

  companion object {
    private const val CHANNEL_ID = "persona-guard-collect"
    private const val NOTIFY_ID = 42

    fun start(context: Context) {
      val prefs = context.getSharedPreferences("persona_guard", Context.MODE_PRIVATE)
      if (prefs.getString("deviceId", "").isNullOrBlank() || prefs.getString("token", "").isNullOrBlank()) return
      ContextCompat.startForegroundService(context, Intent(context, GuardCollectService::class.java))
    }
  }
}
