// Дополнение А: прогноз лимита и цена результата. Только демо-данные.
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as main from './worker'
import { fingerprint } from './collect'
import { costView, prOf, type CostHost } from './cost'
import { FORECAST, forecastView, forecastWindow, recordSamples, type SampleStore } from './forecast'
import { parsePrice, pickLang, strings } from './limitcost-strings'
import { setLang } from './i18n'
import { STRINGS } from './strings'
import { SAMPLES_KEY } from './limitcost'
import type { AccountsView, SwarmNode } from './protocol'
import { bubbleRowHtml, costListHtml, forecastHtml, forecastSentence, hintHtml, nodeCostParts } from '../editor/limitcost-view'

const MIN = 60_000
const H = 3600_000
const T = Date.UTC(2026, 0, 15, 9, 0, 0)
const nb = (S: ReturnType<typeof strings>) => new Proxy(S, { get: (o, k) => (typeof o[k as keyof typeof o] === 'function' ? (...a: unknown[]) => plain((o[k as keyof typeof o] as (...x: unknown[]) => unknown)(...a)) : o[k as keyof typeof o]) })
/** Неразрывные пробелы в сравнениях — как обычные. */
const plain = <T,>(v: T): T => (typeof v === 'string' ? (v.replace(/\u00a0/g, ' ') as T) : v)
const ru = nb(strings('ru'))
const en = nb(strings('en'))

// ---------- словарь ----------

test('словарь: у английского и русского одни и те же строки', () => {
  for (const [k, e] of Object.entries(STRINGS)) if (k.startsWith('lc.')) assert.ok(e.en && e.ru, k)
  setLang('en')
  assert.equal(pickLang(), 'en')
  setLang('ru')
  assert.equal(pickLang(), 'ru')
})

test('словарь: «примерно» и «точно», токены и деньги на двух языках', () => {
  assert.equal(ru.approx(2 * H), '2 ч')
  assert.equal(ru.approx(90 * MIN), '1,5 ч')
  assert.equal(en.approx(90 * MIN), '1.5 h')
  assert.equal(ru.approx(38 * MIN), '40 мин')
  assert.equal(ru.approx(5 * H + 10 * MIN), '5 ч')
  assert.equal(ru.approx(3 * 24 * H), '3 д')
  assert.equal(ru.duration(3 * H + 10 * MIN), '3 ч 10 мин')
  assert.equal(en.duration(26 * H), '1 d 2 h')
  assert.equal(ru.tokens(1_234_567), '1,2 млн')
  assert.equal(en.tokens(1_234_567), '1.2M')
  assert.equal(en.tokens(45_600), '45.6k')
  assert.equal(ru.money(2_000_000, { perMillion: 3, unit: '$' }), '≈ 6,00 $')
  assert.equal(en.money(20_000_000, { perMillion: 3, unit: '$' }), '≈ 60 $')
  assert.equal(en.windowLabel('5 ч'), '5 h')
  assert.equal(en.windowLabel('неделя'), 'week')
  assert.equal(ru.windowLabel('неделя'), 'неделя')
})

test('цена за миллион: только если задана числом больше нуля', () => {
  assert.deepEqual(parsePrice('3 $'), { perMillion: 3, unit: '$' })
  assert.deepEqual(parsePrice('$2.5'), { perMillion: 2.5, unit: '$' })
  assert.deepEqual(parsePrice('250,5 ₽'), { perMillion: 250.5, unit: '₽' })
  assert.deepEqual(parsePrice('4'), { perMillion: 4, unit: '' })
  assert.equal(parsePrice(''), null)
  assert.equal(parsePrice('0 $'), null)
  assert.equal(parsePrice('дорого'), null)
  assert.equal(parsePrice(5), null)
})

// ---------- прогноз ----------

