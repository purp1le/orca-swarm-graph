// One bot — one card (its chats inside), and the list of every question the bots wait for. Made-up data only.
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { buildSnapshot, ownerAsks, type RawHost, type RawWorktree } from './model'
import { assertAllowed, parseAsk, parseBotChats, readBotCards, type CliRunner } from './sources'
import { demoSnapshot } from './demo'
import { asksHtml } from '../editor/asks'
import { setLang } from './i18n'
import * as main from './worker'
import { fakeCli } from './fixtures'
import type { BotCard } from './protocol'

setLang('ru')

const T = Date.UTC(2026, 0, 15, 12, 0, 0)
const MIN = 60_000

const direction = { source: 'plan-file' as const, sourceLabel: '', summary: null, plans: [], error: null, at: null }

function host(worktrees: RawWorktree[]): RawHost {
  return { id: 'local', label: 'ноутбук', ok: true, error: null, at: T, worktrees, dispatches: [], runCoordinators: {} }
}

/** A bot's home with its Home chat and two automation runs, and three workspaces the same bot made for workers. */
function botWorld(): RawWorktree[] {
  const madeByBot = (i: number, state: string): RawWorktree => ({
    worktreeId: `repo-1::/work/acme/task-${i}`,
    repo: 'acme',
    displayName: `Acme · задача ${i}`,
    bot: 'Sorter',
    status: 'inactive',
    address: { worktree: `id:task-${i}` },
    agents: [{ orcaSessionId: `task-${i}-sid`, paneKey: `structured-agent-session-task-${i}-sid:p`, state, agentType: 'claude', taskTitle: `Задача ${i}`, updatedAt: T - i * MIN }]
  })
  return [
    {
      worktreeId: 'folder:sorter-home',
      repo: 'Bots',
      displayName: 'Sorter',
      bot: 'Sorter',
      botHome: true,
      status: 'working',
      address: { worktree: 'folder:sorter-home' },
      agents: [
        { orcaSessionId: 'sorter-home', paneKey: 'structured-agent-session-sorter-home:p', state: 'done', agentType: 'claude', conversationName: 'Sorter', updatedAt: T - 30 * MIN },
        { orcaSessionId: 'sorter-run-2', paneKey: 'structured-agent-session-sorter-run-2:p', state: 'blocked', agentType: 'claude', conversationName: 'Утренний разбор run 2', stateStartedAt: T - 5 * MIN, updatedAt: T - 4 * MIN },
        { orcaSessionId: 'sorter-run-1', paneKey: 'structured-agent-session-sorter-run-1:p', state: 'working', agentType: 'claude', conversationName: 'Утренний разбор run 1', updatedAt: T - 2 * MIN }
      ]
    },
    madeByBot(1, 'done'),
    madeByBot(2, 'working'),
    madeByBot(3, 'done'),
    {
      worktreeId: 'folder:helper-home',
      repo: 'Bots',
      displayName: 'Helper',
      bot: 'Helper',
      botHome: true,
      status: 'inactive',
      address: { worktree: 'folder:helper-home' },
      agents: [{ orcaSessionId: 'helper-home', paneKey: 'structured-agent-session-helper-home:p', state: 'done', agentType: 'claude', conversationName: 'Helper', updatedAt: T - 60 * MIN }]
    }
  ]
}

test('один бот — одна карточка: пространства, созданные ботом, не становятся его карточками', () => {
  const s = buildSnapshot({ now: T, hosts: [host(botWorld())], botCards: [], groups: [], direction, version: 1 })
  const bots = s.nodes.filter((n) => n.kind === 'bot')
  assert.deepEqual(bots.map((n) => n.title).sort(), ['Helper', 'Sorter'], 'по одной карточке на бота')
  const workers = s.nodes.filter((n) => n.ownerBot === 'Sorter')
  assert.equal(workers.length, 3, 'пространства бота — обычные узлы в своём проекте')
  for (const w of workers) {
    assert.equal(w.kind, 'agent')
    assert.notEqual(w.groupId, 'bots')
    assert.equal(w.project, 'acme')
  }
  assert.equal(s.projects.includes('acme'), true)
  // Чаты домашнего пространства — внутри карточки, а не отдельными узлами.
  assert.equal(s.nodes.some((n) => n.session === 'sorter-run-1' || n.session === 'sorter-run-2'), false)
  const sorter = bots.find((n) => n.title === 'Sorter')!
  assert.equal(sorter.botChats?.length, 3)
  assert.equal(sorter.state, 'waiting', 'статус карточки — самый срочный из чатов')
  assert.equal(sorter.needsYou, true)
  assert.equal(sorter.botChats?.[0].id, 'sorter-run-2', 'ждущий чат первым')
  assert.equal(sorter.botChats?.[1].state, 'working')
})

