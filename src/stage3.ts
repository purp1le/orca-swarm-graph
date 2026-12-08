// Этап 3 в воркере: просмотр переписки, сводка направления моделью, смена подписки.
// Агентам роя ничего не отправляется. Служебная сессия сводки запускается без инструментов и закрывается сразу после ответа.
import type { OrcaWorkerApi } from 'orca/worker'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { OpenResult, ShellId, Snapshot, SummaryState, SwarmNode, SwitchPlan, SwitchResult, SwitchRow } from './protocol'
import { parseEntries, pickHit, READ_MAX, readState } from './session'
import { buildPrompt, deltaOf, isTruncated, nextPassAt, parseSummary, promptMark, type ReadMark, type SessionDelta } from './summary'
import { t } from './i18n'
import { planSwitch, switchOptions, willStop } from './switch'
import { withAccountSelect, type CliRunner } from './sources'

export const SUMMARY_KEY = 'summary'
export const MARKS_KEY = 'readMarks'
export const DEFAULT_MODEL = 'claude-sonnet-5-5'
/** Сколько ждать ответ служебной сессии. */
export const SUMMARY_WAIT_MS = 6 * 60_000
/** Сколько последних записей читать у сессии при обходе. */
export const SUMMARY_READ = 40
const SWITCH_TTL_MS = 10 * 60_000

let sleepOverride: ((ms: number) => Promise<void>) | null = null
/** Для тестов: не ждать секунды между опросами. */
export function setStage3SleepForTests(fn: ((ms: number) => Promise<void>) | null): void {
  sleepOverride = fn
}

export type Stage3Ctx = {
  orca: OrcaWorkerApi
  run: CliRunner
  snapshot: () => Snapshot | null
  ensureSnapshot: (fresh: boolean) => Promise<Snapshot>
  rebuild: () => void
  openCanvas: () => Promise<OpenResult>
  watching: () => boolean
  pluginRoot: () => string
  localLabel: () => string
  remotes: () => { host: string; hostLabel: string }[]
  /** Для тестов: пауза между опросами служебной сессии. */
  sleep?: (ms: number) => Promise<void>
}

type Stored = Omit<SummaryState, 'running' | 'nextAt' | 'enabled' | 'model' | 'periodMin'>

const EMPTY: Stored = { text: null, at: null, passAt: null, read: 0, changed: 0, tokens: null, error: null }

