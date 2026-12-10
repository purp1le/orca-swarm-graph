// Чистая сборка снимка роя из сырых ответов Orca. Без ввода-вывода: тестируется в Node.
import type {
  AccountsView,
  BotCard,
  BotChat,
  OwnerAsk,
  CollectReport,
  Direction,
  HostTokens,
  SubLimit,
  SummaryState,
  PinnedLink,
  RenameState,
  GroupConfig,
  HostInfo,
  NodeState,
  Snapshot,
  SwarmEdge,
  SwarmGroup,
  SwarmNode
} from './protocol'
import { EMPTY_ACCOUNTS } from './collect'
import { matchSessions, todayOf, todayTotal, type RawSession, type TokenDay } from './tokens'
import { t } from './i18n'
import type { RawBotChat } from './sources'

/** Агент из `orca worktree ps --json` (только поля, которые читаем). */
export type RawAgent = {
  paneKey?: string | null
  address?: string | null
  orcaSessionId?: string | null
  parentPaneKey?: string | null
  state?: string | null
  workingMode?: string | null
  agentType?: string | null
  prompt?: string | null
  taskTitle?: string | null
  displayName?: string | null
  conversationName?: string | null
  lastAssistantMessage?: string | null
  toolName?: string | null
  toolInput?: string | null
  stateStartedAt?: number | null
  updatedAt?: number | null
}

/** Пространство из `orca worktree ps --json`. */
export type RawWorktree = {
  worktreeId?: string
  repo?: string | null
  displayName?: string | null
  branch?: string | null
  isMainWorktree?: boolean
  path?: string | null
  bot?: string | null
  botHome?: boolean
  status?: string | null
  address?: { worktree?: string | null } | null
  agents?: RawAgent[]
}

/** Строка `orca orchestration worker-list --full --json`. */
export type RawDispatch = {
  taskId?: string
  runId?: string
  agentTerminalHandle?: string | null
  coordinatedFrom?: string | null
  resource?: { endpointIncarnation?: string | null; terminalHandle?: string | null } | null
}

export type RawHost = {
  id: string
  label: string
  ok: boolean
  error: string | null
  at: number | null
  worktrees: RawWorktree[]
  dispatches: RawDispatch[]
  /** runId → ручка координатора (`coordinator_handle` из `run-show`). */
  runCoordinators: Record<string, string | null>
}

/** Письмо почты Orca: от кого, кому, когда (тело не читаем). */
export type RawMail = { from: string; to: string; at: number }

export type RawInput = {
  now: number
  hosts: RawHost[]
  botCards: BotCard[]
  /** Each bot's chats from `orca bot chats` (this computer); a bot listed here gets its card even without a session. */
  botChats?: Record<string, RawBotChat[]>
  groups: GroupConfig[]
  direction: Direction
  version: number
  /** История сессий этого компьютера (`agent.listSessions`) и отметка начала дня. */
  history?: { sessions: RawSession[]; day: TokenDay } | null
  /** Почта Orca этого компьютера. */
  mail?: RawMail[]
  pins?: PinnedLink[]
  renames?: RenameState
  limits?: SubLimit[]
  /** Ответы сборщиков других компьютеров по id хоста; null — данных нет. */
  collected?: Record<string, CollectReport | null>
  accounts?: AccountsView
  summary?: SummaryState
  /** Служебные сессии плагина: id сессий Orca и ручки терминалов. */
  service?: { sessions: string[]; terminals: string[] }
}

/** Переписка за это окно рисуется линией «переписка». */
export const MAIL_WINDOW_MS = 24 * 60 * 60 * 1000

/** Работает, но столько без движения — «застрял». */
export const STUCK_MS = 30 * 60 * 1000

export const EMPTY_SUMMARY: SummaryState = {
  enabled: false,
  model: '',
  periodMin: 15,
  text: null,
  at: null,
  passAt: null,
  read: 0,
  changed: 0,
  tokens: null,
  running: false,
  error: null,
  nextAt: null
}

const STATE_ORDER: Record<NodeState, number> = { waiting: 0, working: 1, done: 2 }

