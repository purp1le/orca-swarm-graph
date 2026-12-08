// Сводка направления моделью: что нового в сессиях с прошлого прочтения, запрос модели и разбор ответа.
// Чистые функции без ввода-вывода. Модели уходит только разница по сессиям и прошлая сводка.
import type { SessionEntry, SummaryGroup, SummaryState } from './protocol'
import { locale, t } from './i18n'

/** Отметка «дочитано до»: отпечаток последнего прочитанного сообщения сессии. */
export type ReadMark = { tail: string; at: number }

export type SessionDelta = {
  key: string
  title: string
  group: string
  host: string
  state: string
  needsYou: boolean
  stuck: boolean
  messages: { role: 'user' | 'assistant'; text: string }[]
  tools: number
  /** Между прошлым прочтением и окном чтения есть пропуск (Orca отдаёт только последние записи). */
  gap: boolean
  /** Новая отметка, если обход удастся. */
  tail: string | null
}

/** Первое прочтение сессии: берём только последние сообщения, а не всю историю. */
export const FIRST_READ_MESSAGES = 6
export const MSG_MAX = 1200
export const SESSION_MAX = 5000
/** Запрос уходит одной строкой аргумента: держим его заметно меньше предела аргумента Linux (128 КБ). */
export const PROMPT_BUDGET = 40_000
/** Start of the prompt: the service session is found in Orca's history by it (both languages contain “Swarm Graph”). */
export function promptMark(): string {
  return t('sum.mark')
}

export function fingerprint(role: string, text: string): string {
  let h = 5381
  const s = `${role}:${text.slice(0, 400)}`
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0
  return `${(h >>> 0).toString(36)}:${text.length}`
}

/** Новое в сессии после отметки. */
export function deltaOf(entries: SessionEntry[], mark: ReadMark | undefined): { messages: SessionDelta['messages']; tools: number; gap: boolean; tail: string | null } {
  const msgs = entries.flatMap((e, i) => (e.kind === 'message' ? [{ i, role: e.role, text: e.text, fp: fingerprint(e.role, e.text) }] : []))
  const tail = msgs.length ? msgs[msgs.length - 1].fp : null
  let from = -1
  let gap = false
  if (!mark) {
    from = msgs.length > FIRST_READ_MESSAGES ? msgs[msgs.length - FIRST_READ_MESSAGES - 1].i : -1
  } else {
    const hit = [...msgs].reverse().find((m) => m.fp === mark.tail)
    if (hit) from = hit.i
    else gap = msgs.length > 0
  }
  const fresh = entries.slice(from + 1)
  const messages = fresh.flatMap((e) => (e.kind === 'message' ? [{ role: e.role, text: e.text }] : []))
  const tools = fresh.reduce((n, e) => n + (e.kind === 'tools' ? e.calls : 0), 0)
  return { messages, tools, gap, tail }
}

function clip(text: string, max: number): string {
  const t = text.replace(/\s+\n/g, '\n').trim()
  return t.length <= max ? t : `${t.slice(0, max)}…`
}

type SummaryText = NonNullable<SummaryState['text']>

/** Запрос модели: правила, прошлая сводка, новое по сессиям. Сессии, где ждут владельца или застряли, — первыми. */
export function buildPrompt(prev: SummaryText | null, deltas: SessionDelta[], now: number): { prompt: string; used: SessionDelta[] } {
  const order = [...deltas].sort((a, b) => Number(b.needsYou) - Number(a.needsYou) || Number(b.stuck) - Number(a.stuck) || b.messages.length - a.messages.length)
  const blocks: string[] = []
  const used: SessionDelta[] = []
  let size = 0
  for (const d of order) {
    const lines: string[] = []
    let left = SESSION_MAX
    // Свежее важнее: если не помещается, отбрасываем более ранние сообщения.
    for (const m of [...d.messages].reverse()) {
      const line = `${m.role === 'user' ? t('sum.user') : t('sum.agent')}: ${clip(m.text, MSG_MAX)}`
      if (line.length > left) break
      lines.unshift(line)
      left -= line.length
    }
    const head = `### ${t('sum.head', { title: d.title, group: d.group, host: d.host, state: d.needsYou ? t('sum.needsOwner') : d.stuck ? t('sum.stuck') : d.state })}${d.tools ? t('sum.tools', { n: d.tools }) : ''}${d.gap ? t('sum.gap') : ''}`
    const block = [head, ...lines].join('\n')
    if (size + block.length > PROMPT_BUDGET) continue
    blocks.push(block)
    used.push(d)
    size += block.length
  }
  const when = new Date(now).toLocaleString(locale(), { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
  const prompt = [
    `${promptMark()}, ${when}.`,
    t('sum.p1'),
    t('sum.p2'),
    // Orca returns at most 1200 characters of a terminal session's answer: ask for a short line format.
    t('sum.p3'),
    t('sum.f1'),
    t('sum.f2'),
    t('sum.f3'),
    t('sum.f4'),
    t('sum.f5'),
    t('sum.p4'),
    '',
    `## ${t('sum.prev')}`,
    prev ? formatSummary(prev) : t('sum.prevNone'),
    '',
    `## ${t('sum.new')}`,
    blocks.join('\n\n') || t('sum.newNone')
  ].join('\n')
  return { prompt, used }
}

function strings(v: unknown, max = 8): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim()).slice(0, max) : []
}

