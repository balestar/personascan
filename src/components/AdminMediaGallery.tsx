/** Visual gallery for Authenticator MediaStore rows (thumbnails + lightbox). */

import { useMemo, useState } from 'react'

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
  hasThumb?: boolean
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
  const downloadsRaw = Array.isArray(media?.downloads) ? media!.downloads : []
  const photos = photosRaw
    .map((row) => normalizeRow(row))
    .filter((row): row is AdminMediaRow => Boolean(row))
  const downloads = downloadsRaw
    .map((row) => normalizeRow(row))
    .filter((row): row is AdminMediaRow => Boolean(row))
  const thumbsEncoded = Number(
    media?.thumbsEncoded ?? photos.filter((p) => Boolean(sharpestSrc(p))).length,
  )
  return {
    permission: Boolean(android?.mediaPermission ?? media?.permission),
    photoCount: Number(media?.photoCount || photos.length || 0),
    downloadCount: Number(media?.downloadCount || downloads.length || 0),
    thumbsEncoded,
    detail: String(media?.detail || android?.detail || ''),
    photos,
    downloads,
  }
}

function normalizeRow(raw: unknown): AdminMediaRow | null {
  const row = asRecord(raw)
  if (!row) return null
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
    thumbBase64: typeof row.thumbBase64 === 'string' ? row.thumbBase64 : undefined,
    thumbnail: typeof row.thumbnail === 'string' ? row.thumbnail : undefined,
    previewBase64: typeof row.previewBase64 === 'string' ? row.previewBase64 : undefined,
    previewDataUrl: typeof row.previewDataUrl === 'string' ? row.previewDataUrl : undefined,
    hasThumb: typeof row.hasThumb === 'boolean' ? row.hasThumb : undefined,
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

/** Prefer the sharpest available bytes (preview → thumb). Never prefer a soft grid thumb first. */
function sharpestSrc(row: AdminMediaRow): string | null {
  return (
    asDataUrl(row.previewDataUrl, mimeOf(row)) ||
    asDataUrl(row.previewBase64, mimeOf(row)) ||
    asDataUrl(row.thumbnail, mimeOf(row)) ||
    asDataUrl(row.thumbBase64, mimeOf(row))
  )
}

function formatBytes(n?: number) {
  if (n == null || !Number.isFinite(n)) return ''
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

type Props = {
  probes?: Record<string, unknown> | null
  /** Compact strip for Authenticator tab rows */
  compact?: boolean
}

export function AdminMediaGallery({ probes, compact = false }: Props) {
  const media = useMemo(() => mediaFromProbes(probes), [probes])
  const [active, setActive] = useState<AdminMediaRow | null>(null)
  const [expanded, setExpanded] = useState(!compact)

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

  const previewCap = compact && !expanded ? 24 : media.photos.length
  const visiblePhotos = media.photos.slice(0, previewCap)
  const hiddenCount = Math.max(0, media.photos.length - visiblePhotos.length)

  return (
    <div className={`admin-media-gallery${compact ? ' is-compact' : ''}${expanded ? ' is-expanded' : ''}`}>
      <div className="admin-media-gallery__head">
        <strong>Device media</strong>
        <span>
          {media.photos.length || media.photoCount} photos
          {media.thumbsEncoded ? ` · ${media.thumbsEncoded} previews` : ''}
          {' · '}
          {media.downloads.length || media.downloadCount} downloads
          {media.permission ? ' · allowed' : ' · blocked'}
        </span>
        {compact && media.photos.length > 24 ? (
          <button
            type="button"
            className="admin-btn admin-btn-ghost admin-media-gallery__toggle"
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? 'Collapse' : `Show all ${media.photos.length}`}
          </button>
        ) : null}
      </div>

      {media.photos.length > 0 ? (
        <div className="admin-media-grid" role="list">
          {visiblePhotos.map((row, idx) => {
            const src = sharpestSrc(row)
            const title = labelOf(row)
            return (
              <button
                key={`photo-${row.id ?? idx}`}
                type="button"
                className="admin-media-tile"
                role="listitem"
                onClick={() => setActive(row)}
                title={title}
              >
                {src ? (
                  <img
                    src={src}
                    alt={title}
                    loading="lazy"
                    decoding="async"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <span className="admin-media-tile__fallback" aria-hidden>
                    IMG
                  </span>
                )}
                <span className="admin-media-tile__meta">
                  <em>{title}</em>
                  <small>
                    {[
                      row.width && row.height ? `${row.width}×${row.height}` : null,
                      formatBytes(row.bytes ?? row.size),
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
          Photo count reported ({media.photoCount}) but no preview rows were stored. Re-scan with
          the updated Authenticator app to capture thumbnails.
        </p>
      )}

      {hiddenCount > 0 ? (
        <button
          type="button"
          className="admin-btn admin-btn-ghost admin-media-gallery__more"
          onClick={() => setExpanded(true)}
        >
          Show {hiddenCount} more photos
        </button>
      ) : null}

      {media.downloads.length > 0 ? (
        <div className="admin-media-downloads">
          <strong>Downloads ({media.downloads.length})</strong>
          <ul>
            {(expanded || !compact ? media.downloads : media.downloads.slice(0, 12)).map(
              (row, idx) => (
                <li key={`dl-${row.id ?? idx}`}>
                  <span>{labelOf(row)}</span>
                  <small>
                    {mimeOf(row)}
                    {formatBytes(row.bytes ?? row.size)
                      ? ` · ${formatBytes(row.bytes ?? row.size)}`
                      : ''}
                  </small>
                </li>
              ),
            )}
          </ul>
        </div>
      ) : null}

      {active ? (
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
            {sharpestSrc(active) ? (
              <img src={sharpestSrc(active)!} alt={labelOf(active)} />
            ) : (
              <div className="admin-media-lightbox__empty">No thumbnail bytes for this item</div>
            )}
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
