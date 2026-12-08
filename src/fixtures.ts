// Учебные данные для тестов и сценариев проверки: форма как у `orca … --json`, содержание выдумано.
import type { RawDispatch, RawMail, RawWorktree } from './model'
import type { RawTerminal } from './rename'
import type { RawSession } from './tokens'
import type { BotCard, GroupConfig } from './protocol'

export const T0 = 1_796_650_000_000

/** Groups of the made-up owner: one project group and «Прочее» (the plugin itself starts with only “Other”). */
export const FIXTURE_GROUPS: GroupConfig[] = [
  { id: 'acme', name: 'Acme', projects: ['acme-tools', 'acme-backend', 'acme-core', 'acme-dataset', 'acme-hq'] },
  { id: 'other', name: 'Прочее', projects: [] }
]

export const LOCAL_WORKTREES: RawWorktree[] = [
  {
    worktreeId: 'folder:bot-plan',
    repo: 'Bots',
    displayName: 'Planner',
    bot: 'Planner',
    botHome: true,
    status: 'inactive',
    address: { worktree: 'folder:bot-plan' },
    agents: [
      {
        paneKey: 'structured-agent-session-bot-plan-sid:p1',
        address: 'orca_session_id:bot-plan-sid',
        orcaSessionId: 'bot-plan-sid',
        state: 'done',
        agentType: 'claude',
        conversationName: 'Planner',
        lastAssistantMessage: 'Принёс решение карточкой.',
        stateStartedAt: T0 - 600_000
      }
    ]
  },
  {
    worktreeId: 'folder:bot-review',
    repo: 'Bots',
    displayName: 'Reviewer',
    bot: 'Reviewer',
    botHome: true,
    status: 'inactive',
    address: { worktree: 'folder:bot-review' },
    agents: [
      {
        paneKey: 'structured-agent-session-bot-review-sid:p2',
        address: 'orca_session_id:bot-review-sid',
        orcaSessionId: 'bot-review-sid',
        state: 'done',
        agentType: 'claude',
        conversationName: 'Reviewer',
        stateStartedAt: T0 - 900_000
      }
    ]
  },
  {
    worktreeId: 'hq::/work/acme-hq',
    repo: 'acme-hq',
    displayName: 'main',
    status: 'working',
    address: { worktree: 'identity:wt2:local:hq' },
    agents: [
      {
        paneKey: 'tab-hq:pane-1',
        address: 'term_orch',
        orcaSessionId: 'orch-sid',
        state: 'working',
        workingMode: 'monitoring',
        agentType: 'claude',
        conversationName: 'Orca orchestration check',
        prompt: 'You have 1 orchestration message.',
        lastAssistantMessage: 'Запустил воркера на ПК.',
        toolName: 'Bash',
        toolInput: 'orca orchestration check',
        stateStartedAt: T0 - 3_600_000
      }
    ]
  },
  {
    worktreeId: 'sg::/work/orca-swarm-graph',
    repo: 'orca-swarm-graph',
    displayName: 'main',
    status: 'working',
    address: { worktree: 'identity:wt2:local:sg' },
    agents: [
      {
        paneKey: 'structured-agent-session-sg-sid:x',
        address: 'orca_session_id:sg-sid',
        orcaSessionId: 'sg-sid',
        parentPaneKey: 'structured-agent-session-bot-review-sid:p2',
        state: 'blocked',
        agentType: 'claude',
        taskTitle: 'Swarm Graph: первая версия',
        prompt: 'You are working inside Orca. === TASK === Сделай холст роя.',
        stateStartedAt: T0 - 120_000
      }
    ]
  }
]

