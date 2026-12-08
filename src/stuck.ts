// Дополнение Б: детектор застрявших. Только чтение: `orca worktree ps` (уже в снимке) и `orca agent read`.
// Агентам ничего не пишется и они не будятся. Отметка спокойная; оранжевым узел остаётся, только если ждёт владельца.
import type { OrcaWorkerApi } from 'orca/worker'
import type { Snapshot, SwarmNode } from './protocol'
import type { CliRunner } from './sources'

export type StuckKind = 'permission' | 'loop' | 'errors' | 'compact' | 'idle'
/** Почему узел застрял: вид и числа, текст — в словаре дополнения (`stuckText`). */
export type StuckWhy = { kind: StuckKind; minutes?: number; count?: number; what?: string }

export type StuckSettings = {
  /** Числится в работе, но без активности дольше — «нет активности». */
  idleMin: number
  /** Одно и то же действие (или ошибка) столько раз — «ходит по кругу». */
  loopRepeats: number
  /** Сжатий контекста в читаемой части истории — столько и больше. */
  compactMax: number
  /** Висит на запросе разрешения дольше. */
  permissionMin: number
  /** Читать историю работающих сессий (`agent read`) ради круга, ошибок и сжатий. */
  readHistory: boolean
}

export const STUCK_DEFAULTS: StuckSettings = { idleMin: 30, loopRepeats: 4, compactMax: 3, permissionMin: 10, readHistory: true }

/** Ключи настроек плагина (orca-plugin.json). */
export const STUCK_KEYS = {
  idleMin: 'stuckIdleMinutes',
  loopRepeats: 'stuckLoopRepeats',
  compactMax: 'stuckCompactions',
  permissionMin: 'stuckPermissionMinutes',
  readHistory: 'stuckReadHistory'
} as const

const LIMITS: Record<Exclude<keyof StuckSettings, 'readHistory'>, [number, number]> = {
  idleMin: [5, 600],
  loopRepeats: [3, 20],
  compactMax: [2, 20],
  permissionMin: [1, 600]
}

export function stuckSettings(raw: Record<string, unknown> | null | undefined): StuckSettings {
  const out: StuckSettings = { ...STUCK_DEFAULTS }
  if (!raw) return out
  for (const k of Object.keys(LIMITS) as (keyof typeof LIMITS)[]) {
    const v = raw[STUCK_KEYS[k]]
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = Math.min(LIMITS[k][1], Math.max(LIMITS[k][0], Math.round(v)))
  }
  if (typeof raw[STUCK_KEYS.readHistory] === 'boolean') out.readHistory = raw[STUCK_KEYS.readHistory] as boolean
  return out
}

// ---------- сигналы из истории сессии (`agent read`) ----------

export type HistorySignals = {
  /** Один и тот же ответ агента подряд в последних сообщениях. */
  loop: { count: number; what: string } | null
  /** Ошибки инструментов подряд в конце истории. */
  errors: { count: number; what: string } | null
  /** Сжатий контекста в прочитанной части. */
  compactions: number
}

/** Признаки сжатия контекста: команда /compact и служебные строки оболочек после сжатия. */
const COMPACT_RE = [
  /^\s*\/compact\b/i,
  /continued from a previous conversation/i,
  /\b(conversation|context)\s+(was\s+|has\s+been\s+)?(compacted|summari[sz]ed|compressed)\b/i,
  /\bcompacting (the )?conversation\b/i,
  /\bauto-?compact(ed|ion)?\b/i,
  /сжат(о|ие|ый)?\s+контекст|контекст\s+сжат/i
]

type RawEntry = { kind?: string; role?: string; text?: string; name?: string; state?: string }

const norm = (t: string) => t.replace(/\s+/g, ' ').trim().toLowerCase()
const short = (t: string, n = 60) => {
  const s = t.replace(/\s+/g, ' ').trim()
  return s.length > n ? `${s.slice(0, n - 1)}…` : s
}

