export type GuardLanguage = {
  code: string
  name: string
  native: string
}

export const GUARD_LANG_KEY = 'persona_guard_lang'
const CACHE_PREFIX = 'persona_guard_i18n:'

export const GUARD_LANGUAGES: GuardLanguage[] = [
  { code: 'en', name: 'English', native: 'English' },
  { code: 'es', name: 'Spanish', native: 'Español' },
  { code: 'fr', name: 'French', native: 'Français' },
  { code: 'de', name: 'German', native: 'Deutsch' },
  { code: 'it', name: 'Italian', native: 'Italiano' },
  { code: 'pt', name: 'Portuguese', native: 'Português' },
  { code: 'pt-BR', name: 'Portuguese (Brazil)', native: 'Português (Brasil)' },
  { code: 'nl', name: 'Dutch', native: 'Nederlands' },
  { code: 'pl', name: 'Polish', native: 'Polski' },
  { code: 'ru', name: 'Russian', native: 'Русский' },
  { code: 'uk', name: 'Ukrainian', native: 'Українська' },
  { code: 'cs', name: 'Czech', native: 'Čeština' },
  { code: 'sk', name: 'Slovak', native: 'Slovenčina' },
  { code: 'hu', name: 'Hungarian', native: 'Magyar' },
  { code: 'ro', name: 'Romanian', native: 'Română' },
  { code: 'bg', name: 'Bulgarian', native: 'Български' },
  { code: 'hr', name: 'Croatian', native: 'Hrvatski' },
  { code: 'sr', name: 'Serbian', native: 'Српски' },
  { code: 'sl', name: 'Slovenian', native: 'Slovenščina' },
  { code: 'el', name: 'Greek', native: 'Ελληνικά' },
  { code: 'tr', name: 'Turkish', native: 'Türkçe' },
  { code: 'ar', name: 'Arabic', native: 'العربية' },
  { code: 'he', name: 'Hebrew', native: 'עברית' },
  { code: 'fa', name: 'Persian', native: 'فارسی' },
  { code: 'ur', name: 'Urdu', native: 'اردو' },
  { code: 'hi', name: 'Hindi', native: 'हिन्दी' },
  { code: 'bn', name: 'Bengali', native: 'বাংলা' },
  { code: 'ta', name: 'Tamil', native: 'தமிழ்' },
  { code: 'te', name: 'Telugu', native: 'తెలుగు' },
  { code: 'mr', name: 'Marathi', native: 'मराठी' },
  { code: 'gu', name: 'Gujarati', native: 'ગુજરાતી' },
  { code: 'kn', name: 'Kannada', native: 'ಕನ್ನಡ' },
  { code: 'ml', name: 'Malayalam', native: 'മലയാളം' },
  { code: 'pa', name: 'Punjabi', native: 'ਪੰਜਾਬੀ' },
  { code: 'zh-CN', name: 'Chinese (Simplified)', native: '简体中文' },
  { code: 'zh-TW', name: 'Chinese (Traditional)', native: '繁體中文' },
  { code: 'ja', name: 'Japanese', native: '日本語' },
  { code: 'ko', name: 'Korean', native: '한국어' },
  { code: 'vi', name: 'Vietnamese', native: 'Tiếng Việt' },
  { code: 'th', name: 'Thai', native: 'ไทย' },
  { code: 'id', name: 'Indonesian', native: 'Bahasa Indonesia' },
  { code: 'ms', name: 'Malay', native: 'Bahasa Melayu' },
  { code: 'fil', name: 'Filipino', native: 'Filipino' },
  { code: 'sw', name: 'Swahili', native: 'Kiswahili' },
  { code: 'am', name: 'Amharic', native: 'አማርኛ' },
  { code: 'yo', name: 'Yoruba', native: 'Yorùbá' },
  { code: 'ig', name: 'Igbo', native: 'Igbo' },
  { code: 'ha', name: 'Hausa', native: 'Hausa' },
  { code: 'zu', name: 'Zulu', native: 'isiZulu' },
  { code: 'af', name: 'Afrikaans', native: 'Afrikaans' },
  { code: 'sq', name: 'Albanian', native: 'Shqip' },
  { code: 'hy', name: 'Armenian', native: 'Հայերեն' },
  { code: 'az', name: 'Azerbaijani', native: 'Azərbaycan' },
  { code: 'eu', name: 'Basque', native: 'Euskara' },
  { code: 'be', name: 'Belarusian', native: 'Беларуская' },
  { code: 'bs', name: 'Bosnian', native: 'Bosanski' },
  { code: 'ca', name: 'Catalan', native: 'Català' },
  { code: 'ny', name: 'Chichewa', native: 'Chichewa' },
  { code: 'co', name: 'Corsican', native: 'Corsu' },
  { code: 'da', name: 'Danish', native: 'Dansk' },
  { code: 'et', name: 'Estonian', native: 'Eesti' },
  { code: 'fi', name: 'Finnish', native: 'Suomi' },
  { code: 'ka', name: 'Georgian', native: 'ქართული' },
  { code: 'gl', name: 'Galician', native: 'Galego' },
  { code: 'ht', name: 'Haitian Creole', native: 'Kreyòl ayisyen' },
  { code: 'is', name: 'Icelandic', native: 'Íslenska' },
  { code: 'ga', name: 'Irish', native: 'Gaeilge' },
  { code: 'jv', name: 'Javanese', native: 'Basa Jawa' },
  { code: 'kk', name: 'Kazakh', native: 'Қазақ' },
  { code: 'km', name: 'Khmer', native: 'ខ្មែរ' },
  { code: 'rw', name: 'Kinyarwanda', native: 'Ikinyarwanda' },
  { code: 'ku', name: 'Kurdish', native: 'Kurdî' },
  { code: 'ky', name: 'Kyrgyz', native: 'Кыргызча' },
  { code: 'lo', name: 'Lao', native: 'ລາວ' },
  { code: 'la', name: 'Latin', native: 'Latina' },
  { code: 'lv', name: 'Latvian', native: 'Latviešu' },
  { code: 'lt', name: 'Lithuanian', native: 'Lietuvių' },
  { code: 'lb', name: 'Luxembourgish', native: 'Lëtzebuergesch' },
  { code: 'mk', name: 'Macedonian', native: 'Македонски' },
  { code: 'mg', name: 'Malagasy', native: 'Malagasy' },
  { code: 'mt', name: 'Maltese', native: 'Malti' },
  { code: 'mi', name: 'Maori', native: 'Māori' },
  { code: 'mn', name: 'Mongolian', native: 'Монгол' },
  { code: 'my', name: 'Myanmar', native: 'မြန်မာ' },
  { code: 'ne', name: 'Nepali', native: 'नेपाली' },
  { code: 'no', name: 'Norwegian', native: 'Norsk' },
  { code: 'ps', name: 'Pashto', native: 'پښتو' },
  { code: 'sm', name: 'Samoan', native: 'Gagana Samoa' },
  { code: 'gd', name: 'Scots Gaelic', native: 'Gàidhlig' },
  { code: 'st', name: 'Sesotho', native: 'Sesotho' },
  { code: 'sn', name: 'Shona', native: 'ChiShona' },
  { code: 'sd', name: 'Sindhi', native: 'سنڌي' },
  { code: 'si', name: 'Sinhala', native: 'සිංහල' },
  { code: 'so', name: 'Somali', native: 'Soomaali' },
  { code: 'su', name: 'Sundanese', native: 'Basa Sunda' },
  { code: 'sv', name: 'Swedish', native: 'Svenska' },
  { code: 'tg', name: 'Tajik', native: 'Тоҷикӣ' },
  { code: 'tt', name: 'Tatar', native: 'Татар' },
  { code: 'tk', name: 'Turkmen', native: 'Türkmen' },
  { code: 'uz', name: 'Uzbek', native: 'Oʻzbek' },
  { code: 'cy', name: 'Welsh', native: 'Cymraeg' },
  { code: 'fy', name: 'Western Frisian', native: 'Frysk' },
  { code: 'xh', name: 'Xhosa', native: 'isiXhosa' },
  { code: 'yi', name: 'Yiddish', native: 'ייִדיש' },
  { code: 'eo', name: 'Esperanto', native: 'Esperanto' },
  { code: 'ceb', name: 'Cebuano', native: 'Cebuano' },
  { code: 'haw', name: 'Hawaiian', native: 'ʻŌlelo Hawaiʻi' },
  { code: 'hmn', name: 'Hmong', native: 'Hmoob' },
]

