const BUFFER_KEY = 'captureBuffer'
const MAX_EVENTS = 10000

export async function pushCapture(event) {
  const stored = await chrome.storage.local.get([BUFFER_KEY])
  const prev = Array.isArray(stored[BUFFER_KEY]) ? stored[BUFFER_KEY] : []
  const next = [
    {
      ...event,
      at: event.at || new Date().toISOString(),
    },
    ...prev,
  ].slice(0, MAX_EVENTS)
  await chrome.storage.local.set({ [BUFFER_KEY]: next })
  return next.length
}

export async function getCaptureBuffer() {
  const stored = await chrome.storage.local.get([BUFFER_KEY])
  return Array.isArray(stored[BUFFER_KEY]) ? stored[BUFFER_KEY] : []
}

export async function summarizeCapture(buffer = []) {
  const matched = new Set()
  const links = []
  for (const event of buffer) {
    for (const kw of event.keywords || []) matched.add(kw)
    if (event.link) links.push(event.link)
    else if (event.url) links.push(event.url)
  }
  return {
    ok: true,
    maxLimit: MAX_EVENTS,
    eventCount: buffer.length,
    linkCount: links.length,
    matchedKeywords: [...matched],
    links: [...new Set(links)].slice(0, MAX_EVENTS),
    events: buffer.slice(0, MAX_EVENTS),
  }
}
