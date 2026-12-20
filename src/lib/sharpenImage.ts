/** Client-side upscale + unsharp for soft admin MediaStore thumbs already saved in dumps. */

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.decoding = 'async'
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('image_load_failed'))
    img.src = src
  })
}

/** 3×3 unsharp-mask style convolution on ImageData. */
function unsharp(data: ImageData, amount = 0.55): ImageData {
  const { width: w, height: h, data: src } = data
  const out = new Uint8ClampedArray(src.length)
  const kernel = [0, -1, 0, -1, 5, -1, 0, -1, 0]
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      for (let c = 0; c < 3; c++) {
        let acc = 0
        for (let ky = -1; ky <= 1; ky++) {
          for (let kx = -1; kx <= 1; kx++) {
            const xx = Math.min(w - 1, Math.max(0, x + kx))
            const yy = Math.min(h - 1, Math.max(0, y + ky))
            const ki = (ky + 1) * 3 + (kx + 1)
            acc += src[(yy * w + xx) * 4 + c] * kernel[ki]!
          }
        }
        const base = src[i + c]!
        out[i + c] = Math.min(255, Math.max(0, base + (acc - base) * amount))
      }
      out[i + 3] = src[i + 3]!
    }
  }
  return new ImageData(out, w, h)
}

/**
 * Upscale soft thumbs and sharpen for admin display.
 * Returns the original src if enhancement is unnecessary or fails.
 */
export async function clarifyImageSrc(src: string, opts?: { minEdge?: number; targetEdge?: number }) {
  const minEdge = opts?.minEdge ?? 640
  const targetEdge = opts?.targetEdge ?? 1080
  try {
    const img = await loadImage(src)
    const edge = Math.max(img.naturalWidth || 0, img.naturalHeight || 0)
    if (!edge) return src

    if (edge >= 960) return src

    // Already sharp enough — light sharpen only if mid-size.
    const scale =
      edge < minEdge ? Math.min(4, targetEdge / edge) : edge < targetEdge ? Math.min(2, targetEdge / edge) : 1
    const tw = Math.max(1, Math.round(img.naturalWidth * scale))
    const th = Math.max(1, Math.round(img.naturalHeight * scale))

    const canvas = document.createElement('canvas')
    canvas.width = tw
    canvas.height = th
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return src
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, 0, 0, tw, th)

    try {
      const raw = ctx.getImageData(0, 0, tw, th)
      const sharp = unsharp(raw, edge < 400 ? 0.7 : 0.45)
      ctx.putImageData(sharp, 0, 0)
    } catch {
      // getImageData can throw on tainted canvas — keep upscaled draw.
    }

    return canvas.toDataURL('image/jpeg', 0.94)
  } catch {
    return src
  }
}