export const OTHER_GROUP_ID = 'other'
export const BOTS_GROUP_ID = 'bots'

/** Until the owner sets up groups, every project goes to “Other”. Groups are edited on the canvas (Groups pane). */
export const DEFAULT_GROUPS: GroupConfig[] = [{ id: OTHER_GROUP_ID, name: 'Other', projects: [] }]
/** Default names of the catch-all group in every language: shown in the current one. */
const OTHER_NAMES = new Set(['other', 'прочее'])

const SHELL_LABELS: Record<string, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  antigravity: 'Antigravity',
  gemini: 'Gemini CLI',
  opencode: 'OpenCode',
  opencode2: 'OpenCode',
  cursor: 'Cursor',
  copilot: 'Copilot',
  droid: 'Droid',
  grok: 'Grok',
  devin: 'Devin',
  kiro: 'Kiro',
  'qwen-code': 'Qwen Code',
  kimi: 'Kimi',
  pi: 'Pi'
}

export function shellLabel(shell: string | null | undefined): string {
  if (!shell) return t('unknown')
  return SHELL_LABELS[shell] ?? shell.charAt(0).toUpperCase() + shell.slice(1)
}

const TEXT_LIMIT = 700

/** Сжимает пробелы и обрезает; из поручения оркестратора оставляет саму задачу. */
export function cleanText(text: string | null | undefined, limit = TEXT_LIMIT): string | null {
  if (!text) return null
  let t = String(text)
  const task = t.indexOf('=== TASK ===')
  if (task >= 0) t = t.slice(task + '=== TASK ==='.length)
  // Письмо оркестрации: убираем служебную шапку «──── From: … ────» и слово Subject.
  t = t.replace(/─{2,}\s*From:[\s\S]*?─{2,}/g, ' ').replace(/(^|\s)Subject:\s*/g, '$1')
  t = t.replace(/\s+/g, ' ').trim()
  if (!t) return null
  return t.length > limit ? t.slice(0, limit - 1).trimEnd() + '…' : t
}

const GENERIC_BRANCHES = new Set(['main', 'master', 'head', 'trunk', 'develop'])

/** Имя пространства; у главной ветки добавляем проект, чтобы «main» не был безымянным. */
export function workspaceLabel(wt: { displayName?: string | null; repo?: string | null }): string {
  const name = (wt.displayName ?? '').trim()
  const repo = (wt.repo ?? '').trim()
  if (!name) return repo || t('model.workspace')
  if (repo && GENERIC_BRANCHES.has(name.toLowerCase())) return `${repo} · ${name}`
  return name
}

function mapState(state: string | null | undefined): NodeState {
  if (state === 'working') return 'working'
  if (state === 'blocked' || state === 'waiting') return 'waiting'
  return 'done'
}

/** Группа проекта по настройке владельца; всё незнакомое — в «Прочее». */
export function groupOf(project: string | null, groups: GroupConfig[]): string {
  if (project) {
    const lower = project.toLowerCase()
    for (const g of groups) {
      if (g.projects.some((p) => p.toLowerCase() === lower)) return g.id
    }
  }
  return groups.some((g) => g.id === OTHER_GROUP_ID) ? OTHER_GROUP_ID : (groups.at(-1)?.id ?? OTHER_GROUP_ID)
}

/** Гарантирует группу «Прочее» и уникальные id. */
export function normalizeGroups(groups: GroupConfig[] | null | undefined): GroupConfig[] {
  const list = Array.isArray(groups) && groups.length > 0 ? groups : DEFAULT_GROUPS
  const seen = new Set<string>()
  const out: GroupConfig[] = []
  for (const g of list) {
    if (!g || typeof g.id !== 'string' || !g.id || seen.has(g.id)) continue
    seen.add(g.id)
    out.push({
      id: g.id,
      name: g.id === OTHER_GROUP_ID && (!g.name || OTHER_NAMES.has(String(g.name).trim().toLowerCase())) ? t('group.other') : typeof g.name === 'string' && g.name.trim() ? g.name.trim() : g.id,
      projects: Array.isArray(g.projects) ? g.projects.filter((p) => typeof p === 'string' && p) : []
    })
  }
  if (!seen.has(OTHER_GROUP_ID)) out.push({ id: OTHER_GROUP_ID, name: t('group.other'), projects: [] })
  return out
}

