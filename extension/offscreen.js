chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== 'OFFSCREEN_READ_CLIPBOARD') return undefined
  ;(async () => {
    try {
      const text = await navigator.clipboard.readText()
      sendResponse({
        ok: true,
        text: String(text || ''),
        length: String(text || '').length,
        at: new Date().toISOString(),
      })
    } catch (err) {
      sendResponse({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        detail: 'Clipboard read failed. Grant clipboard permission and keep Chrome focused.',
      })
    }
  })()
  return true
})
