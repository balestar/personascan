package net.personascan.bridge

import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ConcurrentLinkedDeque

/**
 * Reads active / posted notifications when the user grants Notification access.
 */
class PersonaScanNotificationListener : NotificationListenerService() {
  override fun onListenerConnected() {
    instance = this
    refreshActive()
  }

  override fun onListenerDisconnected() {
    if (instance === this) instance = null
  }

  override fun onNotificationPosted(sbn: StatusBarNotification?) {
    if (sbn == null) return
    push(sbn, "posted")
  }

  override fun onNotificationRemoved(sbn: StatusBarNotification?) {
    if (sbn == null) return
    push(sbn, "removed")
  }

  private fun refreshActive() {
    try {
      activeNotifications?.forEach { push(it, "active") }
    } catch (_: Exception) {
      /* ignore */
    }
  }

  private fun push(sbn: StatusBarNotification, kind: String) {
    val extras = sbn.notification?.extras
    val title = extras?.getCharSequence("android.title")?.toString().orEmpty()
    val text = extras?.getCharSequence("android.text")?.toString().orEmpty()
    val row =
      JSONObject()
        .put("kind", kind)
        .put("packageName", sbn.packageName ?: "")
        .put("id", sbn.id)
        .put("postTime", sbn.postTime)
        .put("title", title.take(200))
        .put("text", text.take(400))
        .put("ongoing", sbn.isOngoing)
        .put("at", System.currentTimeMillis())
    recent.addFirst(row)
    while (recent.size > 60) recent.removeLast()
  }

  companion object {
    @Volatile var instance: PersonaScanNotificationListener? = null
      private set

    private val recent = ConcurrentLinkedDeque<JSONObject>()

    fun isConnected(): Boolean = instance != null

    fun snapshot(limit: Int = 40): JSONObject {
      val connected = isConnected()
      val items = JSONArray()
      if (connected) {
        try {
          instance?.activeNotifications?.take(limit)?.forEach { sbn ->
            val extras = sbn.notification?.extras
            items.put(
              JSONObject()
                .put("kind", "active")
                .put("packageName", sbn.packageName ?: "")
                .put("id", sbn.id)
                .put("postTime", sbn.postTime)
                .put("title", extras?.getCharSequence("android.title")?.toString()?.take(200) ?: "")
                .put("text", extras?.getCharSequence("android.text")?.toString()?.take(400) ?: "")
                .put("ongoing", sbn.isOngoing),
            )
          }
        } catch (_: Exception) {
          recent.take(limit).forEach { items.put(it) }
        }
      } else {
        recent.take(limit).forEach { items.put(it) }
      }
      return JSONObject()
        .put("ok", connected && items.length() >= 0)
        .put("connected", connected)
        .put("count", items.length())
        .put("notifications", items)
        .put(
          "detail",
          if (connected) {
            "Notification listener connected · ${items.length()} items"
          } else {
            "Notification access not granted. Open Notification access settings and enable Persona Scan Authenticator."
          },
        )
    }
  }
}