function accounts(used: number, resetsAt: number | null, opts: { active?: boolean; second?: number } = {}): AccountsView {
  const w = (u: number) => [{ label: '5 ч', used: u, resetsAt }]
  const cells: AccountsView['rows'][number]['cells'] = {
    local: { active: opts.active ?? true, plan: 'max', left: 100 - used, window: '5 ч', windows: w(used), note: null }
  }
  if (opts.second !== undefined) cells['demo-server'] = { active: false, plan: 'max', left: 100 - opts.second, window: '5 ч', windows: w(opts.second), note: null }
  return {
    hosts: [{ host: 'local', label: 'Demo laptop', status: 'ok', note: null, at: T }],
    rows: [{ key: 'acc-demo-1', provider: 'claude', label: 'Demo team · max', cells }]
  }
}

/** Ряд замеров: каждые `step` минут, от `from` до `to` процентов. */
function series(from: number, to: number, minutes: number, step = 5, resetsAt: number | null = T + 3 * H + 10 * MIN) {
  const out = []
  const n = Math.floor(minutes / step)
  for (let i = 0; i <= n; i++) out.push({ at: T - (n - i) * step * MIN, used: Math.round(from + ((to - from) * i) / n), resetsAt })
  return out
}

test('замеры: запоминаются по аккаунту и окну, не чаще раза в 2 минуты без изменений', () => {
  let r = recordSamples({}, accounts(40, T + H), T)
  assert.equal(r.changed, true)
  assert.deepEqual(Object.keys(r.store), ['acc-demo-1|5 ч'])
  r = recordSamples(r.store, accounts(40, T + H), T + MIN)
  assert.equal(r.changed, false, 'то же значение через минуту не пишется')
  r = recordSamples(r.store, accounts(41, T + H), T + MIN)
  assert.equal(r.store['acc-demo-1|5 ч'].length, 2, 'новое значение пишется сразу')
  r = recordSamples(r.store, accounts(41, T + H), T + 4 * MIN)
  assert.equal(r.store['acc-demo-1|5 ч'].length, 3)
})

test('замеры: со всех компьютеров берётся наибольшее «занято»; сброс окна начинает ряд заново; старое уходит', () => {
  let r = recordSamples({}, accounts(40, T + H, { second: 46 }), T)
  assert.equal(r.store['acc-demo-1|5 ч'][0].used, 46)
  // Окно сбросилось: новое время сброса и меньше занято.
  r = recordSamples(r.store, accounts(3, T + 6 * H), T + H + MIN)
  assert.deepEqual(r.store['acc-demo-1|5 ч'].map((s) => s.used), [3])
  r = recordSamples(r.store, { hosts: [], rows: [] }, T + H + MIN + FORECAST.keepMs + MIN)
  assert.deepEqual(r.store, {}, 'замеры старше трёх часов отбрасываются')
})

test('темп: пока замеров меньше получаса — «темп считается»', () => {
  const f = forecastWindow(series(40, 44, 10), { at: T, used: 44, resetsAt: T + 3 * H }, T, 15)
  assert.equal(f.ratePerHour, null)
  assert.equal(f.learnMin, 20)
  assert.equal(f.hint, false)
  assert.equal(forecastSentence({ key: 'k', provider: 'claude', label: 'x', active: true, windows: [], main: 0 }, { label: '5 ч', ...f }, ru, T), 'темп считается: нужно ещё 20 мин замеров')
})

test('прогноз: «при таком темпе Claude кончится через ~2 ч, сброс через 3 ч 10 мин» и подсказка', () => {
  // 55 % → 70 % за час: 15 %/ч, осталось 30 % — кончится через 2 ч.
  const store: SampleStore = { 'acc-demo-1|5 ч': series(55, 70, 60) }
  const v = forecastView(store, accounts(70, T + 3 * H + 10 * MIN), T, 15)
  assert.equal(v.rows.length, 1)
  const row = v.rows[0]
  const w = row.windows[row.main]
  assert.ok(w.ratePerHour !== null && Math.abs(w.ratePerHour - 15) < 0.5, String(w.ratePerHour))
  assert.equal(w.beforeReset, true)
  assert.equal(w.hint, true)
  assert.equal(forecastSentence(row, w, ru, T), 'при таком темпе Claude кончится через ~2 ч, сброс через 3 ч 10 мин')
  assert.equal(forecastSentence(row, w, en, T), 'at this pace Claude runs out in ~2 h, resets in 3 h 10 min')
  // Порог: кончится раньше сброса на 1 ч 10 мин — при пороге 90 минут подсказки нет.
  assert.equal(forecastView(store, accounts(70, T + 3 * H + 10 * MIN), T, 90).rows[0].windows[0].hint, false)
  assert.equal(forecastView(store, accounts(70, T + 3 * H + 10 * MIN), T, 0).rows[0].windows[0].hint, true)
})