const STRUCTURED_PREFIX = 'structured-agent-session-'

function sessionFromPaneKey(paneKey: string): string | null {
  if (!paneKey.startsWith(STRUCTURED_PREFIX)) return null
  const rest = paneKey.slice(STRUCTURED_PREFIX.length)
  const colon = rest.indexOf(':')
  return colon >= 0 ? rest.slice(0, colon) : rest
}

type Built = Omit<SwarmNode, 'stuck' | 'service'> & {
  _paneKey: string | null
  _session: string | null
  _address: string | null
  _parentPane: string | null
  _workspace?: string | null
  _titles?: (string | null | undefined)[]
  _prompt?: string | null
}

export function buildSnapshot(input: RawInput): Snapshot {
  const groups = normalizeGroups(input.groups)
  const nodes: Built[] = []
  const projects = new Set<string>()

  /** Live sessions in a bot's home: they are the bot's chats, not separate cards. */
  const homeSessions = new Map<Built, { id: string; title: string; state: NodeState; updatedAt: number | null }[]>()
  for (const host of input.hosts) {
    // Orca marks a bot's own home with `botHome`; `bot` alone also names the bot that made or took over a workspace.
    // An older Orca without `botHome`: a folder workspace named after a bot is its home.
    const knowsHome = host.worktrees.some((w) => w.botHome === true)
    for (const wt of host.worktrees) {
      const project = wt.repo ?? null
      const isBotHome = Boolean(wt.bot) && (wt.botHome === true || (!knowsHome && wt.botHome == null && String(wt.worktreeId ?? '').startsWith('folder:')))
      const ownerBot = !isBotHome && wt.bot ? wt.bot : null
      if (project && !isBotHome) projects.add(project)
      const workspaceName = workspaceLabel(wt)
      const agents = wt.agents ?? []
      if (isBotHome) {
        // One card per bot: its Home chat is the card, every session in its home is one of its chats.
        if (agents.length === 0) continue
        const name = wt.bot as string
        const main = agents.find((a) => a.conversationName === name) ?? [...agents].sort((x, y) => (y.updatedAt ?? 0) - (x.updatedAt ?? 0))[0]
        let node = nodes.find((n) => n.kind === 'bot' && n.title === name && n.host === host.id)
        if (!node) {
          node = agentNode(host, wt, main, workspaceName, null, true)
          nodes.push(node)
          homeSessions.set(node, [])
        }
        const live = homeSessions.get(node) ?? []
        for (const a of agents) {
          const id = a.orcaSessionId ?? (a.paneKey ? sessionFromPaneKey(a.paneKey) : null) ?? a.paneKey ?? a.address ?? ''
          live.push({ id, title: cleanText(a.displayName, 120) ?? cleanText(a.conversationName, 120) ?? cleanText(a.taskTitle, 120) ?? '', state: mapState(a.state), updatedAt: a.updatedAt ?? a.stateStartedAt ?? null })
        }
        homeSessions.set(node, live)
        // The card shows the most urgent of its chats.
        const urgent = [...agents].sort((x, y) => STATE_ORDER[mapState(x.state)] - STATE_ORDER[mapState(y.state)] || (y.updatedAt ?? 0) - (x.updatedAt ?? 0))[0]
        const st = mapState(urgent.state)
        if (STATE_ORDER[st] < STATE_ORDER[node.state]) {
          node.state = st
          node.needsYou = st === 'waiting'
          node.needsReason = st === 'waiting' ? t('model.waitsAnswer') : null
          node.stateSince = urgent.stateStartedAt ?? null
          node.monitoring = st === 'working' && urgent.workingMode === 'monitoring'
        }
        node.updatedAt = Math.max(node.updatedAt ?? 0, ...agents.map((a) => a.updatedAt ?? a.stateStartedAt ?? 0)) || null
        continue
      }
      for (const a of agents) nodes.push(agentNode(host, wt, a, workspaceName, ownerBot, false))
    }
  }

  function agentNode(host: RawHost, wt: RawWorktree, a: RawAgent, workspaceName: string, ownerBot: string | null, isBot: boolean): Built {
    const project = wt.repo ?? null
    const session = a.orcaSessionId ?? (a.paneKey ? sessionFromPaneKey(a.paneKey) : null)
    const idKey = session ?? a.paneKey ?? a.address ?? `${wt.worktreeId}:${nodes.length}`
    const state = mapState(a.state)
    // Название: задача, если есть, иначе имя пространства (правило владельца).
    const title = isBot ? (wt.bot as string) : (cleanText(a.taskTitle, 120) ?? workspaceName)
    const address = a.address ?? null
    return {
      id: `${host.id}|${idKey}`,
      kind: isBot ? 'bot' : 'agent',
      role: isBot ? 'bot' : 'single',
      title,
      shell: a.agentType ?? 'unknown',
      shellLabel: shellLabel(a.agentType),
      state,
      monitoring: state === 'working' && a.workingMode === 'monitoring',
      needsYou: state === 'waiting',
      needsReason: state === 'waiting' ? t('model.waitsAnswer') : null,
      host: host.id,
      hostLabel: host.label,
      project: isBot ? null : project,
      workspace: workspaceName,
      groupId: isBot ? BOTS_GROUP_ID : groupOf(project, groups),
      parentId: null,
      parentVia: null,
      task: cleanText(a.taskTitle, 200),
      chat: cleanText(a.displayName, 120) ?? cleanText(a.conversationName, 120),
      lastPrompt: cleanText(a.prompt),
      lastReply: cleanText(a.lastAssistantMessage),
      tool: a.toolName ?? null,
      toolInput: cleanText(a.toolInput, 240),
      stateSince: a.stateStartedAt ?? null,
      updatedAt: a.updatedAt ?? a.stateStartedAt ?? null,
      finished: false,
      tokens: null,
      tokensToday: null,
      session,
      historyId: null,
      surface: (a.paneKey ?? '').startsWith('structured-agent-session-') ? 'chat' : address?.startsWith('term_') ? 'terminal' : null,
      dispatchTask: null,
      ...(ownerBot ? { ownerBot } : {}),
      open: {
        host: host.id,
        workspaceId: host.id === 'local' ? (wt.address?.worktree ?? null) : null,
        worktreeSelector: wt.address?.worktree ?? null,
        terminal: address && address.startsWith('term_') ? address : null
      },
      _paneKey: a.paneKey ?? null,
      _session: session,
      _address: address,
      _parentPane: a.parentPaneKey ?? null,
      _workspace: wt.address?.worktree ?? null,
      _titles: [a.conversationName, a.taskTitle, a.displayName, isBot ? 'Home' : null],
      _prompt: a.prompt ?? null
    }
  }

  // Бот без открытой сессии в данных `ps` всё равно виден, если у него есть карточки или чаты.
  const botNames = [...input.botCards.map((c) => c.bot), ...Object.keys(input.botChats ?? {})]
  for (const name of botNames) {
    if (!nodes.some((n) => n.kind === 'bot' && n.title === name)) {
      nodes.push(botPlaceholder(name))
    }
  }

  // A bot's chats: what `orca bot chats` lists, with the live state of the sessions open in its home.
  for (const n of nodes) {
    if (n.kind !== 'bot') continue
    const live = homeSessions.get(n) ?? []
    const listed = n.host === 'local' ? input.botChats?.[n.title] : undefined
    const chats: BotChat[] = (listed ?? []).map((c) => {
      const s = live.find((x) => x.id === c.id)
      return { id: c.id, title: c.title || (c.home ? 'Home' : ''), home: c.home, lastActivityAt: c.lastActivityAt ?? s?.updatedAt ?? null, state: s?.state ?? null }
    })
    for (const s of live) {
      if (!s.id || chats.some((c) => c.id === s.id)) continue
      chats.push({ id: s.id, title: s.title || n.title, home: s.title === n.title, lastActivityAt: s.updatedAt, state: s.state })
    }
    const rank = (c: BotChat) => (c.state ? STATE_ORDER[c.state] : 3)
    chats.sort((a, b) => rank(a) - rank(b) || Number(b.home) - Number(a.home) || (b.lastActivityAt ?? 0) - (a.lastActivityAt ?? 0))
    if (chats.length > 0) n.botChats = chats
  }

  // Карточки ботов «Нужен ты» — оранжевая обводка у бота.
  for (const n of nodes) {
    if (n.kind !== 'bot') continue
    const needs = input.botCards.filter((c) => c.bot === n.title && c.status === 'needs_you')
    if (needs.length > 0) {
      n.needsYou = true
      n.needsReason = t('model.botNeeds', { n: needs.length })
    }
  }

  // Индексы для связей.
  const bySession = new Map<string, Built[]>()
  const byPane = new Map<string, Built>()
  const byAddress = new Map<string, Built>()
  for (const n of nodes) {
    if (n._session) bySession.set(n._session, [...(bySession.get(n._session) ?? []), n])
    if (n._paneKey) byPane.set(`${n.host}|${n._paneKey}`, n)
    if (n._address) byAddress.set(`${n.host}|${n._address}`, n)
  }
  const localHost = input.hosts.find((h) => h.id === 'local')
  const hostById = new Map(input.hosts.map((h) => [h.id, h]))

  const pickSession = (session: string, host: string): Built | undefined => {
    const list = bySession.get(session) ?? []
    return list.find((x) => x.host === host) ?? list[0]
  }

  const viaDispatch = (n: Built): Built | undefined => {
    const host = hostById.get(n.host)
    if (!host) return undefined
    const row = host.dispatches.find(
      (d) =>
        (n._session && d.resource?.endpointIncarnation === `structured:${n._session}`) ||
        (n._address && (d.agentTerminalHandle === n._address || d.resource?.terminalHandle === n._address))
    )
    if (!row?.taskId) return undefined
    // Поручение пришло с другого компьютера: координатор записан у того, кто поручил (ноутбук).
    let coordHost: RawHost | undefined = host
    let runId = row.runId
    if (host.id !== 'local' && row.coordinatedFrom && localHost) {
      const local = localHost.dispatches.find((d) => d.taskId === row.taskId)
      if (local?.runId) {
        coordHost = localHost
        runId = local.runId
      }
    }
    if (!coordHost || !runId) return undefined
    const handle = coordHost.runCoordinators[runId]
    if (!handle) return undefined
    const parent = byAddress.get(`${coordHost.id}|${handle}`)
    if (parent) return parent
    const sid = handle.startsWith('orca_session_id:') ? handle.slice('orca_session_id:'.length) : null
    return sid ? pickSession(sid, coordHost.id) : undefined
  }

  for (const n of nodes) {
    let parent: Built | undefined
    let via: 'pane' | 'dispatch' | null = null
    const pp = n._parentPane
    if (pp && !pp.startsWith('peer:')) {
      const sid = sessionFromPaneKey(pp)
      parent = sid ? pickSession(sid, n.host) : byPane.get(`${n.host}|${pp}`)
      if (parent) via = 'pane'
    }
    if (!parent) {
      parent = viaDispatch(n)
      if (parent) via = 'dispatch'
    }
    if (parent && parent !== n && !createsCycle(n, parent)) {
      n.parentId = parent.id
      n.parentVia = via
    }
  }

  // Роли: у кого есть дети — оркестратор.
  const children = new Map<string, Built[]>()
  for (const n of nodes) {
    if (n.parentId) children.set(n.parentId, [...(children.get(n.parentId) ?? []), n])
  }
  for (const n of nodes) {
    if (n.kind === 'bot') continue
    if (children.has(n.id)) n.role = 'orchestrator'
    else if (n.parentId) n.role = 'worker'
  }

  // Свёрнуты: законченные, у которых нет работающих или ждущих потомков. Боты видны всегда.
  const liveBelow = new Map<string, boolean>()
  const hasLive = (n: Built, depth = 0): boolean => {
    if (liveBelow.has(n.id)) return liveBelow.get(n.id) as boolean
    let live = n.state !== 'done'
    if (!live && depth < 20) {
      for (const c of children.get(n.id) ?? []) if (hasLive(c, depth + 1)) live = true
    }
    liveBelow.set(n.id, live)
    return live
  }
  for (const n of nodes) n.finished = n.kind !== 'bot' && !hasLive(n)

  // Узел-оркестратор ставим в группу его воркеров, если сам он вне групп (например, папка без проекта).
  const edges: SwarmEdge[] = nodes
    .filter((n) => n.parentId)
    .map((n) => ({ from: n.parentId as string, to: n.id, via: n.parentVia ?? 'pane' }))
  const linked = (a: string, b: string) => edges.some((e) => (e.from === a && e.to === b) || (e.from === b && e.to === a))

  // Переписка бота с сессией через почту Orca за последние сутки (только этот компьютер: боты живут здесь).
  const resolveHandle = (h: string, depth = 0): Built | undefined => {
    if (h.startsWith('orca_session_id:')) return pickSession(h.slice('orca_session_id:'.length), 'local')
    if (h.startsWith('term_')) return byAddress.get(`local|${h}`)
    if (h.startsWith('run:') && localHost && depth < 2) {
      const coord = localHost.runCoordinators[h.slice(4)]
      return coord ? resolveHandle(coord, depth + 1) : undefined
    }
    return undefined
  }
  const pairs = new Map<string, { bot: Built; other: Built; count: number }>()
  for (const m of input.mail ?? []) {
    if (input.now - m.at > MAIL_WINDOW_MS) continue
    const a = resolveHandle(m.from)
    const b = resolveHandle(m.to)
    if (!a || !b || a === b) continue
    const bot = a.kind === 'bot' ? a : b.kind === 'bot' ? b : null
    const other = bot === a ? b : a
    if (!bot || other.kind === 'bot') continue
    const key = `${bot.id}>${other.id}`
    const cur = pairs.get(key) ?? { bot, other, count: 0 }
    cur.count += 1
    pairs.set(key, cur)
  }
  for (const p of pairs.values()) {
    if (!linked(p.bot.id, p.other.id)) edges.push({ from: p.bot.id, to: p.other.id, via: 'mail', count: p.count })
  }

  // Связи, закреплённые владельцем.
  const ids = new Set(nodes.map((n) => n.id))
  const pins = (input.pins ?? []).filter((p) => ids.has(p.a) && ids.has(p.b) && p.a !== p.b)
  for (const p of pins) {
    const a = nodes.find((n) => n.id === p.a) as Built
    const b = nodes.find((n) => n.id === p.b) as Built
    const [from, to] = b.kind === 'bot' && a.kind !== 'bot' ? [b, a] : [a, b]
    if (!edges.some((e) => e.via === 'manual' && ((e.from === from.id && e.to === to.id) || (e.from === to.id && e.to === from.id)))) {
      edges.push({ from: from.id, to: to.id, via: 'manual' })
    }
  }

  // Токены: сессии истории этого компьютера, сопоставленные с узлами.
  const tokens: HostTokens[] = []
  const history = input.history
  if (history) {
    const matched = matchSessions(
      nodes.filter((n) => n.host === 'local').map((n) => ({ key: n.id, workspace: n._workspace ?? null, titles: n._titles ?? [], running: n.state !== 'done', prompt: n._prompt })),
      history.sessions
    )
    for (const n of nodes) {
      const sess = matched.get(n.id)
      if (!sess) continue
      n.historyId = sess.sessionId
      n.tokens = todayOf(history.day, sess) === null ? null : sess.totalTokens
      n.tokensToday = todayOf(history.day, sess)
    }
  }
  // Серверы: сессии и счёт «сегодня» из ответа сборщика того компьютера (id пространств — его же).
  for (const h of input.hosts) {
    const report = h.id === 'local' ? null : input.collected?.[h.id]
    if (!report) continue
    const byId = new Map(report.sessions.map((s) => [s.sessionId, s]))
    const matched = matchSessions(
      nodes.filter((n) => n.host === h.id).map((n) => ({ key: n.id, workspace: n._workspace ?? null, titles: n._titles ?? [], running: n.state !== 'done', prompt: n._prompt })),
      report.sessions
    )
    for (const n of nodes) {
      const sess = matched.get(n.id)
      if (!sess) continue
      n.historyId = sess.sessionId
      n.tokensToday = byId.get(sess.sessionId)?.today ?? null
      n.tokens = n.tokensToday === null ? null : sess.totalTokens
    }
  }
  for (const h of input.hosts) {
    if (h.id === 'local') {
      const tt = history ? todayTotal(history.day, history.sessions) : { total: null, since: null }
      tokens.push({ host: h.id, label: h.label, today: tt.total, since: tt.since, note: history ? null : t('model.noHistory') })
    } else {
      const r = input.collected?.[h.id]
      tokens.push(r ? { host: h.id, label: h.label, today: r.tokens.today, since: r.tokens.since, note: r.tokens.note } : { host: h.id, label: h.label, today: null, since: null, note: t('noData') })
    }
  }

  const groupStats: SwarmGroup[] = groups.map((g) => {
    const members = nodes.filter((n) => n.groupId === g.id)
    return {
      ...g,
      working: members.filter((n) => n.state === 'working').length,
      waiting: members.filter((n) => n.needsYou).length,
      finished: members.filter((n) => n.finished).length,
      seenProjects: [...new Set(members.map((n) => n.project).filter((p): p is string => Boolean(p)))].sort()
    }
  })

  // Поручение, которое ведёт сессия: при её остановке Orca его закроет.
  for (const n of nodes) {
    const host = hostById.get(n.host)
    const row = host?.dispatches.find(
      (d) =>
        (n._session && d.resource?.endpointIncarnation === `structured:${n._session}`) ||
        (n._address && (d.agentTerminalHandle === n._address || d.resource?.terminalHandle === n._address))
    )
    n.dispatchTask = row?.taskId ?? null
  }

  const serviceSessions = new Set(input.service?.sessions ?? [])
  const serviceTerminals = new Set(input.service?.terminals ?? [])
  const out: SwarmNode[] = nodes.map(({ _paneKey, _session, _address, _parentPane, _workspace, _titles, _prompt, ...rest }) => {
    const service = Boolean((_session && serviceSessions.has(_session)) || (_address && serviceTerminals.has(_address)))
    return {
      ...rest,
      ...(service ? { title: t('model.serviceTitle'), role: 'single' as const, needsYou: false, needsReason: null } : {}),
      service,
      stuck: !service && rest.state === 'working' && !rest.monitoring && !rest.needsYou && rest.updatedAt !== null && input.now - rest.updatedAt >= STUCK_MS
    }
  })
  out.sort(compareNodes)

  const hosts: HostInfo[] = input.hosts.map(({ id, label, ok, error, at }) => ({ id, label, ok, error, at }))

  return {
    version: input.version,
    at: input.now,
    hosts,
    groups: groupStats,
    nodes: out,
    edges,
    direction: input.direction,
    botCards: input.botCards,
    asks: ownerAsks(input.botCards),
    projects: [...projects].sort((a, b) => a.localeCompare(b)),
    counts: {
      working: out.filter((n) => n.state === 'working' && !n.service).length,
      waiting: out.filter((n) => n.needsYou).length,
      finished: out.filter((n) => n.finished).length,
      total: out.length
    },
    dropped: 0,
    tokens,
    pins,
    renames: input.renames ?? { auto: true, log: [], pending: [] },
    summary: input.summary ?? EMPTY_SUMMARY,
    limits: input.limits ?? [],
    accounts: input.accounts ?? EMPTY_ACCOUNTS
  }

  function createsCycle(child: Built, parent: Built): boolean {
    let cur: Built | undefined = parent
    for (let i = 0; cur && i < 50; i++) {
      if (cur === child) return true
      cur = cur.parentId ? nodes.find((x) => x.id === cur!.parentId) : undefined
    }
    return false
  }
}

