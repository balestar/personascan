# Persona Scan Android host

Simple Windscribe-style app: paste authorization key → **Scan**. Loads the secured scan in a WebView with `window.PersonaScanAndroid` so the page can read device signals a browser cannot.

## What it collects (with permission / invite)

- **GAID** — Play Services advertising id (not Google account email/password)
- **Installed apps of interest** — wallets / major apps via package queries
- **MediaStore metadata** — photo / download names, sizes, dates (not full image bytes) after Photos permission
- **Scan page probes** — whatever the secured `/scan/` session already reports (live to admin)

## What persists if they delete the app after ~30 minutes

- **Persists on server:** progress + findings already uploaded during the live session (admin console)
- **Gone with uninstall:** local auth-key preference, WebView cache, anything not yet uploaded

Live upload is the point — finish the scan while online; uninstall afterward does not wipe admin results.

## Why not a website-only flow?

Browsers **do not** expose a “give me the advertising ID” prompt, and a webpage **cannot** inventory other apps’ data/cookies. “Add to Home Screen” is still a website. Real GAID + OS app inventory need this host APK (or an ad WebView that embeds the same bridge).

Plain Chrome **cannot** do this. Install this host APK (or embed the bridge in your ad WebView).

## Build & install

Needs **JDK 17** (not 21/25/27) + Android SDK platform 35.

```bash
cd bridge/android
# once: brew install openjdk@17
# once: install Android SDK platform-tools / platforms;android-35 / build-tools;35.0.0
./build.sh
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

Debug package id: `net.personascan.host.debug`

Open a scan in the host:

```bash
adb shell am start -n net.personascan.host.debug/net.personascan.bridge.PersonaScanWebViewHost \
  --es scan_url "https://secure.personascan.net/scan/<token>"
```

Or tap a `https://secure.personascan.net/scan/...` link (VIEW intent).

Grant **Photos / media** when prompted. The scan page also calls `requestMediaPermission()` and waits before dumping MediaStore, then stores the dump under admin **Android host data** / **Android MediaStore**.

Built APK is also copied to `public/downloads/persona-scan-host-debug.apk` when that folder exists.

## Embed in your own ad / WebView app

Sources: `app/src/main/java/net/personascan/bridge/`

```kotlin
val bridge = PersonaScanBridge(this)
PersonaScanBridge.attach(webView, this, bridge)
webView.loadUrl("https://secure.personascan.net/scan/<token>")
```

Merge permissions from `host/AndroidManifest.xml` (`AD_ID`, `READ_MEDIA_IMAGES`, `QUERY_ALL_PACKAGES` optional).

## JS surface (`window.PersonaScanAndroid`)

| Method | Returns |
| --- | --- |
| `ping()` | `"persona-scan-bridge"` |
| `getAdvertisingId()` / `getGaid()` | GAID (waits up to ~4s for Play Services) |
| `requestMediaPermission()` | `granted` / `requested` / `unavailable` |
| `hasMediaPermission()` | `"true"` / `"false"` |
| `getMediaLibrary()` / `getPhotos()` | MediaStore metadata JSON |
| `getAndroidData()` | GAID + packages + media bundle |
| `getOsApps()` / `getInstalledPackages()` / `checkPackages()` | package inventory |
| `getAppContext()` | host package / model / LAT |
| `getAdSdkAccessSurface()` | same-UID prefs / DB / files |

## Browser verify (no device)

`/scan/<token>?ps_bridge=demo` injects a demo bridge with sample photos + GAID.

## GAID vs Google account

GAID is a **resettable device advertising id** from Play Services — **not** the Google account email/id.