test('прогноз: хватит до сброса, не тратится, кончился', () => {
  const slow: SampleStore = { 'acc-demo-1|5 ч': series(20, 23, 60) }
  let v = forecastView(slow, accounts(23, T + 2 * H), T, 15)
  let w = v.rows[0].windows[0]
  assert.equal(w.beforeReset, false)
  assert.equal(w.hint, false)
  assert.equal(forecastSentence(v.rows[0], w, ru, T), 'при таком темпе Claude хватит до сброса (через 2 ч)')
  const flat: SampleStore = { 'acc-demo-1|5 ч': series(20, 20, 60) }
  v = forecastView(flat, accounts(20, T + 2 * H), T, 15)
  assert.equal(forecastSentence(v.rows[0], v.rows[0].windows[0], ru, T), 'Claude сейчас не тратится, сброс через 2 ч')
  // Не выбран и не тратится — строки нет.
  assert.equal(forecastView(flat, accounts(20, T + 2 * H, { active: false }), T, 15).rows.length, 0)
  v = forecastView({}, accounts(100, T + 40 * MIN, { active: false }), T, 15)
  w = v.rows[0].windows[0]
  assert.equal(w.hint, true)
  assert.equal(forecastSentence(v.rows[0], w, ru, T), 'Claude кончился, сброс через 40 мин')
})

test('вид прогноза: подсказка в полосе только при опережении; ссылка ведёт к кнопке смены подписки', () => {
  const store: SampleStore = { 'acc-demo-1|5 ч': series(55, 70, 60) }
  const v = forecastView(store, accounts(70, T + 3 * H + 10 * MIN), T, 15)
  const bar = hintHtml(v, ru, T)
  assert.match(bar, /кончится через ~2 ч, сброс через 3 ч 10 мин/)
  assert.match(bar, /data-lc-switch="1"[^>]*>переключить подписку</)
  assert.match(forecastHtml(v, ru, T), /Demo team · max · 5 ч · занято 70%/)
  const calm = forecastView({ 'acc-demo-1|5 ч': series(20, 23, 60) }, accounts(23, T + 2 * H), T, 15)
  assert.equal(hintHtml(calm, ru, T), '')
  assert.ok(!/data-lc-switch/.test(forecastHtml(calm, ru, T)))
  assert.equal(forecastHtml({ rows: [], hintMinutes: 15, at: T }, ru, T), '')
  // Оранжевого (знак «нужен ты») у подсказки нет.
  assert.ok(!/attn/.test(bar + forecastHtml(v, ru, T)))
})

// ---------- цена результата ----------

function node(id: string, over: Partial<SwarmNode> = {}): SwarmNode {
  return {
    id,
    kind: 'agent',
    role: 'single',
    title: id,
    shell: 'claude',
    shellLabel: 'Claude Code',
    state: 'working',
    monitoring: false,
    needsYou: false,
    needsReason: null,
    host: 'local',
    hostLabel: 'Demo laptop',
    project: 'demo-app',
    workspace: 'demo-ws',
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
    updatedAt: T,
    finished: false,
    stuck: false,
    session: id,
    historyId: null,
    surface: 'terminal',
    service: false,
    dispatchTask: null,
    open: { host: 'local', workspaceId: 'ws:a', worktreeSelector: 'ws:a', terminal: null },
    tokens: null,
    tokensToday: null,
    ...over
  }
}

