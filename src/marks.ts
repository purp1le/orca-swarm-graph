// Дополнение «Пометки на картинке»: чистые функции и файл пометок.
// Владелец обводит на картинке карточки «до и после», что перерисовать, и пишет короткий текст.
// Без ввода-вывода (файл — в marksworker.ts). Пометки лежат в хранилище карточек отдельным файлом marks.jsonl: он только дополняется —
// удаление и отправка тоже новые записи. Координаты — доли ширины и высоты картинки (0…1).
import type { Card, ImgRef } from './protocol'
import { mt, placesWord, type Lang } from './marksdict'

export const MARKS_FILE = 'marks.jsonl'
export const MARK_LIMITS = {
  text: 200,
  /** Точек обводки в хранилище. */
  points: 400,
  /** Точек обводки в письме агенту. */
  mailPoints: 40,
  /** Пометок на одной карточке. */
  perCard: 40
}

export type MarkSide = 'before' | 'after'
/** Прямоугольник: левый верхний угол и размер; обводка: точки. Всё — доли картинки. */
export type MarkShape = { kind: 'rect'; x: number; y: number; w: number; h: number } | { kind: 'path'; points: [number, number][] }

export type MarkRecord =
  | { v: 1; rec: 'mark'; uid: string; at: number; card: string; ver: number; pair: number; side: MarkSide; image: string; size: [number, number] | null; shape: MarkShape; text: string }
  | { v: 1; rec: 'unmark'; uid: string; at: number; mark: string }
  | { v: 1; rec: 'send'; uid: string; at: number; card: string; marks: string[]; ok: boolean; to: string | null; note: string }

/** Пометка после свёртки: удалённые убраны, у отправленных — когда ушла. */
export type Mark = {
  uid: string
  at: number
  card: string
  ver: number
  pair: number
  side: MarkSide
  /** sha-256 картинки, на которой пометка. */
  image: string
  /** Размер картинки в пикселях, если холст его знал. */
  size: [number, number] | null
  shape: MarkShape
  text: string
  sentAt: number | null
}

/** Для просмотра: что нужно от карточки. */
export type MarkCard = {
  id: string
  ver: number
  title: string
  project: string
  host: string
  reply: string | null
  /** Кому уйдёт письмо: имя агента и компьютер. */
  to: string
  pairs: { label: string | null; before: ImgRef; after: ImgRef }[]
}

export type MarkInput = { card: string; pair: number; side: MarkSide; shape: MarkShape; text: string; size: [number, number] | null }

const r4 = (n: number): number => Math.round(n * 10000) / 10000
const clamp01 = (n: number): number => Math.min(1, Math.max(0, n))
const isNum = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)

export function isMarkRecord(x: unknown): x is MarkRecord {
  const r = x as MarkRecord
  if (!r || typeof r !== 'object' || r.v !== 1 || typeof r.uid !== 'string') return false
  if (r.rec === 'mark') return typeof r.card === 'string' && Number.isInteger(r.pair) && (r.side === 'before' || r.side === 'after') && Boolean(normShape(r.shape))
  if (r.rec === 'unmark') return typeof r.mark === 'string'
  if (r.rec === 'send') return typeof r.card === 'string' && Array.isArray(r.marks)
  return false
}

/** Фигура в долях 0…1, округлённая; null — не фигура. Прямоугольник с отрицательным размером разворачивается. */
export function normShape(raw: unknown): MarkShape | null {
  const s = raw as Record<string, unknown> | null
  if (!s || typeof s !== 'object') return null
  if (s.kind === 'rect') {
    if (![s.x, s.y, s.w, s.h].every(isNum)) return null
    let [x, y, w, h] = [s.x, s.y, s.w, s.h] as number[]
    if (w < 0) [x, w] = [x + w, -w]
    if (h < 0) [y, h] = [y + h, -h]
    const x0 = clamp01(x)
    const y0 = clamp01(y)
    const x1 = clamp01(x + w)
    const y1 = clamp01(y + h)
    if (x1 - x0 < 0.002 || y1 - y0 < 0.002) return null
    return { kind: 'rect', x: r4(x0), y: r4(y0), w: r4(x1 - x0), h: r4(y1 - y0) }
  }
  if (s.kind === 'path') {
    if (!Array.isArray(s.points) || s.points.length < 2) return null
    const pts: [number, number][] = []
    for (const p of s.points) {
      if (!Array.isArray(p) || !isNum(p[0]) || !isNum(p[1])) return null
      pts.push([r4(clamp01(p[0])), r4(clamp01(p[1]))])
    }
    const thin = simplify(pts, MARK_LIMITS.points)
    const [, , w, h] = bbox({ kind: 'path', points: thin })
    if (w < 0.002 && h < 0.002) return null
    return { kind: 'path', points: thin }
  }
  return null
}

