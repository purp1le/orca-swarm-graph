// Дополнение В: демо-данные для тестов и снимков сводки. Всё выдумано: компьютеры, проекты, сессии.
import type { Card, CardAnswer, Snapshot, SwarmNode } from './protocol'

/** 8 декабря 2026, 09:00 по местному времени. */
export function demoNow(): number {
  return new Date(2026, 11, 8, 9, 0, 0, 0).getTime()
}

const H = 3_600_000

function node(p: Partial<SwarmNode> & Pick<SwarmNode, 'id' | 'title' | 'state'>): SwarmNode {
  return {
    kind: 'agent',
    role: 'worker',
    shell: 'claude',
    shellLabel: 'Claude',
    monitoring: false,
    needsYou: false,
    needsReason: null,
    host: 'local',
    hostLabel: 'ноутбук',
    project: 'Atlas',
    workspace: 'atlas',
    groupId: 'other',
    parentId: null,
    parentVia: null,
    task: null,
    chat: null,
    lastPrompt: null,
    lastReply: null,
    tool: null,
    toolInput: null,
    stateSince: null,
    updatedAt: null,
    finished: false,
    stuck: false,
    session: null,
    historyId: null,
    surface: 'chat',
    service: false,
    dispatchTask: null,
    open: { host: 'local' },
    tokens: null,
    tokensToday: null,
    ...p
  }
}

export function demoSnapshot(now = demoNow()): Snapshot {
  const nodes: SwarmNode[] = [
    node({ id: 'local|s-export', title: 'Экспорт в PDF', state: 'working', session: 's-export', stateSince: now - 2 * H, updatedAt: now - 60_000 }),
    node({ id: 'local|s-api', title: 'Тесты API', state: 'done', session: 's-api', stateSince: now - 5 * H, updatedAt: now - 5 * H }),
    node({ id: 'local|s-build', title: 'Сборка релиза', state: 'working', session: 's-build', stuck: true, stateSince: now - 3 * H, updatedAt: now - 2 * H }),
    node({ id: 'local|s-review', title: 'Обзор правок', state: 'waiting', needsYou: true, needsReason: 'просит разрешение', session: 's-review', project: 'Beacon', workspace: 'beacon', stateSince: now - H }),
    node({ id: 'server-a|s-migrate', title: 'Миграция базы', state: 'done', shell: 'codex', shellLabel: 'Codex', host: 'server-a', hostLabel: 'server-a', project: 'Beacon', workspace: 'beacon', session: 's-migrate', stateSince: now - 9 * H }),
    node({ id: 'server-a|s-icons', title: 'Набор иконок', state: 'working', shell: 'antigravity', shellLabel: 'Antigravity', host: 'server-a', hostLabel: 'server-a', project: 'Beacon', workspace: 'beacon', session: 's-icons', stateSince: now - H, updatedAt: now - 120_000 }),
    node({ id: 'local|s-old', title: 'Старая ветка', state: 'done', session: 's-old', stateSince: now - 40 * H, finished: true }),
    node({ id: 'local|s-digest', title: 'Сводка роя', state: 'done', session: 's-svc', service: true, stateSince: now - H })
  ]
  const win = (label: string, used: number, resetsAt: number | null = null) => ({ label, used, resetsAt })
  return {
    version: 1,
    at: now,
    hosts: [
      { id: 'local', label: 'ноутбук', ok: true, error: null, at: now },
      { id: 'server-a', label: 'server-a', ok: true, error: null, at: now },
      { id: 'server-b', label: 'server-b', ok: false, error: 'нет связи', at: null }
    ],
    groups: [{ id: 'other', name: 'Остальное', projects: [], working: 3, waiting: 1, finished: 1, seenProjects: ['Atlas', 'Beacon'] }],
    nodes,
    edges: [],
    direction: { source: 'plan-file', sourceLabel: '', summary: null, plans: [], error: null, at: null },
    botCards: [],
    asks: [],
    projects: ['Atlas', 'Beacon'],
    counts: { working: 3, waiting: 1, finished: 1, total: nodes.length },
    dropped: 0,
    tokens: [
      { host: 'local', label: 'ноутбук', today: 1_840_000, since: null, note: null },
      { host: 'server-a', label: 'server-a', today: 620_000, since: null, note: null }
    ],
    pins: [],
    renames: { auto: false, log: [], pending: [] },
    summary: { enabled: false, model: '', periodMin: 15, text: null, at: null, passAt: null, read: 0, changed: 0, tokens: null, running: false, error: null, nextAt: null },
    limits: [],
    accounts: {
      hosts: [
        { host: 'local', label: 'ноутбук', status: 'ok', note: null, at: now },
        { host: 'server-a', label: 'server-a', status: 'ok', note: null, at: now },
        { host: 'server-b', label: 'server-b', status: 'offline', note: null, at: null }
      ],
      rows: [
        {
          key: 'demo-claude',
          provider: 'claude',
          label: 'Демо · Max',
          cells: { local: { active: true, plan: 'Max', left: 18, window: '5 ч', windows: [win('5 ч', 82, now + 2 * H), win('неделя', 41)], note: null } }
        },
        {
          key: 'demo-codex',
          provider: 'codex',
          label: 'Демо · Pro',
          cells: { 'server-a': { active: true, plan: 'Pro', left: 6, window: 'неделя', windows: [win('5 ч', 12), win('неделя', 94, now + 30 * H)], note: null } }
        }
      ]
    }
  }
}