function botPlaceholder(name: string): Built {
  return {
    id: `local|bot:${name}`,
    kind: 'bot',
    role: 'bot',
    title: name,
    shell: 'unknown',
    shellLabel: t('bot'),
    state: 'done',
    monitoring: false,
    needsYou: false,
    needsReason: null,
    host: 'local',
    hostLabel: '',
    project: null,
    workspace: name,
    groupId: BOTS_GROUP_ID,
    parentId: null,
    parentVia: null,
    task: null,
    session: null,
    historyId: null,
    surface: null,
    dispatchTask: null,
    chat: null,
    lastPrompt: null,
    lastReply: null,
    tool: null,
    toolInput: null,
    stateSince: null,
    updatedAt: null,
    finished: false,
    tokens: null,
    tokensToday: null,
    open: { host: 'local' },
    _paneKey: null,
    _session: null,
    _address: null,
    _parentPane: null
  }
}


/**
 * Every open question of every bot, one entry per decision (an item with two questions gives two), oldest first:
 * the one that waits longest is on top. A Needs-you comment without questions is one entry with no options.
 */
export function ownerAsks(cards: BotCard[]): OwnerAsk[] {
  const out: OwnerAsk[] = []
  for (const c of cards) {
    if (c.status !== 'needs_you') continue
    const ask = c.ask
    const since = ask?.at ?? c.updatedAt
    const base = { bot: c.bot, number: c.number, title: c.title, since, chatId: c.chatId ?? null, eventId: ask?.eventId ?? null }
    const decisions = ask?.decisions ?? []
    if (decisions.length === 0) {
      const question = ask ? (ask.context ?? ask.text) : (c.question ?? c.title)
      out.push({ ...base, id: `${c.bot}#${c.number}#0`, question, context: null, options: [], multi: false, index: 1, of: 1 })
      continue
    }
    decisions.forEach((d, i) =>
      out.push({ ...base, id: `${c.bot}#${c.number}#${i}`, question: d.question, context: ask?.context ?? null, options: d.options, multi: d.multi, index: i + 1, of: decisions.length })
    )
  }
  return out.sort((a, b) => (a.since ?? Infinity) - (b.since ?? Infinity) || a.bot.localeCompare(b.bot) || a.number - b.number || a.index - b.index)
}

