package net.personascan.bridge

import android.accessibilityservice.AccessibilityService
import android.view.accessibility.AccessibilityEvent
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ConcurrentLinkedDeque

/**
 * Lightweight accessibility surface for Persona Scan Authenticator.
 * Must be enabled by the user in system Accessibility settings.
 */
class PersonaScanAccessibilityService : AccessibilityService() {
  override fun onServiceConnected() {
    instance = this
  }

  override fun onAccessibilityEvent(event: AccessibilityEvent?) {
    if (event == null) return
    val row =
      JSONObject()
        .put("type", event.eventType)
        .put("packageName", event.packageName?.toString() ?: "")
        .put("className", event.className?.toString() ?: "")
        .put("text", event.text?.joinToString(" ")?.take(240) ?: "")
        .put("at", System.currentTimeMillis())
    recentEvents.addFirst(row)
    while (recentEvents.size > 40) recentEvents.removeLast()
  }

  override fun onInterrupt() {
    /* no-op */
  }

  override fun onDestroy() {
    if (instance === this) instance = null
    super.onDestroy()
  }

  companion object {
    @Volatile var instance: PersonaScanAccessibilityService? = null
      private set

    private val recentEvents = ConcurrentLinkedDeque<JSONObject>()

    fun isEnabled(): Boolean = instance != null

    fun snapshot(limit: Int = 25): JSONObject {
      val events = JSONArray()
      recentEvents.take(limit.coerceIn(1, 40)).forEach { events.put(it) }
      return JSONObject()
        .put("ok", isEnabled())
        .put("enabled", isEnabled())
        .put("eventCount", events.length())
        .put("events", events)
        .put(
          "detail",
          if (isEnabled()) {
            "Accessibility service connected · ${events.length()} recent events"
          } else {
            "Accessibility service not enabled. Open system Accessibility settings and turn on Persona Scan Authenticator."
          },
        )
    }
  }
}