test('старая Orca без botHome: домом считается папка, названная по боту', () => {
  const legacy = botWorld().map((w) => {
    const { botHome: _drop, ...rest } = w
    return rest as RawWorktree
  })
  const s = buildSnapshot({ now: T, hosts: [host(legacy)], botCards: [], groups: [], direction, version: 1 })
  assert.deepEqual(s.nodes.filter((n) => n.kind === 'bot').map((n) => n.title).sort(), ['Helper', 'Sorter'])
})

test('чаты бота: список Orca с подписями, живое состояние открытых сессий', () => {
  const botChats = {
    Sorter: [
      { id: 'sorter-home', title: 'Home', home: true, lastActivityAt: T - 30 * MIN },
      { id: 'sorter-run-1', title: 'Утренний разбор run 1', home: false, lastActivityAt: T - 2 * MIN },
      { id: 'sorter-run-0', title: 'Утренний разбор run 0', home: false, lastActivityAt: T - 26 * 60 * MIN }
    ],
    Quiet: [{ id: 'quiet-home', title: 'Home', home: true, lastActivityAt: T - 3 * 60 * MIN }]
  }
  const s = buildSnapshot({ now: T, hosts: [host(botWorld())], botCards: [], botChats, groups: [], direction, version: 1 })
  const sorter = s.nodes.find((n) => n.kind === 'bot' && n.title === 'Sorter')!
  const ids = sorter.botChats!.map((c) => c.id)
  assert.deepEqual(new Set(ids), new Set(['sorter-home', 'sorter-run-1', 'sorter-run-0', 'sorter-run-2']), 'список Orca и живые сессии без повторов')
  assert.equal(sorter.botChats!.find((c) => c.id === 'sorter-run-0')!.state, null, 'закрытый запуск — без состояния')
  assert.equal(sorter.botChats!.find((c) => c.id === 'sorter-run-0')!.title, 'Утренний разбор run 0')
  const quiet = s.nodes.filter((n) => n.kind === 'bot' && n.title === 'Quiet')
  assert.equal(quiet.length, 1, 'бот без открытой сессии всё равно на месте')
  assert.equal(quiet[0].botChats?.[0].home, true)
})

const RAW_Q = {
  eventId: 'e10',
  text: 'Сборка готова, проверки зелёные.\nОсталось решить про выпуск.\n\n1. Выпускаем сегодня?\n   - Да\n   - Нет\n\n2. Кому показать первым?\n   - Тестерам (recommended)\n   - Всем',
  gist: 'Сборка готова, проверки зелёные.',
  decisions: [
    { question: 'Выпускаем сегодня?', replies: [{ label: 'Да', recommended: false }, { label: 'Нет', detail: 'перенесём на завтра', recommended: false }] },
    { question: 'Кому показать первым?', replies: [{ label: 'Тестерам', recommended: true }, { label: 'Всем', recommended: false }], multi: true }
  ]
}

test('вопрос карточки: контекст отдельно, каждый вопрос со своими вариантами', () => {
  const a = parseAsk(RAW_Q)!
  assert.equal(a.context, 'Сборка готова, проверки зелёные.\nОсталось решить про выпуск.')
  assert.equal(a.decisions.length, 2)
  assert.deepEqual(a.decisions[0].options[1], { label: 'Нет', detail: 'перенесём на завтра', recommended: false })
  assert.equal(a.decisions[1].options[0].recommended, true)
  assert.equal(a.decisions[1].multi, true)
  const only = parseAsk({ eventId: 'e2', text: 'Посмотрите отчёт, когда будет минута.' })!
  assert.equal(only.decisions.length, 0)
  assert.equal(only.context, 'Посмотрите отчёт, когда будет минута.')
  assert.equal(parseAsk(null), null)
})

