// Этап 2: токены, переписка ботов, закреплённые связи, понятные имена.
import { afterEach, assert, mockHost, mountWorker, test } from 'orca/testing'
import { buildSnapshot, type RawHost } from './model'
import { branchEssence, essence, isGenericTitle, isRandomName, niceName, planRenames } from './rename'
import { dayStart, matchSessions, todayTotal, updateDay, type RawSession } from './tokens'
import { assertAllowed, parseLimits, tabTitles } from './sources'
import * as main from './worker'
import {
  ACCOUNTS,
  BOT_CARDS,
  fakeCli,
  LOCAL_DISPATCHES,
  LOCAL_WORKTREES,
  MAIL,
  REMOTE_DISPATCHES,
  REMOTE_TERMINALS,
  REMOTE_WORKTREES,
  SESSIONS,
  T0,
  FIXTURE_GROUPS
} from './fixtures'
import { setLang } from './i18n'

// The original assertions are in Russian; English is covered in i18n.test.ts.
setLang('ru')

function hosts(): RawHost[] {
  return [
    { id: 'local', label: 'ноутбук', ok: true, error: null, at: T0, worktrees: LOCAL_WORKTREES, dispatches: LOCAL_DISPATCHES, runCoordinators: { run_local: 'term_orch' } },
    { id: 'gpu-box', label: 'gpu-box', ok: true, error: null, at: T0, worktrees: REMOTE_WORKTREES, dispatches: REMOTE_DISPATCHES, runCoordinators: {} }
  ]
}
const direction = { source: 'plan-file' as const, sourceLabel: 'тест', summary: null, plans: [], error: 'нет плана', at: null }

test('переписка бота с оркестратором за сутки — отдельная линия; старая не считается', () => {
  const s = buildSnapshot({ now: T0, hosts: hosts(), botCards: BOT_CARDS, groups: FIXTURE_GROUPS, direction, version: 1, mail: MAIL })
  const mail = s.edges.filter((e) => e.via === 'mail')
  assert.deepEqual(mail, [{ from: 'local|bot-plan-sid', to: 'local|orch-sid', via: 'mail', count: 3 }])
  assert.equal(s.edges.some((e) => e.from === 'local|bot-review-sid' && e.via === 'mail'), false)
})

test('связь, закреплённая владельцем, рисуется; к пропавшему узлу — нет', () => {
  const pins = [
    { a: 'local|orch-sid', b: 'local|bot-review-sid', at: T0 },
    { a: 'local|orch-sid', b: 'local|gone', at: T0 }
  ]
  const s = buildSnapshot({ now: T0, hosts: hosts(), botCards: BOT_CARDS, groups: FIXTURE_GROUPS, direction, version: 1, pins })
  const manual = s.edges.filter((e) => e.via === 'manual')
  assert.deepEqual(manual, [{ from: 'local|bot-review-sid', to: 'local|orch-sid', via: 'manual' }])
  assert.equal(s.pins.length, 1)
})

test('токены: за сегодня — от отметки начала дня, Antigravity без данных, сервер «нет данных»', () => {
  const start = dayStart(T0)
  const sessions: RawSession[] = [
    { sessionId: 'old', agent: 'claude', title: 'a', workspaceId: 'w', createdAt: start - 86_400_000, updatedAt: start - 1000, totalTokens: 5_000, running: false },
    { sessionId: 'new', agent: 'claude', title: 'b', workspaceId: 'w', createdAt: start + 1000, updatedAt: start + 2000, totalTokens: 700, running: true },
    { sessionId: 'ag', agent: 'antigravity', title: 'c', workspaceId: 'w', createdAt: start + 1000, updatedAt: start + 2000, totalTokens: 0, running: true }
  ]
  const first = updateDay(null, sessions, start + 3_000)
  assert.equal(first.changed, true)
  assert.deepEqual(first.day.base, { old: 5_000, new: 0 })
  // Через час старая сессия выросла на 300.
  const later = sessions.map((x) => (x.sessionId === 'old' ? { ...x, totalTokens: 5_300, updatedAt: start + 3_600_000 } : x))
  const again = updateDay(first.day, later, start + 3_600_000)
  assert.equal(again.changed, false)
  assert.deepEqual(todayTotal(again.day, later), { total: 1_000, since: null })
  // Плагин начал считать посреди дня, а сессия уже работала сегодня: счёт честно «с ЧЧ:ММ».
  const mid = updateDay(null, [{ ...sessions[0], updatedAt: start + 1000 }], start + 7_200_000)
  assert.equal(todayTotal(mid.day, [{ ...sessions[0], updatedAt: start + 1000 }]).since, start + 7_200_000)

  const day = updateDay(null, SESSIONS, T0).day
  const s = buildSnapshot({ now: T0, hosts: hosts(), botCards: BOT_CARDS, groups: FIXTURE_GROUPS, direction, version: 1, history: { sessions: SESSIONS, day } })
  const by = (id: string) => s.nodes.find((n) => n.id === id)!
  assert.equal(by('local|orch-sid').tokens, 9_000_000, 'оркестратор сопоставлен по заголовку')
  assert.equal(by('local|sg-sid').tokens, 1_200_000)
  assert.equal(by('local|bot-plan-sid').tokens, 400_000, 'домашний чат бота — единственная работающая сессия')
  assert.equal(by('local|bot-review-sid').tokens, null, 'Antigravity не пишет токены')
  assert.equal(by('gpu-box|ci-sid').tokens, null)
  assert.deepEqual(s.tokens.map((t) => [t.label, t.today === null ? null : typeof t.today, t.note]), [
    ['ноутбук', 'number', null],
    ['gpu-box', null, 'нет данных']
  ])
})

