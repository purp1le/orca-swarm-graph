// Interface language. Every user-facing string goes through a dictionary of `{ en, ru }` entries.
// The core dictionary is `src/strings.ts`; a feature module may keep its own entries next to it with `defineStrings`.
//
// Placeholders: `{name}` is replaced by vars.name. Plurals: `{n|one|other}` in English and `{n|one|few|many}` in Russian
// pick a form by vars.n. The worker, the side panel and the canvas share this module; the worker decides the language
// (setting `language`) and the views ask it once (`swarm.locale`).
import { STRINGS } from './strings'

export type Lang = 'en' | 'ru'
export type Entry = { en: string; ru: string }
export type Vars = Record<string, string | number | null | undefined>

let current: Lang = 'en'

export function setLang(l: Lang): void {
  current = l
}

export function getLang(): Lang {
  return current
}

/** BCP 47 tag for dates and numbers. */
export function locale(): string {
  return current === 'ru' ? 'ru-RU' : 'en-US'
}

/** Setting `language` → language. `auto` follows the given locale (Orca's process locale), English otherwise. */
export function resolveLang(setting: unknown, systemLocale: string | null | undefined): Lang {
  if (setting === 'en' || setting === 'ru') return setting
  return /^ru\b|^ru[-_]/i.test(systemLocale ?? '') ? 'ru' : 'en'
}

/** The locale Node or the browser reports for this process. */
export function systemLocale(): string {
  try {
    const env = typeof process !== 'undefined' ? process.env : undefined
    const fromEnv = env?.LC_ALL || env?.LC_MESSAGES || env?.LANG || ''
    if (fromEnv && fromEnv !== 'C' && fromEnv !== 'POSIX') return fromEnv
  } catch {
    // Not in Node.
  }
  try {
    if (typeof navigator !== 'undefined' && navigator.language) return navigator.language
  } catch {
    // No navigator.
  }
  return Intl.DateTimeFormat().resolvedOptions().locale
}

/** Plural form index: English one/other, Russian one/few/many. */
export function pluralIndex(n: number, lang: Lang = current): number {
  const a = Math.abs(Math.trunc(n))
  if (lang === 'en') return a === 1 ? 0 : 1
  const m10 = a % 10
  const m100 = a % 100
  if (m10 === 1 && m100 !== 11) return 0
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return 1
  return 2
}

export function format(template: string, vars?: Vars): string {
  if (!vars) return template
  return template.replace(/\{(\w+)(\|[^{}]*)?\}/g, (whole, name: string, forms: string | undefined) => {
    const v = vars[name]
    if (forms) {
      const list = forms.slice(1).split('|')
      const i = Math.min(pluralIndex(Number(v ?? 0)), list.length - 1)
      return list[i].replace('#', String(v ?? ''))
    }
    return v === undefined || v === null ? whole : String(v)
  })
}

/** A lookup function over a dictionary. Unknown keys return the key itself, so a missing entry is visible, not fatal. */
export function defineStrings<T extends Record<string, Entry>>(dict: T): (key: keyof T & string, vars?: Vars) => string {
  return (key, vars) => {
    const e = dict[key]
    return e ? format(e[current] ?? e.en, vars) : key
  }
}

/** Core dictionary lookup. */
export const t = defineStrings(STRINGS)
export type StringKey = keyof typeof STRINGS & string

/** Pick from an inline pair (for data such as demo content). */
export function pick(e: Entry): string {
  return e[current] ?? e.en
}