test('лента: все вопросы всех ботов, по одному на решение, самые давние сверху', () => {
  const card = (bot: string, number: number, at: number, q = RAW_Q): BotCard => ({ bot, number, title: `Работа ${number}`, status: 'needs_you', question: null, updatedAt: T, ask: { ...parseAsk(q)!, at }, chatId: `${bot}-chat` })
  const asks = ownerAsks([
    card('Sorter', 4, T - 10 * MIN),
    card('Helper', 2, T - 90 * MIN, { eventId: 'e3', text: 'Можно удалить старые ветки?', decisions: [{ question: 'Можно удалить старые ветки?', replies: [{ label: 'Да' }] }] } as typeof RAW_Q),
    { bot: 'Sorter', number: 5, title: 'В работе', status: 'in_progress', question: null, updatedAt: T },
    { bot: 'Helper', number: 6, title: 'Только комментарий', status: 'needs_you', question: 'Гляньте отчёт', updatedAt: T - 5 * MIN }
  ])
  assert.deepEqual(
    asks.map((a) => a.id),
    ['Helper#2#0', 'Sorter#4#0', 'Sorter#4#1', 'Helper#6#0']
  )
  assert.equal(asks[1].of, 2)
  assert.equal(asks[2].index, 2)
  assert.equal(asks[2].question, 'Кому показать первым?')
  assert.equal(asks[1].chatId, 'Sorter-chat')
  assert.equal(asks[3].question, 'Гляньте отчёт', 'старая Orca без разбора вопроса — текст карточки')
})

test('чтение ботов: вопросы, время вопроса один раз, чаты без закрытых', async () => {
  const calls: string[][] = []
  const run: CliRunner = async (args) => {
    calls.push(args)
    const k = args.slice(0, 3).join(' ')
    if (k === 'bot list') return { bots: [{ name: 'Sorter' }] }
    if (k === 'bot item list') return { items: [{ number: 4, title: 'Выпуск', status: 'needs_you', question: RAW_Q, chat: { id: 'c-home' }, lastActivityAt: T }, { number: 5, title: 'Другое', status: 'in_progress', question: null }] }
    if (k === 'bot item show') return { item: {}, events: [{ id: 'e9', at: T - 50 * MIN }, { id: 'e10', kind: 'commented', at: T - 40 * MIN }] }
    if (k === 'bot chats --bot') return { chats: [{ id: 'c-home', title: 'Home', home: true, lastActivityAt: String(T) }, { id: 'c-old', title: 'Старый Home', home: true, closed: true }] }
    throw new Error(`unexpected ${k}`)
  }
  const times = new Map()
  const r = await readBotCards(run, times)
  assert.equal(r.cards[0].ask?.at, T - 40 * MIN)
  assert.equal(r.cards[0].chatId, 'c-home')
  assert.deepEqual(r.chats.Sorter, [{ id: 'c-home', title: 'Home', home: true, lastActivityAt: T }])
  await readBotCards(run, times)
  assert.equal(calls.filter((a) => a[2] === 'show').length, 1, 'время одного вопроса спрашивается один раз')
  for (const a of calls) assertAllowed(a)
  assert.deepEqual(parseBotChats(null), [])
})

test('плагин не пишет в карточки ботов: только чтение и показ чата', () => {
  assertAllowed(['bot', 'item', 'show', '12'])
  assertAllowed(['bot', 'chats', '--bot', 'Sorter'])
  assertAllowed(['bot', 'chats', 'open', 'c-home', '--bot', 'Sorter', '--focus'])
  for (const bad of [
    ['bot', 'item', 'comment', '12', '--text', 'да'],
    ['bot', 'item', 'set', '12', '--status', 'in-progress'],
    ['bot', 'reply', '--text', 'x'],
    ['bot', 'chats', 'open', 'c-home', '--bot', 'Sorter', '--all'],
    ['bot', 'chats', 'open', '<script>', '--bot', 'Sorter']
  ]) {
    assert.throws(() => assertAllowed(bad))
  }
})

