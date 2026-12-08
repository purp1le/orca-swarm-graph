// Prints the demo snapshot, demo cards, demo images and the addon views as JSON (for scripts/shots.py). Run with bun:
//   bun scripts/demo-data.ts en
// Everything is made up (src/demo.ts); the addon views come from the same pure functions the worker uses.
import { join } from 'node:path'
import { DEMO_PROJECT } from '../src/cards'
import type { CleanupRow, CleanupView } from '../src/cleanup'
import { costView } from '../src/cost'
import { buildDigest } from '../src/digest'
import { DEMO_SERVER, demoCards, demoRaw, demoSnapshot } from '../src/demo'
import { forecastView, recordSamples, type SampleStore } from '../src/forecast'
import { getLang, setLang } from '../src/i18n'
import type { Mark, MarksView } from '../src/marks'
import { markCard } from '../src/marks'
import type { AccountsView, Card, Snapshot } from '../src/protocol'
import type { TaskView } from '../src/taskview'

const lang = process.argv[2] === 'ru' ? 'ru' : 'en'
setLang(lang)
const L = (en: string, ru: string): string => (getLang() === 'ru' ? ru : en)
const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const root = join(import.meta.dir, '..')
const now = Date.now()
const snap: Snapshot = { ...demoSnapshot(now), options: { lang, accountSync: false, demo: false, summaryOn: true } as Snapshot['options'] }
const cards = demoCards(root)
const images: Record<string, string> = {}
for (const c of cards.cards) {
  for (const p of c.compare?.pairs ?? []) for (const i of [p.before, p.after]) images[i.hash] = cards.image(i.hash)?.toString('base64') ?? ''
  for (const w of c.run?.worseItems ?? []) for (const i of [w.before, w.after]) if (i) images[i.hash] = cards.image(i.hash)?.toString('base64') ?? ''
}
const view = { cards: cards.cards, passports: {}, store: '', inbox: '', demo: 'Demo', notes: [], at: now }

// ---------- stuck agents: one waits for a permission too long, one repeats the same command ----------
const stuck: Snapshot = structuredClone(snap)
for (const n of stuck.nodes) {
  if (n.id === 'local|demo-onb') Object.assign(n, { stuck: true, stuckWhy: { kind: 'permission', minutes: 14 } })
  if (n.id === `${DEMO_SERVER}|demo-search`) Object.assign(n, { stuck: true, stuckWhy: { kind: 'loop', count: 5, what: 'npm run index' } })
  if (n.id === 'local|demo-limits' || n.id === 'local|demo-icons') n.dispatchTask = n.id === 'local|demo-limits' ? 'task_demo_limits' : 'task_demo_icons'
}
const task = (nodeId: string, v: Partial<TaskView>): TaskView => ({ nodeId, taskId: null, title: null, status: null, spec: null, report: null, error: null, ...v })
const tasks: Record<string, TaskView> = {
  'local|demo-limits': task('local|demo-limits', {
    taskId: 'task_demo_limits',
    title: L('API: rate limits for public endpoints', 'API: лимиты для публичных эндпоинтов'),
    status: 'dispatched',
    spec: L(
      'Add per-key rate limits to the public API.\n\n- 100 requests per minute per key, 1000 for partner keys.\n- Answer 429 with `Retry-After`.\n- Limits live in `config/limits.yaml`, no code change to adjust them.\n\nDone when: tests green, a short note in the report on how to change a limit.',
      'Добавь лимиты по ключу в публичный API.\n\n- 100 запросов в минуту на ключ, 1000 для ключей партнёров.\n- Ответ 429 с `Retry-After`.\n- Лимиты лежат в `config/limits.yaml`, менять их без правки кода.\n\nГотово, когда: тесты зелёные, в отчёте коротко — как поменять лимит.'
    )
  }),
  'local|demo-icons': task('local|demo-icons', {
    taskId: 'task_demo_icons',
    title: L('App: redraw the icon set', 'Приложение: перерисовать значки'),
    status: 'completed',
    spec: L('Redraw the toolbar icons on the 24 px grid and compare before and after.', 'Перерисуй значки панели на сетке 24 px и сравни до и после.'),
    report: {
      subject: L('Icon set redrawn: 18 icons, before/after card posted', 'Значки перерисованы: 18 штук, карточка «до и после» в ленте'),
      body: L(
        'All toolbar icons are on the 24 px grid now, strokes are 1.5 px.\n\n- The empty-state picture was redrawn as well.\n- Two icons (share, export) look heavier than before: marked in the card, waiting for your look.',
        'Все значки панели теперь на сетке 24 px, толщина линий 1,5 px.\n\n- Картинка пустого экрана тоже перерисована.\n- Два значка (поделиться, экспорт) стали тяжелее прежних: отмечены в карточке, ждут твоего взгляда.'
      ),
      outcome: 'succeeded',
      at: now - 25 * MIN,
      files: 21
    }
  })
}
const read = (nodeId: string) => {
  const n = stuck.nodes.find((x) => x.id === nodeId)
  return {
    nodeId,
    title: n?.title ?? '',
    hostLabel: stuck.hosts.find((h) => h.id === n?.host)?.label ?? '',
    shell: 'claude',
    shellLabel: 'Claude Code',
    local: n?.host === 'local',
    state: n?.state ?? 'done',
    entries: [{ kind: 'message', role: 'assistant', text: L('Done, the card is in the feed.', 'Готово, карточка в ленте.') }],
    limit: 30,
    more: false,
    error: null
  }
}