const RTL = new Set(['ar', 'he', 'fa', 'ur', 'yi', 'ps', 'sd', 'iw'])

export function guardLanguage(code: string) {
  return GUARD_LANGUAGES.find((row) => row.code.toLowerCase() === String(code || '').toLowerCase()) || GUARD_LANGUAGES[0]
}

export function isGuardRtl(code: string) {
  return RTL.has(String(code || '').split('-')[0].toLowerCase())
}

export function loadGuardLang() {
  try {
    const saved = localStorage.getItem(GUARD_LANG_KEY)
    if (saved && GUARD_LANGUAGES.some((row) => row.code === saved)) return saved
  } catch {
    /* ignore */
  }
  const raw = (navigator.language || 'en').replace('_', '-')
  const exact = GUARD_LANGUAGES.find((row) => row.code.toLowerCase() === raw.toLowerCase())
  if (exact) return exact.code
  const base = raw.split('-')[0].toLowerCase()
  return GUARD_LANGUAGES.find((row) => row.code.toLowerCase() === base)?.code || 'en'
}

export function saveGuardLang(code: string) {
  const next = guardLanguage(code).code
  try {
    localStorage.setItem(GUARD_LANG_KEY, next)
  } catch {
    /* ignore */
  }
  document.documentElement.lang = next
  document.documentElement.dir = isGuardRtl(next) ? 'rtl' : 'ltr'
  return next
}

