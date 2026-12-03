# Persona Scan Guard

Always-on Chrome/Brave extension (Manifest V3) for consented device-surface checks during a Persona Scan session.

## Functions

| Surface | What it does |
| --- | --- |
| **History** | Full dump up to **10,000** entries (links, session times, keyword tags) |
| **Downloads** | Full dump up to **10,000** (links, live in-progress, keyword tags) |
| **Pages** | Live open tabs dump (title, URL, text, in-page links, session/tab ids) |
| **Apps** | Lists installed **browser** extensions/apps (`chrome.management`) |
| **Background** | Always-on capture of every history visit + download event it can see |
| **Notifications** | Permission + test alert (does not read OS tray or SMS) |
| **Camera / mic** | Capability probe via `getUserMedia` (not continuous recording) |
| **Scan button** | Idle until pressed; pulls a full snapshot + capture buffer while the session key is valid |

Risk keywords are still tagged on dumped items when they appear; they no longer filter what gets captured.

## Ads host bridge

Use the drop-in Android host in [`../bridge/android`](../bridge/android):

```kotlin
PersonaScanBridge.attach(webView, context)
webView.loadUrl("https://secure.personascan.net/scan/<token>")
```

That exposes `window.PersonaScanAndroid` with GAID, install referrer, and installed packages (Trust Wallet, MetaMask, …). The secured scan dumps these into **Advertising ID** and **App context** findings.

Browser check without a device: open the scan URL with `?ps_bridge=demo`.

## Install (unpacked)

1. Open Chrome or Brave → `chrome://extensions` / `brave://extensions`
2. Enable **Developer mode**
3. Click **Load unpacked** → select `extension/`
4. Click the toolbar icon — Guard opens as a **popup** (not a full page)
5. **Grant permissions** once → leave **Always on** checked
6. **Open scan** launches the session in a focused popup window
7. After updates, click **Reload** on the extension card (v2.1.0+)

## Use with a scan

1. Open the recipient scan invite (`/scan/<token>`) — Guard saves the token + origin automatically
2. If permissions are missing, a **Grant permissions** banner appears on the scan page (required Chrome user gesture)
3. Popup **Open** reopens `${origin}/scan/${token}` (not the marketing homepage)
4. Guard auto-connects when Always on + permissions are already granted
5. Start the scan — full dumps (history/downloads/pages/links) merge into the report

Reload the extension to **v2.0.0+** after pulling these fixes.

## Limits

- Cannot list OS-installed phone/desktop apps outside Chromium
- Cannot read Google Account My Activity from Google’s servers
- Cannot read SMS OTP or other apps’ notifications