// ---------- digest: the morning card on top of the feed ----------
const forDigest: Card[] = cards.cards.map((c) => (c.project === DEMO_PROJECT ? { ...c, project: 'atlas' } : c))
const body = buildDigest({ now, since: now - DAY, first: false, snap: stuck, cards: forDigest, tokens: { spent: 9_870_000, basis: 'ledger', partial: false } })
const digestCard: Card = {
  id: 'digest:demo',
  ver: 1,
  versions: 1,
  at: now - 2 * HOUR,
  firstAt: now - 2 * HOUR,
  host: 'local',
  type: 'digest',
  project: '',
  title: '',
  from: { name: 'Swarm Graph', shell: null, workspace: null, host: 'local', hostLabel: L('laptop', 'ноутбук'), session: null },
  reply: null,
  links: [],
  owner: false,
  step: null,
  answer: null,
  waiting: false,
  digest: body
} as Card
const digestView = { ...view, cards: [digestCard, ...cards.cards] }

// ---------- limit forecast and cost: an hour of samples, tokens per workspace ----------
const accounts = snap.accounts as AccountsView
const ramp = (k: number): AccountsView => ({
  ...accounts,
  rows: accounts.rows.map((r) => ({
    ...r,
    cells: Object.fromEntries(Object.entries(r.cells).map(([h, c]) => [h, { ...c, windows: c.windows.map((w) => ({ ...w, used: Math.max(0, Math.round(w.used * k)) })) }]))
  }))
})
let store: SampleStore = {}
for (let i = 0; i <= 12; i++) store = recordSamples(store, ramp(0.72 + (0.28 * i) / 12), now - (60 - i * 5) * MIN).store
const raw = demoRaw(now)
const wsOf = (list: typeof raw.worktrees.local, id: string) => list.find((w) => w.agents?.some((a) => a.orcaSessionId === id))?.address?.worktree ?? null
const hist = (list: typeof raw.worktrees.local, ss: typeof raw.sessions.local) => ss.map((s) => ({ sessionId: s.sessionId, workspaceId: wsOf(list, s.sessionId), totalTokens: s.totalTokens }))
const costHosts = [
  { host: 'local', label: L('laptop', 'ноутбук'), worktrees: raw.worktrees.local },
  { host: DEMO_SERVER, label: DEMO_SERVER, worktrees: raw.worktrees.remote }
]
const limitCost = {
  forecast: forecastView(store, accounts, now, 15),
  cost: costView({ nodes: snap.nodes, hosts: costHosts, history: { local: hist(raw.worktrees.local, raw.sessions.local), [DEMO_SERVER]: hist(raw.worktrees.remote, raw.sessions.remote) }, price: null })
}

// ---------- marks on the icon card: one sent, two waiting to be sent ----------
const iconCard = cards.cards.find((c) => c.id === 'demo-icons') as Card
const mc = markCard({ ...iconCard, reply: 'term_demo_icons' })
const mark = (uid: string, pair: number, shape: Mark['shape'], text: string, sentAt: number | null): Mark =>
  ({ uid, card: iconCard.id, ver: iconCard.ver, pair, side: 'after', image: iconCard.compare!.pairs[pair].after.hash, shape, text, sentAt, at: now - 20 * MIN }) as Mark
