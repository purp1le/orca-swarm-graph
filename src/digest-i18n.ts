// Digest strings: the entries live in the shared dictionary (`src/strings.ts`, section DIGEST, keys `dg.*`);
// the language is the plugin's one (setting `language`, src/i18n.ts). These helpers keep the digest's call sites short.
import { getLang, locale, t, type Lang, type StringKey } from './i18n'

export type DigestLang = Lang

/** Dictionary keys of the digest without the `dg.` prefix. */
type Strip<S> = S extends `dg.${infer K}` ? K : never
type Key = Strip<StringKey>

/** A digest string: `n` picks the plural form and fills `{n}`, `x` fills `{x}`. */
export function dt(key: Key, n?: number, x?: string): string {
  return t(`dg.${key}` as StringKey, { n: n ?? '', x: x ?? '' })
}

export function digestLang(): DigestLang {
  return getLang()
}

/** Tokens in short: 950, 12.4k, 68.2M (en) or 950, 12,4 тыс., 68,2 млн (ru). */
export function digestTokens(n: number): string {
  const v = Math.max(0, Math.round(n))
  const ru = getLang() === 'ru'
  const dec = (x: number, digits: number) => (ru ? x.toFixed(digits).replace('.', ',') : x.toFixed(digits))
  const sep = ru ? ' ' : ''
  if (v < 10_000) return v.toLocaleString(locale())
  if (v < 1_000_000) return `${dec(v / 1000, v < 100_000 ? 1 : 0)}${sep}${dt('unit.k')}`
  if (v < 1_000_000_000) return `${dec(v / 1_000_000, v < 100_000_000 ? 1 : 0)}${sep}${dt('unit.m')}`
  return `${dec(v / 1_000_000_000, 1)}${sep}${dt('unit.b')}`
}

/** «8 декабря» / «December 8». */
export function digestDay(at: number): string {
  return new Date(at).toLocaleDateString(locale(), { day: 'numeric', month: 'long' })
}

/** «07.12 09:00» / «12/07 09:00». */
export function digestWhen(at: number): string {
  const d = new Date(at)
  const dd = String(d.getDate()).padStart(2, '0')
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  return getLang() === 'ru' ? `${dd}.${mm} ${time}` : `${mm}/${dd} ${time}`
}
