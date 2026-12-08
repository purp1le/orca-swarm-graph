// Дополнение Б: демо-данные для тестов, сценария проверки панели и снимков. Всё выдумано:
// компьютеры «ноутбук» и «server-1», проект «demo-app», никаких настоящих имён, путей и адресов.
import type { RawDispatch, RawHost, RawWorktree } from './model'
import { buildSnapshot, DEFAULT_GROUPS } from './model'
import type { GroupConfig, Snapshot } from './protocol'
import { detectStuck, historySignals, STUCK_DEFAULTS, type TrailStep } from './stuck'
import { taskViewOf, parseTasks, type TaskView } from './taskview'

export const DEMO_T = 1_796_700_000_000
const MIN = 60_000

const agent = (sid: string, extra: Record<string, unknown>) => ({
  paneKey: `structured-agent-session-${sid}:p`,
  address: `orca_session_id:${sid}`,
  orcaSessionId: sid,
  agentType: 'claude',
  ...extra
})

export const DEMO_LOCAL: RawWorktree[] = [
  {
    worktreeId: 'demo-main',
    repo: 'demo-app',
    displayName: 'main',
    status: 'working',
    address: { worktree: 'identity:demo-main' },
    agents: [
      { paneKey: 'tab-coord:pane-1', address: 'term_coord', orcaSessionId: 'coord-sid', state: 'working', workingMode: 'monitoring', agentType: 'claude', taskTitle: 'Релиз 2.4: координатор', toolName: 'Bash', toolInput: 'orca orchestration check', stateStartedAt: DEMO_T - 90 * MIN, updatedAt: DEMO_T - MIN }
    ]
  },
  {
    worktreeId: 'demo-export',
    repo: 'demo-app',
    displayName: 'export-csv',
    status: 'working',
    address: { worktree: 'identity:demo-export' },
    agents: [agent('w-export', { state: 'working', taskTitle: 'Экспорт отчётов в CSV', toolName: 'Read', toolInput: 'src/report.ts', stateStartedAt: DEMO_T - 80 * MIN, updatedAt: DEMO_T - 47 * MIN })]
  },
  {
    worktreeId: 'demo-parser',
    repo: 'demo-app',
    displayName: 'parser-tests',
    status: 'working',
    address: { worktree: 'identity:demo-parser' },
    agents: [agent('w-parser', { state: 'working', taskTitle: 'Починить тесты парсера', toolName: 'Bash', toolInput: 'npm test -- parser', stateStartedAt: DEMO_T - 40 * MIN, updatedAt: DEMO_T - MIN })]
  },
  {
    worktreeId: 'demo-docs',
    repo: 'demo-app',
    displayName: 'docs-en',
    status: 'working',
    address: { worktree: 'identity:demo-docs' },
    agents: [agent('w-docs', { state: 'working', taskTitle: 'Перевести справку на английский', toolName: 'Edit', toolInput: 'docs/guide.md', stateStartedAt: DEMO_T - 200 * MIN, updatedAt: DEMO_T - 2 * MIN })]
  },
  {
    worktreeId: 'demo-deps',
    repo: 'demo-app',
    displayName: 'deps',
    status: 'working',
    address: { worktree: 'identity:demo-deps' },
    agents: [agent('w-deps', { state: 'blocked', taskTitle: 'Обновить зависимости', toolName: 'Bash', toolInput: 'npm install --save-exact', stateStartedAt: DEMO_T - 26 * MIN, updatedAt: DEMO_T - 26 * MIN })]
  },
  {
    worktreeId: 'demo-notes',
    repo: 'demo-app',
    displayName: 'release-notes',
    status: 'working',
    address: { worktree: 'identity:demo-notes' },
    agents: [agent('w-notes', { state: 'working', taskTitle: 'Заметки к релизу 2.4', toolName: 'Write', toolInput: 'CHANGELOG.md', stateStartedAt: DEMO_T - 12 * MIN, updatedAt: DEMO_T - MIN })]
  },
  {
    worktreeId: 'demo-cache',
    repo: 'demo-app',
    displayName: 'cache-study',
    status: 'working',
    address: { worktree: 'identity:demo-cache' },
    agents: [agent('s-cache', { state: 'working', taskTitle: 'Разобраться с кешем сборки', toolName: 'Grep', toolInput: 'cacheKey', stateStartedAt: DEMO_T - 15 * MIN, updatedAt: DEMO_T - MIN })]
  }
]

export const DEMO_REMOTE: RawWorktree[] = [
  {
    worktreeId: 'demo-load',
    repo: 'demo-app',
    displayName: 'load-test',
    status: 'working',
    address: { worktree: 'identity:demo-load' },
    agents: [agent('w-load', { state: 'working', agentType: 'codex', taskTitle: 'Нагрузочный прогон API', toolName: 'Bash', toolInput: 'curl -s localhost:8080/health', stateStartedAt: DEMO_T - 60 * MIN, updatedAt: DEMO_T - 3 * MIN })]
  }
]

