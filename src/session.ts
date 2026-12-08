// Просмотр сессии только на чтение: разбор `orca agent read` и `orca search`. Чистые функции.
import type { SessionEntry, SessionHit } from './protocol'
import { t } from './i18n'

/** Orca отдаёт не больше этого числа последних записей сессии. */
export const READ_MAX = 100
export const READ_STEP = 30

type RawEntry = { kind?: string; role?: string; text?: string; name?: string; state?: string }

/** Записи по порядку; подряд идущие вызовы инструментов — одной строкой «Bash ×3, Read». */
export function parseEntries(raw: unknown): SessionEntry[] {
  const list = ((raw as { entries?: RawEntry[] } | null)?.entries ?? []) as RawEntry[]
  const out: SessionEntry[] = []
  for (const e of list) {
    if (e.kind === 'message' && typeof e.text === 'string' && e.text.trim()) {
      out.push({ kind: 'message', role: e.role === 'user' ? 'user' : 'assistant', text: e.text })
    } else if (e.kind === 'tool') {
      const name = typeof e.name === 'string' && e.name ? e.name : t('session.tool')
      const last = out[out.length - 1]
      if (last && last.kind === 'tools') {
        last.calls += 1
        last.names[name] = (last.names[name] ?? 0) + 1
        if (e.state === 'running') last.running = true
      } else {
        out.push({ kind: 'tools', calls: 1, names: { [name]: 1 }, running: e.state === 'running' })
      }
    }
  }
  return out
}

/** Состояние последнего хода по `agent read`: `working` — ход ещё идёт. */
export function readState(raw: unknown): string | null {
  const s = (raw as { state?: unknown } | null)?.state
  return typeof s === 'string' ? s : null
}

type RawHit = {
  sessionId?: string
  structuredSession?: { sessionId?: string } | null
  evidence?: { snippet?: string; role?: string; timestamp?: string } | null
}

/** Совпадение поиска Orca в этой сессии (поиск отдаёт по одному лучшему отрывку на сессию). */
export function pickHit(raw: unknown, ids: { session: string | null; historyId: string | null }): SessionHit | null {
  const hits = ((raw as { hits?: RawHit[] } | null)?.hits ?? []) as RawHit[]
  const hit = hits.find(
    (h) => (ids.session && h.structuredSession?.sessionId === ids.session) || (ids.historyId && h.sessionId === ids.historyId) || (ids.session && h.sessionId === ids.session)
  )
  if (!hit?.evidence?.snippet) return null
  const at = hit.evidence.timestamp ? Date.parse(hit.evidence.timestamp) : NaN
  return {
    // Orca выделяет совпадение двойными скобками: [[слово]].
    snippet: hit.evidence.snippet,
    role: hit.evidence.role === 'user' ? 'user' : 'assistant',
    at: Number.isFinite(at) ? at : null
  }
}
