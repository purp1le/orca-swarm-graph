// Owner marks on images: the strings (interface and the letter to the agent) live in the shared dictionary
// (`src/strings.ts`, keys `mk.*`). The language is the plugin's one; a request may name it explicitly.
import { format, getLang, type Lang, type StringKey } from './i18n'
import { STRINGS } from './strings'

export type { Lang }
type Strip<S> = S extends `mk.${infer K}` ? K : never
export type MarksKey = Strip<StringKey>

/** A string in the given language with `{name}` filled in. */
export function mt(lang: Lang, key: MarksKey, vars: Record<string, string | number> = {}): string {
  const e = STRINGS[`mk.${key}` as StringKey]
  return e ? format(e[lang] ?? e.en, vars) : key
}

/** «место / места / мест» and «place / places». */
export function placesWord(lang: Lang, n: number): string {
  if (lang === 'en') return mt(lang, n === 1 ? 'placeOne' : 'placeMany')
  const m10 = n % 10
  const m100 = n % 100
  if (m10 === 1 && m100 !== 11) return mt(lang, 'placeOne')
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return mt(lang, 'placeFew')
  return mt(lang, 'placeMany')
}

/** The plugin's interface language. */
export function defaultLang(): Lang {
  return getLang()
}

export function asLang(v: unknown): Lang {
  return v === 'en' || v === 'ru' ? v : getLang()
}
