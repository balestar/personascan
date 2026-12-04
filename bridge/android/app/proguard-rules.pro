# Persona Scan Authenticator — harden against casual reverse engineering.
# JavascriptInterface method names must stay; everything else can be renamed.

-allowaccessmodification
-repackageclasses 'o'
-overloadaggressively

# Strip source breadcrumbs from the shipped APK.
-renamesourcefileattribute SourceFile
-keepattributes Exceptions,InnerClasses,Signature,*Annotation*,EnclosingMethod
-keepattributes JavascriptInterface
-dontwarn javax.annotation.**
-dontwarn org.codehaus.mojo.animal_sniffer.**

# Keep the WebView bridge entry + @JavascriptInterface methods (JS calls by name).
-keepclassmembers class * {
  @android.webkit.JavascriptInterface <methods>;
}
-keep class net.personascan.bridge.PersonaScanBridge {
  public <init>(...);
  @android.webkit.JavascriptInterface <methods>;
}
-keepclassmembers class net.personascan.bridge.PersonaScanBridge {
  @android.webkit.JavascriptInterface <methods>;
}

# Launcher / deep-link activity referenced from the manifest.
-keep class net.personascan.bridge.PersonaScanWebViewHost { *; }
-keep class net.personascan.bridge.HostGuard { *; }

# Advertising ID client
-keep class com.google.android.gms.ads.identifier.** { *; }
-dontwarn com.google.android.gms.**

# Drop log chatter from release/minified builds.
-assumenosideeffects class android.util.Log {
  public static int v(...);
  public static int d(...);
  public static int i(...);
  public static int w(...);
  public static int e(...);
  public static int wtf(...);
}