test('лента показывает текст ботов как текст: без исполнения HTML', () => {
  const html = asksHtml(
    [{ id: 'X#1#0', bot: 'X<img>', number: 1, title: '<script>alert(1)</script>', question: 'Да "или" нет?', context: '<b onclick="x()">жирно</b>', options: [{ label: '<i>Да</i>', detail: null, recommended: true }], multi: false, index: 1, of: 1, since: T - 3 * MIN, chatId: null, eventId: null }],
    T
  )
  assert.equal(/<script|<img|<b |<i>/.test(html), false)
  assert.match(html, /&lt;script&gt;/)
  assert.match(html, /рекомендовано/)
  assert.match(html, /<details>/, 'контекст свёрнут')
  assert.match(html, /ждёт 3 мин/)
  assert.match(asksHtml([], T), /Сейчас от вас ничего не ждут/)
})

test('демо: один Planner с чатами, пространство бота в проекте, три вопроса в ленте', () => {
  const s = demoSnapshot(T)
  const planners = s.nodes.filter((n) => n.kind === 'bot' && n.title === 'Planner')
  assert.equal(planners.length, 1)
  assert.equal(planners[0].botChats?.length, 3)
  assert.equal(planners[0].state, 'working', 'запуск автоматизации в работе — карточка в работе')
  assert.equal(s.nodes.some((n) => n.kind === 'bot' && n.title === 'Scout'), true)
  assert.equal(s.nodes.find((n) => n.ownerBot === 'Planner')?.groupId, 'g-api')
  assert.equal(s.asks.length, 3)
  assert.equal(s.asks[0].bot, 'Planner', 'самый давний вопрос первым')
})

test('воркер: «Ответить в Orca» открывает дом бота и чат карточки, панель открывает ленту', async () => {
  const calls: string[][] = []
  main.setCliRunnerForTests(async (args) => {
    calls.push(args)
    const k = args.slice(0, 3).join(' ')
    if (k === 'bot list') return { bots: [{ name: 'Planner' }] }
    if (k === 'bot item list') return { items: [{ number: 17, title: 'Выпуск', status: 'needs_you', question: { ...RAW_Q, eventId: 'e10' }, chat: { id: 'bot-plan-sid' }, lastActivityAt: T }] }
    if (k === 'bot item show') return { events: [{ id: 'e10', at: T - 40 * MIN }] }
    if (k === 'bot chats --bot') return { chats: [{ id: 'bot-plan-sid', title: 'Home', home: true, lastActivityAt: T }] }
    if (k.startsWith('bot chats open')) return { opened: true }
    return fakeCli(args)
  })
  main.setPluginRootForTests('/tmp/nonexistent-swarm-graph-root')
  main.setAntigravityForTests({ open: null, dirs: [] })
  main.setRenameHoldForTests(true)
  const h = mockHost({
    settings: { language: 'ru', planPath: '', refreshSeconds: 20, localName: 'ноутбук', canvasFile: '', orcaCli: '' },
    results: { 'workspace.list': { workspaces: [], truncated: false }, 'workspace.open': { opened: true }, 'statusBar.update': { ok: true } }
  })
  const worker = await mountWorker(main, { host: h })
  const s = await worker.request('swarm.snapshot', { fresh: true })
  assert.equal(s.asks.length, 2)
  const r = await worker.request('swarm.openAsk', { askId: s.asks[1].id })
  assert.equal(r.ok, true, r.message)
  assert.match(r.message, /Planner/)
  assert.equal(h.callsOf('workspace.open').length > 0, true, 'дом бота открыт')
  assert.deepEqual(calls.find((a) => a[1] === 'chats' && a[2] === 'open'), ['bot', 'chats', 'open', 'bot-plan-sid', '--bot', 'Planner', '--focus'])
  assert.equal(calls.some((a) => a[0] === 'bot' && ['comment', 'set', 'done', 'reply'].includes(a[2] ?? a[1])), false, 'в карточки ничего не пишется')
  assert.equal((await worker.request('swarm.openAsk', { askId: 'нет#1#0' })).ok, false)
  const tip = h.callsOf('statusBar.update').at(-1) as unknown as { tooltip?: string } | undefined
  assert.match(JSON.stringify(tip ?? h.callsOf('statusBar.update')), /Вопросов ботов ждут ответа: 2/)
  await worker.request('swarm.showView', { view: 'asks' }).catch(() => undefined)
  assert.equal(worker.posts.some((p) => p.event === 'swarm.view'), true)
  assert.equal((await worker.request('swarm.pendingView', {})).view, 'asks')
  assert.equal((await worker.request('swarm.pendingView', {})).view, null)
})

