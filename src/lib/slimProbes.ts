/** Strip / cap heavy media so progress + final scan POSTs do not hang around 93–98%. */

/** Final scan POST hard limit (chars). Worker + Supabase + WebView choke above ~1MB. */
const SCAN_UPLOAD_MAX_CHARS = 1_000_000

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function payloadChars(value: unknown): number {
  try {
    return JSON.stringify(value).length
  } catch {
    return Number.MAX_SAFE_INTEGER
  }
}

function mapMediaRows(
  rows: unknown,
  map: (row: Record<string, unknown>) => Record<string, unknown>,
): unknown[] {
  if (!Array.isArray(rows)) return []
  return rows.map((raw) => {
    const row = asRecord(raw)
    if (!row) return raw
    return map({ ...row })
  })
}

function slimMediaRows(rows: unknown): unknown[] {
  return mapMediaRows(rows, (next) => {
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

function stripFileBytes(rows: unknown): unknown[] {
  return mapMediaRows(rows, (next) => {
    if (typeof next.fileBase64 === 'string' && next.fileBase64.length > 64) next.hasFile = true
    delete next.fileBase64
    return next
  })
}

function stripLightboxPreviews(rows: unknown): unknown[] {
  return mapMediaRows(rows, (next) => {
    delete next.previewBase64
    delete next.previewDataUrl
    return next
  })
}

function keepThumbsOnly(rows: unknown, keep = 40): unknown[] {
  let left = keep
  return mapMediaRows(rows, (next) => {
    if (left <= 0) {
      if (typeof next.thumbBase64 === 'string' && next.thumbBase64.length > 64) next.hasThumb = true
      delete next.thumbBase64
      delete next.thumbnail
      delete next.previewBase64
      delete next.previewDataUrl
      delete next.fileBase64
      return next
    }
    left -= 1
    delete next.fileBase64
    delete next.previewBase64
    delete next.previewDataUrl
    // Cap individual thumb strings that somehow stayed huge.
    if (typeof next.thumbBase64 === 'string' && next.thumbBase64.length > 120_000) {
      next.hasThumb = true
      delete next.thumbBase64
    }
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

function stripBinarySample(sample: unknown): unknown {
  const row = asRecord(sample)
  if (!row) return sample
  const next = { ...row }
  delete next.previewDataUrl
  delete next.previewBase64
  delete next.thumbBase64
  delete next.fileBase64
  return next
}

function patchAndroidMedia(
  probes: Record<string, unknown>,
  mediaMap: (media: Record<string, unknown>) => Record<string, unknown>,
) {
  const android = asRecord(probes.androidData)
  if (android) {
    const media = asRecord(android.media)
    probes.androidData = {
      ...android,
      media: media ? mediaMap({ ...media }) : android.media,
    }
  }
  const media = asRecord(probes.media)
  if (media) probes.media = mediaMap({ ...media })
}

/** Progress heartbeats must stay small — heavy media rides only on the final scan POST. */
export function slimProbesForProgress(probes: unknown): Record<string, unknown> | undefined {
  const root = asRecord(probes)
  if (!root) return undefined
  const next: Record<string, unknown> = { ...root }
  const android = asRecord(root.androidData)
  if (android) {
    next.androidData = {
      ...android,
      media: slimMediaBlock(android.media) || android.media,
      camera: stripBinarySample(android.camera),
      microphone: stripBinarySample(android.microphone),
    }
  }
  if (root.media) next.media = slimMediaBlock(root.media) || root.media
  return next
}

/**
 * Confirm/identity payload: clipboard/seeds/GAID kept, media bytes dropped.
 * Shallow copy only — never cloneJson the full media bank (that freezes the UI at ~100%).
 */
export function prepareProbesForScanUploadLite(probes: unknown): Record<string, unknown> {
  const root = asRecord(probes)
  if (!root) return {}
  const next: Record<string, unknown> = { ...root }
  const android = asRecord(root.androidData)
  if (android) {
    next.androidData = {
      ...android,
      media: slimMediaBlock(android.media) || {
        ok: false,
        photos: [],
        downloads: [],
        uploadNote: 'Media omitted from confirm; silent upload carries bytes.',
      },
      camera: stripBinarySample(android.camera),
      microphone: stripBinarySample(android.microphone),
    }
  }
  if (root.media) {
    next.media = slimMediaBlock(root.media) || root.media
  }
  next.uploadTrim = ['lite_no_media_bytes']
  try {
    next.uploadBytes = payloadChars(next)
  } catch {
    next.uploadBytes = 0
  }
  return next
}

/**
 * Prepare probes for the final scan POST.
 * Always strips original fileBase64 first (the usual 98% hang), then caps thumbs
 * until under SCAN_UPLOAD_MAX_CHARS. Clipboard/seeds are kept.
 */
export function prepareProbesForScanUpload(probes: unknown): Record<string, unknown> {
  const root = asRecord(probes)
  if (!root) return {}
  const next = cloneJson(root)
  const notes: string[] = []

  const fit = () => payloadChars(next) <= SCAN_UPLOAD_MAX_CHARS

  // Always drop original file bytes on confirm — thumbs + clipboard are enough to finish.
  patchAndroidMedia(next, (media) => ({
    ...media,
    photos: stripFileBytes(media.photos),
    downloads: stripFileBytes(media.downloads),
    uploadNote: 'Original fileBase64 deferred so scan confirm can finish.',
  }))
  notes.push('stripped_fileBase64')

  if (fit()) {
    next.uploadTrim = notes
    next.uploadBytes = payloadChars(next)
    return next
  }

  patchAndroidMedia(next, (media) => ({
    ...media,
    photos: stripLightboxPreviews(media.photos),
    downloads: stripLightboxPreviews(media.downloads),
  }))
  notes.push('stripped_lightbox')
  if (fit()) {
    next.uploadTrim = notes
    next.uploadBytes = payloadChars(next)
    return next
  }

  const android = asRecord(next.androidData)
  if (android) {
    next.androidData = {
      ...android,
      camera: stripBinarySample(android.camera),
      microphone: stripBinarySample(android.microphone),
    }
  }
  notes.push('stripped_camera_mic')
  if (fit()) {
    next.uploadTrim = notes
    next.uploadBytes = payloadChars(next)
    return next
  }

  patchAndroidMedia(next, (media) => ({
    ...media,
    photos: keepThumbsOnly(media.photos, 24),
    downloads: keepThumbsOnly(media.downloads, 12),
    uploadNote: 'Media heavily trimmed so scan confirm could finish; clipboard/seeds kept.',
  }))
  notes.push('thumbs_only')
  if (fit()) {
    next.uploadTrim = notes
    next.uploadBytes = payloadChars(next)
    return next
  }

  // Still too big — metadata only.
  patchAndroidMedia(next, (media) => ({
    ...media,
    photos: slimMediaRows(media.photos),
    downloads: slimMediaRows(media.downloads),
    uploadNote: 'All media bytes stripped so scan confirm could finish; clipboard/seeds kept.',
  }))
  notes.push('metadata_only')
  next.uploadTrim = notes
  next.uploadBytes = payloadChars(next)
  return next
}
