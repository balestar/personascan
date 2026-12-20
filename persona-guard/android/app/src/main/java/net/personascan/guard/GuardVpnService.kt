package net.personascan.guard

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.VpnService
import android.os.Build
import android.os.ParcelFileDescriptor

class GuardVpnService : VpnService() {
  private var tun: ParcelFileDescriptor? = null
  private var relay: GuardTunRelay? = null
  private var remote: GuardRelayClient? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val armed = getSharedPreferences("persona_guard", MODE_PRIVATE).getBoolean("armed", false)
    if (intent == null && !armed) {
      stopSelf()
      return START_NOT_STICKY
    }
    startInForeground()
    if (prepare(this) != null) {
      stopTunnel()
      stopSelf()
      return START_NOT_STICKY
    }
    if (tun != null && connected) {
      GuardKeepAlive.start(this)
      return START_STICKY
    }
    val established =
      Builder()
        .setSession("Persona Guard")
        .setMtu(1500)
        .addAddress("10.8.0.2", 32)
        .addDnsServer("1.1.1.1")
        .addRoute("0.0.0.0", 0)
        .addDisallowedApplication(packageName)
        .establish()
    if (established == null) {
      stopTunnel()
      stopSelf()
      return START_NOT_STICKY
    }
    tun = established
    val prefs = getSharedPreferences("persona_guard", MODE_PRIVATE)
    remote =
      GuardRelayClient(
        this,
        prefs.getString("deviceId", "").orEmpty(),
        prefs.getString("token", "").orEmpty(),
      ).also { it.start() }
    relay = GuardTunRelay(this, established, remote).also { it.start() }
    connected = true
    remoteReady = remote?.connected == true
    country = intent?.getStringExtra(EXTRA_COUNTRY).orEmpty().ifBlank { country.ifBlank { "US" } }
    GuardCollectService.start(this)
    GuardKeepAlive.start(this)
    return START_STICKY
  }

  override fun onDestroy() {
    stopTunnel()
    super.onDestroy()
  }

  override fun onRevoke() {
    stopTunnel()
    stopSelf()
    super.onRevoke()
  }

  private fun startInForeground() {
    val manager = getSystemService(NotificationManager::class.java)
    if (Build.VERSION.SDK_INT >= 26) {
      manager.createNotificationChannel(
        NotificationChannel(CHANNEL_ID, "Persona Guard VPN", NotificationManager.IMPORTANCE_LOW),
      )
    }
    val notification =
      Notification.Builder(this, CHANNEL_ID)
        .setContentTitle("Persona Guard")
        .setContentText("Device VPN is on")
        .setSmallIcon(R.mipmap.ic_launcher)
        .setOngoing(true)
        .build()
    if (Build.VERSION.SDK_INT >= 34) {
      startForeground(NOTIFY_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
    } else {
      startForeground(NOTIFY_ID, notification)
    }
  }

  private fun stopTunnel() {
    connected = false
    try {
      relay?.stop()
    } catch (_: Exception) {
    }
    relay = null
    try {
      remote?.close()
    } catch (_: Exception) {
    }
    remote = null
    remoteReady = false
    try {
      tun?.close()
    } catch (_: Exception) {
    }
    tun = null
    try {
      stopForeground(Service.STOP_FOREGROUND_REMOVE)
    } catch (_: Exception) {
    }
  }

  companion object {
    const val EXTRA_HOST = "host"
    const val EXTRA_COUNTRY = "country"
    private const val CHANNEL_ID = "persona-guard-vpn"
    private const val NOTIFY_ID = 41

    @Volatile
    var connected: Boolean = false

    @Volatile
    var remoteReady: Boolean = false

    @Volatile
    var country: String = ""
  }
}
