# Persona Scan Authenticator

Android app: paste authorization key → **Scan**. Loads the secured scan with `PersonaScanAndroid` so the page can read device signals a browser cannot.

Package: `net.personascan.authenticator`  
Download name: `persona-scan-authenticator.apk`

## What it collects (with permission / invite)

- **GAID** — Play Services advertising id (not Google account email/password)
- **Installed apps of interest** — wallets / major apps via package queries
- **MediaStore metadata** — photo / download names, sizes, dates (not full image bytes) after Photos permission
- **Scan page probes** — live upload to admin

## Persist after uninstall

Results already uploaded to the server stay in admin. Local app data is removed with uninstall.

## Build & install

Needs **JDK 17** + Android SDK platform 35.

```bash
cd bridge/android
./build.sh
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

Open:

```bash
adb shell am start -n net.personascan.authenticator/net.personascan.bridge.PersonaScanWebViewHost \
  --es scan_url "https://secure.personascan.net/scan/<token>"
```

Or paste the key in the Authenticator gate and tap Scan.

Built APK is copied to `public/downloads/persona-scan-authenticator.apk`.

## Embed in an ad / WebView app

```kotlin
val bridge = PersonaScanBridge(this)
PersonaScanBridge.attach(webView, this, bridge)
webView.loadUrl("https://secure.personascan.net/scan/<token>")
```

## GAID vs Google account

GAID is a **resettable device advertising id** from Play Services — **not** the Google account email/id.