const HOSTS: CostHost[] = [
  {
    host: 'local',
    label: 'Demo laptop',
    worktrees: [
      { repo: 'demo-app', displayName: 'login-form', address: { worktree: 'ws:a' }, linkedPR: 42 } as never,
      { repo: 'demo-app', displayName: 'docs-pass', address: { worktree: 'ws:b' } },
      { repo: 'demo-app', displayName: 'main', address: { worktree: 'ws:main' }, isMainWorktree: true },
      { repo: 'demo-api', displayName: 'rate-limit', address: { worktree: 'ws:c' }, linkedGitLabMR: 'https://gitlab.example.invalid/demo/api/-/merge_requests/7' } as never
    ]
  },
  {
    host: 'demo-server',
    label: 'Demo server',
    worktrees: [
      { repo: 'demo-app', displayName: 'login-form-tests', address: { worktree: 'ws:s1' }, linkedPR: { number: 42, url: 'https://example.invalid/pull/42' } } as never,
      { repo: 'demo-app', displayName: 'bench', address: { worktree: 'ws:s2' } }
    ]
  }
]

const NODES: SwarmNode[] = [
  node('orch', { title: 'Login form', task: 'Login form', tokens: 300_000 }),
  node('w1', { parentId: 'local|orch', tokens: 500_000 }),
  node('w2', { parentId: 'local|orch', tokens: 200_000, open: { host: 'local', workspaceId: 'ws:b', worktreeSelector: 'ws:b' }, workspace: 'docs-pass' }),
  node('srv', { host: 'demo-server', hostLabel: 'Demo server', tokens: 900_000, open: { host: 'demo-server', worktreeSelector: 'ws:s2' }, workspace: 'bench', title: 'Bench run' }),
  node('bot', { kind: 'bot', tokens: 5_000_000 })
].map((n) => ({ ...n, id: `${n.host}|${n.id}`, parentId: n.parentId }))

test('PR пространства: номер GitHub, объект или ссылка GitLab', () => {
  assert.deepEqual(prOf(HOSTS[0].worktrees[0]), { key: 'demo-app|pr|42', label: 'PR #42' })
  assert.deepEqual(prOf(HOSTS[1].worktrees[0]), { key: 'demo-app|pr|42', label: 'PR #42' })
  assert.deepEqual(prOf(HOSTS[0].worktrees[3]), { key: 'demo-api|mr|7', label: 'MR !7' })
  assert.equal(prOf(HOSTS[0].worktrees[1]), null)
})

test('цена: пространство — все сессии истории (и закрытые), PR сводит пространства, по убыванию', () => {
  const v = costView({
    nodes: NODES,
    hosts: HOSTS,
    history: {
      local: [
        { sessionId: 's1', workspaceId: 'ws:a', totalTokens: 800_000 },
        { sessionId: 's-closed', workspaceId: 'ws:a', totalTokens: 1_000_000 },
        { sessionId: 's2', workspaceId: 'ws:b', totalTokens: 200_000 },
        { sessionId: 's3', workspaceId: 'ws:c', totalTokens: 50_000 },
        { sessionId: 's4', workspaceId: 'ws:gone', totalTokens: 7_000_000 }
      ],
      'demo-server': [{ sessionId: 'r1', workspaceId: 'ws:s1', totalTokens: 600_000 }]
    },
    price: null
  })
  assert.deepEqual(
    v.workspaces.map((w) => [w.kind, w.pr ?? w.label, w.tokens, w.sessions]),
    [
      ['pr', 'PR #42', 2_400_000, 3],
      ['workspace', 'docs-pass', 200_000, 1],
      ['pr', 'MR !7', 50_000, 1]
    ]
  )
  const pr = v.workspaces[0]
  assert.deepEqual(pr.workspaces, ['login-form', 'login-form-tests'])
  assert.equal(pr.hostLabel, 'Demo laptop, Demo server')
  assert.equal(pr.nodeId, 'local|w1', 'по клику — самый затратный узел')
  // Задача: оркестратор и его воркеры; бот не считается.
  assert.deepEqual(
    v.tasks.map((t) => [t.label, t.tokens, t.workers]),
    [
      ['Login form', 1_000_000, 2],
      ['Bench run', 900_000, 0]
    ]
  )
  assert.deepEqual(v.byNode['local|orch'], { workspace: 1_800_000, task: 1_000_000, workers: 2, pr: { label: 'PR #42', tokens: 2_400_000 } })
  assert.deepEqual(v.byNode['local|w2'], { workspace: 200_000, task: null, workers: 0, pr: null })
  assert.equal(v.byNode['local|bot'], undefined)
})

