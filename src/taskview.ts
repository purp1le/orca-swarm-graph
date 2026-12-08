// Дополнение Б: «Что просили — что сдал». Текст поручения воркера и его итоговое письмо.
// Только чтение: `orca orchestration task-list --run <run> --full` (в белом списке `src/sources.ts`); агентам ничего не пишется.
import type { OrcaWorkerApi } from 'orca/worker'
import type { Snapshot, SwarmNode } from './protocol'
import type { RawDispatch } from './model'
import type { CliRunner } from './sources'

/** Итоговое письмо воркера (`worker_done`), как его записала Orca в итог поручения. */
export type TaskReport = { subject: string | null; body: string | null; outcome: string | null; at: number | null; files: number }

export type TaskView = {
  nodeId: string
  /** Поручение Orca; null — сессия запущена не поручением. */
  taskId: string | null
  title: string | null
  status: string | null
  /** Текст поручения, с которым запущен воркер. */
  spec: string | null
  report: TaskReport | null
  error: string | null
}

declare module 'orca' {
  interface PluginRequests {
    /** Дополнение Б: задание воркера и его отчёт (только чтение). */
    'swarm.task': { input: { nodeId: string; fresh?: boolean }; output: TaskView }
  }
}

/** Предел одного текста в ответе: ответ воркера не больше 1 МиБ. */
export const TEXT_MAX = 60_000

type RawTask = {
  id?: string
  task_title?: string | null
  display_name?: string | null
  spec?: string | null
  status?: string | null
  result?: unknown
  completed_at?: string | null
}

const cap = (t: unknown): string | null => {
  if (typeof t !== 'string' || !t.trim()) return null
  return t.length > TEXT_MAX ? `${t.slice(0, TEXT_MAX - 1)}…` : t
}

function toMs(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v !== 'string' || !v) return null
  // Orca пишет время и как «2026-12-07 09:53:02» (UTC без зоны), и как ISO.
  const t = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(v) ? v : `${v.replace(' ', 'T')}Z`)
  return Number.isFinite(t) ? t : null
}

/** Итог поручения: в `result` (строка JSON или объект) — тема, тело и исход письма воркера. */
export function parseReport(result: unknown, completedAt?: unknown): TaskReport | null {
  let r: unknown = result
  if (typeof result === 'string') {
    try {
      r = JSON.parse(result)
    } catch {
      return result.trim() ? { subject: null, body: cap(result), outcome: null, at: toMs(completedAt), files: 0 } : null
    }
  }
  if (!r || typeof r !== 'object') return null
  const o = r as Record<string, unknown>
  let files = 0
  if (Array.isArray(o.filesModified)) files = o.filesModified.length
  else if (typeof o.filesModified === 'string' && o.filesModified.trim()) files = o.filesModified.split(',').filter((x) => x.trim()).length
  const subject = cap(o.subject)
  const body = cap(o.body)
  if (!subject && !body) return null
  return { subject, body, outcome: typeof o.outcome === 'string' ? o.outcome : null, at: toMs(o.completedAt ?? completedAt), files }
}

/** Строки `task-list --full`: id → поручение. */
export function parseTasks(raw: unknown): Map<string, RawTask> {
  const out = new Map<string, RawTask>()
  for (const t of ((raw as { tasks?: RawTask[] } | null)?.tasks ?? []) as RawTask[]) if (t && typeof t.id === 'string') out.set(t.id, t)
  return out
}

export function taskViewOf(nodeId: string, taskId: string, t: RawTask): TaskView {
  return {
    nodeId,
    taskId,
    title: cap(t.task_title ?? t.display_name ?? null),
    status: typeof t.status === 'string' ? t.status : null,
    spec: cap(t.spec),
    report: parseReport(t.result, t.completed_at),
    error: null
  }
}

/** Где искать поручение узла: на его компьютере и, если поручили отсюда, здесь. */
export function taskSources(n: Pick<SwarmNode, 'host' | 'dispatchTask'>, dispatches: (host: string) => RawDispatch[]): { host: string; runId: string }[] {
  if (!n.dispatchTask) return []
  const out: { host: string; runId: string }[] = []
  const add = (host: string) => {
    const row = dispatches(host).find((d) => d.taskId === n.dispatchTask)
    if (row?.runId && !out.some((x) => x.host === host && x.runId === row.runId)) out.push({ host, runId: row.runId })
  }
  add(n.host)
  if (n.host !== 'local') add('local')
  return out
}

export type TaskViewCtx = {
  orca: Pick<OrcaWorkerApi, 'panels'>
  run: CliRunner
  snapshot: () => Snapshot | null
  ensureSnapshot: (fresh: boolean) => Promise<Snapshot>
  dispatches: (host: string) => RawDispatch[]
}

/** Сколько держать прочитанный список поручений одного запуска. */
export const TASK_CACHE_MS = 30_000

export function installTaskView(ctx: TaskViewCtx) {
  const cache = new Map<string, { at: number; tasks: Map<string, RawTask> }>()

  async function tasksOf(host: string, runId: string, fresh: boolean): Promise<Map<string, RawTask>> {
    const key = `${host}|${runId}`
    const hit = cache.get(key)
    if (hit && !fresh && Date.now() - hit.at < TASK_CACHE_MS) return hit.tasks
    const args = ['orchestration', 'task-list', '--run', runId, '--full']
    if (host !== 'local') args.push('--environment', host)
    const tasks = parseTasks(await ctx.run(args, host === 'local' ? 15_000 : 25_000))
    cache.set(key, { at: Date.now(), tasks })
    if (cache.size > 20) cache.delete(cache.keys().next().value as string)
    return tasks
  }

  ctx.orca.panels.handle('swarm.task', async ({ nodeId, fresh }) => {
    let n = ctx.snapshot()?.nodes.find((x) => x.id === nodeId)
    if (!n) n = (await ctx.ensureSnapshot(true)).nodes.find((x) => x.id === nodeId)
    const empty: TaskView = { nodeId, taskId: n?.dispatchTask ?? null, title: null, status: null, spec: null, report: null, error: null }
    if (!n || !n.dispatchTask) return empty
    const sources = taskSources(n, ctx.dispatches)
    let lastError: string | null = null
    for (const s of sources) {
      try {
        const t = (await tasksOf(s.host, s.runId, Boolean(fresh))).get(n.dispatchTask)
        if (t) return taskViewOf(nodeId, n.dispatchTask, t)
      } catch (e) {
        lastError = (e instanceof Error ? e.message : String(e)).replace(/\s+/g, ' ').slice(0, 200)
      }
    }
    return { ...empty, error: lastError ?? 'missing' }
  })

  return { clear: () => cache.clear() }
}