export function historySignals(raw: unknown, loopRepeats: number): HistorySignals {
  const list = ((raw as { entries?: RawEntry[] } | null)?.entries ?? []).filter((e) => e && typeof e === 'object')
  // Ошибки подряд: с конца по вызовам инструментов; идущий сейчас вызов пропускаем, сообщения между ними не прерывают круг.
  let fails = 0
  const failNames = new Set<string>()
  for (let i = list.length - 1; i >= 0; i--) {
    const e = list[i]
    if (e.kind !== 'tool') continue
    if (e.state === 'running' && fails === 0) continue
    if (e.state !== 'failed') break
    fails += 1
    if (e.name) failNames.add(e.name)
  }
  // Повтор ответа: среди последних ответов агента один и тот же текст.
  const replies = list.filter((e) => e.kind === 'message' && e.role === 'assistant' && typeof e.text === 'string' && norm(e.text).length >= 12)
  const recent = replies.slice(-Math.max(6, loopRepeats * 2))
  const freq = new Map<string, { count: number; text: string }>()
  for (const r of recent) {
    const k = norm(r.text as string)
    const cur = freq.get(k) ?? { count: 0, text: r.text as string }
    cur.count += 1
    freq.set(k, cur)
  }
  const top = [...freq.values()].sort((a, b) => b.count - a.count)[0]
  const loopMin = Math.max(3, loopRepeats - 1)
  let compactions = 0
  for (const e of list) {
    if (e.kind !== 'message' || typeof e.text !== 'string' || e.role === 'assistant') continue
    const head = e.text.slice(0, 400)
    if (COMPACT_RE.some((re) => re.test(head))) compactions += 1
  }
  return {
    loop: top && top.count >= loopMin ? { count: top.count, what: short(top.text) } : null,
    errors: fails > 0 ? { count: fails, what: failNames.size === 1 ? [...failNames][0] : '' } : null,
    compactions
  }
}

// ---------- след действий по снимкам `worktree ps` ----------

export type TrailStep = { sig: string; what: string; at: number }

/** Подпись действия: инструмент и его ввод (как их показывает `worktree ps`). */
export function actionSig(n: Pick<SwarmNode, 'tool' | 'toolInput'>): { sig: string; what: string } | null {
  if (!n.tool) return null
  const input = (n.toolInput ?? '').replace(/\s+/g, ' ').trim()
  return { sig: `${n.tool}\u0000${input}`, what: short(input ? `${n.tool}: ${input}` : n.tool) }
}

/** Круг: в последних 2×N действиях не больше двух разных, и одно из них — N раз и больше. */
export function trailLoop(trail: TrailStep[], repeats: number): { count: number; what: string } | null {
  const win = trail.slice(-repeats * 2)
  if (win.length < repeats) return null
  const counts = new Map<string, { count: number; what: string }>()
  for (const s of win) {
    const c = counts.get(s.sig) ?? { count: 0, what: s.what }
    c.count += 1
    counts.set(s.sig, c)
  }
  if (counts.size > 2) return null
  const top = [...counts.values()].sort((a, b) => b.count - a.count)[0]
  return top.count >= repeats ? top : null
}

// ---------- решение по узлу ----------

const MIN = 60_000

export function detectStuck(n: SwarmNode, now: number, s: StuckSettings, trail: TrailStep[] = [], hist: HistorySignals | null = null): StuckWhy | null {
  if (n.kind !== 'agent' || n.service || n.finished) return null
  if (n.state === 'waiting') {
    // Запрос разрешения: ждёт с вызовом инструмента. Ждёт человека — узел и так оранжевый, здесь только причина.
    if (n.tool && n.stateSince !== null && now - n.stateSince >= s.permissionMin * MIN) {
      return { kind: 'permission', minutes: Math.floor((now - n.stateSince) / MIN) }
    }
    return null
  }
  if (n.state !== 'working') return null
  // Оркестратор, который следит за воркерами, по кругу проверяет почту — это его работа.
  if (!n.monitoring) {
    const loop = trailLoop(trail, s.loopRepeats) ?? hist?.loop ?? null
    if (loop) return { kind: 'loop', count: loop.count, what: loop.what }
    if (hist?.errors && hist.errors.count >= s.loopRepeats) return { kind: 'errors', count: hist.errors.count, what: hist.errors.what }
  }
  if (hist && hist.compactions >= s.compactMax) return { kind: 'compact', count: hist.compactions }
  if (!n.monitoring && n.updatedAt !== null && now - n.updatedAt >= s.idleMin * MIN) {
    return { kind: 'idle', minutes: Math.floor((now - n.updatedAt) / MIN) }
  }
  return null
}

// ---------- в воркере ----------

/** Как часто читать историю работающих сессий: пока смотрят и в фоне. */
export const STUCK_TIMING = { firstMs: 30_000, watchMs: 120_000, idleMs: 600_000, rereadMs: 180_000, perPass: 6, readLimit: 60, trailMs: 2 * 3_600_000, trailMax: 40 }

