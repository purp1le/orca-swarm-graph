// Swarm Graph worker: builds a snapshot of the swarm by reading from Orca and serves it to the side panel and the canvas.
// It sends nothing to the swarm's agents. The summary service session and the subscription switch live in stage3.ts;
// the switch runs only after the owner confirms it.
import type { OrcaWorkerApi } from 'orca/worker'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve as resolvePath } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { AskSent, Direction, GroupConfig, OpenResult, OwnerAsk, PinnedLink, RenameEntry, RenameKind, RenamePending, Snapshot, SnapshotOptions } from './protocol'
import { askMessage } from './askanswer'
import { MAIL_FROM } from './shows'
import { getLang, locale, resolveLang, setLang, systemLocale, t } from './i18n'
import { demoCards, demoSnapshot } from './demo'
import { planFileSource, type DirectionSource } from './direction'
import { buildSnapshot, DEFAULT_GROUPS, fitSnapshot, normalizeGroups, type RawDispatch, type RawHost, type RawMail, type RawWorktree } from './model'
import { isMainWorktree, planRenames, type RawTerminal, type RenameTarget } from './rename'
import { updateDay, type RawSession, type TokenDay } from './tokens'
import {
  listEnvironments,
  makeCliRunner,
  readBotCards,
  readDispatches,
  COLLECT_REQUEST,
  parseLimits,
  readMail,
  readRunCoordinator,
  readTerminals,
  readWorktrees,
  resolveCli,
  type AskTimes,
  withAgentSend,
  withMailSend,
  type CliRunner,
  type RawBotChat,
  type Environment
} from './sources'
import type { BotCard, SubLimit } from './protocol'
import './protocol'
import { installStage3 } from './stage3'
import { installShows, type AgentInfo } from './shows'
import { installDigest } from './digest'
import { installLimitCost } from './limitcost'
import { installMarks } from './marksworker'
import { installCleanup } from './cleanup'
import { agyDirs, nodeSqliteOpener, readAntigravity, type AgyCache, type OpenAgyDb } from './agy'
import { accountsView, buildReport, isReport, type HostCollect } from './collect'
import { hostname } from 'node:os'
import type { CollectReport } from './protocol'
import { installAddonB } from './addonb'

export const GROUPS_KEY = 'groups'
export const PINS_KEY = 'pins'
export const RENAME_LOG_KEY = 'renameLog'
export const RENAME_SKIP_KEY = 'renameSkip'
export const TOKEN_DAY_KEY = 'tokenDay'
/** Сколько переименований за один проход, чтобы ошибка правила не разошлась по всем пространствам сразу. */
export const RENAMES_PER_PASS = 3
/** Canvas file name next to the plugin (a dev folder inside a workspace) and in `<workspace>/.swarm-graph/`. */
export const CANVAS_NAME = 'SWARM GRAPH.swarm'
export const CANVAS_DIR = '.swarm-graph'
export const CANVAS_FILE = 'Swarm Graph.swarm'
/** Where the canvas was opened last time, and the Orca process that already got the start-up tab. */
export const CANVAS_KEY = 'canvasPath'
export const OPENED_KEY = 'openedFor'
export const DEMO_KEY = 'demo'
/** Local, untracked settings next to the plugin (owner's own values; see README → Development). */
export const LOCAL_FILE = 'swarm.local.json'
export const SEED_KEY = 'localSeed'

/** Частоты опроса (мс). События Orca обновляют локальные данные сразу; опрос — только где событий нет. */
export const TIMING = {
  /** Пока открыт холст или панель: состояние агентов на всех компьютерах. */
  watchSecondsDefault: 20,
  /** Поручения, координаторы и карточки ботов меняются реже. */
  slowMs: 60_000,
  /** Никто не смотрит: редкий фон для строки состояния. */
  idleMs: 300_000,
  /** Сколько вид считается открытым после последнего запроса. */
  watchTtlMs: 75_000,
  /** Недоступный сервер пробуем снова не раньше. */
  offlineRetryMs: 300_000,
  /** Склейка частых событий о смене состояния. */
  eventDebounceMs: 2_500,
  environmentsMs: 600_000,
  /** Сколько ждать медленный сервер, прежде чем показать остальных. */
  hostWaitMs: 4_000,
  runShowMs: 600_000
}

let agyOverride: { open: OpenAgyDb | null; dirs: string[] } | null = null
/** Для тестов: подменить базу Antigravity. */
export function setAntigravityForTests(v: { open: OpenAgyDb | null; dirs: string[] } | null): void {
  agyOverride = v
}

let runnerOverride: CliRunner | null = null
/** Для тестов: подменить запуск CLI. */
export function setCliRunnerForTests(r: CliRunner | null): void {
  runnerOverride = r
}
/** Для тестов и пошагового включения: не переименовывать автоматически, даже если настройка включена. */
let renameHold = false
export function setRenameHoldForTests(v: boolean): void {
  renameHold = v
}
let pluginRootOverride: string | null = null
export function setPluginRootForTests(p: string | null): void {
  pluginRootOverride = p
}

type HostState = {
  env: Environment | null
  label: string
  worktrees: RawWorktree[]
  ok: boolean
  error: string | null
  at: number | null
  failedAt: number | null
  dispatches: RawDispatch[]
  dispatchAt: number
  runs: Record<string, { handle: string | null; at: number }>
  terminals: RawTerminal[]
  inflight: Promise<void> | null
}

/** Метка в папке плагина: этот компьютер — только сборщик (кладёт скрипт доставки на сервер, до первого запуска). */
export const COLLECTOR_MARK = 'collector-only'
export function hasCollectorMark(root: string): boolean {
  return existsSync(join(root, COLLECTOR_MARK))
}

/**
 * How a collector names itself: the name scripts/deploy.sh wrote into the mark (the computer's name in Orca),
 * otherwise the network host name.
 */
export function collectorName(root: string, host = hostname()): string {
  try {
    const mark = readFileSync(join(root, COLLECTOR_MARK), 'utf8').split(/\r?\n/)[0].replace(/[^\p{L}\p{N} ._-]/gu, '').trim()
    if (mark) return mark.slice(0, 40)
  } catch {
    // Метки нет или не читается: сетевое имя.
  }
  return host.trim().slice(0, 40) || t('host.collector')
}

function pluginRoot(): string {
  if (pluginRootOverride) return pluginRootOverride
  try {
    return resolvePath(dirname(fileURLToPath(import.meta.url)), '..')
  } catch {
    return process.cwd()
  }
}

