// Дополнение «Уборка»: рабочие пространства, которые похожи на завершённые, и их удаление штатной командой Orca.
//
// Обход только читает: `orca worktree ps`, `orca workspace cleanup preview` и git этого компьютера
// (status, rev-list, rev-parse, log; без блокировок индекса). Удаление — `orca worktree rm --worktree identity:…`
// без --force и без --delete-branch, только выбранное владельцем после окна подтверждения, и только если
// при повторной проверке прямо перед удалением пространство всё ещё под уборку.
// Другие компьютеры: обходит и убирает сборщик на том компьютере (`swarm.cleanupScan`, `swarm.cleanupLocal`).
import type { OrcaWorkerApi } from 'orca/worker'
import { execFile } from 'node:child_process'
import { existsSync, lstatSync, readdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { CliRunner } from './sources'
import { CLEANUP_LOCAL, CLEANUP_SCAN, REMOVE_MAX, SELECTOR_RE, withWorktreeRemove } from './cleanup-allow'
import { MISSING } from './cleanup-strings'
import { t } from './i18n'

/** Почему пространство не предлагается к уборке. */
export type CleanupKeep = 'main' | 'folder' | 'pinned' | 'live' | 'terminal' | 'recent' | 'dirty' | 'unknown' | 'orca'
/** Что известно о ветке: влита в главную, PR влит или закрыт, или впереди главной на N коммитов. */
export type CleanupMerge = 'merged' | 'pr-merged' | 'pr-closed' | 'ahead' | null
export type CleanupHostStatus = 'ok' | 'offline' | 'none' | 'old' | 'error'
export type CleanupResultCode = 'removed' | 'gone' | 'kept' | 'failed'

export type CleanupRow = {
  /** Адрес для `worktree rm` (identity:…), а если его нет — id пространства в Orca. */
  id: string
  project: string
  name: string
  branch: string | null
  /** Оболочка последнего агента (значок). */
  shell: string | null
  lastActive: number | null
  /** Чем закончил: первая строка последнего ответа агента или тема последнего коммита. */
  outcome: string | null
  outcomeFrom: 'agent' | 'commit' | null
  merge: CleanupMerge
  ahead: number | null
  /** Размер папки, если посчитался дёшево; `sizeMore` — счёт прерван, это нижняя граница. */
  size: number | null
  sizeMore: boolean
  /** null — под уборку; иначе — почему не трогаю. */
  keep: CleanupKeep | null
  /** Подробность к причине: число изменённых файлов, `missing` (папки нет), текст ошибки git. */
  detail: string | null
}

export type CleanupHost = { host: string; hostLabel: string; status: CleanupHostStatus; note: string | null; rows: CleanupRow[] }
export type CleanupView = { idleDays: number; hosts: CleanupHost[]; at: number }
export type CleanupResult = { host: string; id: string; code: CleanupResultCode; keep: CleanupKeep | null; detail: string | null }

/** Строка `orca worktree ps --json`: только поля, которые нужны уборке. */
export type CleanupWorktree = {
  worktreeId?: string
  workspaceKind?: string
  repo?: string | null
  path?: string | null
  branch?: string | null
  displayName?: string | null
  isMainWorktree?: boolean
  defaultBranch?: boolean
  isPinned?: boolean
  botHome?: boolean
  status?: string | null
  lastActivityAt?: number | null
  lastOutputAt?: number | null
  linkedPR?: unknown
  /** Open terminal tabs of the workspace, as Orca counts them. */
  liveTerminalCount?: number
  unverifiableTerminalCount?: number
  terminalVerdict?: string | null
  hasAttachedPty?: boolean
  address?: { worktree?: string | null } | null
  agents?: { state?: string | null; agentType?: string | null; updatedAt?: number | null; lastAssistantMessage?: string | null }[]
}

/** Только чтение git в папке пространства. Бросает при ошибке или ненулевом выходе. */
export type GitRunner = (cwd: string, args: string[]) => Promise<string>
export type SizeProbe = (path: string) => { bytes: number; more: boolean } | null

export type ScanDeps = { run: CliRunner; git: GitRunner; size: SizeProbe; exists: (path: string) => boolean; now: () => number }

export const IDLE_DAYS_DEFAULT = 7
/** Setting on a collector: allow removal asked by another computer's canvas. Off by default. */
export const CLEANUP_REMOTE_KEY = 'cleanupRemote'
export const DAY_MS = 86_400_000
const MAIN_BRANCHES = new Set(['main', 'master'])
/** Состояния агента, при которых он не работает и ничего не ждёт. Любое другое (и незнакомое) — живой. */
const IDLE_STATES = new Set(['done', 'idle', 'exited', 'stopped', ''])
const GIT_READ = new Set(['status', 'rev-list', 'rev-parse', 'log'])
const KEEP_ORDER: CleanupKeep[] = ['live', 'terminal', 'dirty', 'unknown', 'orca', 'pinned', 'main', 'folder', 'recent']

export function clampDays(v: unknown): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : IDLE_DAYS_DEFAULT
  return Math.min(365, Math.max(1, n))
}