/** Рамка фигуры: [x, y, w, h] в долях. */
export function bbox(s: MarkShape): [number, number, number, number] {
  if (s.kind === 'rect') return [s.x, s.y, s.w, s.h]
  let x0 = 1
  let y0 = 1
  let x1 = 0
  let y1 = 0
  for (const [x, y] of s.points) {
    x0 = Math.min(x0, x)
    y0 = Math.min(y0, y)
    x1 = Math.max(x1, x)
    y1 = Math.max(y1, y)
  }
  return [r4(x0), r4(y0), r4(Math.max(0, x1 - x0)), r4(Math.max(0, y1 - y0))]
}

/** Упростить ломаную до `max` точек (Рамер — Дуглас — Пекер, допуск растёт, пока не уложится). */
export function simplify(points: [number, number][], max: number): [number, number][] {
  if (points.length <= max) return points
  let eps = 0.001
  let out = points
  for (let i = 0; i < 24 && out.length > max; i++) {
    out = rdp(points, eps)
    eps *= 1.6
  }
  if (out.length > max) {
    const step = (out.length - 1) / (max - 1)
    out = Array.from({ length: max }, (_, i) => out[Math.round(i * step)])
  }
  return out
}

function rdp(pts: [number, number][], eps: number): [number, number][] {
  if (pts.length < 3) return pts
  const [ax, ay] = pts[0]
  const [bx, by] = pts[pts.length - 1]
  const dx = bx - ax
  const dy = by - ay
  const len = Math.hypot(dx, dy)
  let far = 0
  let at = 0
  for (let i = 1; i < pts.length - 1; i++) {
    const [px, py] = pts[i]
    const d = len ? Math.abs(dy * px - dx * py + bx * ay - by * ax) / len : Math.hypot(px - ax, py - ay)
    if (d > far) {
      far = d
      at = i
    }
  }
  if (far <= eps) return [pts[0], pts[pts.length - 1]]
  return [...rdp(pts.slice(0, at + 1), eps).slice(0, -1), ...rdp(pts.slice(at), eps)]
}

/** Карточка для просмотра; null — не «до и после». */
export function markCard(c: Card): MarkCard | null {
  if (c.type !== 'compare' || !c.compare) return null
  return { id: c.id, ver: c.ver, title: c.title, project: c.project, host: c.host, reply: c.reply, to: [c.from.name, c.from.hostLabel].filter(Boolean).join(' · '), pairs: c.compare.pairs }
}

/** Проверка пометки от холста. Картинку (sha-256) плагин берёт из карточки сам, холсту не верит. */
export function checkMark(raw: unknown, card: MarkCard | null, lang: Lang): { ok: true; input: MarkInput; image: string } | { ok: false; error: string } {
  const o = (raw ?? {}) as Record<string, unknown>
  if (!card) return { ok: false, error: mt(lang, 'errNotCompare') }
  const pair = o.pair
  if (!Number.isInteger(pair) || (pair as number) < 0 || (pair as number) >= card.pairs.length) return { ok: false, error: mt(lang, 'errPair') }
  if (o.side !== 'before' && o.side !== 'after') return { ok: false, error: mt(lang, 'errSide') }
  const shape = normShape(o.shape)
  if (!shape) return { ok: false, error: mt(lang, 'errShape') }
  const text = typeof o.text === 'string' ? o.text.replace(/\s+/g, ' ').trim() : ''
  if (text.length > MARK_LIMITS.text) return { ok: false, error: mt(lang, 'errText', { max: MARK_LIMITS.text }) }
  const sz = o.size as unknown
  const size: [number, number] | null =
    Array.isArray(sz) && sz.length === 2 && sz.every((n) => Number.isInteger(n) && n > 0 && n < 100_000) ? [sz[0] as number, sz[1] as number] : null
  const p = card.pairs[pair as number]
  const image = (o.side === 'before' ? p.before : p.after).hash
  return { ok: true, input: { card: card.id, pair: pair as number, side: o.side, shape, text, size }, image }
}

/** Свёртка записей: пометки по порядку, удалённые убраны, отправленные — со временем отправки. */
export function foldMarks(records: MarkRecord[]): Mark[] {
  const marks = new Map<string, Mark>()
  for (const r of records) {
    if (r.rec === 'mark') marks.set(r.uid, { uid: r.uid, at: r.at, card: r.card, ver: r.ver, pair: r.pair, side: r.side, image: r.image, size: r.size ?? null, shape: r.shape, text: r.text, sentAt: null })
    else if (r.rec === 'unmark') marks.delete(r.mark)
    else if (r.ok) for (const id of r.marks) {
      const m = marks.get(id)
      if (m && m.sentAt === null) m.sentAt = r.at
    }
  }
  return [...marks.values()]
}