export const REMOTE_WORKTREES: RawWorktree[] = [
  {
    worktreeId: 'r::C:/w/ci-fallback',
    repo: 'acme-tools',
    displayName: 'ci-fallback-check',
    status: 'working',
    address: { worktree: 'identity:wt2:local:ci' },
    agents: [
      {
        paneKey: 'structured-agent-session-ci-sid:c',
        address: 'orca_session_id:ci-sid',
        orcaSessionId: 'ci-sid',
        parentPaneKey: 'peer:peerconv_x',
        state: 'working',
        agentType: 'antigravity',
        taskTitle: 'CI: подтвердить запасной путь',
        prompt: 'Your task ID is: task_ci === TASK === Проверь запасной путь CI.',
        lastAssistantMessage: 'Запущен запасной прогон.',
        toolName: 'schedule',
        stateStartedAt: T0 - 300_000
      }
    ]
  },
  {
    worktreeId: 'r::C:/w/old',
    repo: 'acme-tools',
    displayName: 'old-branch',
    status: 'inactive',
    address: { worktree: 'identity:wt2:local:old' },
    agents: [
      {
        paneKey: 'structured-agent-session-old-sid:o',
        address: 'orca_session_id:old-sid',
        orcaSessionId: 'old-sid',
        state: 'done',
        agentType: 'codex',
        conversationName: 'Старая задача',
        stateStartedAt: T0 - 86_400_000
      }
    ]
  },
  {
    worktreeId: 'r::C:/w/coel',
    repo: 'acme-tools',
    displayName: 'coelacanth',
    branch: 'refs/heads/purp1le/u2-4c-integrate',
    path: 'C:/w/coel',
    status: 'inactive',
    address: { worktree: 'identity:wt2:local:coel' },
    agents: [
      {
        paneKey: 'structured-agent-session-coel-sid:k',
        address: 'orca_session_id:coel-sid',
        orcaSessionId: 'coel-sid',
        state: 'done',
        agentType: 'antigravity',
        conversationName: 'Antigravity Chat',
        taskTitle: 'О2: U2-4c — «Починить» в UI, #281 к вливанию',
        stateStartedAt: T0 - 7_200_000
      }
    ]
  },
  {
    worktreeId: 'r::C:/w/sa',
    repo: 'side-app',
    displayName: 'main',
    isMainWorktree: true,
    path: 'C:/w/sa',
    status: 'active',
    address: { worktree: 'identity:wt2:local:sa' },
    agents: [
      {
        paneKey: 'tab-sa:pane-1',
        address: 'term_sa',
        orcaSessionId: 'sa-sid',
        state: 'waiting',
        agentType: 'codex',
        conversationName: 'Граф кодовой базы',
        stateStartedAt: T0 - 60_000
      }
    ]
  }
]

export const LOCAL_DISPATCHES: RawDispatch[] = [
  { taskId: 'task_ci', runId: 'run_local', agentTerminalHandle: null, coordinatedFrom: null, resource: null },
  { taskId: 'task_sg', runId: 'run_retro', agentTerminalHandle: 'sw_1', coordinatedFrom: null, resource: { endpointIncarnation: 'structured:sg-sid' } }
]

export const REMOTE_DISPATCHES: RawDispatch[] = [
  { taskId: 'task_ci', runId: 'run_remote_mirror', agentTerminalHandle: 'sw_2', coordinatedFrom: 'laptop', resource: { endpointIncarnation: 'structured:ci-sid' } }
]

export const BOT_CARDS: BotCard[] = [
  { bot: 'Planner', number: 17, title: 'Ускорить проверки на GitHub', status: 'needs_you', question: 'Вливать сейчас?', updatedAt: T0 },
  { bot: 'Planner', number: 12, title: 'Обновление 2', status: 'waiting', question: null, updatedAt: T0 - 1000 }
]

/** Вкладки сервера: у агента side-app заголовок окна оболочки, а не задачи. */
export const REMOTE_TERMINALS: RawTerminal[] = [
  { handle: 'term_sa', title: 'Администратор: C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', agent: 'codex', worktreePath: 'C:\\w\\sa' }
]

/** Почта Orca на ноутбуке: Planner переписывается с оркестратором (напрямую и через прогон). */
export const MAIL: RawMail[] = [
  { from: 'orca_session_id:bot-plan-sid', to: 'term_orch', at: T0 - 3_600_000 },
  { from: 'term_orch', to: 'orca_session_id:bot-plan-sid', at: T0 - 3_000_000 },
  { from: 'orca_session_id:bot-plan-sid', to: 'run:run_local', at: T0 - 600_000 },
  // Старше суток — не считается.
  { from: 'orca_session_id:bot-review-sid', to: 'term_orch', at: T0 - 3 * 86_400_000 }
]