test('сопоставление сессий: при сомнении не сопоставляет', () => {
  const m = matchSessions(
    [
      { key: 'a', workspace: 'w', titles: ['x'], running: true },
      { key: 'b', workspace: 'w', titles: ['y'], running: true }
    ],
    [
      { sessionId: 's1', agent: 'claude', title: 'z', workspaceId: 'w', createdAt: 1, updatedAt: 2, totalTokens: 1, running: true },
      { sessionId: 's2', agent: 'claude', title: 'q', workspaceId: 'w', createdAt: 1, updatedAt: 2, totalTokens: 1, running: true }
    ]
  )
  assert.equal(m.size, 0)
  // Заголовок истории — начало первого сообщения: сопоставляется с запросом агента, короткие — нет.
  const s3 = { sessionId: 's3', agent: 'claude', title: 'Проверка Swarm Graph: продолжение с места.', workspaceId: 'w', createdAt: 1, updatedAt: 2, totalTokens: 1, running: false }
  const byPrompt = matchSessions(
    [
      { key: 'a', workspace: 'w', titles: ['x'], running: true },
      { key: 'b', workspace: 'w', titles: ['y'], running: false, prompt: 'Проверка Swarm Graph: продолжение с места. Ответь одним словом.' }
    ],
    [s3]
  )
  assert.equal(byPrompt.get('b')?.sessionId, 's3')
  assert.equal(matchSessions([{ key: 'b', workspace: 'w', titles: [], running: false, prompt: 'продолжай' }], [{ ...s3, title: 'продолжай' }]).size, 0)
})

test('бессмысленные имена: случайные слова, коды и типовые заголовки; понятные не трогаем', () => {
  assert.equal(isRandomName('galeocerdo', { branch: 'refs/heads/merge/autorig-joints', repo: 'acme-tools' }), true)
  assert.equal(isRandomName('coelacanth', { branch: 'refs/heads/purp1le/u2-4c-integrate' }), true)
  assert.equal(isRandomName('Q4mj'), true)
  for (const ok of ['main', 'ci-fallback-check', 'linux-anr', 'glavnaya-vetka', 'm3-b3', 'Fix auto save any', 'playground']) {
    assert.equal(isRandomName(ok, { branch: 'refs/heads/x' }), false, ok)
  }
  assert.equal(isRandomName('faster', { branch: 'refs/heads/purp1le/ci-faster' }), false, 'слово из ветки — не случайное')
  for (const g of ['', 'Antigravity Chat', 'Codex ready', 'New chat', 'Новый чат', 'Terminal 2', 'Администратор: C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe']) {
    assert.equal(isGenericTitle(g), true, g)
  }
  for (const ok of ['Граф кодовой базы', 'Check usage', 'hq-db', 'CI: ускорить Rust-проверку acme-ai']) assert.equal(isGenericTitle(ok), false, ok)
})

test('имя «Группа · суть задачи»: коротко, без приставок и ссылок', () => {
  assert.equal(essence('О2: U2-4c — «Починить» в UI, #281 к вливанию'), 'U2-4c «Починить» в UI')
  assert.equal(essence('CI: подтвердить запасной путь runner=github (#283)'), 'CI: подтвердить запасной путь runner=github')
  assert.equal(branchEssence('refs/heads/merge/autorig-joints'), 'autorig joints')
  assert.equal(branchEssence('refs/heads/main'), null)
  assert.equal(niceName('Acme', 'Acme — предупреждения об остатке'), 'Acme · предупреждения об остатке')
  assert.ok((essence('a'.repeat(30) + ' ' + 'b'.repeat(30)) ?? '').length <= 44)
})