/** git только на чтение: без блокировок индекса, с таймаутом, без окна на Windows. */
export const realGit: GitRunner = (cwd, args) =>
  new Promise((resolve, reject) => {
    if (!GIT_READ.has(args[0])) return reject(new Error(`git ${args[0]} is not allowed`))
    execFile(
      'git',
      ['-C', cwd, ...args],
      { timeout: 8_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' } },
      (err, stdout) => (err ? reject(err) : resolve(String(stdout)))
    )
  })

/**
 * Размер папки обходом с бюджетом: не больше `maxEntries` записей и `maxMs` миллисекунд.
 * Ссылки не раскрываются. Бюджет кончился — нижняя граница с пометкой `more`.
 */
export function folderSize(path: string, maxEntries = 30_000, maxMs = 400): { bytes: number; more: boolean } | null {
  const started = Date.now()
  let bytes = 0
  let seen = 0
  const stack = [path]
  try {
    if (!lstatSync(path).isDirectory()) return null
  } catch {
    return null
  }
  while (stack.length) {
    const dir = stack.pop() as string
    let names: string[]
    try {
      names = readdirSync(dir)
    } catch {
      continue
    }
    for (const n of names) {
      if (++seen > maxEntries || Date.now() - started > maxMs) return { bytes, more: true }
      try {
        const st = lstatSync(join(dir, n))
        if (st.isDirectory()) stack.push(join(dir, n))
        else bytes += st.size
      } catch {
        // Файл исчез во время обхода.
      }
    }
  }
  return { bytes, more: false }
}

/** Размер не меняется быстро: держим 15 минут, чтобы повторный обход был дешёвым. */
export function cachedSize(probe: SizeProbe = folderSize, ttlMs = 15 * 60_000): SizeProbe {
  const cache = new Map<string, { v: { bytes: number; more: boolean } | null; at: number }>()
  return (path) => {
    const c = cache.get(path)
    if (c && Date.now() - c.at < ttlMs) return c.v
    const v = probe(path)
    cache.set(path, { v, at: Date.now() })
    return v
  }
}

export function shortBranch(b: string | null | undefined): string | null {
  const s = (b ?? '').replace(/^refs\/heads\//, '').trim()
  return s || null
}

/** Первая содержательная строка ответа: без разметки, не длиннее 140 знаков. */
export function firstLine(text: string | null | undefined, max = 140): string | null {
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const s = raw
      .replace(/^\s*(#{1,6}\s+|[-*+]\s+|>\s*|\d+[.)]\s+)/, '')
      .replace(/[*_`]+/g, '')
      .replace(/\s+/g, ' ')
      .trim()
    if (s.length < 2) continue
    return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s
  }
  return null
}

function prState(pr: unknown): CleanupMerge {
  if (!pr || typeof pr !== 'object') return null
  const o = pr as Record<string, unknown>
  const st = String(o.state ?? o.status ?? '').toLowerCase()
  if (o.merged === true || o.mergedAt || st === 'merged') return 'pr-merged'
  if (st === 'closed') return 'pr-closed'
  return null
}

function latestAgent(wt: CleanupWorktree) {
  return [...(wt.agents ?? [])].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0] ?? null
}

/** Последняя активность: самое позднее из активности пространства, вывода терминала и движения агентов. */
export function lastActive(wt: CleanupWorktree): number | null {
  const all = [wt.lastActivityAt, wt.lastOutputAt, ...(wt.agents ?? []).map((a) => a.updatedAt)].filter((x): x is number => typeof x === 'number' && x > 0)
  return all.length ? Math.max(...all) : null
}

/** Terminals open anywhere in Orca on this computer: by workspace id and by folder (`orca terminal list`). */
export type OpenTerminals = { ids: Set<string>; paths: Set<string> }

/**
 * A workspace with an open terminal is never a candidate, even without an agent: someone may be using it.
 * Orca's own counts first; any unknown verdict counts as open; then the terminal list of this computer.
 */
export function terminalOpen(wt: CleanupWorktree, open?: OpenTerminals | null): boolean {
  if ((wt.liveTerminalCount ?? 0) > 0 || (wt.unverifiableTerminalCount ?? 0) > 0 || wt.hasAttachedPty === true) return true
  if (typeof wt.terminalVerdict === 'string' && wt.terminalVerdict !== '' && wt.terminalVerdict !== 'none') return true
  if (open && ((wt.worktreeId && open.ids.has(wt.worktreeId)) || (wt.path && open.paths.has(wt.path)))) return true
  return false
}

/** Open terminals of this computer; null when the list cannot be read (Orca's counts still apply). */
export async function openTerminals(run: CliRunner): Promise<OpenTerminals | null> {
  try {
    const r = (await run(['terminal', 'list', '--limit', '500'], 15_000)) as { terminals?: { worktreeId?: string | null; worktreePath?: string | null }[] }
    const ids = new Set<string>()
    const paths = new Set<string>()
    for (const x of r.terminals ?? []) {
      if (x.worktreeId) ids.add(x.worktreeId)
      if (x.worktreePath) paths.add(x.worktreePath)
    }
    return { ids, paths }
  } catch {
    return null
  }
}

/** Правила без git: главная ветка, папка, закреплено, живой агент, открытый терминал, недавно работали. */
export function precheck(wt: CleanupWorktree, now: number, idleDays: number, open?: OpenTerminals | null): CleanupKeep | null {
  if (wt.workspaceKind && wt.workspaceKind !== 'git') return 'folder'
  if (wt.botHome) return 'folder'
  const br = shortBranch(wt.branch)
  if (wt.isMainWorktree || wt.defaultBranch || (br && MAIN_BRANCHES.has(br))) return 'main'
  if (wt.isPinned) return 'pinned'
  if (wt.status === 'working' || (wt.agents ?? []).some((a) => !IDLE_STATES.has(String(a.state ?? '')))) return 'live'
  if (terminalOpen(wt, open)) return 'terminal'
  const at = lastActive(wt)
  if (at !== null && now - at < idleDays * DAY_MS) return 'recent'
  if (!br || !wt.path || !SELECTOR_RE.test(wt.address?.worktree ?? '')) return 'unknown'
  return null
}

async function mergeState(git: GitRunner, path: string): Promise<{ merge: CleanupMerge; ahead: number | null }> {
  const bases: string[] = []
  try {
    const o = (await git(path, ['rev-parse', '--abbrev-ref', 'origin/HEAD'])).trim()
    if (o && o !== 'origin/HEAD') bases.push(o)
  } catch {
    // Нет удалённой главной ветки.
  }
  for (const b of MAIN_BRANCHES) {
    try {
      await git(path, ['rev-parse', '--verify', '--quiet', `refs/heads/${b}`])
      bases.push(b)
    } catch {
      // Такой ветки нет.
    }
  }
  let best: number | null = null
  for (const b of bases) {
    try {
      const n = Number.parseInt((await git(path, ['rev-list', '--count', `${b}..HEAD`])).trim(), 10)
      if (Number.isFinite(n)) best = best === null ? n : Math.min(best, n)
    } catch {
      // Не сравнилось — пропускаем эту основу.
    }
  }
  if (best === null) return { merge: null, ahead: null }
  return best === 0 ? { merge: 'merged', ahead: 0 } : { merge: 'ahead', ahead: best }
}

function baseRow(wt: CleanupWorktree): CleanupRow {
  const a = latestAgent(wt)
  const outcome = firstLine(a?.lastAssistantMessage)
  return {
    id: SELECTOR_RE.test(wt.address?.worktree ?? '') ? (wt.address?.worktree as string) : String(wt.worktreeId ?? wt.path ?? ''),
    project: String(wt.repo ?? '') || '—',
    name: String(wt.displayName ?? '').trim() || shortBranch(wt.branch) || basename(String(wt.path ?? '')) || '—',
    branch: shortBranch(wt.branch),
    shell: a?.agentType ?? null,
    lastActive: lastActive(wt),
    outcome,
    outcomeFrom: outcome ? 'agent' : null,
    merge: prState(wt.linkedPR),
    ahead: null,
    size: null,
    sizeMore: false,
    keep: null,
    detail: null
  }
}

/** Полная проверка одного пространства. */
export async function checkOne(deps: ScanDeps, wt: CleanupWorktree, idleDays: number, orcaKeep: Map<string, string>, open?: OpenTerminals | null): Promise<CleanupRow> {
  const row = baseRow(wt)
  row.keep = precheck(wt, deps.now(), idleDays, open)
  if (row.keep) return row
  const path = wt.path as string
  if (!deps.exists(path)) return { ...row, keep: 'unknown', detail: MISSING }
  let changed: number
  try {
    const st = await deps.git(path, ['status', '--porcelain=v1', '--untracked-files=normal', '--ignore-submodules=none'])
    changed = st.split(/\r?\n/).filter((l) => l.trim()).length
  } catch (e) {
    return { ...row, keep: 'unknown', detail: short(e) }
  }
  if (changed > 0) return { ...row, keep: 'dirty', detail: String(changed) }
  const veto = orcaKeep.get(String(wt.worktreeId ?? ''))
  if (veto) return { ...row, keep: 'orca', detail: veto }
  const m = await mergeState(deps.git, path)
  // PR известен — он главнее; иначе — что сказал git.
  if (!row.merge || m.merge === 'merged') row.merge = m.merge
  row.ahead = m.ahead
  if (!row.outcome) {
    try {
      row.outcome = firstLine(await deps.git(path, ['log', '-1', '--format=%s']))
      row.outcomeFrom = row.outcome ? 'commit' : null
    } catch {
      // Коммитов не прочитать — итога нет.
    }
  }
  const sz = deps.size(path)
  if (sz) {
    row.size = sz.bytes
    row.sizeMore = sz.more
  }
  return row
}

/** Что правила уборки Orca не дают убрать: id пространства → причина. Предпросмотр ничего не меняет. */
async function orcaVetoes(run: CliRunner): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  try {
    const r = (await run(['workspace', 'cleanup', 'preview'], 20_000)) as { rows?: { worktreeId?: string; evaluation?: { action?: string; cause?: string } }[] }
    for (const row of r.rows ?? []) {
      if (row.worktreeId && row.evaluation?.action === 'keep' && row.evaluation.cause === 'not-removable') out.set(row.worktreeId, 'not-removable')
    }
  } catch {
    // Старая Orca без предпросмотра: решаем по своим правилам.
  }
  return out
}

/** Обход пространств этого компьютера. */
export async function scanLocal(deps: ScanDeps, idleDays: number): Promise<CleanupRow[]> {
  const r = (await deps.run(['worktree', 'ps', '--limit', '500'], 15_000)) as { worktrees?: CleanupWorktree[] }
  const wts = r.worktrees ?? []
  const vetoes = await orcaVetoes(deps.run)
  const open = await openTerminals(deps.run)
  const rows: CleanupRow[] = []
  // По одному: git и обход папок не должны разом нагружать диск.
  for (const wt of wts) rows.push(await checkOne(deps, wt, idleDays, vetoes, open))
  return sortRows(rows)
}

export function sortRows(rows: CleanupRow[]): CleanupRow[] {
  const rank = (r: CleanupRow) => (r.keep ? 1 + KEEP_ORDER.indexOf(r.keep) : 0)
  return [...rows].sort((a, b) => rank(a) - rank(b) || (a.lastActive ?? 0) - (b.lastActive ?? 0) || a.name.localeCompare(b.name))
}

/** Убрать выбранное на этом компьютере: каждое ещё раз проверяется прямо перед удалением. */
export async function removeLocal(deps: ScanDeps, ids: string[], idleDays: number, host = 'local'): Promise<CleanupResult[]> {
  const want = [...new Set(ids)].slice(0, REMOVE_MAX)
  const r = (await deps.run(['worktree', 'ps', '--limit', '500'], 15_000)) as { worktrees?: CleanupWorktree[] }
  const vetoes = await orcaVetoes(deps.run)
  // Right before removal: terminals opened since the scan keep their workspace too.
  const open = await openTerminals(deps.run)
  const out: CleanupResult[] = []
  for (const id of want) {
    const wt = (r.worktrees ?? []).find((w) => w.address?.worktree === id)
    if (!SELECTOR_RE.test(id) || !wt) {
      out.push({ host, id, code: 'gone', keep: null, detail: null })
      continue
    }
    const row = await checkOne(deps, wt, idleDays, vetoes, open)
    if (row.keep) {
      out.push({ host, id, code: 'kept', keep: row.keep, detail: row.detail })
      continue
    }
    try {
      await withWorktreeRemove(() => deps.run(['worktree', 'rm', '--worktree', id], 120_000))
      out.push({ host, id, code: 'removed', keep: null, detail: null })
    } catch (e) {
      out.push({ host, id, code: 'failed', keep: null, detail: short(e) })
    }
  }
  return out
}

function short(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e)
  return m.replace(/\s+/g, ' ').slice(0, 200)
}

/** Ответ сборщика старой версии или без плагина: понятный статус вместо ошибки. */
export function remoteStatus(e: unknown): { status: CleanupHostStatus; note: string | null } {
  const code = (e as { code?: string }).code
  const msg = e instanceof Error ? e.message : String(e)
  if (code === 'plugin_not_found' || /not a loaded development plugin/i.test(msg)) return { status: 'none', note: null }
  if (code === 'unknown_method' || /unknown[_ ]method|no handler|not handled/i.test(msg)) return { status: 'old', note: null }
  return { status: 'error', note: short(e) }
}

export type CleanupCtx = {
  orca: OrcaWorkerApi
  run: CliRunner
  localLabel: () => string
  /** Все подключённые компьютеры; `ok` — на связи. */
  remotes: () => { host: string; hostLabel: string; ok: boolean }[]
  /** Для тестов: свой git, размер, проверка папки, часы. */
  deps?: Partial<Omit<ScanDeps, 'run'>>
}

export function installCleanup(ctx: CleanupCtx) {
  const { orca, run } = ctx
  const deps: ScanDeps = {
    run,
    git: ctx.deps?.git ?? realGit,
    size: ctx.deps?.size ?? cachedSize(),
    exists: ctx.deps?.exists ?? existsSync,
    now: ctx.deps?.now ?? Date.now
  }

  async function idleDays(): Promise<number> {
    try {
      return clampDays(await orca.settings.get('cleanupIdleDays'))
    } catch {
      return IDLE_DAYS_DEFAULT
    }
  }

  /** Removal asked by another computer's canvas: only when this computer allows it (setting, off by default). */
  async function remoteRemovalOn(): Promise<boolean> {
    try {
      return (await orca.settings.get(CLEANUP_REMOTE_KEY)) === true
    } catch {
      return false
    }
  }

  // Сборщик: обход и уборка своего компьютера по просьбе холста другого компьютера.
  orca.panels.handle('swarm.cleanupScan', async (input) => scanLocal(deps, clampDays(input?.idleDays)))
  orca.panels.handle('swarm.cleanupLocal', async (input) => {
    if (!(await remoteRemovalOn())) throw Object.assign(new Error(t('cl.remoteOff', { host: ctx.localLabel() })), { code: 'not_permitted' })
    return removeLocal(deps, Array.isArray(input?.ids) ? input.ids.filter((x) => typeof x === 'string') : [], clampDays(input?.idleDays))
  })

  // Холст: все компьютеры сразу.
  orca.panels.handle('swarm.cleanup', async () => {
    const days = await idleDays()
    const local: Promise<CleanupHost> = scanLocal(deps, days).then(
      (rows) => ({ host: 'local', hostLabel: ctx.localLabel(), status: 'ok' as const, note: null, rows }),
      (e) => ({ host: 'local', hostLabel: ctx.localLabel(), status: 'error' as const, note: short(e), rows: [] })
    )
    const remote = ctx.remotes().map(async (h): Promise<CleanupHost> => {
      if (!h.ok) return { ...h, status: 'offline', note: null, rows: [] }
      try {
        const r = (await run([...CLEANUP_SCAN, '--data', JSON.stringify({ idleDays: days }), '--timeout-ms', '90000', '--environment', h.host], 100_000)) as { result?: unknown }
        if (!Array.isArray(r?.result)) throw Object.assign(new Error('the answer does not look like a cleanup scan'), { code: 'unknown_method' })
        return { host: h.host, hostLabel: h.hostLabel, status: 'ok', note: null, rows: r.result as CleanupRow[] }
      } catch (e) {
        return { host: h.host, hostLabel: h.hostLabel, rows: [], ...remoteStatus(e) }
      }
    })
    const hosts = await Promise.all([local, ...remote])
    return { idleDays: days, hosts, at: Date.now() }
  })

  orca.panels.handle('swarm.cleanupRemove', async ({ items }) => {
    const days = await idleDays()
    const byHost = new Map<string, string[]>()
    for (const it of (items ?? []).slice(0, 100)) {
      if (!it || typeof it.host !== 'string' || typeof it.id !== 'string') continue
      byHost.set(it.host, [...(byHost.get(it.host) ?? []), it.id])
    }
    const rows: CleanupResult[] = []
    for (const [host, ids] of byHost) {
      if (host === 'local') {
        rows.push(...(await removeLocal(deps, ids, days)))
        orca.log(`cleanup: this computer, ${ids.length} selected`)
        continue
      }
      const ok = ids.filter((id) => SELECTOR_RE.test(id)).slice(0, REMOVE_MAX)
      try {
        const r = (await run([...CLEANUP_LOCAL, '--data', JSON.stringify({ ids: ok, idleDays: days }), '--timeout-ms', '300000', '--environment', host], 320_000)) as { result?: unknown }
        const got = Array.isArray(r?.result) ? (r.result as CleanupResult[]) : []
        for (const id of ids) {
          const g = got.find((x) => x.id === id)
          rows.push(g ? { ...g, host } : { host, id, code: 'failed', keep: null, detail: t('cl.noAnswerFor') })
        }
        orca.log(`cleanup: ${host}, ${ok.length} selected`)
      } catch (e) {
        for (const id of ids) rows.push({ host, id, code: 'failed', keep: null, detail: short(e) })
      }
    }
    return { rows }
  })
}

declare module 'orca' {
  interface PluginRequests {
    /** Уборка: пространства всех компьютеров — под уборку и «не трогаю» с причиной. Только чтение. */
    'swarm.cleanup': { input: Record<string, never> | null; output: CleanupView }
    /** Уборка: убрать выбранное после подтверждения владельца (каждое проверяется заново). */
    'swarm.cleanupRemove': { input: { items: { host: string; id: string }[] }; output: { rows: CleanupResult[] } }
    /** Сборщик: обход пространств этого компьютера. */
    'swarm.cleanupScan': { input: { idleDays?: number } | null; output: CleanupRow[] }
    /** Сборщик: убрать на этом компьютере (только то, что и сейчас под уборку). */
    'swarm.cleanupLocal': { input: { ids?: string[]; idleDays?: number } | null; output: CleanupResult[] }
  }
}
