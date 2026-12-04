/** Renders a photo with client-side clarify (upscale + unsharp) for soft dump thumbs. */

import { useEffect, useState } from 'react'
import { clarifyImageSrc } from '../lib/sharpenImage'

type Props = {
  src: string
  alt: string
  className?: string
  loading?: 'eager' | 'lazy'
  /** Stronger upscale for lightbox. */
  strong?: boolean
}

export function ClarifiedImg({ src, alt, className, loading = 'lazy', strong = false }: Props) {
  const [out, setOut] = useState(src)

  useEffect(() => {
    let alive = true
    setOut(src)
    void clarifyImageSrc(src, strong ? { minEdge: 900, targetEdge: 1600 } : { minEdge: 640, targetEdge: 1080 }).then(
      (next) => {
        if (alive && next) setOut(next)
      },
    )
    return () => {
      alive = false
    }
  }, [src, strong])

  return (
    <img
      src={out}
      alt={alt}
      className={className}
      loading={loading}
      decoding="async"
      referrerPolicy="no-referrer"
    />
  )
}
