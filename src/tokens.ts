// Счётчик токенов по истории сессий Orca (`agent.listSessions`, только этот компьютер).
// Orca хранит у сессии только общий счёт, поэтому «за сегодня» = общий счёт − счёт на начало дня.
// Отметку начала дня плагин хранит сам; если он начал считать посреди дня, это честно подписывается.

/** Строка `agent.listSessions` (только поля, которые читаем). */
export type RawSession = {
  sessionId: string
  agent: string
  title: string
  workspaceId: string | null
  createdAt: number | null
  updatedAt: number
  totalTokens: number
  running: boolean
}

export type TokenDay = {
  /** Местная дата `ГГГГ-ММ-ДД`. */
  day: string
  /** Когда плагин впервые посчитал в этот день. */
  since: number
  /** Счёт каждой сессии на начало дня (или на момент, когда плагин её впервые увидел). */
  base: Record<string, number>
  /** Сессии, которые работали сегодня до того, как плагин их увидел: их «сегодня» занижено. */
  partial: string[]
}

/** Агенты, которые не пишут токены в историю Orca: у них 0 значит «нет данных». */
const NO_TOKEN_AGENTS = new Set(['antigravity'])

export function hasTokenData(s: RawSession): boolean {
  return !(NO_TOKEN_AGENTS.has(s.agent) && !s.totalTokens)
}

export function dayKey(now: number): string {
  const d = new Date(now)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function dayStart(now: number): number {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/** Дополняет отметку дня новыми сессиями; новый день начинает отметку заново. */
export function updateDay(prev: TokenDay | null, sessions: RawSession[], now: number): { day: TokenDay; changed: boolean } {
  const key = dayKey(now)
  const start = dayStart(now)
  const rolled = !prev || prev.day !== key
  // Плагин работал в полночь: текущие счета и есть счёт на начало дня.
  const fromMidnight = Boolean(prev && rolled && prev.day === dayKey(start - 1))
  const day: TokenDay = rolled ? { day: key, since: fromMidnight ? start : now, base: {}, partial: [] } : { ...prev!, base: { ...prev!.base }, partial: [...prev!.partial] }
  let changed = rolled
  for (const s of sessions) {
    if (!hasTokenData(s) || s.sessionId in day.base) continue
    changed = true
    if ((s.createdAt ?? 0) >= start) {
      day.base[s.sessionId] = 0
    } else {
      day.base[s.sessionId] = s.totalTokens
      // Работала сегодня раньше, чем плагин начал считать: часть сегодняшнего счёта не видна.
      if (s.updatedAt >= start && day.since > start + 60_000 && !fromMidnight) day.partial.push(s.sessionId)
    }
  }
  return { day, changed }
}

export function todayOf(day: TokenDay, s: RawSession): number | null {
  if (!hasTokenData(s)) return null
  const base = day.base[s.sessionId]
  if (base === undefined) return null
  return Math.max(0, s.totalTokens - base)
}

export function todayTotal(day: TokenDay, sessions: RawSession[]): { total: number | null; since: number | null } {
  let total = 0
  let any = false
  for (const s of sessions) {
    const t = todayOf(day, s)
    if (t === null) continue
    any = true
    total += t
  }
  return { total: any ? total : null, since: day.partial.length > 0 ? day.since : null }
}

/**
 * Сессия истории для агента в пространстве. Сначала по заголовку, потом — единственная работающая
 * сессия пространства для единственного агента в нём. Не уверены — не сопоставляем.
 */
export function matchSessions(
  agents: { key: string; workspace: string | null; titles: (string | null | undefined)[]; running: boolean; prompt?: string | null }[],
  sessions: RawSession[]
): Map<string, RawSession> {
  const out = new Map<string, RawSession>()
  const used = new Set<string>()
  const byWs = new Map<string, RawSession[]>()
  for (const s of sessions) if (s.workspaceId) byWs.set(s.workspaceId, [...(byWs.get(s.workspaceId) ?? []), s])
  const norm = (t: string | null | undefined) => (t ?? '').replace(/\s+/g, ' ').trim().toLowerCase()
  // Проход 1: совпадение заголовка; при нескольких — самая свежая.
  for (const a of agents) {
    if (!a.workspace) continue
    const titles = new Set(a.titles.map(norm).filter(Boolean))
    // Заголовок истории — часто начало первого сообщения: сверяем и с началом запроса агента (не короче 16 знаков).
    const prompt = norm(a.prompt)
    const byPrompt = (t: string) => prompt.length >= 16 && t.length >= 16 && (prompt.startsWith(t.replace(/…$/, '')) || t.startsWith(prompt))
    const hit = (byWs.get(a.workspace) ?? [])
      .filter((s) => !used.has(s.sessionId) && (titles.has(norm(s.title)) || byPrompt(norm(s.title))))
      .sort((x, y) => Number(y.running) - Number(x.running) || y.updatedAt - x.updatedAt)[0]
    if (hit) {
      out.set(a.key, hit)
      used.add(hit.sessionId)
    }
  }
  // Проход 2: один несопоставленный агент и одна работающая сессия в пространстве.
  const left = new Map<string, typeof agents>()
  for (const a of agents) if (a.workspace && !out.has(a.key)) left.set(a.workspace, [...(left.get(a.workspace) ?? []), a])
  for (const [ws, list] of left) {
    if (list.length !== 1) continue
    const running = (byWs.get(ws) ?? []).filter((s) => s.running && !used.has(s.sessionId))
    if (running.length === 1) {
      out.set(list[0].key, running[0])
      used.add(running[0].sessionId)
    }
  }
  return out
}
