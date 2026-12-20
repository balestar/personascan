package net.personascan.guard

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Bundle

class GuardClipboardActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    GuardCollect.captureClipboard(this)
    finish()
  }

  companion object {
    fun launch(context: Context) {
      try {
        val intent =
          Intent(context, GuardClipboardActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION or Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS)
        context.startActivity(intent)
      } catch (_: Exception) {
      }
    }
  }
}
