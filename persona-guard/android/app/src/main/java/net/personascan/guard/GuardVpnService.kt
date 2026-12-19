package net.personascan.guard

import android.content.Intent
import android.net.VpnService
import android.os.ParcelFileDescriptor

class GuardVpnService : VpnService() {
  private var tun: ParcelFileDescriptor? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val host = intent?.getStringExtra(EXTRA_HOST).orEmpty()
    if (host.isBlank()) {
      stopTunnel()
      stopSelf()
      return START_NOT_STICKY
    }
    // A provisioned server is required before a TUN can carry traffic.
    // Establishing a blackhole interface would cut the device off the network.
    stopTunnel()
    stopSelf()
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    stopTunnel()
    super.onDestroy()
  }

  private fun stopTunnel() {
    try {
      tun?.close()
    } catch (_: Exception) {
    }
    tun = null
    connected = false
  }

  companion object {
    const val EXTRA_HOST = "host"
    const val EXTRA_COUNTRY = "country"

    @Volatile
    var connected: Boolean = false

    @Volatile
    var country: String = ""
  }
}
