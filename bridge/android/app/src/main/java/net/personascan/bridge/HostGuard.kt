package net.personascan.bridge

import android.content.Context
import android.content.pm.ApplicationInfo
import android.os.Build
import android.os.Debug
import java.io.BufferedReader
import java.io.File
import java.io.InputStreamReader
import java.net.Socket

/**
 * Lightweight reverse-engineering / tamper heuristics.
 * Not a silver bullet — raises the bar for casual RE, Frida attach, and debug hooks.
 */
object HostGuard {
  data class Verdict(val ok: Boolean, val reason: String)

  fun evaluate(context: Context): Verdict {
    if (Debug.isDebuggerConnected() || Debug.waitingForDebugger()) {
      return Verdict(false, "debugger")
    }
    if (isTracerPidAttached()) {
      return Verdict(false, "tracer")
    }
    if (hasFridaArtifacts()) {
      return Verdict(false, "instrumentation")
    }
    if (isSuspiciousInstaller(context)) {
      return Verdict(false, "installer")
    }
    // Debuggable flag should be false on production sideloads built as release/minified.
    val debuggable =
      (context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
    if (debuggable && Build.TYPE.equals("user", ignoreCase = true) && looksPatched(context)) {
      return Verdict(false, "patched")
    }
    return Verdict(true, "ok")
  }

  private fun isTracerPidAttached(): Boolean {
    return try {
      val status = File("/proc/self/status")
      if (!status.canRead()) return false
      status.useLines { lines ->
        lines.any { line ->
          line.startsWith("TracerPid:") &&
            line.substringAfter(':').trim().let { it.isNotEmpty() && it != "0" }
        }
      }
    } catch (_: Exception) {
      false
    }
  }

  private fun hasFridaArtifacts(): Boolean {
    val paths =
      arrayOf(
        "/data/local/tmp/frida-server",
        "/data/local/tmp/re.frida.server",
        "/system/bin/frida-server",
        "/system/xbin/frida-server",
      )
    if (paths.any { File(it).exists() }) return true
    // Common Frida default port probe — fail closed only when clearly open.
    return try {
      Socket("127.0.0.1", 27042).use { true }
    } catch (_: Exception) {
      false
    }
  }

  private fun isSuspiciousInstaller(context: Context): Boolean {
    return try {
      val pm = context.packageManager
      val installer =
        if (Build.VERSION.SDK_INT >= 30) {
          pm.getInstallSourceInfo(context.packageName).installingPackageName
        } else {
          @Suppress("DEPRECATION")
          pm.getInstallerPackageName(context.packageName)
        }
      // Empty installer is normal for sideload — only flag known RE tooling packages.
      val bad =
        setOf(
          "com.android.vending.billing.InAppBillingService.COIN",
          "com.chelpus.lackypatch",
          "com.dimonvideo.luckypatcher",
          "com.topjohnwu.magisk",
        )
      installer != null && installer.lowercase() in bad
    } catch (_: Exception) {
      false
    }
  }

  private fun looksPatched(context: Context): Boolean {
    // Heuristic: APK path renamed / cloned into unusual dirs often used by crackers.
    val source = context.applicationInfo.sourceDir ?: return false
    val lower = source.lowercase()
    return lower.contains("/lucky") ||
      lower.contains("/patch") ||
      lower.contains("magisk") ||
      lower.contains("/xposed")
  }

  /** Cheap runtime string cloak so secrets are not plain UTF-8 in the APK. */
  fun reveal(mask: IntArray, key: Int): String {
    val chars = CharArray(mask.size)
    for (i in mask.indices) {
      chars[i] = (mask[i] xor (key + i * 13)).toChar()
    }
    return String(chars)
  }

  fun whichSu(): Boolean {
    val paths =
      arrayOf(
        "/system/bin/su",
        "/system/xbin/su",
        "/sbin/su",
        "/data/local/su",
        "/data/local/bin/su",
      )
    if (paths.any { File(it).exists() }) return true
    return try {
      val proc = Runtime.getRuntime().exec(arrayOf("which", "su"))
      BufferedReader(InputStreamReader(proc.inputStream)).use { reader ->
        reader.readLine()?.isNotBlank() == true
      }
    } catch (_: Exception) {
      false
    }
  }
}