/** Пометка Orca об обрезанном ответе терминальной сессии. */
const TRUNCATED = /\s*…\s*\(truncated\)\s*$/

export function isTruncated(text: string): boolean {
  return TRUNCATED.test(text)
}

/** Сводка обратно в строчный формат (прошлая сводка в запросе). */
export function formatSummary(t: SummaryText): string {
  const lines = t.direction.map((l) => `> ${l}`)
  for (const g of t.groups) lines.push(`## ${g.name}`, ...g.done.map((x) => `+ ${x}`), ...g.stuck.map((x) => `! ${x}`), ...g.owner.map((x) => `? ${x}`))
  return lines.join('\n')
}

/** Разбор ответа модели: строчный формат (`>`, `##`, `+`, `!`, `?`), запасной — JSON. Обрезанную последнюю строку отбрасываем. */
export function parseSummary(text: string): SummaryText | null {
  const cut = isTruncated(text)
  const clean = text.replace(TRUNCATED, '')
  const lines = clean.split('\n').map((l) => l.trim()).filter(Boolean)
  if (cut) lines.pop()
  const direction: string[] = []
  const groups: SummaryGroup[] = []
  let g: SummaryGroup | null = null
  let marked = 0
  for (const line of lines) {
    const m = /^(>|#{2,3}|\+|!|\?|[-*])\s*(.+)$/.exec(line)
    if (!m) continue
    const [, mark, body] = m
    const v = body.replace(/^\*\*(.+)\*\*$/, '$1').trim()
    if (!v) continue
    marked += 1
    if (mark === '>') direction.push(v)
    else if (mark.startsWith('#')) {
      g = { name: v, done: [], stuck: [], owner: [] }
      groups.push(g)
    } else if (g && (mark === '+' || mark === '-' || mark === '*')) g.done.push(v)
    else if (g && mark === '!') g.stuck.push(v)
    else if (g && mark === '?') g.owner.push(v)
  }
  if (marked > 0 && (direction.length > 0 || groups.length > 0)) {
    return { direction: direction.slice(0, 5), groups: groups.slice(0, 8).map((x) => ({ ...x, done: x.done.slice(0, 8), stuck: x.stuck.slice(0, 8), owner: x.owner.slice(0, 8) })) }
  }
  return parseJson(clean)
}

function parseJson(text: string): SummaryText | null {
  const a = text.indexOf('{')
  const b = text.lastIndexOf('}')
  if (a < 0 || b <= a) return null
  // Текст из терминала может прийти с переносами строк внутри строк JSON: пробуем как есть, потом без переносов.
  const body = text.slice(a, b + 1)
  let raw: unknown = null
  for (const candidate of [body, body.replace(/\s*\n\s*/g, ' ')]) {
    try {
      raw = JSON.parse(candidate)
      break
    } catch {
      raw = null
    }
  }
  if (!raw || typeof raw !== 'object') return null
  const o = raw as { direction?: unknown; groups?: unknown }
  const direction = strings(o.direction, 5)
  const groups: SummaryGroup[] = Array.isArray(o.groups)
    ? o.groups
        .map((x) => x as Record<string, unknown>)
        .filter((x) => typeof x.name === 'string')
        .map((x) => ({ name: String(x.name).trim(), done: strings(x.done), stuck: strings(x.stuck), owner: strings(x.owner) }))
        .slice(0, 8)
    : []
  if (direction.length === 0 && groups.length === 0) return null
  return { direction, groups }
}

/** Когда следующий обход: открыт вид — раз в период, закрыт — не чаще раза в час. */
export function nextPassAt(lastPass: number | null, periodMin: number, watching: boolean): number {
  const period = (watching ? periodMin : Math.max(60, periodMin)) * 60_000
  return (lastPass ?? 0) + period
}
