# Persona Scan Guard

Real Chrome / Brave **Manifest V3** extension (toolbar popup — not a website).

## Chrome Web Store (publish)

```bash
pnpm pack:extension
```

Upload **`dist/chrome-store/persona-scan-guard.zip`** to the [Developer Dashboard](https://chrome.google.com/webstore/devconsole).

Full steps: [CHROME_STORE.md](./CHROME_STORE.md)

## Local / invite ZIP

`public/downloads/persona-scan-guard.zip` — unzip → **Load unpacked** → select the `extension` folder.

Source `extension/` keeps localhost for `pnpm dev`. Packaged builds strip localhost (Chrome-ready).

## Install (unpacked)

1. `chrome://extensions` → Developer mode → **Load unpacked**
2. Select the `extension` folder
3. Toolbar popup → **Sign in with key** → **Grant permissions** once

## Permissions

Required: `storage`, `activeTab`, `alarms`  
Optional (user grant): `history`, `downloads`, `tabs`, `scripting`, `management`, `notifications`, `<all_urls>`