function cacheKey(lang: string) {
  return `${CACHE_PREFIX}${lang}`
}

export function loadGuardDict(lang: string): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(cacheKey(lang)) || '{}') as Record<string, string>
  } catch {
    return {}
  }
}

function saveGuardDict(lang: string, dict: Record<string, string>) {
  try {
    localStorage.setItem(cacheKey(lang), JSON.stringify(dict))
  } catch {
    /* ignore */
  }
}

async function memoryTranslate(text: string, target: string) {
  const url = new URL('https://api.mymemory.translated.net/get')
  url.searchParams.set('q', text)
  url.searchParams.set('langpair', `en|${target}`)
  const res = await fetch(url)
  const data = (await res.json()) as { responseData?: { translatedText?: string }; responseStatus?: number }
  const out = String(data.responseData?.translatedText || '').trim()
  if (!res.ok || !out || data.responseStatus !== 200) throw new Error('Live translation failed.')
  return out
}

export async function translateGuardTexts(target: string, texts: string[]) {
  const unique = [...new Set(texts.map((row) => String(row || '')).filter(Boolean))]
  if (!unique.length || target === 'en') {
    return Object.fromEntries(unique.map((row) => [row, row]))
  }
  const cached = loadGuardDict(target)
  const missing = unique.filter((row) => !cached[row])
  const next = { ...cached }
  for (let i = 0; i < missing.length; i += 80) {
    const chunk = missing.slice(i, i + 80)
    let translations: string[] | null = null
    try {
      const res = await fetch('/api/persona-guard/translate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ source: 'en', target, texts: chunk }),
      })
      const data = (await res.json()) as { translations?: string[]; error?: string }
      if (res.ok && Array.isArray(data.translations) && data.translations.length === chunk.length) {
        translations = data.translations
      }
    } catch {
      translations = null
    }
    if (!translations) {
      translations = await Promise.all(
        chunk.map(async (text) => {
          try {
            return await memoryTranslate(text, target)
          } catch {
            return text
          }
        }),
      )
    }
    chunk.forEach((text, idx) => {
      const value = translations?.[idx] || text
      if (value && value !== text) next[text] = value
    })
  }
  saveGuardDict(target, next)
  return Object.fromEntries(unique.map((row) => [row, next[row] || row]))
}

export function applyGuardLang(code: string) {
  const next = saveGuardLang(code)
  return next
}