export type StuckCtx = {
  orca: Pick<OrcaWorkerApi, 'settings' | 'log'>
  run: CliRunner
  snapshot: () => Snapshot | null
  rebuild: () => void
  watching: () => boolean
}

export function installStuck(ctx: StuckCtx) {
  let settings: StuckSettings = { ...STUCK_DEFAULTS }
  const trails = new Map<string, { steps: TrailStep[]; last: string | null }>()
  const hist = new Map<string, { sig: HistorySignals; updatedAt: number | null; readAt: number }>()
  let timer: ReturnType<typeof setTimeout> | null = null
  let disposed = false
  let busy = false

  async function loadSettings(): Promise<void> {
    try {
      settings = stuckSettings((await ctx.orca.settings.get()) as Record<string, unknown>)
    } catch {
      // по умолчанию
    }
  }

  /** Каждый новый снимок: дописать след действий и разметить застрявших. */
  function apply(s: Snapshot): Snapshot {
    const now = s.at
    const seen = new Set<string>()
    const nodes = s.nodes.map((n) => {
      seen.add(n.id)
      const a = n.state === 'working' ? actionSig(n) : null
      let t = trails.get(n.id)
      if (a && t?.last !== a.sig) {
        if (!t) trails.set(n.id, (t = { steps: [], last: null }))
        t.steps.push({ sig: a.sig, what: a.what, at: now })
        t.steps = t.steps.filter((x) => now - x.at < STUCK_TIMING.trailMs).slice(-STUCK_TIMING.trailMax)
        t.last = a.sig
      }
      const why = detectStuck(n, now, settings, t?.steps ?? [], hist.get(n.id)?.sig ?? null)
      return { ...n, stuck: why !== null, stuckWhy: why }
    })
    for (const id of trails.keys()) if (!seen.has(id)) trails.delete(id)
    for (const id of hist.keys()) if (!seen.has(id)) hist.delete(id)
    return { ...s, nodes }
  }

  /** Прочитать историю нескольких работающих сессий, что сдвинулись с прошлого прочтения. */
  async function pass(now = Date.now()): Promise<number> {
    if (busy || disposed) return 0
    busy = true
    try {
      await loadSettings()
      const snap = ctx.snapshot()
      if (!settings.readHistory || !snap) return 0
      const todo = snap.nodes
        .filter((n) => n.kind === 'agent' && !n.service && !n.finished && n.state === 'working' && n.session)
        .filter((n) => {
          const h = hist.get(n.id)
          return !h || (h.updatedAt !== n.updatedAt && now - h.readAt >= STUCK_TIMING.rereadMs)
        })
        .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
        .slice(0, STUCK_TIMING.perPass)
      let changed = 0
      for (const n of todo) {
        try {
          const args = ['agent', 'read', '--id', n.session as string, '--limit', String(STUCK_TIMING.readLimit)]
          if (n.host !== 'local') args.push('--environment', n.host)
          const sig = historySignals(await ctx.run(args, n.host === 'local' ? 15_000 : 25_000), settings.loopRepeats)
          const prev = hist.get(n.id)?.sig
          if (JSON.stringify(prev) !== JSON.stringify(sig)) changed += 1
          hist.set(n.id, { sig, updatedAt: n.updatedAt, readAt: now })
        } catch {
          // Не прочиталось: в следующий раз.
          hist.set(n.id, { sig: hist.get(n.id)?.sig ?? { loop: null, errors: null, compactions: 0 }, updatedAt: n.updatedAt, readAt: now })
        }
      }
      if (changed > 0) ctx.rebuild()
      return changed
    } finally {
      busy = false
    }
  }

  function schedule(ms: number): void {
    if (disposed) return
    timer = setTimeout(async () => {
      await pass().catch((e) => ctx.orca.log(`stuck detector: ${(e as Error).message}`))
      schedule(ctx.watching() ? STUCK_TIMING.watchMs : STUCK_TIMING.idleMs)
    }, ms)
    ;(timer as { unref?: () => void }).unref?.()
  }

  void loadSettings()
  schedule(STUCK_TIMING.firstMs)

  return {
    apply,
    pass,
    settings: () => settings,
    loadSettings,
    dispose(): void {
      disposed = true
      if (timer) clearTimeout(timer)
    }
  }
}