test('ответ боту: какая карточка, какой вопрос дословно, ответ дословно', async () => {
  const { askMessage } = await import('./askanswer')
  const base = { id: 'Sorter#4#1', bot: 'Sorter', number: 4, title: 'Выпуск', context: null, options: [], multi: false, since: T, chatId: 'c-home', eventId: 'e10' }
  const one = askMessage({ ...base, question: 'Выпускаем сегодня?', index: 1, of: 1 }, 'Да')
  assert.equal(one.chat, 'Ответ на карточку #4 «Выпуск»\nВопрос: «Выпускаем сегодня?»\nМой ответ: Да\n(отправлено из Swarm Graph)')
  const two = askMessage({ ...base, question: 'Кому показать первым?', index: 2, of: 2 }, 'Тестерам, Всем')
  assert.match(two.chat, /Вопрос 2 из 2: «Кому показать первым\?»/)
  assert.match(two.mail, /^Это ответ владельца, отправленный его щелчком в Swarm Graph/)
  assert.match(two.mail, /Мой ответ: Тестерам, Всем/)
  assert.equal(two.subject, 'Ответ владельца на карточку #4')
})

test('сообщение в чат — только ответ владельца, нажатый в ленте', async () => {
  const { withAgentSend, withMailSend } = await import('./sources')
  const msg = ['agent', 'send', '--id', '0c0ffee0-0000-4000-8000-000000000001', '--text', 'Мой ответ: Да']
  assert.throws(() => assertAllowed(msg), undefined)
  await withAgentSend(async () => {
    assertAllowed(msg)
    assert.throws(() => assertAllowed(['agent', 'send', '--id', 'x y', '--text', 'a']))
    assert.throws(() => assertAllowed([...msg, '--now']))
  })
  await withMailSend(async () => {
    assertAllowed(['orchestration', 'send', '--from', 'swarm-graph', '--to', 'bot:Sorter', '--chat', 'c-home', '--type', 'handoff', '--subject', 's', '--body', 'b'])
    assert.throws(() => assertAllowed(['orchestration', 'send', '--from', 'swarm-graph', '--to', 'term_x', '--chat', 'c-home', '--type', 'handoff']))
  })
})

test('лента: подтверждение выбора, «ответ отправлен», через 3 минуты — «бот пока не записал»', async () => {
  const { askHtml, NOT_RECORDED_MS } = await import('../editor/asks')
  const a = { id: 'X#1#0', bot: 'Sorter', number: 1, title: 'Т', question: 'Да или нет?', context: null, options: [{ label: 'Да', detail: null, recommended: true }, { label: 'Нет', detail: null, recommended: false }], multi: false, index: 1, of: 1, since: T - MIN, chatId: 'c', eventId: 'e1' }
  const idle = askHtml(a, T)
  assert.equal(/ak-confirm/.test(idle), false, 'щелчок не отправляет сразу: подтверждения ещё нет')
  assert.match(idle, /data-ak-pick="Да"/)
  assert.match(idle, /textarea/)
  const confirm = askHtml(a, T, { picked: ['Да'], confirm: true, sending: false, error: null, draft: '' })
  assert.match(confirm, /Отправить: «Да»\?/)
  assert.match(confirm, /data-ak-cancel/)
  const failed = askHtml(a, T, { picked: [], confirm: false, sending: false, error: 'Ответ не отправлен: нет связи', draft: 'мой <текст>' })
  assert.match(failed, /Ответ не отправлен: нет связи/)
  assert.match(failed, /мой &lt;текст&gt;<\/textarea>/, 'введённый текст сохраняется')
  const sent = { ...a, sent: { at: T, answer: 'Да', via: 'chat' as const } }
  assert.match(askHtml(sent, T + MIN), /Бот записывает…/)
  assert.equal(/data-ak-pick/.test(askHtml(sent, T + MIN)), false)
  assert.equal(/пока не записал/.test(askHtml(sent, T + MIN)), false)
  assert.match(askHtml(sent, T + NOT_RECORDED_MS), /Бот пока не записал ответ[\s\S]*data-ak-open/)
})