const row = (taskId: string, sid: string, runId = 'run_demo'): RawDispatch => ({ taskId, runId, agentTerminalHandle: `sw_${sid}`, coordinatedFrom: null, resource: { endpointIncarnation: `structured:${sid}`, terminalHandle: null } })

export const DEMO_LOCAL_DISPATCHES: RawDispatch[] = [row('task_export', 'w-export'), row('task_parser', 'w-parser'), row('task_docs', 'w-docs'), row('task_deps', 'w-deps'), row('task_notes', 'w-notes')]
export const DEMO_REMOTE_DISPATCHES: RawDispatch[] = [{ ...row('task_load', 'w-load', 'run_demo_srv'), coordinatedFrom: 'laptop' }]

export const DEMO_GROUPS: GroupConfig[] = [
  { id: 'demo', name: 'Демо', projects: ['demo-app'] },
  ...DEFAULT_GROUPS.filter((g) => g.id === 'other')
]

const LONG_SPEC = [
  '# Экспорт отчётов в CSV',
  '',
  'Добавь в раздел «Отчёты» кнопку «Скачать CSV». Файл — те же столбцы, что в таблице, в том же порядке; разделитель — запятая, кодировка UTF-8 с BOM, чтобы открывался в табличных редакторах без настройки.',
  '',
  '- Даты — в формате ГГГГ-ММ-ДД, суммы — с точкой, без пробелов между разрядами.',
  '- Пустые ячейки — пустые, не «null».',
  '- Больше 50 000 строк — выгружать частями, не держать всё в памяти.',
  '- Кнопка недоступна, пока таблица грузится.',
  '',
  'Проверка: модульные тесты на экранирование кавычек и переводов строк; сквозной тест на выгрузку отчёта из демо-данных. Не трогай схему базы и общий модуль печати.',
  '',
  'Готово, когда: ветка `export-csv` с зелёными тестами, PR в черновике, в отчёте — что сделано и что осталось. Если формат дат в старых отчётах окажется другим — не чини молча, напиши в отчёте.'
].join('\n')

export const DEMO_TASKS = {
  tasks: [
    { id: 'task_export', task_title: 'Экспорт отчётов в CSV', spec: LONG_SPEC, status: 'dispatched', result: null },
    { id: 'task_parser', task_title: 'Починить тесты парсера', spec: 'Тесты парсера падают после обновления токенизатора. Найди причину и почини, не меняя публичный API парсера.', status: 'dispatched', result: null },
    { id: 'task_docs', task_title: 'Перевести справку', spec: 'Переведи docs/guide.md на английский; термины — по глоссарию в docs/terms.md.', status: 'dispatched', result: null },
    { id: 'task_deps', task_title: 'Обновить зависимости', spec: 'Обнови зависимости до последних минорных версий и прогони тесты.', status: 'dispatched', result: null },
    {
      id: 'task_notes',
      task_title: 'Заметки к релизу 2.4',
      spec: 'Собери заметки к релизу 2.4 из влитых PR: новое, исправлено, что сломается при обновлении.',
      status: 'completed',
      completed_at: '2026-12-08 09:40:00',
      result: JSON.stringify({
        provenance: 'worker_report',
        outcome: 'succeeded',
        subject: 'Заметки к 2.4 готовы: CHANGELOG.md',
        body: 'Собрал заметки из 14 влитых PR в CHANGELOG.md: 5 новых возможностей, 8 исправлений, одно несовместимое изменение (переименован параметр `limit` → `pageSize` в API отчётов) — вынес его в начало с примером замены.\n\nНе вошли два PR без описания; список — в конце файла с пометкой «уточнить».',
        filesModified: ['CHANGELOG.md'],
        completedAt: '2026-12-08T09:40:00Z'
      })
    }
  ]
}

export const DEMO_REMOTE_TASKS = { tasks: [{ id: 'task_load', task_title: 'Нагрузочный прогон API', spec: 'Прогони нагрузочный тест API на server-1: 200 запросов в секунду, 10 минут; отчёт — задержки p50/p95/p99.', status: 'dispatched', result: null }] }