test('план переименований на сервере: пространство, чат и вкладка; главные пространства — никогда', () => {
  const plan = planRenames({ host: 'gpu-box', hostLabel: 'gpu-box', worktrees: REMOTE_WORKTREES, terminals: REMOTE_TERMINALS, groups: FIXTURE_GROUPS, skip: new Set() })
  assert.deepEqual(
    plan.map((t) => [t.kind, t.before, t.after]),
    [
      ['workspace', 'coelacanth', 'Acme · U2-4c «Починить» в UI'],
      ['chat', 'Antigravity Chat', 'Acme · U2-4c «Починить» в UI'],
      ['terminal', REMOTE_TERMINALS[0].title, 'Прочее · Граф кодовой базы']
    ]
  )
  assert.equal(plan.some((t) => t.kind === 'workspace' && t.before === 'main'), false)
  // Без названия задачи чат с типовым заголовком называется «Группа · проект · ветка»: последнее сообщение сути не несёт.
  const noTask = REMOTE_WORKTREES.map((w) => ({ ...w, agents: (w.agents ?? []).map((a) => ({ ...a, taskTitle: null, prompt: 'продолжай' })) }))
  const p0 = planRenames({ host: 'gpu-box', hostLabel: 'gpu-box', worktrees: noTask, terminals: [], groups: FIXTURE_GROUPS, skip: new Set() })
  assert.deepEqual(p0.filter((t) => t.kind === 'chat').map((t) => t.after), ['Acme · acme-tools · u2-4c-integrate'])
  assert.deepEqual(p0.find((t) => t.kind === 'workspace')?.after, 'Acme · u2 4c integrate', 'без задачи — суть из ветки')
  // Пока агент в пространстве работает, имя (адрес name:…) не меняем.
  const busy = REMOTE_WORKTREES.map((w) => (w.displayName === 'coelacanth' ? { ...w, agents: w.agents!.map((a) => ({ ...a, state: 'working' })) } : w))
  const p2 = planRenames({ host: 'gpu-box', hostLabel: 'gpu-box', worktrees: busy, terminals: [], groups: FIXTURE_GROUPS, skip: new Set() })
  assert.ok(p2.find((t) => t.kind === 'workspace')?.wait)
  // Возвращённое владельцем больше не предлагается.
  const p3 = planRenames({ host: 'gpu-box', hostLabel: 'gpu-box', worktrees: REMOTE_WORKTREES, terminals: [], groups: FIXTURE_GROUPS, skip: new Set(['gpu-box|chat|coel-sid']) })
  assert.equal(p3.some((t) => t.kind === 'chat'), false)
})

test('переименование меняет только отображаемое имя', () => {
  assertAllowed(['worktree', 'set', '--worktree', 'x', '--display-name', 'y', '--environment', 'gpu-box'])
  assertAllowed(['chat', 'rename', '--session', 's', '--name', 'n'])
  assertAllowed(['terminal', 'rename', '--terminal', 't'])
  assertAllowed(['orchestration', 'inbox', '--limit', '500', '--full'])
  for (const bad of [
    ['worktree', 'set', '--worktree', 'x', '--comment', 'y'],
    ['worktree', 'set', '--worktree', 'x', '--parent-worktree', 'y', '--display-name', 'z'],
    ['worktree', 'set', '--worktree', 'x'],
    ['worktree', 'rm', '--worktree', 'x'],
    ['chat', 'send']
  ]) {
    assert.throws(() => assertAllowed(bad))
  }
})

const calls: string[][] = []
afterEach(() => {
  calls.length = 0
  main.setRenameHoldForTests(true)
})

function host() {
  return mockHost({
    storage: { groups: FIXTURE_GROUPS },
    settings: { language: 'ru', planPath: '/nonexistent/', refreshSeconds: 20, localName: 'ноутбук', canvasFile: '', orcaCli: '', autoRename: true },
    results: {
      'workspace.list': { workspaces: [], truncated: false },
      'statusBar.update': { ok: true },
      'agent.listSessions': { sessions: SESSIONS.map((x) => ({ ...x, hostId: 'local', branch: null, messageCount: 10 })), truncated: false }
    }
  })
}