export default function activate(orca: OrcaWorkerApi): void {
  let disposed = false
  let cliPath = resolveCli(null)
  const run: CliRunner = (args, t) => (runnerOverride ?? makeCliRunner(() => cliPath))(args, t)

  const hosts = new Map<string, HostState>()
  hosts.set('local', newHost(null, t('host.local')))
  let envs: Environment[] = []
  let envsAt = 0
  let botCards: BotCard[] = []
  let bots: string[] = []
  let botChats: Record<string, RawBotChat[]> = {}
  const askTimes: AskTimes = new Map()
  let botsAt = 0
  /** Answers the owner sent from the list: `<ask id>@<event id>` → what and when. Kept while the question is open. */
  const sentAsks = new Map<string, AskSent>()
  /** A view the panel asked the canvas to show, for a canvas that is only opening. */
  let pendingView: { view: 'asks'; at: number } | null = null
  let planPath = ''
  let direction: Direction = { source: 'plan-file', sourceLabel: '', summary: null, plans: [], error: t('plan.notYet'), at: null }
  let directionAt = 0
  /** Сейчас — файл плана. Сводку модели подключим сюда же, заменив источник. */
  const directionSource = (): DirectionSource => planFileSource(planPath)
  let groups: GroupConfig[] = DEFAULT_GROUPS
  let snapshot: Snapshot | null = null
  let version = 0
  let lastWatch = 0
  let refreshing: Promise<void> | null = null
  let pendingLocal = false
  let eventTimer: ReturnType<typeof setTimeout> | null = null
  let loopTimer: ReturnType<typeof setTimeout> | null = null
  let sessions: RawSession[] = []
  let tokenDay: TokenDay | null = null
  let historyOk = false
  let mail: RawMail[] = []
  let mailAt = 0
  let limits: SubLimit[] = []
  let limitsAt = 0
  /** Ответ `account list` целиком — только в памяти воркера, для сборщика (почты из него не выходят). */
  let accountsRaw: unknown = null
  let accountsError: string | null = null
  let collectorOnly = hasCollectorMark(pluginRoot())
  /** Antigravity: беседы из его собственной базы (только счётчики). */
  const agyCache: AgyCache = new Map()
  let agySessions: RawSession[] = []
  let agyError: string | null = null
  let agyOpen: OpenAgyDb | null | undefined
  /** Ответы сборщиков других компьютеров. */
  const collected = new Map<string, { report: CollectReport | null; status: 'ok' | 'none' | 'error'; note: string | null; at: number }>()
  let historyAt = 0
  let pins: PinnedLink[] = []
  let renameLog: RenameEntry[] = []
  let renameSkip = new Set<string>()
  let autoRename = false
  let summaryOn = false
  let openOnStart = true
  let demo = false
  let pending: RenameTarget[] = []
  let storedLoaded = false
  let stage3: ReturnType<typeof installStage3> | null = null
  let shows: ReturnType<typeof installShows> | null = null

  function newHost(env: Environment | null, label: string): HostState {
    return { env, label, worktrees: [], ok: false, error: null, at: null, failedAt: null, dispatches: [], dispatchAt: 0, runs: {}, terminals: [], inflight: null }
  }

  async function loadSettings(): Promise<{ watchMs: number }> {
    let watchSeconds = TIMING.watchSecondsDefault
    try {
      const s = (await orca.settings.get()) as Record<string, unknown>
      setLang(resolveLang(s.language, systemLocale()))
      if (typeof s.planPath === 'string') planPath = s.planPath.trim()
      if (typeof s.refreshSeconds === 'number' && s.refreshSeconds >= 10) watchSeconds = Math.min(600, s.refreshSeconds)
      cliPath = resolveCli(typeof s.orcaCli === 'string' ? s.orcaCli.trim() : null)
      autoRename = s.autoRename === true
      summaryOn = s.summaryOn === true
      openOnStart = s.openOnStart !== false
      collectorOnly = s.collectorOnly === true || hasCollectorMark(pluginRoot())
      // The name from the setting; a collector without one uses its computer's name.
      const named = typeof s.localName === 'string' ? s.localName.trim() : ''
      hosts.get('local')!.label = named || (collectorOnly ? collectorName(pluginRoot()) : t('host.local'))
    } catch {
      // Настройки недоступны: значения по умолчанию.
    }
    if (!storedLoaded) {
      try {
        demo = (await orca.storage.get(DEMO_KEY)) === true
      } catch {
        demo = false
      }
    }
    try {
      groups = normalizeGroups((await orca.storage.get(GROUPS_KEY)) as GroupConfig[] | null)
    } catch {
      groups = normalizeGroups(null)
    }
    if (!storedLoaded) {
      storedLoaded = true
      try {
        pins = ((await orca.storage.get(PINS_KEY)) as PinnedLink[] | null) ?? []
        renameLog = ((await orca.storage.get(RENAME_LOG_KEY)) as RenameEntry[] | null) ?? []
        renameSkip = new Set(((await orca.storage.get(RENAME_SKIP_KEY)) as string[] | null) ?? [])
        tokenDay = ((await orca.storage.get(TOKEN_DAY_KEY)) as TokenDay | null) ?? null
      } catch {
        // Хранилище недоступно: начинаем с пустого.
      }
    }
    return { watchMs: watchSeconds * 1000 }
  }

  /** Один опрос хоста за раз; медленный хост не держит остальных. */
  function refreshHost(h: HostState, now: number, slow: boolean): Promise<void> {
    if (h.inflight) return h.inflight
    h.inflight = refreshHostNow(h, now, slow).finally(() => {
      h.inflight = null
    })
    return h.inflight
  }

  async function refreshHostNow(h: HostState, now: number, slow: boolean): Promise<void> {
    const envName = h.env?.name ?? null
    if (!h.ok && h.failedAt && now - h.failedAt < TIMING.offlineRetryMs && h.env) return
    try {
      h.worktrees = await readWorktrees(run, envName)
      h.ok = true
      h.error = null
      h.at = now
      h.failedAt = null
    } catch (e) {
      h.ok = false
      h.error = shortError(e)
      h.failedAt = now
      return
    }
    if (slow || now - h.dispatchAt >= TIMING.slowMs) {
      try {
        h.dispatches = await readDispatches(run, envName)
        h.dispatchAt = now
      } catch {
        // Без поручений просто меньше связей.
      }
      try {
        h.terminals = await readTerminals(run, envName)
      } catch {
        // Без вкладок: просто не предлагаем их переименовать.
      }
    }
  }

  /** Ручки координаторов для прогонов, на которые ссылаются поручения живых агентов. */
  async function refreshRuns(now: number): Promise<void> {
    const local = hosts.get('local')!
    const wanted: { host: HostState; runId: string }[] = []
    for (const h of hosts.values()) {
      const sessions = new Set<string>()
      for (const wt of h.worktrees) for (const a of wt.agents ?? []) if (a.orcaSessionId) sessions.add(a.orcaSessionId)
      const addresses = new Set<string>()
      for (const wt of h.worktrees) for (const a of wt.agents ?? []) if (a.address) addresses.add(a.address)
      for (const d of h.dispatches) {
        const inc = d.resource?.endpointIncarnation ?? ''
        const mine = (inc.startsWith('structured:') && sessions.has(inc.slice(11))) || (d.agentTerminalHandle && addresses.has(d.agentTerminalHandle))
        if (!mine || !d.runId) continue
        if (h.env && d.coordinatedFrom) {
          const l = local.dispatches.find((x) => x.taskId === d.taskId)
          if (l?.runId) wanted.push({ host: local, runId: l.runId })
          continue
        }
        wanted.push({ host: h, runId: d.runId })
      }
    }
    // Прогоны, которым писали боты: адрес «run:…» ведёт к координатору.
    for (const m of mail) {
      for (const h of [m.from, m.to]) if (h.startsWith('run:') && now - m.at < 86_400_000) wanted.push({ host: local, runId: h.slice(4) })
    }
    const seen = new Set<string>()
    for (const w of wanted) {
      const key = `${w.host.env?.name ?? 'local'}|${w.runId}`
      if (seen.has(key)) continue
      seen.add(key)
      const cached = w.host.runs[w.runId]
      if (cached && now - cached.at < TIMING.runShowMs) continue
      try {
        w.host.runs[w.runId] = { handle: await readRunCoordinator(run, w.host.env?.name ?? null, w.runId), at: now }
      } catch {
        w.host.runs[w.runId] = { handle: null, at: now }
      }
      if (seen.size > 30) break
    }
  }

  async function refresh(mode: 'local' | 'all', slowParts: boolean): Promise<void> {
    const { watchMs } = await loadSettings()
    // Только сборщик: свои данные, без опроса других компьютеров и переименований.
    if (collectorOnly) mode = 'local'
    const now = Date.now()
    if (mode === 'all' && now - envsAt >= TIMING.environmentsMs) {
      try {
        envs = await listEnvironments(run)
        envsAt = now
      } catch {
        // Список серверов недоступен: работаем с тем, что есть.
      }
      for (const e of envs) if (!hosts.has(e.id)) hosts.set(e.id, newHost(e, e.name))
      for (const id of [...hosts.keys()]) if (id !== 'local' && !envs.some((e) => e.id === id)) hosts.delete(id)
    }
    const targets = mode === 'local' ? [hosts.get('local')!] : [...hosts.values()]
    let settled = false
    const jobs = targets.map((h) =>
      refreshHost(h, now, slowParts).then(() => {
        // Хост ответил после того, как снимок уже собран: дособираем.
        if (settled && !disposed) rebuild(Date.now())
      })
    )
    await Promise.race([Promise.all(jobs), delay(TIMING.hostWaitMs)])
    settled = true
    // The owner's questions: while a view is open, as often as the sessions, so an answered one leaves soon.
    const botsEvery = now - lastWatch < TIMING.watchTtlMs ? Math.min(TIMING.slowMs, watchMs) : TIMING.slowMs
    if (mode === 'all' && (slowParts || now - botsAt >= botsEvery)) {
      try {
        const r = await readBotCards(run, askTimes)
        bots = r.bots
        botCards = r.cards
        botChats = r.chats
        botsAt = now
      } catch {
        // Ботов не видно: без карточек.
      }
    }
    await refreshHistory(now)
    if (mode === 'all' && (slowParts || now - mailAt >= TIMING.slowMs)) {
      try {
        mail = await readMail(run)
        mailAt = now
      } catch {
        // Почты не видно: без линий «переписка».
      }
    }
    if (mode === 'all' && (slowParts || now - limitsAt >= TIMING.slowMs)) await refreshAccounts(now)
    if (mode === 'all' && (slowParts || now - collectAt >= TIMING.slowMs)) await refreshCollected(now)
    if (mode === 'all' && (slowParts || now - cardsAt >= TIMING.slowMs)) {
      cardsAt = now
      await shows?.pullAll().catch((e) => orca.log(`cards not pulled from servers: ${shortError(e)}`))
    }
    if (mode === 'all' || slowParts) await refreshRuns(now)
    if (now - directionAt >= TIMING.slowMs || slowParts) {
      try {
        direction = await directionSource().read()
      } catch (e) {
        direction = { ...direction, error: t('plan.readError', { message: shortError(e) }) }
      }
      directionAt = now
    }
    rebuild(now)
    if (mode === 'all' && slowParts) await renamePass()
  }

  /** Аккаунты и лимиты этого компьютера: один вызов `account list`. */
  async function refreshAccounts(now: number): Promise<void> {
    try {
      accountsRaw = await run(['account', 'list'], 10_000)
      limits = parseLimits(accountsRaw)
      accountsError = null
      limitsAt = now
    } catch (e) {
      // Лимитов не видно: панель напишет «нет данных».
      accountsError = shortError(e)
    }
  }

  /** Antigravity не пишет токены в историю Orca: берём из его базы бесед (только числа). */
  async function refreshAntigravity(now: number): Promise<void> {
    if (agyOpen === undefined) agyOpen = agyOverride ? agyOverride.open : await nodeSqliteOpener()
    if (!agyOpen) {
      agyError = t('w.noSqlite')
      return
    }
    const r = readAntigravity(agyOverride?.dirs ?? agyDirs(), agyOpen, agyCache, now)
    agySessions = r.sessions
    agyError = r.error
  }

  // ---------- сборщики других компьютеров ----------

  let collectAt = 0
  let cardsAt = 0
  /** Холст зовёт сборщик своего плагина на каждом сервере на связи (`plugin dev request … --environment`). */
  async function refreshCollected(now: number): Promise<void> {
    collectAt = now
    const remotes = [...hosts.values()].filter((h) => h.env)
    for (const id of [...collected.keys()]) if (!remotes.some((h) => h.env!.name === id)) collected.delete(id)
    await Promise.all(
      remotes.map(async (h) => {
        const name = h.env!.name
        if (!h.ok) return
        try {
          const r = (await run([...COLLECT_REQUEST, '--data', '{}', '--timeout-ms', '20000', '--environment', name], 30_000)) as { result?: unknown }
          if (!isReport(r?.result)) throw Object.assign(new Error(t('w.badReport')), { code: 'bad_report' })
          collected.set(name, { report: r.result, status: 'ok', note: null, at: now })
        } catch (e) {
          const code = (e as { code?: string }).code
          const prev = collected.get(name)
          const none = code === 'plugin_not_found' || /not a loaded development plugin/i.test((e as Error).message)
          // Прошлый ответ держим 10 минут, но честно пишем, что он не свежий.
          const keep = prev?.report && now - prev.report.at < 600_000 ? prev.report : null
          collected.set(name, {
            report: keep,
            status: none ? 'none' : 'error',
            note: none ? t('w.noCollector') : t('w.collectorSilent', { message: shortError(e) }),
            at: now
          })
        }
      })
    )
  }

  function hostCollects(): HostCollect[] {
    const local = hosts.get('local')!
    const out: HostCollect[] = [{ host: 'local', label: local.label, report: localReport(Date.now()), status: 'ok', note: accountsError ? t('w.accountsUnread', { message: accountsError }) : null }]
    for (const h of hosts.values()) {
      if (!h.env) continue
      const c = collected.get(h.env.name)
      if (!h.ok && !c?.report) out.push({ host: h.env.name, label: h.label, report: null, status: 'offline', note: t('w.offline') })
      else if (!c) out.push({ host: h.env.name, label: h.label, report: null, status: 'none', note: t('w.notAsked') })
      else out.push({ host: h.env.name, label: h.label, report: c.report, status: c.report ? 'ok' : c.status, note: c.report && c.status !== 'ok' ? t('w.dataFrom', { time: new Date(c.report.at).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }), note: c.note }) : c.note })
    }
    return out
  }

  function localReport(now: number): CollectReport {
    return buildReport({
      now,
      platform: process.platform,
      accountsRaw,
      accountsError,
      sessions: historyOk ? sessions : null,
      day: tokenDay,
      agyCount: agySessions.length,
      agyError
    })
  }

  // Сборщик: этот компьютер отвечает холсту на другом. Почт и секретов в ответе нет.
  orca.panels.handle('swarm.collect', async () => {
    const now = Date.now()
    await loadSettings()
    if (now - limitsAt >= TIMING.slowMs) await refreshAccounts(now)
    if (now - historyAt >= 30_000) await refreshHistory(now)
    return localReport(now)
  })

  /** История сессий этого компьютера: токены. Чтение занимает около миллисекунды. */
  async function refreshHistory(now: number): Promise<void> {
    historyAt = now
    await refreshAntigravity(now).catch((e) => {
      agyError = shortError(e)
    })
    try {
      const r = await orca.host.call('agent.listSessions', { limit: 200 })
      sessions = [...r.sessions, ...agySessions]
      historyOk = true
      const next = updateDay(tokenDay, sessions, now)
      tokenDay = next.day
      if (next.changed) await orca.storage.set(TOKEN_DAY_KEY, tokenDay).catch(() => undefined)
    } catch (e) {
      historyOk = false
      orca.log(`session history unavailable: ${shortError(e)}`)
    }
  }

  // ---------- понятные имена ----------

  function plan(): RenameTarget[] {
    const out: RenameTarget[] = []
    for (const h of hosts.values()) {
      if (!h.ok) continue
      out.push(
        ...planRenames({
          host: h.env ? h.env.name : 'local',
          hostLabel: h.label,
          worktrees: h.worktrees,
          terminals: h.terminals,
          groups,
          skip: renameSkip
        })
      )
    }
    return out
  }

  async function renamePass(): Promise<void> {
    // Только сборщик: имена на этом компьютере даёт холст другого компьютера.
    if (collectorOnly) return
    pending = plan()
    if (autoRename && !renameHold) {
      let done = 0
      for (const tg of pending) {
        if (tg.wait || done >= RENAMES_PER_PASS) continue
        if (renameLog.some((e) => e.key === tg.key && !e.revertedAt && e.error)) continue
        await applyRename(tg, tg.after)
        done += 1
      }
      if (done > 0) pending = plan()
    }
    rebuild(Date.now())
  }

  async function applyRename(tg: RenameTarget, name: string): Promise<OpenResult> {
    const entry: RenameEntry = {
      id: `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      key: tg.key,
      kind: tg.kind,
      host: tg.host,
      hostLabel: tg.hostLabel,
      before: tg.before,
      after: name,
      at: Date.now(),
      revertedAt: null,
      error: null
    }
    try {
      await setName(tg.kind, tg.host, tg.ref, name)
    } catch (e) {
      entry.error = shortError(e)
    }
    renameLog = [entry, ...renameLog].slice(0, 200)
    await orca.storage.set(RENAME_LOG_KEY, renameLog).catch(() => undefined)
    return entry.error ? { ok: false, message: t('w.renameFailed', { message: entry.error }) } : { ok: true, message: `«${tg.before}» → «${name}»` }
  }

  /** Меняет только отображаемое имя. `name === null` у вкладки — вернуть автоматический заголовок. */
  async function setName(kind: RenameKind, host: string, ref: RenameTarget['ref'], name: string | null): Promise<void> {
    const env = host === 'local' ? [] : ['--environment', host]
    if (kind === 'workspace') {
      if (host === 'local') {
        const list = await orca.host.call('workspace.list', {})
        const ws = list.workspaces.find((w) => (w.hostId === 'local' || w.hostId === null) && samePath(w.path, ref.path))
        if (!ws) throw new Error(t('w.noWorkspace'))
        await orca.host.call('workspace.rename', { workspaceId: ws.id, name: name ?? '' })
        return
      }
      await run(['worktree', 'set', '--worktree', String(ref.selector), '--display-name', name ?? '', ...env], 15_000)
    } else if (kind === 'chat') {
      await run(['chat', 'rename', '--session', String(ref.session), '--name', name ?? '', ...env], 15_000)
    } else {
      await run(['terminal', 'rename', '--terminal', String(ref.terminal), ...(name === null ? [] : ['--title', name]), ...env], 15_000)
    }
  }

  /** Объект по ключу журнала — из очереди или из сырых данных (для своей вкладки). */
  function findTarget(key: string): RenameTarget | null {
    const fromPlan = plan().find((t) => t.key === key)
    if (fromPlan) return fromPlan
    const [host, kind, ...rest] = key.split('|')
    const id = rest.join('|')
    const h = [...hosts.values()].find((x) => (x.env ? x.env.name : 'local') === host)
    if (!h) return null
    const base = { key, host, hostLabel: h.label, after: '', wait: null }
    if (kind === 'chat') {
      for (const wt of h.worktrees) {
        const a = (wt.agents ?? []).find((x) => x.orcaSessionId === id && (x.paneKey ?? '').startsWith('structured-agent-session-'))
        if (a) return { ...base, kind: 'chat', before: a.conversationName ?? '', ref: { session: id } }
      }
    } else if (kind === 'terminal') {
      const term = h.terminals.find((x) => x.handle === id)
      if (term) return { ...base, kind: 'terminal', before: term.title, ref: { terminal: id } }
    } else if (kind === 'workspace') {
      const wt = h.worktrees.find((x) => x.address?.worktree === id)
      if (wt && !isMainWorktree(wt)) return { ...base, kind: 'workspace', before: wt.displayName ?? '', ref: { selector: id, path: wt.path ?? null } }
    }
    return null
  }

  orca.panels.handle('swarm.renameNow', async ({ key, name }) => {
    const tg = findTarget(key)
    if (!tg) return { ok: false, message: t('w.nothingToRename') }
    if (tg.wait && !name) return { ok: false, message: tg.wait }
    const r = await applyRename(tg, name?.trim() || tg.after)
    pending = plan()
    rebuild(Date.now())
    return r
  })

  orca.panels.handle('swarm.revertRename', async ({ id }) => {
    const e = renameLog.find((x) => x.id === id)
    if (!e) return { ok: false, message: t('w.noLogEntry') }
    if (e.revertedAt) return { ok: true, message: t('w.alreadyReverted') }
    const [, , ...rest] = e.key.split('|')
    const ref = e.kind === 'chat' ? { session: rest.join('|') } : e.kind === 'terminal' ? { terminal: rest.join('|') } : { selector: rest.join('|'), path: findPath(e.host, rest.join('|')) }
    try {
      // Вкладке возвращаем автоматический заголовок: прежний был им.
      await setName(e.kind, e.host, ref, e.kind === 'terminal' ? null : e.before)
    } catch (err) {
      return { ok: false, message: t('w.revertFailed', { message: shortError(err) }) }
    }
    e.revertedAt = Date.now()
    // Вернул владелец — больше этот объект сам не трогаем.
    renameSkip.add(e.key)
    await orca.storage.set(RENAME_LOG_KEY, renameLog).catch(() => undefined)
    await orca.storage.set(RENAME_SKIP_KEY, [...renameSkip]).catch(() => undefined)
    rebuild(Date.now())
    return { ok: true, message: t('w.reverted', { name: e.before }) }
  })

  function findPath(host: string, selector: string): string | null {
    const h = [...hosts.values()].find((x) => (x.env ? x.env.name : 'local') === host)
    return h?.worktrees.find((w) => w.address?.worktree === selector)?.path ?? null
  }

  orca.panels.handle('swarm.setAutoRename', async ({ on }) => {
    await orca.settings.set('autoRename', on)
    autoRename = on
    if (on) void renamePass()
    rebuild(Date.now())
    return snapshot as Snapshot
  })

  orca.panels.handle('swarm.pin', async ({ a, b, on }) => {
    const same = (p: PinnedLink) => (p.a === a && p.b === b) || (p.a === b && p.b === a)
    pins = on ? [...pins.filter((p) => !same(p)), { a, b, at: Date.now() }] : pins.filter((p) => !same(p))
    await orca.storage.set(PINS_KEY, pins)
    rebuild(Date.now())
    return snapshot as Snapshot
  })

  function rebuild(now: number): void {
    const raw: RawHost[] = [...hosts.values()].map((h) => ({
      id: h.env ? h.env.name : 'local',
      label: h.label,
      ok: h.ok,
      error: h.error,
      at: h.at,
      worktrees: h.worktrees,
      dispatches: h.dispatches,
      runCoordinators: Object.fromEntries(Object.entries(h.runs).map(([k, v]) => [k, v.handle]))
    }))
    void bots
    version += 1
    const pendingView: RenamePending[] = pending.map(({ ref, ...p }) => p)
    snapshot = fitSnapshot(
      addonB.apply(buildSnapshot({
        now,
        hosts: raw,
        botCards,
        botChats,
        groups,
        direction,
        version,
        history: historyOk && tokenDay ? { sessions, day: tokenDay } : null,
        mail,
        pins,
        renames: { auto: autoRename, log: renameLog.slice(0, 50), pending: pendingView },
        limits,
        collected: Object.fromEntries([...collected].map(([k, v]) => [k, v.report])),
        accounts: accountsView(hostCollects()),
        service: stage3?.service(),
        summary: stage3?.summary()
      }))
    )
    snapshot = { ...snapshot, asks: markSent(snapshot.asks), options: options() }
    orca.panels.post('swarm.changed', { version, at: now })
    void updateStatusBar(snapshot)
  }

  async function updateStatusBar(s: Snapshot): Promise<void> {
    // Счётчики живут на холсте; здесь — только вход и знак «кто-то ждёт» цветом.
    const { working } = s.counts
    // «Ждут тебя» — и сессии, и карточки, где нужен ответ или глаза владельца.
    const cardsWaiting = shows?.waiting() ?? 0
    const asks = (s.asks ?? []).filter((a) => !a.sent).length
    const waiting = s.counts.waiting + cardsWaiting
    // A button, not a counter: always the icon and the name; someone waiting turns it orange with a bell,
    // the numbers are in the tooltip.
    try {
      await orca.host.call('statusBar.update', {
        id: 'swarm',
        text: t('w.bar'),
        icon: waiting > 0 ? 'bell' : 'activity',
        tone: waiting > 0 ? 'warning' : 'neutral',
        tooltip: `${t('w.barTip', { working })}${waiting ? t('w.barTipWaiting', { waiting }) : ''}${cardsWaiting ? t('w.barTipCards', { n: cardsWaiting }) : ''})${asks ? `. ${t('w.barTipAsks', { n: asks })}` : ''}`
      })
    } catch {
      // Строки состояния может не быть (тесты, браузерный клиент).
    }
  }

  /** Один прогон за раз; запросы во время прогона склеиваются. */
  function kick(mode: 'local' | 'all', slow = false): Promise<void> {
    if (refreshing) {
      if (mode === 'local') pendingLocal = true
      return refreshing
    }
    refreshing = refresh(mode, slow)
      .catch((e) => orca.log(`refresh failed: ${shortError(e)}`))
      .finally(() => {
        refreshing = null
        if (pendingLocal && !disposed) {
          pendingLocal = false
          void kick('local')
        }
      })
    return refreshing
  }

  let lastSlow = 0
  function schedule(delay: number): void {
    if (disposed) return
    if (loopTimer) clearTimeout(loopTimer)
    loopTimer = setTimeout(tick, delay)
    ;(loopTimer as { unref?: () => void }).unref?.()
  }
  async function tick(): Promise<void> {
    const { watchMs } = await loadSettings()
    const watching = Date.now() - lastWatch < TIMING.watchTtlMs
    const slow = Date.now() - lastSlow >= TIMING.slowMs
    if (slow) lastSlow = Date.now()
    // Только сборщик: свои данные, без опроса других компьютеров, переименований и сводки.
    await kick(collectorOnly ? 'local' : 'all', slow)
    schedule(watching ? watchMs : TIMING.idleMs)
  }

  async function ensureSnapshot(fresh: boolean): Promise<Snapshot> {
    if (!snapshot || fresh) {
      lastSlow = Date.now()
      await kick('all', true)
    }
    return snapshot as Snapshot
  }

  orca.panels.handle('swarm.snapshot', async (input) => {
    const wasWatching = Date.now() - lastWatch < TIMING.watchTtlMs
    if (input?.watching !== false) lastWatch = Date.now()
    if (demo) return demoView()
    const s = await ensureSnapshot(Boolean(input?.fresh))
    // Вид только что открылся: переходим на частый опрос.
    if (!wasWatching && input?.watching !== false) {
      const { watchMs } = await loadSettings()
      schedule(watchMs)
    }
    return s
  })

  orca.panels.handle('swarm.setGroups', async (input) => {
    const next = normalizeGroups(input.groups)
    await orca.storage.set(GROUPS_KEY, next)
    groups = next
    rebuild(Date.now())
    return snapshot as Snapshot
  })

  /** Switches for the views. */
  function options(): SnapshotOptions {
    return { lang: getLang(), demo, summaryOn }
  }

  function demoView(): Snapshot {
    return { ...demoSnapshot(Date.now()), options: options() }
  }

  orca.panels.handle('swarm.locale', async () => {
    await loadSettings()
    return options()
  })

  orca.panels.handle('swarm.demo', async ({ on }) => {
    demo = Boolean(on)
    await orca.storage.set(DEMO_KEY, demo).catch(() => undefined)
    orca.panels.post('swarm.changed', { version: ++version, at: Date.now() })
    orca.panels.post('swarm.cardsChanged', { at: Date.now() })
    return options()
  })

  orca.panels.handle('swarm.open', async ({ nodeId }) => (demo ? { ok: false, message: t('w.demoOpen') } : openNode(nodeId)))
  orca.panels.handle('swarm.openCanvas', async () => openCanvas('panel'))
  orca.panels.handle('swarm.openBotChat', async ({ bot, chatId }) => (demo ? { ok: false, message: t('w.demoOpen') } : openBotChat(bot, chatId)))
  orca.panels.handle('swarm.openAsk', async ({ askId }) => {
    if (demo) return { ok: false, message: t('w.demoOpen') }
    const ask = snapshot?.asks.find((a) => a.id === askId)
    if (!ask) return { ok: false, message: t('w.askGone') }
    const r = await openBotChat(ask.bot, ask.chatId)
    return r.ok ? { ok: true, message: t('w.askOpened', { bot: ask.bot, n: ask.number }) } : r
  })
  /** Answered questions keep their “sent” mark until Orca closes them; marks of closed questions are dropped. */
  function markSent(asks: OwnerAsk[]): OwnerAsk[] {
    const open = new Set(asks.map((a) => `${a.id}@${a.eventId ?? ''}`))
    for (const k of [...sentAsks.keys()]) if (!open.has(k)) sentAsks.delete(k)
    return asks.map((a) => ({ ...a, sent: sentAsks.get(`${a.id}@${a.eventId ?? ''}`) ?? null }))
  }

  orca.panels.handle('swarm.answerAsk', async ({ askId, eventId, answer }) => {
    if (demo) return { ok: false, message: t('w.demoAnswer'), sent: null }
    const text = String(answer ?? '').trim().slice(0, 4000)
    if (!text) return { ok: false, message: t('w.answerEmpty'), sent: null }
    const ask = snapshot?.asks.find((a) => a.id === askId)
    // The question changed under the owner (answered in Orca, or a new set of questions): do not send an old answer.
    if (!ask || (eventId ?? null) !== (ask.eventId ?? null)) return { ok: false, message: t('w.askGone'), sent: null }
    const r = await sendAnswer(ask, text)
    if (r.sent) {
      sentAsks.set(`${ask.id}@${ask.eventId ?? ''}`, r.sent)
      rebuild(Date.now())
      // Read the bots again soon: the answered question leaves the list once the bot records it.
      botsAt = 0
      setTimeout(() => void kick('all'), 15_000)
    }
    return r
  })

  /**
   * The owner's answer goes into the bot's chat that owns the item, as the owner's own message (`orca agent send`, the
   * same as typing it there): the bot sees the owner answer its open question, records it on the item and goes on.
   * If that chat does not take messages (closed, or an older Orca), an Orca letter to that chat of the bot says plainly
   * that it is the owner's answer sent from Swarm Graph. The plugin never writes on the item itself.
   */
  async function sendAnswer(ask: OwnerAsk, answer: string): Promise<OpenResult & { sent: AskSent | null }> {
    const lines = askMessage(ask, answer)
    const at = Date.now()
    let chatError = t('w.noChat')
    if (ask.chatId) {
      try {
        await withAgentSend(() => run(['agent', 'send', '--id', ask.chatId as string, '--text', lines.chat], 20_000))
        orca.log(`answer to ${ask.bot} #${ask.number} (${ask.index}/${ask.of}): sent into chat ${ask.chatId}`)
        return { ok: true, message: t('w.answerSent', { bot: ask.bot }), sent: { at, answer, via: 'chat' } }
      } catch (e) {
        chatError = shortError(e)
        orca.log(`answer to ${ask.bot} #${ask.number}: chat refused (${chatError}), sending a letter`)
      }
    }
    try {
      const chat = ask.chatId ? ['--chat', ask.chatId] : []
      await withMailSend(() =>
        run(['orchestration', 'send', '--from', MAIL_FROM, '--to', `bot:${ask.bot}`, ...chat, '--type', 'handoff', '--subject', lines.subject, '--body', lines.mail], 20_000)
      )
      orca.log(`answer to ${ask.bot} #${ask.number} (${ask.index}/${ask.of}): sent as a letter`)
      return { ok: true, message: t('w.answerSent', { bot: ask.bot }), sent: { at, answer, via: 'mail' } }
    } catch (e) {
      return { ok: false, message: t('w.answerFailed', { message: `${chatError}; ${shortError(e)}` }), sent: null }
    }
  }

  orca.panels.handle('swarm.showView', async ({ view }) => {
    pendingView = { view, at: Date.now() }
    orca.panels.post('swarm.view', { view })
    return openCanvas('panel')
  })
  orca.panels.handle('swarm.pendingView', async () => {
    const p = pendingView
    pendingView = null
    return { view: p && Date.now() - p.at < 60_000 ? p.view : null }
  })

  /**
   * A bot's chat on screen: the bot's home first (Orca shows its chats there), then the chat's tab
   * (`orca bot chats open --focus` gives a running chat its tab back and makes it active). Only shows; writes nothing.
   */
  async function openBotChat(bot: string, chatId: string | null): Promise<OpenResult> {
    const node = snapshot?.nodes.find((n) => n.kind === 'bot' && n.title === bot && n.host === 'local')
    const home = node?.open.workspaceId ?? null
    try {
      if (home) await orca.host.call('workspace.open', { workspaceId: home })
    } catch (e) {
      orca.log(`open bot chat: home of ${bot} did not open: ${shortError(e)}`)
    }
    if (!chatId) return home ? { ok: true, message: t('w.botOpened', { bot }) } : { ok: false, message: t('w.botNoHome', { bot }) }
    try {
      await run(['bot', 'chats', 'open', chatId, '--bot', bot, '--focus'], 15_000)
      return { ok: true, message: t('w.botChatOpened', { bot }) }
    } catch (e) {
      // A chat that already has its tab, or a closed one: the home is on screen anyway.
      orca.log(`open bot chat: ${bot} ${chatId}: ${shortError(e)}`)
      return home ? { ok: true, message: t('w.botOpened', { bot }) } : { ok: false, message: t('w.openFailed', { message: shortError(e) }) }
    }
  }
  // The status bar item, the palette and Mod+Shift+G all run this command.
  orca.commands.register('swarm-graph.open', async () => (await openCanvas('command')).message)
  orca.commands.register('swarm-graph.refresh', async () => {
    await kick('all', true)
    const c = snapshot?.counts
    return c ? t('w.refreshed', { working: c.working, waiting: c.waiting }) : t('w.refreshedShort')
  })

  async function openNode(nodeId: string): Promise<OpenResult> {
    let node = snapshot?.nodes.find((n) => n.id === nodeId)
    if (!node) {
      // Воркер мог только что перезапуститься: соберём снимок и поищем снова.
      await ensureSnapshot(true)
      node = snapshot?.nodes.find((n) => n.id === nodeId)
    }
    if (!node) return { ok: false, message: t('s3.noSession') }
    const to = node.open
    try {
      if (to.host === 'local') {
        if (to.terminal) {
          try {
            const r = await orca.host.call('terminal.focus', { terminalId: to.terminal })
            if (r.focused) return { ok: true, message: t('w.opened', { title: node.title }) }
          } catch {
            // Терминал не найден: откроем пространство.
          }
        }
        if (to.workspaceId) {
          await orca.host.call('workspace.open', { workspaceId: to.workspaceId })
          return { ok: true, message: t('w.openedWorkspace', { name: node.workspace }) }
        }
        return { ok: false, message: t('w.noOpenWorkspace') }
      }
      // Сервер. Вкладку-терминал Orca показывает в окне сервера, а если там не подтвердили — и в окне этого компьютера.
      const manual = t('w.openManual', { project: node.project ?? t('w.project'), workspace: node.workspace, host: node.hostLabel })
      if (to.terminal) {
        await run(['terminal', 'switch', '--terminal', to.terminal, '--environment', to.host], 15_000)
        return { ok: true, message: t('w.remoteTab', { host: node.hostLabel, title: node.title, manual }) }
      }
      // Чат на сервере: CLI умеет открыть пространство только в окне самого сервера, не здесь.
      if (to.worktreeSelector) {
        await run(['worktree', 'activate', '--worktree', to.worktreeSelector, '--environment', to.host], 15_000)
        return { ok: false, message: t('w.remoteWorkspace', { workspace: node.workspace, host: node.hostLabel, manual }) }
      }
      return { ok: false, message: t('w.noAddress') }
    } catch (e) {
      return { ok: false, message: t('w.openFailed', { message: shortError(e) }) }
    }
  }

  type OpenVia = 'panel' | 'command' | 'start' | 'read'
  type LocalWorkspace = { id: string; path: string; name: string; branch: string | null; kind: 'worktree' | 'folder' }

  async function localWorkspaces(): Promise<LocalWorkspace[]> {
    const list = await orca.host.call('workspace.list', {})
    return list.workspaces.filter((w) => (w.hostId === 'local' || w.hostId === null) && w.path).map((w) => ({ id: w.id, path: w.path, name: w.name, branch: w.branch, kind: w.kind }))
  }

  /** The workspace a file lies in (the deepest one). */
  function workspaceOf(file: string, list: LocalWorkspace[]): LocalWorkspace | null {
    const f = file.replace(/\\/g, '/')
    return (
      list
        .filter((w) => {
          const root = w.path.replace(/\\/g, '/').replace(/\/+$/, '')
          return f.startsWith(`${root}/`)
        })
        .sort((x, y) => y.path.length - x.path.length)[0] ?? null
    )
  }

  /** The focused workspace if Orca names it, otherwise the first local one. */
  async function defaultWorkspace(list: LocalWorkspace[]): Promise<LocalWorkspace | null> {
    try {
      const ctx = await orca.host.call('workspace.readContext', {})
      const hit = ctx && (list.find((w) => w.id === ctx.workspaceId) ?? list.find((w) => w.name === ctx.displayName && w.branch === ctx.branch))
      if (hit) return hit
    } catch {
      // No focused workspace.
    }
    return list[0] ?? null
  }

  /**
   * Where the canvas file lives. `editor.open` only opens files inside a workspace, so the plugin folder works only
   * for a dev copy inside one. Order: the `canvasFile` setting → the last place → next to the plugin →
   * `<focused workspace>/.swarm-graph/Swarm Graph.swarm` (the folder ignores itself in git).
   */
  async function canvasTarget(): Promise<{ file: string; ws: LocalWorkspace } | { error: string }> {
    const list = await localWorkspaces()
    let setting = ''
    try {
      const v = await orca.settings.get('canvasFile')
      if (typeof v === 'string') setting = v.trim()
    } catch {
      // Default.
    }
    if (setting) {
      const ws = workspaceOf(setting, list)
      return ws ? { file: setting, ws } : { error: t('w.canvasOutside', { file: setting }) }
    }
    const last = (await orca.storage.get(CANVAS_KEY).catch(() => null)) as string | null
    if (typeof last === 'string' && existsSync(last)) {
      const ws = workspaceOf(last, list)
      if (ws) return { file: last, ws }
    }
    const beside = join(pluginRoot(), CANVAS_NAME)
    const besideWs = workspaceOf(beside, list)
    if (besideWs) return { file: beside, ws: besideWs }
    const ws = await defaultWorkspace(list)
    if (!ws) return { error: t('w.noLocalWorkspace') }
    const dir = join(ws.path, CANVAS_DIR)
    try {
      mkdirSync(dir, { recursive: true })
      const ignore = join(dir, '.gitignore')
      if (!existsSync(ignore)) writeFileSync(ignore, '# Swarm Graph canvas: local only.\n*\n')
    } catch (e) {
      return { error: t('w.canvasCreateFailed', { file: dir, message: shortError(e) }) }
    }
    return { file: join(dir, CANVAS_FILE), ws }
  }

  /** Which local workspace Orca shows now; undefined when it cannot say (no window, older host). */
  async function shownWorkspace(): Promise<string | null | undefined> {
    try {
      const ctx = await orca.host.call('workspace.readContext', {})
      return ctx?.workspaceId ?? null
    } catch {
      return undefined
    }
  }

  /** For the log: what Orca showed before — a folder (a bot's chat lives in one) or a git workspace, and its name. */
  async function describeWorkspace(id: string | null | undefined): Promise<string> {
    if (id === undefined) return 'unknown'
    if (id === null) return 'no workspace'
    const w = (await localWorkspaces().catch(() => [] as LocalWorkspace[])).find((x) => x.id === id)
    return w ? `${w.kind === 'folder' ? 'folder' : 'git'} workspace “${w.name}”` : 'a workspace on another host'
  }

  /**
   * Open the canvas and make sure it is on screen. `editor.open` alone opens the tab inside the canvas's workspace but
   * leaves the view where it was (a bot chat, another workspace, Settings), which looked like "nothing happened". So
   * the workspace holding the file is shown first, then the tab is opened (an open tab is just brought forward), then
   * Orca is asked what it shows. Every attempt is one log line; a failure is also a desktop notification.
   */
  async function openCanvas(via: OpenVia = 'panel'): Promise<OpenResult> {
    const fail = (message: string): OpenResult => {
      orca.log(`open canvas (${via}): failed: ${message}`)
      // The only notification the plugin sends: without it a failed click or start would show nothing.
      void orca.host
        .call('notifications.show', { title: 'Swarm Graph', body: message })
        .then((r) => orca.log(`open canvas (${via}): notification ${r?.delivered ? 'shown' : 'not delivered'}`))
        .catch((e) => orca.log(`open canvas (${via}): notification refused: ${shortError(e)}`))
      return { ok: false, message }
    }
    let target: Awaited<ReturnType<typeof canvasTarget>>
    try {
      target = await canvasTarget()
    } catch (e) {
      return fail(t('w.openFailed', { message: shortError(e) }))
    }
    if ('error' in target) return fail(target.error)
    const { file, ws } = target
    try {
      if (!existsSync(file)) writeFileSync(file, '{"swarmGraph":1}\n', { flag: 'wx' })
    } catch (e) {
      return fail(t('w.canvasCreateFailed', { file, message: shortError(e) }))
    }
    const before = await shownWorkspace()
    let switched = ''
    try {
      // Always, even when it is the focused one: this also leaves a bot chat, another workspace or Settings.
      await orca.host.call('workspace.open', { workspaceId: ws.id })
      if (before !== ws.id) switched = ` (was showing ${await describeWorkspace(before)})`
    } catch (e) {
      return fail(t('w.openWsFailed', { workspace: ws.name, message: shortError(e) }))
    }
    try {
      // editor.open takes a path relative to the workspace.
      await orca.host.call('editor.open', { workspaceId: ws.id, path: relative(ws.path, file).replace(/\\/g, '/') })
    } catch (e) {
      return fail(t('w.openFailed', { message: shortError(e) }))
    }
    await orca.storage.set(CANVAS_KEY, file).catch(() => undefined)
    // The window may take a moment to switch.
    let after = await shownWorkspace()
    for (let i = 0; i < 5 && after !== undefined && after !== ws.id; i++) {
      await new Promise((r) => setTimeout(r, 200))
      after = await shownWorkspace()
    }
    if (after !== undefined && after !== ws.id) return fail(t('w.notShown', { workspace: ws.name }))
    orca.log(`open canvas (${via}): opened in workspace “${ws.name}”${switched}`)
    return { ok: true, message: t('w.canvasOpened') }
  }

  /** Setting “Open the canvas when Orca starts”: once per Orca process, a few seconds after start. */
  async function openOnStartup(): Promise<void> {
    await loadSettings()
    if (!openOnStart || collectorOnly || disposed) return
    const marker = `${process.ppid}`
    const seen = await orca.storage.get(OPENED_KEY).catch(() => null)
    if (seen === marker) return
    await orca.storage.set(OPENED_KEY, marker).catch(() => undefined)
    await openCanvas('start')
  }

  /** Owner's untracked `swarm.local.json`: its `settings` are written into Orca settings once per file version. */
  async function seedLocalSettings(): Promise<void> {
    let text: string
    try {
      text = readFileSync(join(pluginRoot(), LOCAL_FILE), 'utf8')
    } catch {
      return
    }
    const hash = createHash('sha256').update(text).digest('hex')
    if ((await orca.storage.get(SEED_KEY).catch(() => null)) === hash) return
    let parsed: { settings?: Record<string, unknown> }
    try {
      parsed = JSON.parse(text)
    } catch (e) {
      orca.log(`${LOCAL_FILE}: not JSON (${shortError(e)})`)
      return
    }
    for (const [k, v] of Object.entries(parsed.settings ?? {})) {
      try {
        await orca.settings.set(k, v as never)
      } catch (e) {
        orca.log(`${LOCAL_FILE}: setting ${k} not written (${shortError(e)})`)
      }
    }
    await orca.storage.set(SEED_KEY, hash).catch(() => undefined)
  }

  orca.events.on('agent.status.changed', () => onEvent())
  orca.events.on('workspace.created', () => onEvent())
  orca.events.on('workspace.removed', () => onEvent())

  function onEvent(): void {
    if (disposed) return
    if (eventTimer) clearTimeout(eventTimer)
    eventTimer = setTimeout(() => {
      eventTimer = null
      void kick('local')
    }, TIMING.eventDebounceMs)
    ;(eventTimer as { unref?: () => void }).unref?.()
  }

  stage3 = installStage3({
    orca,
    run,
    snapshot: () => snapshot,
    ensureSnapshot,
    rebuild: () => rebuild(Date.now()),
    openCanvas: () => openCanvas('read'),
    watching: () => Date.now() - lastWatch < TIMING.watchTtlMs,
    pluginRoot,
    localLabel: () => hosts.get('local')!.label,
    remotes: () => [...hosts.values()].filter((h) => h.env).map((h) => ({ host: (h.env as Environment).name, hostLabel: h.label }))
  })
  void stage3.load()

  /**
   * Агент этого компьютера по ручке, которую он дал (`ORCA_TERMINAL_HANDLE`), или по id сессии Orca:
   * имя, оболочка, пространство. У чата ручка `structworker_…` есть только в записи поручения — ищем и там.
   */
  async function agentByRef(ref: string, fresh: boolean): Promise<AgentInfo | null> {
    if (fresh) await kick('local')
    const local = hosts.get('local')!
    const bare = ref.replace(/^orca_session_id:/, '')
    let session: string | null = null
    for (const d of local.dispatches) {
      const inc = d.resource?.endpointIncarnation ?? ''
      if (d.agentTerminalHandle === ref && inc.startsWith('structured:')) session = inc.slice(11)
    }
    for (const wt of local.worktrees) {
      for (const a of wt.agents ?? []) {
        if (a.address !== ref && a.orcaSessionId !== bare && a.orcaSessionId !== session) continue
        const node = snapshot?.nodes.find((n) => n.host === 'local' && n.session === a.orcaSessionId)
        return { name: node?.title ?? a.displayName ?? a.taskTitle ?? t('agent'), shell: a.agentType ?? null, workspace: wt.displayName ?? null, address: a.address ?? null, session: a.orcaSessionId ?? null }
      }
    }
    return null
  }
  shows = installShows({
    orca,
    run,
    agentByRef,
    localLabel: () => hosts.get('local')!.label,
    remotes: () => [...hosts.values()].filter((h) => h.env && h.ok).map((h) => ({ host: (h.env as Environment).name, hostLabel: h.label })),
    collectorOnly: () => collectorOnly,
    changed: () => {
      if (snapshot) void updateStatusBar(snapshot)
    },
    demo: () => (demo ? demoCards(pluginRoot()) : null)
  })
  // Owner marks on card images (src/marksworker.ts).
  installMarks({ orca, run, shows, collectorOnly: () => collectorOnly })

  // Morning digest card (src/digest.ts): built from the plugin's own data; the model recap is a setting.
  const digest = installDigest({
    orca,
    ensureSnapshot,
    shows: { storeDir: () => shows!.storeDir(), load: () => shows!.load() },
    collectorOnly: () => collectorOnly,
    localLabel: () => hosts.get('local')!.label,
    sessions: () => [
      ...(historyOk ? sessions : []).map((s) => ({ host: 'local', id: s.sessionId, agent: s.agent, total: s.totalTokens, createdAt: s.createdAt })),
      ...[...collected].flatMap(([h, c]) => (c.report?.sessions ?? []).map((s) => ({ host: h, id: s.sessionId, agent: s.agent, total: s.totalTokens, createdAt: s.createdAt })))
    ],
    course: { state: () => stage3?.summary(), pass: () => stage3!.pass(true) }
  })
  disposeHandlers.push(digest.dispose)

  // Limit forecast and the cost of a result (src/limitcost.ts).
  const limitCost = installLimitCost({
    orca,
    snapshot: () => snapshot,
    ensureSnapshot: () => ensureSnapshot(false),
    hosts: () => [...hosts.values()].map((h) => ({ host: h.env ? h.env.name : 'local', label: h.label, worktrees: h.worktrees })),
    history: () => ({ local: historyOk ? sessions : null, ...Object.fromEntries([...collected].map(([k, v]) => [k, v.report?.sessions ?? null])) }),
    collectorOnly: () => collectorOnly
  })
  disposeHandlers.push(() => limitCost.dispose())

  // Дополнение Б: застрявшие (только чтение истории) и «Задание»/«Отчёт» воркера.
  const addonB = installAddonB({
    orca,
    run,
    snapshot: () => snapshot,
    ensureSnapshot,
    rebuild: () => rebuild(Date.now()),
    watching: () => Date.now() - lastWatch < TIMING.watchTtlMs,
    dispatches: (host) => [...hosts.values()].find((h) => (h.env ? h.env.name : 'local') === host)?.dispatches ?? []
  })
  disposeHandlers.push(() => addonB.dispose())

  // Cleanup of finished workspaces (src/cleanup.ts).
  installCleanup({
    orca,
    run,
    localLabel: () => hosts.get('local')!.label,
    remotes: () => [...hosts.values()].filter((h) => h.env).map((h) => ({ host: (h.env as Environment).name, hostLabel: h.label, ok: h.ok }))
  })

  // Первый фоновый прогон чуть позже старта, чтобы не мешать запуску Orca.
  schedule(5_000)

  // Local settings first, then the first background pass a little after start, so Orca's own start is not slowed.
  void seedLocalSettings()
    .catch((e) => orca.log(`${LOCAL_FILE}: ${shortError(e)}`))
    .finally(() => {
      schedule(5_000)
      const t0 = setTimeout(() => void openOnStartup().catch((e) => orca.log(`open on start: ${shortError(e)}`)), 2_500)
      ;(t0 as { unref?: () => void }).unref?.()
    })

  disposeHandlers.push(() => {
    disposed = true
    stage3?.dispose()
    shows?.dispose()
    if (loopTimer) clearTimeout(loopTimer)
    if (eventTimer) clearTimeout(eventTimer)
  })
}

const disposeHandlers: (() => void)[] = []
export function deactivate(): void {
  while (disposeHandlers.length) disposeHandlers.pop()?.()
}

function samePath(a: string | null | undefined, b: string | null | undefined): boolean {
  const n = (p: string | null | undefined) => (p ?? '').replace(/\\/g, '/').replace(/\/+$/, '')
  return Boolean(a && b) && n(a) === n(b)
}

function delay(ms: number): Promise<void> {
  return new Promise((r) => {
    const t = setTimeout(r, ms)
    ;(t as { unref?: () => void }).unref?.()
  })
}

function shortError(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e)
  return m.replace(/\s+/g, ' ').slice(0, 200)
}