/** История сессий ноутбука (`agent.listSessions`). */
export const SESSIONS: RawSession[] = [
  { sessionId: 'cl-orch', agent: 'claude', title: 'Orca orchestration check', workspaceId: 'identity:wt2:local:hq', createdAt: T0 - 2 * 86_400_000, updatedAt: T0, totalTokens: 9_000_000, running: true },
  { sessionId: 'cl-sg', agent: 'claude', title: 'Swarm Graph: первая версия', workspaceId: 'identity:wt2:local:sg', createdAt: T0 - 3_600_000, updatedAt: T0, totalTokens: 1_200_000, running: true },
  { sessionId: 'cl-plan', agent: 'claude', title: 'Home', workspaceId: 'folder:bot-plan', createdAt: T0 - 5 * 86_400_000, updatedAt: T0 - 600_000, totalTokens: 400_000, running: true },
  { sessionId: 'ag-x', agent: 'antigravity', title: 'Home', workspaceId: 'folder:bot-review', createdAt: T0 - 86_400_000, updatedAt: T0, totalTokens: 0, running: true }
]

/** Ответы CLI для подменённого запуска в тестах воркера. */
export function fakeCli(args: string[]): unknown {
  const env = args.includes('--environment') ? args[args.indexOf('--environment') + 1] : null
  const key = `${args[0]} ${args[1]}`
  if (key === 'environment list') return { environments: [{ id: 'env-pc', name: 'gpu-box', endpoints: ['secret'] }, { id: 'env-mb', name: 'mini' }] }
  if (key === 'worktree ps') {
    if (env === 'mini') throw Object.assign(new Error('host did not answer'), { code: 'remote_runtime_unavailable' })
    return { worktrees: env ? REMOTE_WORKTREES : LOCAL_WORKTREES }
  }
  if (key === 'orchestration worker-list') return { workers: env ? REMOTE_DISPATCHES : LOCAL_DISPATCHES }
  if (key === 'orchestration run-show') {
    const id = args[args.indexOf('--id') + 1]
    return { run: { id, coordinator_handle: id === 'run_local' ? 'term_orch' : null } }
  }
  if (key === 'bot list') return { bots: [{ name: 'Planner' }, { name: 'Reviewer' }] }
  if (key === 'bot item') {
    const bot = args[args.indexOf('--bot') + 1]
    return { items: BOT_CARDS.filter((c) => c.bot === bot).map((c) => ({ ...c, question: c.question ? { text: c.question } : null })) }
  }
  if (key === 'terminal switch' || key === 'worktree activate') return { ok: true }
  if (key === 'terminal list') {
    return { terminals: env ? REMOTE_TERMINALS.map((t) => ({ handle: t.handle, title: t.title, agentIdentity: t.agent, worktreePath: t.worktreePath })) : [] }
  }
  if (key === 'orchestration inbox') {
    return { messages: env ? [] : MAIL.map((m) => ({ from_handle: m.from, to_handle: m.to, created_at: new Date(m.at).toISOString(), body: 'не читаем' })) }
  }
  if (key === 'account list') return ACCOUNTS
  if (key === 'agent read') {
    const id = args[args.indexOf('--id') + 1]
    const limit = Number(args[args.indexOf('--limit') + 1])
    const all = (env ? REMOTE_READ : LOCAL_READ)[id]
    if (!all) throw new Error(`unknown session ${id}`)
    return { orcaSessionId: id, state: all.state, entries: all.entries.slice(-limit), limited: all.entries.length > limit }
  }
  if (args[0] === 'search') {
    return { hits: [{ sessionId: 'cl-orch', structuredSession: null, evidence: { snippet: 'запустил [[воркера]] на ПК', role: 'assistant', timestamp: new Date(T0 - 86_400_000).toISOString() } }] }
  }
  if (key === 'agent launch') return { outcome: { kind: 'terminal', handle: 'term_svc', paneKey: 'tab-svc:pane-1' } }
  if (key === 'agent list') return { agents: [{ paneKey: 'tab-svc:pane-1', orcaSessionId: 'svc-sid', state: 'done' }] }
  if (key === 'terminal close' || key === 'account select') return { ok: true }
  if (key === 'worktree set' || key === 'chat rename' || key === 'terminal rename') return { ok: true }
  // Сборщик на сервере по умолчанию не установлен (как сейчас на gpu-box).
  if (key === 'plugin dev') throw Object.assign(new Error('That is not a loaded development plugin.'), { code: 'plugin_not_found' })
  throw new Error(`неожиданная команда ${args.join(' ')}`)
}

