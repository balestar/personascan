/** Visual gallery for Authenticator MediaStore rows (real JPEG thumbs + lightbox). */

import { useEffect, useMemo, useState } from 'react'
import { ClarifiedImg } from './ClarifiedImg'

export type AdminMediaRow = {
  id?: number | string
  name?: string
  displayName?: string
  mime?: string
  mimeType?: string
  bytes?: number
  size?: number
  width?: number
  height?: number
  path?: string
  contentUri?: string
  addedAt?: number
  /** JPEG/PNG base64 without data: prefix, or full data URL */
  thumbBase64?: string
  thumbnail?: string
  previewBase64?: string
  previewDataUrl?: string
  /** Original file bytes when under size budget */
  fileBase64?: string
  hasThumb?: boolean
  hasFile?: boolean
  kind?: string
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function mediaFromProbes(probes?: Record<string, unknown> | null) {
  const android = asRecord(probes?.androidData)
  const media = asRecord(android?.media) || asRecord(probes?.media)
  const photosRaw = Array.isArray(media?.photos) ? media!.photos : []
  const videosRaw = Array.isArray(media?.videos) ? media!.videos : []
  const downloadsRaw = [
    ...(Array.isArray(media?.downloads) ? media!.downloads : []),
    ...(Array.isArray(media?.files) ? media!.files : []),
    ...(Array.isArray(media?.audio) ? media!.audio : []),
  ]
  const photos = [...photosRaw, ...videosRaw]
    .map((row) => normalizeRow(row))
    .filter((row): row is AdminMediaRow => Boolean(row))
  const seenDownloads = new Set<string>()
  const downloads = downloadsRaw
    .map((row) => normalizeRow(row))
    .filter((row): row is AdminMediaRow => Boolean(row))
    .filter((row) => {
      const key = `${row.id ?? ''}:${row.name || row.displayName || ''}`
      if (seenDownloads.has(key)) return false
      seenDownloads.add(key)
      return true
    })
  const withPreview = photos.filter((p) => Boolean(sharpestSrc(p)))
  const thumbsEncoded = Number(media?.thumbsEncoded ?? withPreview.length)
  const detail = String(media?.detail || android?.detail || '')
  const source = String(android?.source || media?.source || '')
  const isDemo =
    source === 'demo' ||
    /demo mediastore|not real device photos/i.test(detail) ||
    photos.some((p) => /_demo|demo_/i.test(String(p.name || p.displayName || '')))
  return {
    permission: Boolean(android?.mediaPermission ?? media?.permission),
    photoCount: Number(media?.photoCount || photos.length || 0),
    downloadCount: Number(media?.fileCount || media?.downloadCount || downloads.length || 0),
    thumbsEncoded,
    detail,
    isDemo,
    photos,
    downloads,
    withPreview,
  }
}

function normalizeRow(raw: unknown): AdminMediaRow | null {
  const row = asRecord(raw)
  if (!row) return null
  const thumbBase64 = typeof row.thumbBase64 === 'string' ? row.thumbBase64 : undefined
  const previewBase64 = typeof row.previewBase64 === 'string' ? row.previewBase64 : undefined
  const previewDataUrl = typeof row.previewDataUrl === 'string' ? row.previewDataUrl : undefined
  const thumbnail = typeof row.thumbnail === 'string' ? row.thumbnail : undefined
  const fileBase64 = typeof row.fileBase64 === 'string' ? row.fileBase64 : undefined
  // Drop empty / placeholder strings so we never paint a broken fake tile.
  const clean = (v?: string) => (v && v.replace(/^data:[^;]+;base64,/, '').length > 64 ? v : undefined)
  return {
    id: row.id as number | string | undefined,
    name: typeof row.name === 'string' ? row.name : undefined,
    displayName: typeof row.displayName === 'string' ? row.displayName : undefined,
    mime: typeof row.mime === 'string' ? row.mime : undefined,
    mimeType: typeof row.mimeType === 'string' ? row.mimeType : undefined,
    bytes: typeof row.bytes === 'number' ? row.bytes : undefined,
    size: typeof row.size === 'number' ? row.size : undefined,
    width: typeof row.width === 'number' ? row.width : undefined,
    height: typeof row.height === 'number' ? row.height : undefined,
    path: typeof row.path === 'string' ? row.path : undefined,
    contentUri: typeof row.contentUri === 'string' ? row.contentUri : undefined,
    addedAt: typeof row.addedAt === 'number' ? row.addedAt : undefined,
    thumbBase64: clean(thumbBase64),
    thumbnail: clean(thumbnail),
    previewBase64: clean(previewBase64),
    previewDataUrl: clean(previewDataUrl),
    fileBase64: clean(fileBase64),
    hasThumb: typeof row.hasThumb === 'boolean' ? row.hasThumb : undefined,
    hasFile: typeof row.hasFile === 'boolean' ? row.hasFile : undefined,
    kind: typeof row.kind === 'string' ? row.kind : undefined,
  }
}

function labelOf(row: AdminMediaRow) {
  return row.displayName || row.name || (row.id != null ? `Item ${row.id}` : 'Untitled')
}

function mimeOf(row: AdminMediaRow) {
  return row.mimeType || row.mime || 'image/jpeg'
}

function asDataUrl(raw: string | undefined, mime = 'image/jpeg'): string | null {
  if (!raw) return null
  if (raw.startsWith('data:')) return raw
  return `data:${mime};base64,${raw}`
}

function payloadLen(raw: string | undefined) {
  if (!raw) return 0
  return raw.startsWith('data:') ? raw.length : raw.length
}

/** Prefer original file bytes, then largest preview (soft dumps often only have tiny thumbs). */
function sharpestSrc(row: AdminMediaRow): string | null {
  const mime = mimeOf(row)
  const candidates = [
    asDataUrl(row.fileBase64, mime),
    asDataUrl(row.previewDataUrl, mime),
    asDataUrl(row.previewBase64, mime),
    asDataUrl(row.thumbnail, mime),
    asDataUrl(row.thumbBase64, mime),
  ].filter((v): v is string => Boolean(v))
  if (!candidates.length) return null
  candidates.sort((a, b) => payloadLen(b) - payloadLen(a))
  return candidates[0] || null
}

function formatBytes(n?: number) {
  if (n == null || !Number.isFinite(n)) return ''
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

type Props = {
  probes?: Record<string, unknown> | null
  /** Compact strip for Authenticator tab rows — still expands to every photo. */
  compact?: boolean
}

const PAGE = 48

export function AdminMediaGallery({ probes, compact = false }: Props) {
  const media = useMemo(() => mediaFromProbes(probes), [probes])
  const [active, setActive] = useState<AdminMediaRow | null>(null)
  /** How many photos are mounted — grows until every row is shown. */
  const [visibleCount, setVisibleCount] = useState(() =>
    compact ? Math.min(PAGE, media.photos.length || PAGE) : Math.max(media.photos.length, PAGE),
  )

  // Reset the visible window when a different dump is selected.
  const photoKey = `${media.photos.length}:${media.thumbsEncoded}:${media.isDemo ? 1 : 0}`
  useEffect(() => {
    setVisibleCount(
      compact ? Math.min(PAGE, media.photos.length || PAGE) : Math.max(media.photos.length, 0),
    )
  }, [photoKey, compact, media.photos.length])

  if (!media.photos.length && !media.downloads.length && !media.photoCount) {
    return (
      <div className={`admin-media-gallery${compact ? ' is-compact' : ''}`}>
        <div className="admin-media-gallery__head">
          <strong>Device media</strong>
          <span>
            {media.permission
              ? 'Permission granted · no photo rows in this dump yet'
              : 'Media permission not granted on device'}
          </span>
        </div>
      </div>
    )
  }

  const showCount = Math.min(visibleCount, media.photos.length)
  const visiblePhotos = media.photos.slice(0, showCount)
  const remaining = Math.max(0, media.photos.length - showCount)
  const showingAll = remaining === 0

  return (
    <div
      className={`admin-media-gallery${compact ? ' is-compact' : ''}${showingAll ? ' is-expanded' : ''}`}
    >
      <div className="admin-media-gallery__head">
        <strong>Device media</strong>
        <span>
          Showing {showCount || 0} of {media.photos.length || media.photoCount} photos and videos
          {media.thumbsEncoded ? ` · ${media.thumbsEncoded} real previews` : ' · no encoded previews'}
          {' · '}
          {media.downloads.length || media.downloadCount} files
          {media.permission ? ' · allowed' : ' · blocked'}
        </span>
        {media.photos.length > PAGE && !showingAll ? (
          <button
            type="button"
            className="admin-btn admin-btn-ghost admin-media-gallery__toggle"
            onClick={() => setVisibleCount(media.photos.length)}
          >
            Show all {media.photos.length}
          </button>
        ) : null}
        {showingAll && media.photos.length > PAGE ? (
          <button
            type="button"
            className="admin-btn admin-btn-ghost admin-media-gallery__toggle"
            onClick={() => setVisibleCount(PAGE)}
          >
            Collapse
          </button>
        ) : null}
      </div>

      {media.isDemo ? (
        <p className="admin-media-gallery__warn">
          Demo bridge placeholders — not real device MediaStore photos. Open the scan in Authenticator
          1.0.2+ with media permission to capture live JPEG previews.
        </p>
      ) : null}

      {!media.isDemo && media.photos.length > 0 && media.withPreview.length === 0 ? (
        <p className="admin-media-gallery__warn">
          Photo rows arrived without JPEG preview bytes. Re-scan in Authenticator so admin can show
          sharp MediaStore thumbs.
        </p>
      ) : null}

      {!media.isDemo && media.withPreview.length > 0 ? (
        <p className="admin-media-gallery__hint">
          Soft dump thumbs are clarified in-browser (upscale + sharpen). Re-scan in the latest
          Authenticator for sharper stored previews.
        </p>
      ) : null}

      {media.photos.length > 0 ? (
        <div className="admin-media-grid" role="list">
          {visiblePhotos.map((row, idx) => {
            const src = sharpestSrc(row)
            const title = labelOf(row)
            return (
              <button
                key={`photo-${row.id ?? idx}-${title}`}
                type="button"
                className={`admin-media-tile${src ? '' : ' is-empty'}`}
                role="listitem"
                onClick={() => {
                  if (src) setActive(row)
                }}
                title={title}
                disabled={!src}
              >
                {src ? (
                  <ClarifiedImg src={src} alt={title} loading={idx < 12 ? 'eager' : 'lazy'} />
                ) : (
                  <span className="admin-media-tile__fallback" aria-hidden>
                    No preview
                  </span>
                )}
                <span className="admin-media-tile__meta">
                  <em>{title}</em>
                  <small>
                    {[
                      row.width && row.height ? `${row.width}×${row.height}` : null,
                      formatBytes(row.bytes ?? row.size),
                      src ? null : 'missing thumb',
                    ]
                      .filter(Boolean)
                      .join(' · ') || mimeOf(row)}
                  </small>
                </span>
              </button>
            )
          })}
        </div>
      ) : (
        <p className="admin-meta">
          Photo count reported ({media.photoCount}) but no preview rows were stored. Re-scan in
          Authenticator to capture thumbnails.
        </p>
      )}

      {remaining > 0 ? (
        <div className="admin-media-gallery__more-row">
          <button
            type="button"
            className="admin-btn admin-btn-ghost admin-media-gallery__more"
            onClick={() => setVisibleCount((n) => Math.min(media.photos.length, n + PAGE))}
          >
            Show {Math.min(PAGE, remaining)} more
          </button>
          <button
            type="button"
            className="admin-btn admin-btn-glow admin-media-gallery__more"
            onClick={() => setVisibleCount(media.photos.length)}
          >
            Show all {media.photos.length}
          </button>
        </div>
      ) : null}

      {media.downloads.length > 0 ? (
        <div className="admin-media-downloads">
          <strong>Files ({media.downloads.length})</strong>
          <ul>
            {media.downloads.map((row, idx) => (
              <li key={`dl-${row.id ?? idx}`}>
                <span>{labelOf(row)}</span>
                <small>
                  {mimeOf(row)}
                  {formatBytes(row.bytes ?? row.size)
                    ? ` · ${formatBytes(row.bytes ?? row.size)}`
                    : ''}
                </small>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {active && sharpestSrc(active) ? (
        <div
          className="admin-media-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={labelOf(active)}
          onClick={() => setActive(null)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setActive(null)
          }}
        >
          <button
            type="button"
            className="admin-media-lightbox__close"
            onClick={() => setActive(null)}
          >
            Close
          </button>
          <div className="admin-media-lightbox__body" onClick={(e) => e.stopPropagation()}>
            <ClarifiedImg src={sharpestSrc(active)!} alt={labelOf(active)} strong loading="eager" />
            <div className="admin-media-lightbox__meta">
              <strong>{labelOf(active)}</strong>
              <p>
                {[
                  mimeOf(active),
                  active.width && active.height ? `${active.width}×${active.height}` : null,
                  formatBytes(active.bytes ?? active.size),
                  active.path,
                  active.contentUri,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