/** Пометки, которые относятся к картинкам карточки сейчас (у новой версии с другими картинками старые не считаются). */
export function currentMarks(marks: Mark[], card: MarkCard): Mark[] {
  return marks.filter((m) => {
    if (m.card !== card.id) return false
    const p = card.pairs[m.pair]
    return Boolean(p) && (m.side === 'before' ? p.before.hash : p.after.hash) === m.image
  })
}

/** Счёт для ленты: всего и не отправлено, по id карточки. */
export function markCounts(marks: Mark[], cards: MarkCard[]): Record<string, { total: number; unsent: number }> {
  const out: Record<string, { total: number; unsent: number }> = {}
  for (const c of cards) {
    const cur = currentMarks(marks, c)
    if (cur.length) out[c.id] = { total: cur.length, unsent: cur.filter((m) => m.sentAt === null).length }
  }
  return out
}

const f2 = (n: number): string => n.toFixed(2)
const quote = (lang: Lang, s: string): string => (lang === 'ru' ? `«${s}»` : `“${s}”`)

/**
 * Письмо агенту: строки для человека и JSON для разбора. Номер пометки — как в списке у владельца
 * (по порядку среди всех пометок карточки `all`, с 1); пара — `pair` с 0, как в `pairs` карточки.
 */
export function mailFor(card: MarkCard, marks: Mark[], lang: Lang, all: Mark[] = marks): { subject: string; body: string } {
  const num = (m: Mark, i: number): number => {
    const at = all.findIndex((x) => x.uid === m.uid)
    return at >= 0 ? at + 1 : i + 1
  }
  const lines = marks.map((m, i) => {
    const p = card.pairs[m.pair]
    const [x, y, w, h] = bbox(m.shape)
    const where = mt(lang, m.shape.kind === 'rect' ? 'mailRect' : 'mailPath', { x0: f2(x), x1: f2(x + w), y0: f2(y), y1: f2(y + h) })
    const pair = `${mt(lang, 'mailPair', { n: m.pair + 1 })}${p?.label ? ` ${quote(lang, p.label)}` : ''}`
    const side = quote(lang, mt(lang, m.side === 'before' ? 'mailBefore' : 'mailAfter'))
    return `${num(m, i)}. ${pair}, ${side}: ${where} — ${m.text ? quote(lang, m.text) : mt(lang, 'mailNoText')}`
  })
  const json = {
    card: card.id,
    ver: card.ver,
    marks: marks.map((m, i) => ({
      n: num(m, i),
      pair: m.pair,
      label: card.pairs[m.pair]?.label ?? null,
      side: m.side,
      image: m.image,
      px: m.size,
      shape: m.shape.kind,
      box: bbox(m.shape),
      ...(m.shape.kind === 'path' ? { points: simplify(m.shape.points, MARK_LIMITS.mailPoints) } : {}),
      text: m.text
    }))
  }
  const body = [
    mt(lang, 'mailHead', { n: marks.length, places: placesWord(lang, marks.length), title: card.title, id: card.id, ver: card.ver, project: card.project }),
    mt(lang, 'mailCoords'),
    '',
    ...lines,
    '',
    mt(lang, 'mailJson'),
    JSON.stringify(json),
    mt(lang, 'mailTail')
  ].join('\n')
  return { subject: mt(lang, 'mailSubject', { title: card.title }).slice(0, 120), body }
}

/** Что холст получает от воркера. */
export type MarksView = {
  /** Счёт по карточкам: всего и не отправлено. */
  counts: Record<string, { total: number; unsent: number }>
  /** Карточки, где можно отправить (есть адрес ответа). */
  replyable: string[]
  card: MarkCard | null
  /** Пометки этой карточки на её нынешних картинках. */
  marks: Mark[]
  /** Пометки на прежних картинках этой карточки (у прошлых версий). */
  stale: number
}

declare module 'orca' {
  interface PluginRequests {
    /** Пометки: счёт по всем карточкам и (если задана) одна карточка с её пометками. */
    'swarm.marks': { input: { card?: string } | null; output: MarksView }
    /** Сохранить пометку: картинка, фигура в долях 0…1, короткий текст. */
    'swarm.markAdd': { input: { card: string; pair: number; side: MarkSide; shape: MarkShape; text?: string; size?: [number, number] | null; lang?: string }; output: { ok: true; mark: Mark } }
    /** Убрать неотправленную пометку (новой записью). */
    'swarm.markDel': { input: { uid: string; lang?: string }; output: { ok: true } }
    /** Отправить агенту все неотправленные пометки карточки письмом Orca. */
    'swarm.markSend': { input: { card: string; lang?: string }; output: { ok: boolean; message: string; delivered: boolean | null; sent: number } }
  }
  interface PluginPanelEvents {
    /** Пометки изменились: лента перечитывает счёт. */
    'swarm.marksChanged': { at: number }
  }
}