test('воркер: переименовывает по правилу, пишет журнал, «вернуть» возвращает и больше не трогает', async () => {
  main.setCliRunnerForTests(async (args) => {
    calls.push(args)
    return fakeCli(args)
  })
  main.setPluginRootForTests('/tmp/nonexistent-swarm-graph-root')
// База Antigravity этого компьютера в тестах не читается.
main.setAntigravityForTests({ open: null, dirs: [] })
  main.setRenameHoldForTests(false)
  const h = host()
  const worker = await mountWorker(main, { host: h })
  const s = await worker.request('swarm.snapshot', { fresh: true })
  const renames = calls.filter((a) => ['worktree set', 'chat rename', 'terminal rename'].includes(`${a[0]} ${a[1]}`))
  assert.deepEqual(renames, [
    ['worktree', 'set', '--worktree', 'identity:wt2:local:coel', '--display-name', 'Acme · U2-4c «Починить» в UI', '--environment', 'gpu-box'],
    ['chat', 'rename', '--session', 'coel-sid', '--name', 'Acme · U2-4c «Починить» в UI', '--environment', 'gpu-box'],
    ['terminal', 'rename', '--terminal', 'term_sa', '--title', 'Прочее · Граф кодовой базы', '--environment', 'gpu-box']
  ])
  assert.equal(s.renames.log.length, 3)
  assert.equal(s.edges.some((e) => e.via === 'mail'), true, 'почта прочитана и связь нарисована')
  assert.equal(s.tokens[0].today !== null, true)
  const term = s.renames.log.find((e) => e.kind === 'terminal')!
  calls.length = 0
  const r = await worker.request('swarm.revertRename', { id: term.id })
  assert.equal(r.ok, true)
  assert.deepEqual(calls, [['terminal', 'rename', '--terminal', 'term_sa', '--environment', 'gpu-box']], 'вкладке вернули автоматический заголовок')
  assert.deepEqual(h.data().storage.renameSkip, ['gpu-box|terminal|term_sa'])
  const pin = await worker.request('swarm.pin', { a: 'local|orch-sid', b: 'local|bot-review-sid', on: true })
  assert.equal(pin.edges.some((e) => e.via === 'manual'), true)
  const unpin = await worker.request('swarm.pin', { a: 'local|bot-review-sid', b: 'local|orch-sid', on: false })
  assert.equal(unpin.edges.some((e) => e.via === 'manual'), false)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('воркер: выключатель останавливает переименования', async () => {
  main.setRenameHoldForTests(false)
  const h = host()
  const worker = await mountWorker(main, { host: h })
  await worker.request('swarm.setAutoRename', { on: false })
  calls.length = 0
  const s = await worker.request('swarm.snapshot', { fresh: true })
  assert.equal(calls.some((a) => a[1] === 'set' || a[1] === 'rename'), false)
  assert.equal(s.renames.auto, false)
  assert.ok(s.renames.pending.length >= 2, 'кандидаты видны в очереди')
  await worker.deactivate()
})

test('имя вкладки берётся из заголовка таба, а не из заголовка процесса', () => {
  const layouts = [
    {
      root: {
        type: 'group',
        tabs: [
          { tabId: 't1', title: 'Acme · задача', panes: { type: 'terminal', handle: 'term_a', title: 'Codex ready' } },
          { tabId: 't2', title: 'Администратор: C:\\x.exe', panes: { type: 'split', children: [{ type: 'terminal', handle: 'term_b' }, { type: 'terminal', handle: 'term_c' }] } }
        ]
      }
    }
  ]
  const m = tabTitles(layouts)
  assert.equal(m.get('term_a'), 'Acme · задача')
  assert.equal(m.get('term_c'), 'Администратор: C:\\x.exe')
  assert.equal(tabTitles(undefined).size, 0)
})

test('лимиты подписок: только rateLimits, без почт, неподключённые пропускаются', () => {
  const l = parseLimits(ACCOUNTS)
  assert.deepEqual(
    l.map((x) => [x.label, x.windows.map((w) => `${w.label} ${w.used}`)]),
    [
      ['Claude', ['5 ч 36', 'неделя 11']],
      ['Codex', ['неделя 100']]
    ]
  )
  assert.ok(!JSON.stringify(l).includes('@'), 'почты аккаунтов в снимок не попадают')
  assert.deepEqual(parseLimits(null), [])
  assertAllowed(['account', 'list'])
  assert.throws(() => assertAllowed(['account', 'select', 'x']))
})