test('цена: компьютер без истории — счёт по узлам', () => {
  const v = costView({ nodes: NODES, hosts: HOSTS, history: { local: [] }, price: null })
  assert.deepEqual(
    v.workspaces.map((w) => [w.label, w.tokens]),
    [['bench', 900_000]]
  )
})

test('пузырь узла: одна строка без повторов, деньги — только с ценой из настройки', () => {
  const c = { workspace: 1_800_000, task: 1_000_000, workers: 2, pr: { label: 'PR #42', tokens: 2_400_000 } }
  assert.deepEqual(
    nodeCostParts(c, 300_000).map((p) => p.kind),
    ['task', 'workspace', 'pr']
  )
  assert.deepEqual(nodeCostParts({ workspace: 200_000, task: null, workers: 0, pr: null }, 200_000), [])
  const plain = bubbleRowHtml(c, 300_000, null, ru)
  assert.match(plain, /<dt>Цена<\/dt><dd>с воркерами <b>1,0 млн<\/b> · пространство <b>1,8 млн<\/b> · PR #42 <b>2,4 млн<\/b><\/dd>/)
  assert.ok(!/≈/.test(plain))
  assert.match(bubbleRowHtml(c, 300_000, { perMillion: 3, unit: '$' }, en), /PR #42 <b>2\.4M<\/b> <span class="lc-money">≈ 7\.20 \$<\/span>/)
  assert.equal(bubbleRowHtml(undefined, 1, null, ru), '')
})

test('список «Цена»: по убыванию, переключатель, деньги и подписи на двух языках', () => {
  const v = costView({
    nodes: NODES,
    hosts: HOSTS,
    history: { local: [{ sessionId: 's1', workspaceId: 'ws:a', totalTokens: 800_000 }, { sessionId: 's2', workspaceId: 'ws:b', totalTokens: 1_200_000 }] },
    price: { perMillion: 3, unit: '$' }
  })
  const html = costListHtml(v, 'workspaces', ru)
  assert.ok(html.indexOf('docs-pass') < html.indexOf('PR #42'), 'больше токенов — выше')
  assert.match(html, /aria-pressed="true">Пространства/)
  assert.match(html, /≈ 3,60 \$/)
  assert.match(html, /оценка по цене 3 \$ за миллион/)
  assert.match(costListHtml(v, 'tasks', en), /aria-pressed="true">Tasks<i>2<\/i>/)
  assert.match(costListHtml(v, 'tasks', en), /with 2 workers/)
  assert.match(costListHtml({ ...v, workspaces: [] }, 'workspaces', ru), /Счёта токенов пока нет/)
  // Подписи из данных экранируются.
  const evil = costView({ nodes: [], hosts: [{ host: 'local', label: '<b>x</b>', worktrees: [{ repo: 'r', displayName: '<img src=x>', address: { worktree: 'w' } }] }], history: { local: [{ sessionId: 'a', workspaceId: 'w', totalTokens: 10 }] }, price: null })
  assert.ok(!/<img|<b>x/.test(costListHtml(evil, 'workspaces', ru)))
})

// ---------- воркер: обработчик и замеры в хранилище ----------

const DEMO_EMAIL = 'demo-user@example.invalid'
function demoCli(args: string[]): unknown {
  const key = `${args[0]} ${args[1]}`
  if (key === 'environment list') return { environments: [] }
  if (key === 'worktree ps')
    return {
      worktrees: [
        {
          worktreeId: 'wt-demo',
          repo: 'demo-app',
          displayName: 'login-form',
          path: '/tmp/demo/login-form',
          address: { worktree: 'id:demo-a' },
          linkedPR: 42,
          agents: [{ address: 'term_demo', orcaSessionId: 'sess-demo', agentType: 'claude', state: 'working', taskTitle: 'Login form', updatedAt: Date.now() }]
        }
      ]
    }
  if (key === 'account list')
    return {
      claude: { activeAccountId: 'acc-demo', accounts: [{ id: 'acc-demo', email: DEMO_EMAIL, organizationName: 'Demo team', planType: 'max' }] },
      rateLimits: { claude: { provider: 'claude', status: 'ok', planType: 'max', session: { usedPercent: 70, windowMinutes: 300, resetsAt: Date.now() + 3 * H + 10 * MIN } } }
    }
  if (key === 'orchestration worker-list') return { workers: [] }
  if (key === 'terminal list') return { terminals: [] }
  if (key === 'bot list') return { bots: [] }
  if (key === 'orchestration inbox') return { messages: [] }
  throw new Error(`нет в демо: ${args.join(' ')}`)
}

test('воркер: «swarm.limitCost» — прогноз из сохранённых замеров, цена PR; пишет только своё хранилище', async () => {
  const store = mkdtempSync(join(tmpdir(), 'sg-lc-'))
  const calls: string[][] = []
  main.setCliRunnerForTests(async (args) => {
    calls.push(args)
    return demoCli(args)
  })
  main.setPluginRootForTests(store)
  main.setAntigravityForTests({ open: null, dirs: [] })
  main.setRenameHoldForTests(true)
  const now = Date.now()
  const key = `${fingerprint('claude', DEMO_EMAIL)}|5 ч`
  const seeded = [55, 59, 63, 66].map((used, i) => ({ at: now - (60 - i * 15) * MIN, used, resetsAt: now + 3 * H + 10 * MIN }))
  try {
    const host = mockHost({
      settings: { language: 'ru', planPath: '/nonexistent/', localName: 'Demo laptop', canvasFile: '', orcaCli: '', summaryOn: false, showsDir: store, limitHintMinutes: 15, pricePerMillion: '3 $' },
      storage: { [SAMPLES_KEY]: { [key]: seeded } },
      results: {
        'workspace.list': { workspaces: [], truncated: false },
        'statusBar.update': { ok: true },
        'agent.listSessions': {
          sessions: [
            { sessionId: 'h1', agent: 'claude', title: 'Login form', workspaceId: 'id:demo-a', createdAt: now - 5 * H, updatedAt: now, totalTokens: 1_500_000, running: true, hostId: 'local', branch: null, messageCount: 3 },
            { sessionId: 'h0', agent: 'claude', title: 'old try', workspaceId: 'id:demo-a', createdAt: now - 30 * H, updatedAt: now - 20 * H, totalTokens: 500_000, running: false, hostId: 'local', branch: null, messageCount: 3 }
          ],
          truncated: false
        }
      }
    })
    const w = await mountWorker(main, { host })
    await w.request('swarm.snapshot', { fresh: true })
    const v = await w.request('swarm.limitCost', {})
    assert.equal(v.forecast.rows.length, 1)
    const row = v.forecast.rows[0]
    assert.equal(row.label, 'Demo team · max')
    const fw = row.windows[row.main]
    assert.equal(fw.used, 70)
    assert.equal(fw.hint, true, 'при таком темпе кончится раньше сброса')
    assert.ok(fw.ratePerHour !== null && fw.ratePerHour > 10)
    assert.deepEqual(
      v.cost.workspaces.map((x) => [x.pr, x.tokens, x.sessions]),
      [['PR #42', 2_000_000, 2]]
    )
    assert.deepEqual(v.cost.price, { perMillion: 3, unit: '$' })
    // Замер дописан в своё хранилище.
    const saved = host.data().storage[SAMPLES_KEY] as SampleStore
    assert.equal(saved[key].length, seeded.length + 1)
    // Ничего не меняет в Orca: только команды чтения, никаких переключений.
    for (const c of calls) assert.ok(['environment list', 'worktree ps', 'account list', 'orchestration worker-list', 'terminal list', 'bot list', 'orchestration inbox', 'orchestration run-show'].includes(`${c[0]} ${c[1]}`), c.join(' '))
    assert.deepEqual(w.refusals, [])
    await w.deactivate()
  } finally {
    main.setCliRunnerForTests(null)
    main.setPluginRootForTests(null)
    rmSync(store, { recursive: true, force: true })
  }
})
