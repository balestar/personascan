const LANG_RE = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/i
const MAX_TEXTS = 120
const MAX_LEN = 500

function normalizeLang(code, fallback = 'en') {
  const raw = String(code || fallback)
    .trim()
    .replace('_', '-')
  if (!LANG_RE.test(raw)) throw new Error('Unsupported language code.')
  const [base, region] = raw.split('-')
  return region ? `${base.toLowerCase()}-${region.toUpperCase()}` : base.toLowerCase()
}

function googleTarget(code) {
  const raw = String(code || 'en')
  if (raw.toLowerCase() === 'zh' || raw.toLowerCase() === 'zh-cn') return 'zh-CN'
  if (raw.toLowerCase() === 'zh-tw') return 'zh-TW'
  if (raw.toLowerCase() === 'pt-br') return 'pt'
  if (raw.toLowerCase() === 'he') return 'iw'
  return raw.split('-')[0].toLowerCase() === raw.toLowerCase() ? raw.toLowerCase() : raw
}

function sameLanguage(a, b) {
  const left = String(a || '').toLowerCase()
  const right = String(b || '').toLowerCase()
  if (left === right) return true
  if (left.split('-')[0] === 'en' && right.split('-')[0] === 'en') return true
  return false
}

async function googleTranslate(text, target, source) {
  const endpoints = [
    'https://translate.google.com/translate_a/single',
    'https://translate.googleapis.com/translate_a/single',
  ]
  let lastError = null
  for (const endpoint of endpoints) {
    try {
      const url = new URL(endpoint)
      url.searchParams.set('client', 'gtx')
      url.searchParams.set('sl', source.split('-')[0])
      url.searchParams.set('tl', googleTarget(target))
      url.searchParams.set('dt', 't')
      url.searchParams.set('q', text)
      const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 PersonaGuard' } })
      if (!res.ok) throw new Error(`Google translate ${res.status}`)
      const data = await res.json()
      const out = Array.isArray(data?.[0]) ? data[0].map((row) => row?.[0] || '').join('') : ''
      if (!out.trim()) throw new Error('Google translate returned empty text.')
      return out
    } catch (err) {
      lastError = err
    }
  }
  try {
    const url = new URL('https://clients5.google.com/translate_a/t')
    url.searchParams.set('client', 'dict-chrome-ex')
    url.searchParams.set('sl', source.split('-')[0])
    url.searchParams.set('tl', googleTarget(target))
    url.searchParams.set('q', text)
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 PersonaGuard' } })
    if (!res.ok) throw new Error(`Google clients translate ${res.status}`)
    const data = await res.json()
    const out = Array.isArray(data) ? String(data[0] || '') : String(data || '')
    if (!out.trim()) throw new Error('Google clients translate returned empty text.')
    return out
  } catch (err) {
    throw lastError || err
  }
}

async function memoryTranslate(text, target, source) {
  const url = new URL('https://api.mymemory.translated.net/get')
  url.searchParams.set('q', text)
  url.searchParams.set('langpair', `${source.split('-')[0]}|${target}`)
  const res = await fetch(url)
  if (!res.ok) throw new Error(`MyMemory ${res.status}`)
  const data = await res.json()
  const out = String(data?.responseData?.translatedText || '').trim()
  if (!out || data?.responseStatus !== 200) throw new Error(data?.responseDetails || 'MyMemory failed')
  return out
}

async function translateOne(text, target, source) {
  const value = String(text || '')
  if (!value.trim()) return value
  try {
    return await googleTranslate(value, target, source)
  } catch {
    try {
      return await memoryTranslate(value, target, source)
    } catch {
      return value
    }
  }
}

function parseMarked(translated, count) {
  const out = new Array(count).fill('')
  const re = /\[\[(\d+)\]\]\s*([\s\S]*?)(?=\s*\[\[\d+\]\]|$)/g
  let match
  while ((match = re.exec(translated))) {
    const idx = Number(match[1])
    if (idx >= 0 && idx < count) out[idx] = String(match[2] || '').trim()
  }
  return out.every(Boolean) ? out : null
}

async function translateChunk(texts, target, source) {
  if (texts.length === 1) return [await translateOne(texts[0], target, source).catch(() => texts[0])]
  const marked = texts.map((text, idx) => `[[${idx}]] ${text}`).join('\n')
  try {
    const translated = await googleTranslate(marked, target, source)
    const parsed = parseMarked(translated, texts.length)
    if (parsed) return parsed
  } catch {
    /* Fall through to per-string translation. */
  }
  return mapPool(texts, 4, (text) => translateOne(text, target, source).catch(() => text))
}

async function mapPool(items, limit, worker) {
  const out = new Array(items.length)
  let next = 0
  async function run() {
    while (next < items.length) {
      const idx = next++
      out[idx] = await worker(items[idx], idx)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => run()))
  return out
}

export async function translateBatch(body = {}) {
  const source = normalizeLang(body.source || 'en')
  const target = normalizeLang(body.target || 'en')
  const texts = Array.isArray(body.texts) ? body.texts.map((row) => String(row ?? '')).slice(0, MAX_TEXTS) : []
  if (texts.some((row) => row.length > MAX_LEN)) {
    throw new Error('Each translation string must be 500 characters or fewer.')
  }
  if (sameLanguage(source, target)) {
    return { source, target, translations: texts, engine: 'identity' }
  }
  const chunks = []
  for (let i = 0; i < texts.length; i += 20) chunks.push(texts.slice(i, i + 20))
  const translated = await mapPool(chunks, 4, (chunk) => translateChunk(chunk, target, source))
  return { source, target, translations: translated.flat(), engine: 'live' }
}