const marks: Mark[] = [
  mark('m1', 0, { kind: 'rect', x: 0.78, y: 0.15, w: 0.18, h: 0.3 }, L('export arrow: off the 24 px grid', 'стрелка экспорта: сошла с сетки 24 px'), null),
  mark('m2', 0, { kind: 'path', points: [[0.8, 0.62], [0.86, 0.56], [0.92, 0.56], [0.96, 0.64], [0.95, 0.76], [0.88, 0.8], [0.81, 0.76], [0.79, 0.68], [0.8, 0.62]] }, L('signal icon: arcs too thin, use 1.5 px', 'значок сигнала: дуги тонкие, нужна линия 1,5 px'), null),
  mark('m3', 1, { kind: 'rect', x: 0.3, y: 0.3, w: 0.4, h: 0.3 }, L('empty state: good', 'пустой экран: хорошо'), now - 3 * HOUR)
]
const marksView = (card: string | undefined): MarksView => ({
  counts: { [iconCard.id]: { total: marks.length, unsent: marks.filter((m) => !m.sentAt).length } },
  replyable: [iconCard.id],
  card: card === iconCard.id ? mc : null,
  marks: card === iconCard.id ? marks : [],
  stale: 0
})
const marksCardsView = { ...view, cards: cards.cards.map((c) => (c.id === iconCard.id ? { ...c, reply: 'term_demo_icons' } : c)) }

// ---------- cleanup: what can go and what stays, with reasons ----------
const row = (o: Partial<CleanupRow> & { name: string; project: string }): CleanupRow => ({
  id: `identity:${o.project}-${o.name}`,
  branch: `feature/${o.name.toLowerCase().replace(/\W+/g, '-')}`,
  shell: 'claude',
  lastActive: now - 10 * DAY,
  outcome: null,
  outcomeFrom: null,
  merge: null,
  ahead: null,
  size: null,
  sizeMore: false,
  keep: null,
  detail: null,
  ...o
})
const cleanup: CleanupView = {
  idleDays: 7,
  at: now,
  hosts: [
    {
      host: 'local',
      hostLabel: L('laptop', 'ноутбук'),
      status: 'ok',
      note: null,
      rows: [
        row({ name: 'csv-export', project: 'atlas-app', lastActive: now - 23 * DAY, outcome: L('CSV export is done: 14 tests green, PR merged.', 'Экспорт в CSV готов: 14 тестов зелёные, PR влит.'), outcomeFrom: 'agent', merge: 'pr-merged', size: 412 * 1024 ** 2 }),
        row({ name: 'dark-theme', project: 'atlas-app', shell: 'codex', lastActive: now - 15 * DAY, outcome: L('Dark theme tokens moved to one file.', 'Токены тёмной темы собраны в один файл.'), outcomeFrom: 'agent', merge: 'merged', size: 1.6 * 1024 ** 3, sizeMore: true }),
        row({ name: 'retry-queue', project: 'atlas-api', lastActive: now - 9 * DAY, outcome: 'Add retry with backoff to the queue worker', outcomeFrom: 'commit', merge: 'ahead', ahead: 2, size: 88 * 1024 ** 2 }),
        row({ name: 'main', project: 'atlas-app', keep: 'main', lastActive: now - DAY }),
        row({ name: 'onboarding', project: 'atlas-app', keep: 'live', lastActive: now }),
        row({ name: 'rate-limits', project: 'atlas-api', shell: 'codex', keep: 'live', lastActive: now }),
        row({ name: 'old-spike', project: 'atlas-app', keep: 'terminal', lastActive: now - 40 * DAY }),
        row({ name: 'schema', project: 'atlas-api', keep: 'dirty', detail: '3', lastActive: now - 30 * DAY }),
        row({ name: 'search-ui', project: 'atlas-site', keep: 'recent', lastActive: now - 2 * DAY })
      ]
    },
    {
      host: DEMO_SERVER,
      hostLabel: DEMO_SERVER,
      status: 'ok',
      note: null,
      rows: [
        row({ name: 'backfill', project: 'atlas-api', lastActive: now - 31 * DAY, outcome: L('Backfill finished, 1.2M rows checked, no gaps.', 'Догрузка закончена, 1,2 млн строк проверены, пропусков нет.'), outcomeFrom: 'agent', merge: 'merged', size: 2.3 * 1024 ** 3 }),
        row({ name: 'load-test', project: 'atlas-api', keep: 'live', lastActive: now })
      ]
    }
  ]
}

const out = {
  snap,
  cards: view,
  images,
  addons: { stuck, tasks, read: Object.fromEntries(Object.keys(tasks).map((id) => [id, read(id)])), digest: digestView, limitCost, marks: { all: marksView(undefined), card: marksView(iconCard.id), cards: marksCardsView }, cleanup }
}
process.stdout.write(JSON.stringify(out))