function card(p: Partial<Card> & Pick<Card, 'id' | 'type' | 'title' | 'at'>): Card {
  return {
    ver: 1,
    versions: 1,
    firstAt: p.at,
    host: 'local',
    project: 'Atlas',
    from: { name: 'агент', shell: 'claude', workspace: 'atlas', host: 'local', hostLabel: 'ноутбук', session: null },
    reply: null,
    links: [],
    owner: false,
    step: null,
    answer: null,
    waiting: false,
    ...p
  }
}

export function demoCards(now = demoNow()): Card[] {
  const failed: CardAnswer = { at: now - 4 * H, choice: 'PNG', text: '', delivered: false, deliveryNote: 'агент закрыт', to: 'term_demo' }
  return [
    card({ id: 'export-format', type: 'decision', title: 'Формат экспорта', at: now - 3 * H, owner: true, waiting: true, decision: { question: 'PDF или HTML?', options: ['PDF', 'HTML'], recommended: 'PDF', loses: 'HTML без печати.' } }),
    card({ id: 'icons-look', type: 'run', title: 'Иконки против прошлого набора', project: 'Beacon', at: now - 2 * H, owner: true, waiting: true, run: { suite: 'иконки', variant: 'v2', better: 14, same: 3, worse: 2, worseItems: [{ name: 'стрелка', card: null, before: null, after: null }, { name: 'шестерня', card: null, before: null, after: null }] } }),
    card({ id: 'engine-pick', type: 'decision', title: 'Формат иконок', at: now - 6 * H, owner: true, waiting: false, answer: failed, decision: { question: 'PNG или SVG?', options: ['PNG', 'SVG'], recommended: 'PNG', loses: 'Медленнее.' } }),
    card({ id: 'licenses', type: 'deferred', title: 'Лицензии шрифтов', at: now - 7 * H, deferred: { by: 'оркестратор', since: '2026-12-07', why: 'Сначала экспорт.' } }),
    card({ id: 'dark-theme', type: 'deferred', title: 'Тёмная тема отчёта', project: 'Beacon', at: now - 10 * H, deferred: { by: 'оркестратор', since: '2026-12-07', why: 'После релиза.' } }),
    card({ id: 'old-deferred', type: 'deferred', title: 'Старое отложенное', at: now - 50 * H, deferred: { by: 'оркестратор', since: '2026-12-06', why: 'Давно.' } })
  ]
}