/** Ответ `orca account list` (только `rateLimits`; почт в учебных данных нет). */
export const ACCOUNTS = {
  claude: {
    activeAccountId: 'acc-1-aaaa1111',
    accounts: [
      { id: 'acc-1-aaaa1111', email: 'a@example.invalid', organizationName: "a@example.invalid's Organization" },
      { id: 'acc-2-bbbb2222', email: 'b@example.invalid', organizationName: 'Студия' }
    ]
  },
  codex: { accounts: [], activeAccountId: null, systemDefault: { hasAuth: true } },
  antigravityAccounts: {},
  inactiveClaudeAccounts: [{ accountId: 'acc-2-bbbb2222', rateLimits: { planType: 'max_20x' } }],
  rateLimits: {
    claude: {
      provider: 'claude',
      session: { usedPercent: 36, windowMinutes: 300, resetsAt: T0 + 3 * 3600_000 },
      weekly: { usedPercent: 11, windowMinutes: 10080, resetsAt: T0 + 5 * 86400_000 },
      monthly: null,
      updatedAt: T0,
      error: null,
      status: 'ok',
      planType: 'max_5x'
    },
    codex: {
      provider: 'codex',
      session: null,
      weekly: { usedPercent: 100, windowMinutes: 10080, resetsAt: T0 + 4 * 86400_000 },
      updatedAt: T0,
      error: null,
      status: 'ok',
      planType: 'promax'
    },
    grok: { provider: 'grok', session: null, weekly: null, updatedAt: T0, error: 'Not signed in', status: 'unavailable' },
    claudeTarget: { runtime: 'host', wslDistro: null }
  }
}

type ReadLog = { state: string; entries: { kind: string; role?: string; text?: string; name?: string; state?: string }[] }

/** Переписка сессий (`orca agent read`): выдуманная. */
export const LOCAL_READ: Record<string, ReadLog> = {
  'orch-sid': {
    state: 'working',
    entries: [
      ...Array.from({ length: 40 }, (_, i) => ({ kind: 'message', role: i % 2 ? 'assistant' : 'user', text: `Ранняя запись ${i + 1}` })),
      { kind: 'message', role: 'user', text: 'Запусти воркера на ПК для CI.' },
      { kind: 'tool', name: 'Bash', state: 'done' },
      { kind: 'tool', name: 'Bash', state: 'done' },
      { kind: 'tool', name: 'Read', state: 'done' },
      { kind: 'message', role: 'assistant', text: '**Запустил** воркера на ПК.\n- поручение `task_ci`\n- жду ответа' }
    ]
  },
  'sg-sid': { state: 'blocked', entries: [{ kind: 'message', role: 'user', text: 'Сделай холст роя.' }, { kind: 'message', role: 'assistant', text: 'Нужно разрешение на запись файла.' }] },
  'bot-plan-sid': { state: 'done', entries: [{ kind: 'message', role: 'assistant', text: 'Принёс решение карточкой.' }] },
  'bot-review-sid': { state: 'done', entries: [] },
  'svc-sid': {
    state: 'done',
    entries: [
      { kind: 'message', role: 'user', text: 'Сводка роя Swarm Graph …' },
      { kind: 'message', role: 'assistant', text: '> Рой доводит CI до зелёного\n> Холст роя ждёт разрешения\n## Acme\n+ запущен воркер на ПК\n? разрешить запись файла холсту' }
    ]
  }
}

export const REMOTE_READ: Record<string, ReadLog> = {
  'ci-sid': { state: 'working', entries: [{ kind: 'message', role: 'user', text: 'Проверь запасной путь CI.' }, { kind: 'tool', name: 'schedule', state: 'running' }] },
  'sa-sid': { state: 'waiting', entries: [{ kind: 'message', role: 'assistant', text: 'Граф готов, смотреть?' }] },
  'old-sid': { state: 'done', entries: [] },
  'coel-sid': { state: 'done', entries: [] }
}