export function installStage3(ctx: Stage3Ctx) {
  const { orca, run } = ctx
  const sleep = (ms: number) => (sleepOverride ?? ctx.sleep ?? ((t: number) => new Promise<void>((r) => setTimeout(r, t))))(ms)
  let stored: Stored = { ...EMPTY }
  let marks: Record<string, ReadMark> = {}
  let loaded = false
  let running = false
  // Компьютер-сборщик (метка в папке плагина) сводку не делает с первой секунды.
  let enabled = !existsSync(join(ctx.pluginRoot(), 'collector-only'))
  let model = DEFAULT_MODEL
  let periodMin = 15
  const serviceSessions = new Set<string>()
  const serviceTerminals = new Set<string>()
  /** Ожидаемый запуск служебной сессии: хук добавит запрет инструментов только ему. */
  let pendingLaunch: { model: string; until: number; hooked: boolean } | null = null
  let pendingRead: { nodeId: string; at: number } | null = null
  /** Время запуска служебной сессии, чьи токены история ещё не записала. */
  let tokensPending: number | null = null
  const plans = new Map<string, { plan: SwitchPlan; at: number }>()

  async function load(): Promise<void> {
    try {
      const s = (await orca.settings.get()) as Record<string, unknown>
      // Компьютер только собирает данные для холста на другом компьютере: сводку здесь не делаем.
      enabled = s.summaryOn === true && s.collectorOnly !== true && !existsSync(join(ctx.pluginRoot(), 'collector-only'))
      if (typeof s.summaryModel === 'string' && s.summaryModel.trim()) model = s.summaryModel.trim()
      if (typeof s.summaryMinutes === 'number' && s.summaryMinutes >= 5) periodMin = Math.min(720, Math.round(s.summaryMinutes))
    } catch {
      // по умолчанию
    }
    if (loaded) return
    loaded = true
    try {
      stored = { ...EMPTY, ...(((await orca.storage.get(SUMMARY_KEY)) as Stored | null) ?? {}) }
      marks = ((await orca.storage.get(MARKS_KEY)) as Record<string, ReadMark> | null) ?? {}
    } catch {
      // хранилище недоступно
    }
  }

  function state(): SummaryState {
    return { ...stored, enabled, model, periodMin, running, nextAt: enabled ? nextPassAt(stored.passAt, periodMin, ctx.watching()) : null }
  }

  function node(id: string): SwarmNode | null {
    return ctx.snapshot()?.nodes.find((n) => n.id === id) ?? null
  }

  async function nodeFresh(id: string): Promise<SwarmNode | null> {
    return node(id) ?? ((await ctx.ensureSnapshot(true)).nodes.find((n) => n.id === id) ?? null)
  }

  const envArgs = (host: string) => (host === 'local' ? [] : ['--environment', host])

  // ---------- просмотр сессии ----------

  orca.panels.handle('swarm.read', async ({ nodeId, limit }) => {
    const n = await nodeFresh(nodeId)
    const lim = Math.max(10, Math.min(READ_MAX, Math.round(limit ?? 30)))
    const base = { nodeId, title: n?.title ?? t('session'), hostLabel: n?.hostLabel ?? '', shell: n?.shell ?? '', shellLabel: n?.shellLabel ?? '', local: n?.host === 'local', state: null, entries: [], limit: lim, more: false }
    if (!n) return { ...base, error: t('s3.noSession') }
    if (!n.session) return { ...base, error: n.kind === 'bot' ? t('s3.botCards') : t('s3.noId') }
    try {
      const raw = await run(['agent', 'read', '--id', n.session, '--limit', String(lim), ...envArgs(n.host)], n.host === 'local' ? 15_000 : 25_000)
      const limited = Boolean((raw as { limited?: unknown }).limited)
      const count = ((raw as { entries?: unknown[] }).entries ?? []).length
      return { ...base, state: readState(raw), entries: parseEntries(raw), more: lim < READ_MAX && (limited || count >= lim), error: null }
    } catch (e) {
      return { ...base, error: t('s3.readFailed', { message: short(e) }) }
    }
  })

  orca.panels.handle('swarm.readSearch', async ({ nodeId, query }) => {
    const n = await nodeFresh(nodeId)
    const q = query.trim()
    if (!n || !q) return { hit: null, message: t('s3.nothingToFind') }
    try {
      const raw = await run(['search', '--query', q, '--scope', 'conversation', '--limit', '100', '--sort', 'newest', ...envArgs(n.host)], 20_000)
      const hit = pickHit(raw, { session: n.session, historyId: n.historyId })
      return { hit, message: hit ? t('s3.foundEarlier') : t('s3.notFound') }
    } catch (e) {
      return { hit: null, message: t('s3.searchFailed', { message: short(e) }) }
    }
  })

  orca.panels.handle('swarm.showRead', async ({ nodeId }) => {
    pendingRead = { nodeId, at: Date.now() }
    orca.panels.post('swarm.read', { nodeId })
    return ctx.openCanvas()
  })

  orca.panels.handle('swarm.pendingRead', async () => {
    const p = pendingRead
    pendingRead = null
    return { nodeId: p && Date.now() - p.at < 60_000 ? p.nodeId : null }
  })

  // ---------- сводка направления ----------

  orca.hooks.on('agent.launch.before', (event, next) => {
    const p = pendingLaunch
    // Только наш запуск: ждём его, это Claude и в команде наша модель. Остальные запуски не трогаем.
    if (!p || Date.now() > p.until || event.agent !== 'claude' || !event.command.includes(p.model)) return next(event)
    pendingLaunch = null
    p.hooked = true
    if (event.terminalId) serviceTerminals.add(event.terminalId)
    const command = `${event.command} --tools "" --strict-mcp-config`
    orca.log(`summary: service launch ${command.slice(0, 300)}`)
    return next({ ...event, command })
  })

  async function collect(now: number): Promise<{ deltas: SessionDelta[]; read: number }> {
    const snap = ctx.snapshot()
    if (!snap) return { deltas: [], read: 0 }
    const groupName = new Map(snap.groups.map((g) => [g.id, g.name]))
    const candidates = snap.nodes.filter((n) => {
      if (n.kind !== 'agent' || n.service || !n.session) return false
      const m = marks[`${n.host}|${n.session}`]
      // Без изменений с прошлого прочтения — не читаем вовсе.
      if (m && n.updatedAt !== null && n.updatedAt <= m.at) return false
      // Первое прочтение — только то, что двигалось за сутки.
      return Boolean(m) || n.state !== 'done' || (n.updatedAt !== null && now - n.updatedAt < 86_400_000)
    })
    const deltas: SessionDelta[] = []
    let read = 0
    for (const n of candidates.slice(0, 40)) {
      try {
        const raw = await run(['agent', 'read', '--id', n.session as string, '--limit', String(SUMMARY_READ), ...envArgs(n.host)], 25_000)
        read += 1
        const key = `${n.host}|${n.session}`
        const d = deltaOf(parseEntries(raw), marks[key])
        if (d.messages.length === 0) {
          if (d.tail) marks[key] = { tail: d.tail, at: now }
          continue
        }
        deltas.push({ key, title: n.title, group: groupName.get(n.groupId) ?? n.groupId, host: n.hostLabel, state: n.state === 'working' ? t('s3.working') : n.state === 'waiting' ? t('s3.waiting') : t('s3.done'), needsYou: n.needsYou, stuck: n.stuck, ...d })
      } catch {
        // Сессия не прочиталась: в этот раз без неё, отметку не двигаем.
      }
    }
    return { deltas, read }
  }

  async function pass(force: boolean): Promise<OpenResult> {
    await load()
    if (running) return { ok: false, message: t('s3.busy') }
    const now = Date.now()
    if (!force && (!enabled || now < nextPassAt(stored.passAt, periodMin, ctx.watching()))) return { ok: true, message: t('s3.tooEarly') }
    running = true
    ctx.rebuild()
    try {
      if (!ctx.snapshot()) await ctx.ensureSnapshot(true)
      const { deltas, read } = await collect(now)
      await orca.storage.set(MARKS_KEY, marks).catch(() => undefined)
      if (deltas.length === 0) {
        stored = { ...stored, passAt: now, read, changed: 0, error: null }
        await orca.storage.set(SUMMARY_KEY, stored).catch(() => undefined)
        return { ok: true, message: t('s3.nothingNew') }
      }
      const { prompt, used } = buildPrompt(stored.text, deltas, now)
      const answer = await ask(prompt)
      // История Orca записывает токены сессии после её закрытия: смотрим уже после ask().
      const tokens = await tokensOf(answer.started)
      if (tokens === null) tokensPending = answer.started
      const text = parseSummary(answer.text)
      if (!text) {
        orca.log(`summary: not parsed, end of answer: ${JSON.stringify(answer.text.slice(-160))}`)
        stored = { ...stored, tokens }
        throw new Error(t('s3.badFormat'))
      }
      for (const d of used) if (d.tail) marks[d.key] = { tail: d.tail, at: now }
      await orca.storage.set(MARKS_KEY, marks).catch(() => undefined)
      const note = isTruncated(answer.text) ? t('s3.truncated') : null
      stored = { text, at: Date.now(), passAt: now, read, changed: used.length, tokens, error: note }
      await orca.storage.set(SUMMARY_KEY, stored).catch(() => undefined)
      return { ok: true, message: t('s3.updated', { n: used.length }) }
    } catch (e) {
      stored = { ...stored, passAt: now, error: t('s3.failed', { message: short(e) }) }
      await orca.storage.set(SUMMARY_KEY, stored).catch(() => undefined)
      return { ok: false, message: stored.error as string }
    } finally {
      running = false
      ctx.rebuild()
    }
  }

  /** Одна служебная сессия: запуск без инструментов, ожидание ответа, закрытие вкладки, токены по истории. */
  async function ask(prompt: string): Promise<{ text: string; started: number; toolsOff: boolean }> {
    const dir = ctx.pluginRoot()
    const started = Date.now()
    const launch = { model, until: started + 60_000, hooked: false }
    pendingLaunch = launch
    let handle: string | null = null
    try {
      const r = (await run(['agent', 'launch', '--agent', 'claude', '--model', model, '--surface', 'terminal', '--worktree', `path:${dir}`, '--prompt', prompt], 90_000)) as {
        outcome?: { kind?: string; handle?: string; paneKey?: string }
      }
      handle = r.outcome?.handle ?? null
      const paneKey = r.outcome?.paneKey ?? null
      if (handle) serviceTerminals.add(handle)
      if (!launch.hooked) {
        // Хук не сработал: инструменты не отключены. Закрываем, ничего не ждём.
        throw new Error(t('s3.noToolsFailed'))
      }
      let sid: string | null = null
      while (Date.now() - started < SUMMARY_WAIT_MS) {
        await sleep(4_000)
        if (!sid) {
          const list = (await run(['agent', 'list', '--worktree', `path:${dir}`], 15_000).catch(() => null)) as { agents?: { paneKey?: string; orcaSessionId?: string; terminalHandle?: string }[] } | null
          sid = list?.agents?.find((a) => (paneKey && a.paneKey === paneKey) || (handle && a.terminalHandle === handle))?.orcaSessionId ?? null
          if (sid) {
            serviceSessions.add(sid)
            ctx.rebuild()
          }
          continue
        }
        const raw = await run(['agent', 'read', '--id', sid, '--limit', '6'], 15_000).catch(() => null)
        if (!raw) continue
        const entries = parseEntries(raw)
        const last = entries[entries.length - 1]
        if (readState(raw) !== 'working' && last?.kind === 'message' && last.role === 'assistant' && entries.some((e) => e.kind === 'message' && e.role === 'user')) {
          orca.log(`summary: answer ${last.text.length} chars: ${last.text.slice(0, 200).replace(/\s+/g, ' ')}`)
          return { text: last.text, started, toolsOff: launch.hooked }
        }
      }
      throw new Error(t('s3.timeout', { min: Math.round(SUMMARY_WAIT_MS / 60_000) }))
    } finally {
      if (pendingLaunch === launch) pendingLaunch = null
      if (handle) await run(['terminal', 'close', '--terminal', handle, '--tab'], 15_000).catch(() => undefined)
    }
  }

  /** Токены служебной сессии по истории Orca: по началу запроса в заголовке или по пространству плагина и времени запуска. */
  async function tokensOf(since: number, tries = 5): Promise<number | null> {
    for (let i = 0; i < tries; i++) {
      try {
        const r = await orca.host.call('agent.listSessions', { limit: 40 })
        const fresh = r.sessions.filter((x) => x.agent === 'claude' && (x.createdAt ?? x.updatedAt) >= since - 5_000)
        const s = fresh.find((x) => x.title.startsWith(promptMark()) || x.title.includes('Swarm Graph'))
        if (s && s.totalTokens > 0) return s.totalTokens
      } catch {
        return null
      }
      if (i < tries - 1) await sleep(4_000)
    }
    return null
  }

  /** Токены прошлого обхода, если история записала их позже. */
  async function catchUpTokens(): Promise<void> {
    if (tokensPending === null || running) return
    const t = await tokensOf(tokensPending, 1)
    if (t === null) return
    tokensPending = null
    stored = { ...stored, tokens: t }
    await orca.storage.set(SUMMARY_KEY, stored).catch(() => undefined)
    ctx.rebuild()
  }

  // Обход идёт минуты, а запрос вида ждёт не дольше 30 с: запускаем в фоне, итог придёт со снимком.
  orca.panels.handle('swarm.summaryNow', async () => {
    if (running) return { ok: true, message: t('s3.busy') }
    void pass(true)
    return { ok: true, message: t('s3.started') }
  })

  // ---------- смена подписки ----------

  async function accountsRaw(): Promise<unknown> {
    return run(['account', 'list'], 15_000)
  }

  orca.panels.handle('swarm.switchOptions', async () => {
    try {
      return { hosts: switchOptions(await accountsRaw(), ctx.remotes(), ctx.localLabel()) }
    } catch (e) {
      return { hosts: switchOptions(null, ctx.remotes(), ctx.localLabel()).map((h) => ({ ...h, shells: h.shells.map((s) => ({ ...s, available: false, why: t('s3.noAccounts', { message: short(e) }) })) })) }
    }
  })

  orca.panels.handle('swarm.switchPlan', async ({ host, agent, accountId }) => {
    const snap = await ctx.ensureSnapshot(false)
    const opts = switchOptions(host === 'local' ? await accountsRaw().catch(() => null) : null, ctx.remotes(), ctx.localLabel())
    const h = opts.find((x) => x.host === host)
    const shell = h?.shells.find((s) => s.agent === agent) ?? null
    const account = shell?.accounts.find((a) => a.id === accountId) ?? null
    const token = `sw${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
    const plan = planSwitch({ token, nodes: snap.nodes, host, hostLabel: h?.hostLabel ?? host, agent, account, shell })
    plans.set(token, { plan, at: Date.now() })
    return plan
  })

  orca.panels.handle('swarm.switchRun', async ({ token, dryRun }) => {
    const entry = plans.get(token)
    const none: SwitchResult = { ok: false, dryRun: Boolean(dryRun), accountSet: false, message: '', rows: [], redispatch: [], actions: [] }
    if (!entry || Date.now() - entry.at > SWITCH_TTL_MS) return { ...none, message: t('s3.planStale') }
    const { plan } = entry
    if (plan.blocked) return { ...none, message: t('s3.blocked', { why: plan.blocked }) }
    const nodes = new Map((ctx.snapshot()?.nodes ?? []).map((n) => [n.id, n]))
    const actions = [
      `orca account select --agent ${plan.agent} --account ${plan.accountId}`,
      ...plan.sessions.filter(willStop).map((s) => `orca terminal close --terminal ${nodes.get(s.nodeId)?.open.terminal ?? '?'} --tab   # ${s.title}`),
      ...plan.sessions.filter((s) => willStop(s) && s.resumable).map((s) => `agent.resume { agent: ${plan.agent}, sessionId: ${nodes.get(s.nodeId)?.historyId ?? '?'} }   # ${s.title}`)
    ]
    if (dryRun) return { ...none, ok: true, dryRun: true, message: t('s3.dryRun'), redispatch: plan.redispatch, actions }
    plans.delete(token)
    try {
      await withAccountSelect(() => run(['account', 'select', '--agent', plan.agent, '--account', plan.accountId], 20_000))
    } catch (e) {
      return { ...none, message: t('s3.selectFailed', { message: short(e) }), actions }
    }
    const rows = await stopAndResume(plan.sessions.map((s) => ({ s, n: nodes.get(s.nodeId) })), plan.agent)
    ctx.rebuild()
    const resumed = rows.filter((r) => r.resumed).length
    return { ok: true, dryRun: false, accountSet: true, message: t('s3.switched', { resumed, total: rows.length }), rows, redispatch: plan.redispatch, actions }
  })

  async function stopAndResume(list: { s: SwitchPlan['sessions'][number]; n: SwarmNode | undefined }[], agent: ShellId): Promise<SwitchRow[]> {
    const rows: SwitchRow[] = []
    for (const { s, n } of list) {
      const row: SwitchRow = { nodeId: s.nodeId, title: s.title, stopped: false, resumed: false, why: s.why }
      rows.push(row)
      if (!willStop(s) || !n?.open.terminal) continue
      try {
        await run(['terminal', 'close', '--terminal', n.open.terminal, '--tab', ...envArgs(n.host)], 20_000)
        row.stopped = true
      } catch (e) {
        row.why = t('s3.notStopped', { message: short(e) })
        continue
      }
      if (!s.resumable || !n.historyId || !n.open.workspaceId) continue
      await sleep(1_500)
      try {
        const r = await orca.host.call('agent.resume', { workspaceId: n.open.workspaceId, agent, sessionId: n.historyId } as never)
        row.resumed = (r as { started?: boolean }).started !== false
        if (!row.resumed) row.why = t('s3.alreadyResuming')
      } catch (e) {
        row.why = t('s3.notResumed', { message: short(e) })
      }
    }
    return rows
  }

  /** Проверка «продолжить с места» без смены аккаунта: только своя тестовая вкладка с заголовком «Проверка Swarm Graph». */
  orca.panels.handle('swarm.resumeSelfTest', async ({ nodeId }) => {
    const n = await nodeFresh(nodeId)
    if (!n || n.host !== 'local' || ![n.title, n.lastPrompt, n.chat].some((x) => /^(Проверка Swarm Graph|Swarm Graph check)/.test(x ?? ''))) return { ok: false, message: t('s3.testOnly'), rows: [] }
    const plan = planSwitch({ token: 'self', nodes: [n], host: 'local', hostLabel: n.hostLabel, agent: n.shell as ShellId, account: null, shell: null })
    const rows = await stopAndResume(plan.sessions.map((s) => ({ s, n })), n.shell as ShellId)
    ctx.rebuild()
    return { ok: rows.every((r) => r.resumed), message: rows.map((r) => `${r.title}: ${r.resumed ? t('s3.resumed') : r.stopped ? t('s3.stoppedOnly') : t('s3.notStoppedShort')}${r.why ? ` (${r.why})` : ''}`).join('; '), rows }
  })

  let timer: ReturnType<typeof setInterval> | null = setInterval(() => void catchUpTokens().then(() => pass(false)), 60_000)
  ;(timer as { unref?: () => void }).unref?.()

  return {
    service: () => ({ sessions: [...serviceSessions], terminals: [...serviceTerminals] }),
    summary: state,
    load,
    pass,
    dispose: () => {
      if (timer) clearInterval(timer)
      timer = null
    }
  }
}

function short(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e)
  return m.replace(/\s+/g, ' ').slice(0, 200)
}