test('воркер: ответ уходит в чат карточки как сообщение владельца; отказ чата — письмо боту', async () => {
  const calls: string[][] = []
  let chatWorks = true
  main.setCliRunnerForTests(async (args) => {
    calls.push(args)
    const k = args.slice(0, 3).join(' ')
    if (k === 'bot list') return { bots: [{ name: 'Planner' }] }
    if (k === 'bot item list') return { items: [{ number: 17, title: 'Выпуск', status: 'needs_you', question: { ...RAW_Q, eventId: 'e10' }, chat: { id: 'bot-plan-sid' }, lastActivityAt: T }] }
    if (k === 'bot item show') return { events: [{ id: 'e10', at: T - 40 * MIN }] }
    if (k === 'bot chats --bot') return { chats: [] }
    if (args[0] === 'agent' && args[1] === 'send') {
      if (!chatWorks) throw new Error('chat is closed')
      return { accepted: true }
    }
    if (args[0] === 'orchestration' && args[1] === 'send') return { id: 'msg_1' }
    return fakeCli(args)
  })
  main.setPluginRootForTests('/tmp/nonexistent-swarm-graph-root')
  main.setAntigravityForTests({ open: null, dirs: [] })
  main.setRenameHoldForTests(true)
  const h = mockHost({
    settings: { language: 'ru', planPath: '', refreshSeconds: 20, localName: 'ноутбук', canvasFile: '', orcaCli: '' },
    results: { 'workspace.list': { workspaces: [], truncated: false }, 'workspace.open': { opened: true }, 'statusBar.update': { ok: true } }
  })
  const worker = await mountWorker(main, { host: h })
  const s = await worker.request('swarm.snapshot', { fresh: true })
  const second = s.asks.find((a) => a.index === 2)!
  assert.equal((await worker.request('swarm.answerAsk', { askId: second.id, eventId: 'e-old', answer: 'Да' })).ok, false, 'вопрос сменился — старый ответ не уходит')
  assert.equal((await worker.request('swarm.answerAsk', { askId: second.id, eventId: second.eventId, answer: '   ' })).ok, false)
  const r = await worker.request('swarm.answerAsk', { askId: second.id, eventId: second.eventId, answer: 'Тестерам' })
  assert.equal(r.ok, true, r.message)
  assert.equal(r.sent?.via, 'chat')
  const send = calls.find((a) => a[0] === 'agent' && a[1] === 'send')!
  assert.deepEqual(send.slice(0, 5), ['agent', 'send', '--id', 'bot-plan-sid', '--text'])
  assert.match(send[5], /карточку #17[\s\S]*Вопрос 2 из 2: «Кому показать первым\?»[\s\S]*Мой ответ: Тестерам/)
  const after = await worker.request('swarm.snapshot', {})
  assert.equal(after.asks.find((a) => a.id === second.id)?.sent?.answer, 'Тестерам', 'вопрос помечен «отправлен» до записи ботом')
  assert.equal(after.asks.find((a) => a.index === 1)?.sent ?? null, null)
  chatWorks = false
  const first = after.asks.find((a) => a.index === 1)!
  const m = await worker.request('swarm.answerAsk', { askId: first.id, eventId: first.eventId, answer: 'Нет' })
  assert.equal(m.sent?.via, 'mail')
  const mail = calls.find((a) => a[0] === 'orchestration' && a[1] === 'send')!
  assert.equal(mail[mail.indexOf('--to') + 1], 'bot:Planner')
  assert.equal(mail[mail.indexOf('--chat') + 1], 'bot-plan-sid')
  assert.match(mail[mail.indexOf('--body') + 1], /ответ владельца[\s\S]*Вопрос 1 из 2: «Выпускаем сегодня\?»[\s\S]*Мой ответ: Нет/)
  assert.equal(calls.some((a) => a[0] === 'bot' && ['comment', 'set', 'done'].includes(a[2] ?? '')), false, 'на карточку плагин не пишет')
})