/** История сессий (`agent read`): круг, ошибки подряд, сжатия. */
export const DEMO_READ: Record<string, { state: string; entries: unknown[] }> = {
  'w-parser': {
    state: 'working',
    entries: [
      { kind: 'message', role: 'user', text: 'Почини тесты парсера.' },
      ...Array.from({ length: 6 }, (_, i) => [
        { kind: 'message', role: 'assistant', text: `Попытка ${i + 1}: правлю токенизатор и запускаю тесты.` },
        { kind: 'tool', name: 'Bash', state: 'failed' }
      ]).flat()
    ]
  },
  'w-docs': {
    state: 'working',
    entries: [
      { kind: 'message', role: 'user', text: 'This session is being continued from a previous conversation that ran out of context.' },
      { kind: 'tool', name: 'Edit', state: 'completed' },
      { kind: 'message', role: 'user', text: 'This session is being continued from a previous conversation that ran out of context.' },
      { kind: 'tool', name: 'Edit', state: 'completed' },
      { kind: 'message', role: 'user', text: 'This session is being continued from a previous conversation that ran out of context.' },
      { kind: 'tool', name: 'Edit', state: 'running' }
    ]
  },
  'w-load': {
    state: 'working',
    entries: Array.from({ length: 4 }, () => [
      { kind: 'message', role: 'assistant', text: 'Жду, пока поднимется сервис, потом повторю прогон.' },
      { kind: 'tool', name: 'Bash', state: 'completed' }
    ]).flat()
  },
  'w-notes': { state: 'working', entries: [{ kind: 'message', role: 'assistant', text: 'Пишу заметки.' }] },
  'w-export': { state: 'working', entries: [{ kind: 'tool', name: 'Read', state: 'completed' }] },
  's-cache': { state: 'working', entries: [{ kind: 'tool', name: 'Grep', state: 'completed' }] }
}

/** Подменённый CLI на демо-данных (только команды чтения). */
export function demoCli(args: string[]): unknown {
  const env = args.includes('--environment') ? args[args.indexOf('--environment') + 1] : null
  const key = `${args[0]} ${args[1]}`
  if (key === 'environment list') return { environments: [{ id: 'env-1', name: 'server-1' }] }
  if (key === 'worktree ps') return { worktrees: env ? DEMO_REMOTE : DEMO_LOCAL }
  if (key === 'orchestration worker-list') return { workers: env ? DEMO_REMOTE_DISPATCHES : DEMO_LOCAL_DISPATCHES }
  if (key === 'orchestration run-show') return { run: { coordinator_handle: args[args.indexOf('--id') + 1] === 'run_demo' ? 'term_coord' : null } }
  if (key === 'orchestration task-list') return env ? DEMO_REMOTE_TASKS : DEMO_TASKS
  if (key === 'orchestration inbox') return { messages: [] }
  if (key === 'bot list') return { bots: [] }
  if (key === 'terminal list') return { terminals: [] }
  if (key === 'account list') return {}
  if (key === 'agent read') {
    const id = args[args.indexOf('--id') + 1]
    const r = DEMO_READ[id]
    if (!r) throw new Error(`unknown session ${id}`)
    return { orcaSessionId: id, state: r.state, entries: r.entries }
  }
  if (key === 'plugin dev') throw Object.assign(new Error('not a development plugin'), { code: 'plugin_not_found' })
  throw new Error(`неожиданная команда ${args.join(' ')}`)
}

export function demoHosts(): RawHost[] {
  return [
    { id: 'local', label: 'ноутбук', ok: true, error: null, at: DEMO_T, worktrees: DEMO_LOCAL, dispatches: DEMO_LOCAL_DISPATCHES, runCoordinators: { run_demo: 'term_coord' } },
    { id: 'server-1', label: 'server-1', ok: true, error: null, at: DEMO_T, worktrees: DEMO_REMOTE, dispatches: DEMO_REMOTE_DISPATCHES, runCoordinators: {} }
  ]
}

/** Снимок на демо-данных с разметкой «застрял» (как после прочтения истории). */
export function demoSnapshot(now = DEMO_T): Snapshot {
  const s = buildSnapshot({
    now,
    hosts: demoHosts(),
    botCards: [],
    groups: DEMO_GROUPS,
    direction: { source: 'plan-file', sourceLabel: '', summary: null, plans: [], error: null, at: null },
    version: 1
  })
  const trail: TrailStep[] = []
  return {
    ...s,
    nodes: s.nodes.map((n) => {
      const read = n.session ? DEMO_READ[n.session] : undefined
      const why = detectStuck(n, now, STUCK_DEFAULTS, trail, read ? historySignals(read, STUCK_DEFAULTS.loopRepeats) : null)
      return { ...n, stuck: why !== null, stuckWhy: why }
    })
  }
}

/** Ответы «Задание»/«Отчёт» для узлов демо-снимка. */
export function demoTaskViews(s: Snapshot): Record<string, TaskView> {
  const local = parseTasks(DEMO_TASKS)
  const remote = parseTasks(DEMO_REMOTE_TASKS)
  const out: Record<string, TaskView> = {}
  for (const n of s.nodes) {
    const t = n.dispatchTask ? (n.host === 'local' ? local : remote).get(n.dispatchTask) : undefined
    out[n.id] = t && n.dispatchTask ? taskViewOf(n.id, n.dispatchTask, t) : { nodeId: n.id, taskId: null, title: null, status: null, spec: null, report: null, error: null }
  }
  return out
}
