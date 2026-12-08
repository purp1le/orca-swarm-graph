// Labels and formatting for the canvas. Pure functions; texts come from the dictionary.
import type { SwarmNode } from '../src/protocol'
import { getLang, locale, t, type StringKey } from '../src/i18n'

export function esc(s: string | null | undefined): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function fmtDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 60) return t('dur.s', { s })
  const m = Math.floor(s / 60)
  if (m < 60) return t('time.min', { m })
  const h = Math.floor(m / 60)
  if (h < 24) return m % 60 ? t('time.hMin', { h, m: m % 60 }) : t('time.h', { h })
  const d = Math.floor(h / 24)
  return h % 24 ? t('dur.dH', { d, h: h % 24 }) : t('dur.d', { d })
}

export function stateLabel(n: SwarmNode): string {
  if (n.needsYou) return n.kind === 'bot' ? t('st.needsYou') : t('st.waitsYou')
  if (n.monitoring) return t('st.monitoring')
  if (n.role === 'orchestrator' && !n.finished && n.state === 'done') return t('st.waitsWorkers')
  if (n.state === 'working') return t('st.working')
  return n.kind === 'bot' ? t('st.online') : t('st.done')
}

export function statusLabel(s: string): string {
  const key = `bs.${s}` as StringKey
  const v = t(key)
  return v === key ? s : v
}

/** Tokens: 950, 12.4K, 68.2M (Russian: 12,4 тыс., 68,2 млн). */
export function fmtTokens(n: number): string {
  const v = Math.max(0, Math.round(n))
  const ru = getLang() === 'ru'
  const dec = (x: number, digits: number) => (ru ? x.toFixed(digits).replace('.', ',') : x.toFixed(digits))
  if (v < 10_000) return v.toLocaleString(locale())
  if (v < 1_000_000) return t('num.k', { n: dec(v / 1000, v < 100_000 ? 1 : 0) })
  if (v < 1_000_000_000) return t('num.m', { n: dec(v / 1_000_000, v < 100_000_000 ? 1 : 0) })
  return t('num.b', { n: dec(v / 1_000_000_000, 1) })
}

export function fmtClock(at: number): string {
  return new Date(at).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })
}

/** When a limit resets: “at 23:09” today, otherwise “Mon 10:59”. */
export function fmtReset(at: number, now = Date.now()): string {
  const d = new Date(at)
  const time = d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })
  if (new Date(now).toDateString() === d.toDateString()) return t('lim.at', { time })
  return `${d.toLocaleDateString(locale(), { weekday: 'short' })} ${time}`
}

/** “5 h 40% · week 12%”; an almost used-up window shows its reset time. */
export function limitLine(l: { windows: { label: string; used: number; resetsAt: number | null }[] }): string {
  return l.windows
    .map((w) => `${w.label} ${w.used}%${w.used >= 70 && w.resetsAt ? ` (${t('lim.reset', { when: fmtReset(w.resetsAt) })})` : ''}`)
    .join(' · ')
}

export function limitWorst(l: { windows: { used: number }[] }): number {
  return Math.max(0, ...l.windows.map((w) => w.used))
}
