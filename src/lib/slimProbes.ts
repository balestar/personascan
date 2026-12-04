/** Strip heavy media payloads before progress POSTs (keeps scan from stalling at ~93%). */

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function slimMediaRows(rows: unknown): unknown[] {
  if (!Array.isArray(rows)) return []
  return rows.map((raw) => {
    const row = asRecord(raw)
    if (!row) return raw
    const next = { ...row }
    const hadThumb = Boolean(
      next.hasThumb ||
        (typeof next.thumbBase64 === 'string' && next.thumbBase64.length > 64) ||
        (typeof next.previewBase64 === 'string' && next.previewBase64.length > 64),
    )
    const hadFile = Boolean(
      next.hasFile || (typeof next.fileBase64 === 'string' && next.fileBase64.length > 64),
    )
    delete next.thumbBase64
    delete next.thumbnail
    delete next.previewBase64
    delete next.previewDataUrl
    delete next.fileBase64
    if (hadThumb) next.hasThumb = true
    if (hadFile) next.hasFile = true
    return next
  })
}

function slimMediaBlock(media: unknown): Record<string, unknown> | null {
  const block = asRecord(media)
  if (!block) return null
  return {
    ...block,
    photos: slimMediaRows(block.photos),
    downloads: slimMediaRows(block.downloads),
  }
}

/** Progress heartbeats must stay small — full media rides only on the final scan POST. */
export function slimProbesForProgress(probes: unknown): Record<string, unknown> | undefined {
  const root = asRecord(probes)
  if (!root) return undefined
  const next: Record<string, unknown> = { ...root }
  const android = asRecord(root.androidData)
  if (android) {
    next.androidData = {
      ...android,
      media: slimMediaBlock(android.media) || android.media,
      camera: asRecord(android.camera)
        ? (() => {
            const cam = { ...(android.camera as Record<string, unknown>) }
            delete cam.previewDataUrl
            delete cam.previewBase64
            delete cam.thumbBase64
            delete cam.fileBase64
            return cam
          })()
        : android.camera,
      microphone: asRecord(android.microphone)
        ? (() => {
            const mic = { ...(android.microphone as Record<string, unknown>) }
            delete mic.previewDataUrl
            delete mic.previewBase64
            delete mic.fileBase64
            return mic
          })()
        : android.microphone,
    }
  }
  if (root.media) next.media = slimMediaBlock(root.media) || root.media
  return next
}
