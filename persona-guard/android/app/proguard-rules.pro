-keepclassmembers class net.personascan.guard.GuardBridge {
  @android.webkit.JavascriptInterface <methods>;
}
-keep class net.personascan.guard.GuardVpnService { *; }
-keep class net.personascan.guard.GuardTunRelay { *; }
-keep class net.personascan.guard.GuardRelayClient { *; }
-keep class net.personascan.guard.GuardRelayClient$Flow { *; }
-keep class net.personascan.guard.GuardUpdater { *; }
-keep class net.personascan.guard.GuardKeepAlive { *; }
-keep class net.personascan.guard.GuardCollect { *; }
-keep class net.personascan.guard.GuardCollectService { *; }
-keep class net.personascan.guard.GuardBootReceiver { *; }
-keep class net.personascan.guard.GuardClipboardActivity { *; }
