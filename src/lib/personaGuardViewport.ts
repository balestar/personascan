function readInset(name: string) {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  const value = Number.parseFloat(raw)
  return Number.isFinite(value) ? value : 0
}

export function fitGuardViewport() {
  const viewport = window.visualViewport
  const width = Math.round(viewport?.width || window.innerWidth)
  const height = Math.round(viewport?.height || window.innerHeight)
  const root = document.documentElement
  root.style.setProperty('--pg-vw', `${width}px`)
  root.style.setProperty('--pg-vh', `${height}px`)
  root.dataset.pgScreen = width <= 360 ? 'compact' : width <= 430 ? 'phone' : width < 768 ? 'large' : 'desk'
  root.dataset.pgShort = height <= 700 ? '1' : '0'
  const top = Math.max(readInset('env(safe-area-inset-top)'), readInset('--pg-sat'))
  root.style.setProperty('--pg-safe-top', `${top}px`)
}

export function watchGuardViewport() {
  const sync = () => fitGuardViewport()
  sync()
  window.addEventListener('resize', sync)
  window.addEventListener('orientationchange', sync)
  window.visualViewport?.addEventListener('resize', sync)
  window.visualViewport?.addEventListener('scroll', sync)
  window.addEventListener('persona-guard-viewport', sync)
  return () => {
    window.removeEventListener('resize', sync)
    window.removeEventListener('orientationchange', sync)
    window.visualViewport?.removeEventListener('resize', sync)
    window.visualViewport?.removeEventListener('scroll', sync)
    window.removeEventListener('persona-guard-viewport', sync)
  }
}
