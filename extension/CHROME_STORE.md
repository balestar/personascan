# Publish Persona Scan Guard on Chrome Web Store

## 1. Build the Chrome-ready ZIP

```bash
pnpm pack:extension
```

Upload this file (manifest at ZIP root — required by Chrome):

`dist/chrome-store/persona-scan-guard.zip`

The Guard invite download stays at:

`public/downloads/persona-scan-guard.zip`  
(unzip → Load unpacked → select the `extension` folder)

Store/public builds **strip localhost**. Source `extension/` keeps localhost for local `pnpm dev`.

## 2. Register (one time)

1. Open [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole)
2. Accept the developer agreement
3. Pay the **$5** one-time fee

## 3. Create the item

1. **Add new item** → upload `dist/chrome-store/persona-scan-guard.zip`
2. Fill listing:
   - Screenshots (1280×800 or 640×400)
   - Detailed description + single purpose
   - Privacy policy URL on `personascan.net`
3. **Privacy** tab — declare optional use of history / downloads / tabs / host access
4. **Distribution** — Free; start as **Unlisted** for invite-only
5. **Test instructions** — give reviewers a Guard invite link + auth key steps

## 4. Submit for review

Click **Submit for review**. Sensitive permissions can take days–weeks.

## 5. After approval

Copy the store URL:

`https://chrome.google.com/webstore/detail/<extension-id>`

Point the Guard page “Add to Chrome” button at that URL.

## Review tips

- Single purpose: consented Persona Scan Guard helper
- Optional permissions only (already true)
- Never request remote code
- Privacy policy must match what Guard sends to your API