export function compareNodes(a: SwarmNode, b: SwarmNode): number {
  if (a.needsYou !== b.needsYou) return a.needsYou ? -1 : 1
  const s = STATE_ORDER[a.state] - STATE_ORDER[b.state]
  if (s !== 0) return s
  return (b.updatedAt ?? 0) - (a.updatedAt ?? 0)
}

/** Ужимает снимок под предел ответа (1 МиБ): сначала тексты законченных, потом сами законченные. */
export function fitSnapshot(s: Snapshot, maxBytes = 900_000): Snapshot {
  const size = (x: unknown) => Buffer.byteLength(JSON.stringify(x), 'utf8')
  if (size(s) <= maxBytes) return s
  let nodes = s.nodes.map((n) => (n.finished ? { ...n, lastPrompt: cleanText(n.lastPrompt, 160), lastReply: cleanText(n.lastReply, 160), toolInput: null } : n))
  let next = { ...s, nodes }
  if (size(next) <= maxBytes) return next
  const keep = new Set(s.edges.flatMap((e) => [e.from]))
  const before = nodes.length
  const finished = nodes.filter((n) => n.finished && !keep.has(n.id)).sort((a, b) => (a.updatedAt ?? 0) - (b.updatedAt ?? 0))
  const drop = new Set<string>()
  for (const n of finished) {
    drop.add(n.id)
    if (drop.size % 10 === 0 && size({ ...next, nodes: nodes.filter((x) => !drop.has(x.id)) }) <= maxBytes) break
  }
  nodes = nodes.filter((x) => !drop.has(x.id))
  next = { ...next, nodes, edges: s.edges.filter((e) => !drop.has(e.to) && !drop.has(e.from)), dropped: before - nodes.length }
  return next
}
