// Limit forecast and the cost of a result: the strings live in the shared dictionary (`src/strings.ts`, keys `lc.*`),
// the language is the plugin's one (setting `language`). The worker sends only numbers and keys, no text.
import { format, getLang, type Lang, type StringKey } from './i18n'
import { STRINGS } from './strings'

export type { Lang }
type Strip<S> = S extends `lc.${infer K}` ? K : never
export type StrKey = Exclude<Strip<StringKey>, `unit.${string}`>

const WINDOW_EN: Record<string, string> = { неделя: 'week', месяц: 'month', сессия: 'session' }

/** The canvas language: the plugin's interface language. */
export function pickLang(): Lang {
  return getLang()
}

/** One entry in the given language (the views may hold both languages at once, e.g. in tests). */
function entry(key: StringKey, lang: Lang, vars?: Record<string, string | number>): string {
  const e = STRINGS[key]
  return e ? format(e[lang], vars) : key
}

export type Strings = {
  lang: Lang
  t(key: StrKey, vars?: Record<string, string | number>): string
  /** Примерно сколько: «~40 мин», «1,5 ч», «5 ч», «3 д». Без тильды — её ставит фраза. */
  approx(ms: number): string
  /** Точно до минут: «3 ч 10 мин», «2 д 4 ч». */
  duration(ms: number): string
  tokens(n: number): string
  money(tokens: number, price: Price): string
  windowLabel(label: string): string
}

export type Price = { perMillion: number; unit: string }

export function strings(lang: Lang = getLang()): Strings {
  const ru = lang === 'ru'
  const num = (x: number, digits: number) => {
    const s = x.toFixed(digits)
    return ru ? s.replace('.', ',') : s
  }
  const unit = { min: entry('lc.unit.min', lang), h: entry('lc.unit.h', lang), d: entry('lc.unit.d', lang) }
  /** Число и единица не разрываются переносом строки. */
  const NB = '\u00a0'
  return {
    lang,
    t(key, vars) {
      return entry(`lc.${key}` as StringKey, lang, vars)
    },
    approx(ms) {
      const m = Math.max(1, Math.round(ms / 60_000))
      if (m < 60) return `${Math.max(5, Math.round(m / 5) * 5)}${NB}${unit.min}`
      const h = m / 60
      if (h < 3) {
        const half = Math.round(h * 2) / 2
        return `${Number.isInteger(half) ? half : num(half, 1)}${NB}${unit.h}`
      }
      if (h < 48) return `${Math.round(h)}${NB}${unit.h}`
      return `${Math.round(h / 24)}${NB}${unit.d}`
    },
    duration(ms) {
      const m = Math.max(0, Math.round(ms / 60_000))
      if (m < 60) return `${m}${NB}${unit.min}`
      const h = Math.floor(m / 60)
      if (h < 24) return m % 60 ? `${h}${NB}${unit.h} ${m % 60}${NB}${unit.min}` : `${h}${NB}${unit.h}`
      const dd = Math.floor(h / 24)
      return h % 24 ? `${dd}${NB}${unit.d} ${h % 24}${NB}${unit.h}` : `${dd}${NB}${unit.d}`
    },
    tokens(n) {
      const v = Math.max(0, Math.round(n))
      if (v < 10_000) return v.toLocaleString(ru ? 'ru-RU' : 'en-US')
      if (v < 1_000_000) return ru ? `${num(v / 1000, v < 100_000 ? 1 : 0)} тыс.` : `${num(v / 1000, v < 100_000 ? 1 : 0)}k`
      if (v < 1_000_000_000) return ru ? `${num(v / 1e6, v < 1e8 ? 1 : 0)} млн` : `${num(v / 1e6, v < 1e8 ? 1 : 0)}M`
      return ru ? `${num(v / 1e9, 1)} млрд` : `${num(v / 1e9, 1)}B`
    },
    money(tokens, price) {
      const v = (tokens / 1e6) * price.perMillion
      const s = num(v, v < 10 ? 2 : 0)
      return `≈ ${s} ${price.unit}`.trim()
    },
    windowLabel(label) {
      if (ru) return label
      return label.replace(/^(\d+) ч/, '$1 h').replace(/^(неделя|месяц|сессия)/, (w) => WINDOW_EN[w] ?? w)
    }
  }
}

/** Цена из настройки: «3 $», «$3», «250 ₽», «2.5»; пусто, ноль или без числа — денег не показываем. */
export function parsePrice(text: unknown): Price | null {
  if (typeof text !== 'string') return null
  const m = text.trim().match(/^([^\d.,-]*)\s*(\d+(?:[.,]\d+)?)\s*(.*)$/)
  if (!m) return null
  const value = Number(m[2].replace(',', '.'))
  if (!Number.isFinite(value) || value <= 0) return null
  const unit = (m[1].trim() || m[3].trim()).slice(0, 8)
  return { perMillion: value, unit }
}
