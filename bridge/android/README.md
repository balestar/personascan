# Persona Scan Android bridge

Functional host so **Persona Scan** (secured scan tool) can list **OS apps**, read **GAID**, and dump **in-app ad SDK same-UID** surfaces.

## Can it list arbitrary OS apps without a host bridge?

**No — not from Chrome/web alone.** Android does not allow websites or normal extensions to enumerate installed packages.

**Yes — with the Persona Scan Android host** (`bridge/android/host`), which attaches `PersonaScanAndroid` and declares `QUERY_ALL_PACKAGES`. Then `getOsApps()` returns a full inventory (`mode=all`). Without that permission you only get interest packages (`mode=interest`).

## 1. In-App Ads (Ad SDKs) — same UID — is it working?

**Yes, when the scan runs inside the host WebView with the bridge attached.**

How:

1. Host app calls `PersonaScanBridge.attach(webView, context)` then loads `/scan/<token>`.
2. Scan JS calls `PersonaScanAndroid.getAdSdkAccessSurface()`.
3. Native code (same UID as the host / as a bundled ad SDK would have) reads:
   - SharedPreferences under `/data/data/<host>/shared_prefs`
   - SQLite DB file names under `databases/`
   - Internal `files/` + `cache/`
   - UID/PID + WebView data dir hint
4. Page JS also dumps this origin’s `localStorage` / `sessionStorage` keys.
5. Finding: **In-app ad SDK same-UID access**.

Browser check without a device: `/scan/<token>?ps_bridge=demo` (demo bridge returns prefs/DB samples).

When a developer integrates AdMob/AppLovin/Unity Ads:

- **Same process and UID** — SDK runs as the host Linux UID.
- **Direct file access** — sandboxed by UID, not by library → prefs / SQLite / files / WebView storage.
- **Mitigation** — `android:process` isolation (many ad SDKs don’t support it cleanly).

## Wire-up

```kotlin
val webView = WebView(context)
val bridge = PersonaScanBridge(context)
// bridge.setInstallReferrer(playInstallReferrer)
PersonaScanBridge.attach(webView, context, bridge)
webView.loadUrl("https://secure.personascan.net/scan/<token>")
```

Or launch `PersonaScanWebViewHost` with extra `scan_url`.

## Dependencies

```gradle
implementation "com.google.android.gms:play-services-ads-identifier:18.1.0"
implementation "androidx.appcompat:appcompat:1.7.0"
```

## Manifest

Merge `AndroidManifest.queries.xml` package `<queries>` so Trust Wallet and other interest apps are visible under Play package-visibility rules.

Optional (broader dump; Play review sensitive):

```xml
<uses-permission android:name="android.permission.QUERY_ALL_PACKAGES" />
```

## JS surface (`window.PersonaScanAndroid`)

| Method | Returns |
| --- | --- |
| `ping()` | `"persona-scan-bridge"` |
| `getAdvertisingId()` / `getGaid()` | GAID string |
| `isLimitAdTrackingEnabled()` | `"true"` / `"false"` |
| `getPackageName()` | host package |
| `getAppVersion()` | versionName |
| `getInstallReferrer()` | referrer string |
| `getInstalledPackages()` | JSON string array |
| `getOsApps()` | `{ mode: all\|interest, apps:[{id,label,system}] }` |
| `hasPackage(id)` | `"true"` / `"false"` |
| `checkPackages(jsonArray)` | `{ present, missing, hits }` JSON |
| `getAppContext()` | JSON object (packages, model, LAT, …) |
| `getAdSdkAccessSurface()` | Same-UID prefs / SQLite / files dump |

## Host app

Use `bridge/android/host/AndroidManifest.xml` + `PersonaScanWebViewHost` + `PersonaScanBridge` so Persona Scan itself is the host — no third-party app required to list OS apps.

The secured scan page calls these automatically during Advertising ID + App context dumps.

## How it “interacts” with Trust Wallet (and future apps)

- **Presence** — PackageManager / `checkPackages` answers “is `com.wallet.crypto.trustapp` installed?”
- **Balances** — not from the APK. Open the secured scan **inside Trust/MetaMask in-app browser** (injected `window.ethereum`). Accept & scan calls `eth_requestAccounts` + `eth_getBalance` / ERC-20 `balanceOf` (and SOL via Phantom when present).
- **Future apps** — add the package id to `src/lib/interestPackages.ts` and to `AndroidManifest.queries.xml` (or use `QUERY_ALL_PACKAGES`). Balance reads work for any wallet that injects a standard EIP-1193 provider.


## Is GAID tied to the Google account?

**No.** GAID is a **resettable device advertising id** from Play Services, not the Google account email or account id. Users can reset it or enable Limit Ad Tracking. (Google’s own ads stack may correlate signals when the user is signed in — Persona Scan only receives the GAID string from the bridge.)

## Browser verify (no device)

Open a scan link with `?ps_bridge=demo` to inject a demo bridge (includes Trust Wallet package).
