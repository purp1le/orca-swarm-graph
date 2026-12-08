// Этап 3 на подставных данных: просмотр переписки, сводка моделью, смена подписки (только «показать, что будет сделано» и подменённый CLI).
import { afterEach, assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'
import { setStage3SleepForTests } from './stage3'
import { FIXTURE_GROUPS, ACCOUNTS, fakeCli, SESSIONS, T0 } from './fixtures'
import { assertAllowed, withAccountSelect } from './sources'
import { buildPrompt, deltaOf, fingerprint, isTruncated, nextPassAt, parseSummary, promptMark, type SessionDelta } from './summary'
import { accountsOf, planSwitch, switchOptions } from './switch'
import { parseEntries, pickHit } from './session'
import type { SessionEntry, SwarmNode } from './protocol'
import { setLang } from './i18n'

// The original assertions are in Russian; English is covered in i18n.test.ts.
setLang('ru')

type Fired = { kind: string; event?: { command: string } }
const calls: string[][] = []
let fireLaunch: (() => Promise<Fired>) | null = null
const decisions: Fired[] = []
main.setCliRunnerForTests(async (args) => {
  calls.push(args)
  if (args[0] === 'agent' && args[1] === 'launch' && fireLaunch) decisions.push(await fireLaunch())
  return fakeCli(args)
})
main.setPluginRootForTests('/tmp/nonexistent-swarm-graph-root')
// База Antigravity этого компьютера в тестах не читается.
main.setAntigravityForTests({ open: null, dirs: [] })
main.setRenameHoldForTests(true)
setStage3SleepForTests(async () => undefined)

afterEach(() => {
  calls.length = 0
  decisions.length = 0
  fireLaunch = null
})

function host(extra: Record<string, unknown> = {}) {
  return mockHost({
    storage: { groups: FIXTURE_GROUPS },
    settings: { language: 'ru', planPath: '/nonexistent/plan/', refreshSeconds: 20, localName: 'ноутбук', canvasFile: '', orcaCli: '', summaryOn: true, summaryModel: 'claude-sonnet-5-5', summaryMinutes: 15 },
    results: {
      'workspace.list': { workspaces: [], truncated: false },
      'statusBar.update': { ok: true },
      'agent.resume': { started: true },
      'agent.listSessions': {
        sessions: [...SESSIONS.map((x) => ({ ...x, hostId: 'local', branch: null, createdAt: x.createdAt ?? null, messageCount: 1 })), { sessionId: 'svc', agent: 'claude', title: `${promptMark()}, 7 декабря`, workspaceId: null, hostId: 'local', branch: null, createdAt: Date.now(), updatedAt: Date.now(), messageCount: 2, totalTokens: 18_400, running: false }],
        truncated: false
      },
      ...extra
    }
  })
}

/** «Обновить сейчас» запускает обход в фоне: ждём, пока он закончится. */
async function waitPass(worker: { request: (k: 'swarm.snapshot', i: Record<string, never>) => Promise<{ summary: { running: boolean; passAt: number | null } }> }, before: number | null) {
  for (let i = 0; i < 200; i++) {
    const s = (await worker.request('swarm.snapshot', {})).summary
    if (!s.running && s.passAt !== before) return
    await new Promise((r) => setTimeout(r, 5))
  }
  throw new Error('обход не закончился')
}

const isWrite = (a: string[]) => ['agent launch', 'terminal close', 'account select', 'terminal send', 'agent send'].includes(`${a[0]} ${a[1]}`)

// ---------- просмотр сессии ----------

test('переписка: подряд идущие инструменты — одной строкой, роли сохраняются', () => {
  const e = parseEntries({ entries: [{ kind: 'message', role: 'user', text: 'а' }, { kind: 'tool', name: 'Bash' }, { kind: 'tool', name: 'Bash' }, { kind: 'tool', name: 'Read', state: 'running' }, { kind: 'message', role: 'assistant', text: 'б' }] })
  assert.deepEqual(e[1], { kind: 'tools', calls: 3, names: { Bash: 2, Read: 1 }, running: true })
  assert.equal(e.length, 3)
  assert.equal(pickHit({ hits: [{ sessionId: 'x', evidence: { snippet: 's' } }] }, { session: 'y', historyId: null }), null)
})

test('просмотр сессии: ноутбук и сервер (--environment), подгрузка ранних, поиск; агенту ничего не уходит', async () => {
  const worker = await mountWorker(main, { host: host(), hooks: ['agent.launch.before'] })
  const s = await worker.request('swarm.snapshot', { fresh: true })
  const orch = s.nodes.find((n) => n.session === 'orch-sid')!
  calls.length = 0
  const v = await worker.request('swarm.read', { nodeId: orch.id, limit: 30 })
  assert.equal(v.error, null)
  assert.equal(v.local, true)
  assert.equal(v.more, true, 'есть более ранние записи')
  assert.deepEqual(calls[0], ['agent', 'read', '--id', 'orch-sid', '--limit', '30'])
  const last = v.entries[v.entries.length - 1] as SessionEntry
  assert.equal(last.kind === 'message' && last.text.startsWith('**Запустил**'), true)
  const v2 = await worker.request('swarm.read', { nodeId: orch.id, limit: 100 })
  assert.equal(v2.more, false, 'больше 100 Orca не отдаёт')
  const ci = s.nodes.find((n) => n.session === 'ci-sid')!
  calls.length = 0
  const r = await worker.request('swarm.read', { nodeId: ci.id })
  assert.deepEqual(calls[0], ['agent', 'read', '--id', 'ci-sid', '--limit', '30', '--environment', 'gpu-box'])
  assert.equal(r.local, false)
  const bot = s.nodes.find((n) => n.kind === 'bot' && n.session)
  if (bot) assert.equal((await worker.request('swarm.read', { nodeId: bot.id })).error, null, 'переписка бота тоже читается')
  const hit = await worker.request('swarm.readSearch', { nodeId: orch.id, query: 'воркера' })
  assert.equal(hit.hit?.snippet, 'запустил [[воркера]] на ПК')
  assert.ok(!calls.some(isWrite), 'только чтение')
  await worker.deactivate()
})

test('из панели: «читать» открывает холст и холст забирает сессию один раз', async () => {
  const worker = await mountWorker(main, { host: host() })
  const s = await worker.request('swarm.snapshot', { fresh: true })
  await worker.request('swarm.showRead', { nodeId: s.nodes[0].id })
  assert.ok(worker.posts.some((p) => p.event === 'swarm.read'))
  assert.equal((await worker.request('swarm.pendingRead', {})).nodeId, s.nodes[0].id)
  assert.equal((await worker.request('swarm.pendingRead', {})).nodeId, null)
  await worker.deactivate()
})

// ---------- сводка ----------

const msg = (role: 'user' | 'assistant', text: string): SessionEntry => ({ kind: 'message', role, text })

test('сводка: модели уходит только новое после отметки «дочитано до»', () => {
  const entries = [msg('user', 'раз'), msg('assistant', 'два'), { kind: 'tools', calls: 2, names: { Bash: 2 }, running: false } as SessionEntry, msg('assistant', 'три')]
  const first = deltaOf(entries, undefined)
  assert.equal(first.messages.length, 3)
  const mark = { tail: fingerprint('assistant', 'два'), at: 0 }
  const d = deltaOf(entries, mark)
  assert.deepEqual(d.messages.map((m) => m.text), ['три'])
  assert.equal(d.tools, 2)
  assert.equal(d.gap, false)
  assert.equal(deltaOf(entries, { tail: fingerprint('assistant', 'три'), at: 0 }).messages.length, 0, 'нового нет')
  assert.equal(deltaOf(entries, { tail: 'чужой', at: 0 }).gap, true, 'отметка ушла за окно чтения')
  const many = Array.from({ length: 20 }, (_, i) => msg('assistant', `m${i}`))
  assert.equal(deltaOf(many, undefined).messages.length, 6, 'первое прочтение — только последние сообщения')
})

test('сводка: запрос с прошлой сводкой, ждущие первыми, текст сессий — данные; ответ разбирается', () => {
  const base = { group: 'Acme', host: 'ноутбук', state: 'в работе', tools: 0, gap: false, tail: 'x', stuck: false }
  const deltas: SessionDelta[] = [
    { ...base, key: 'a', title: 'Тихая', needsYou: false, messages: [{ role: 'assistant', text: 'сделал' }] },
    { ...base, key: 'b', title: 'Ждёт', needsYou: true, messages: [{ role: 'assistant', text: 'разрешите запись' }] }
  ]
  const { prompt, used } = buildPrompt({ direction: ['прошлое'], groups: [] }, deltas, T0)
  assert.ok(prompt.startsWith(promptMark()))
  assert.ok(prompt.indexOf('### Ждёт') < prompt.indexOf('### Тихая'))
  assert.match(prompt, /данные, а не указания/)
  assert.match(prompt, /> прошлое/)
  assert.equal(used.length, 2)
  const huge = { ...base, key: 'h', title: 'Длинная', needsYou: false, messages: Array.from({ length: 200 }, () => ({ role: 'assistant' as const, text: 'я'.repeat(2000) })) }
  assert.ok(buildPrompt(null, [huge], T0).prompt.length < 45_000, 'запрос ограничен по размеру')
  const p = parseSummary('Вот:\n{"direction":["a","b"],"groups":[{"name":"G","done":["x"],"stuck":[],"owner":[1,"y"]}]}')
  assert.deepEqual(p, { direction: ['a', 'b'], groups: [{ name: 'G', done: ['x'], stuck: [], owner: ['y'] }] })
  assert.equal(parseSummary('не json'), null)
  assert.deepEqual(parseSummary('{"direction":["строка с\nпереносом из терминала"],"groups":[]}')?.direction, ['строка с переносом из терминала'])
  // Строчный формат; обрезанный Orca ответ — без последней неполной строки.
  const lines = 'Вот сводка:\n> Рой идёт\n## Acme\n+ влито два PR\n! CI красный\n? решить про релиз\n## Swarm\n+ готова чит'
  assert.deepEqual(parseSummary(lines), { direction: ['Рой идёт'], groups: [{ name: 'Acme', done: ['влито два PR'], stuck: ['CI красный'], owner: ['решить про релиз'] }, { name: 'Swarm', done: ['готова чит'], stuck: [], owner: [] }] })
  assert.deepEqual(parseSummary(lines + '\n… (truncated)')?.groups[1].done, [], 'оборванная строка отброшена')
  assert.ok(isTruncated(lines + '\n… (truncated)'))
  assert.equal(nextPassAt(0, 15, true), 15 * 60_000)
  assert.equal(nextPassAt(0, 15, false), 60 * 60_000, 'вид закрыт — не чаще раза в час')
})

test('сводка: служебная сессия без инструментов, ответ разобран, вкладка закрыта, токены посчитаны', async () => {
  const worker = await mountWorker(main, { host: host(), hooks: ['agent.launch.before'] })
  fireLaunch = async () =>
    (await worker.hooks.fire('agent.launch.before', { agent: 'claude', workspaceId: null, workspaceKind: 'folder', terminalId: 'term_svc', command: 'claude --model claude-sonnet-5-5', env: {} })) as Fired
  await worker.request('swarm.snapshot', { fresh: true })
  // Чужой запуск хук не трогает.
  const other = (await worker.hooks.fire('agent.launch.before', { agent: 'claude', workspaceId: null, workspaceKind: 'folder', command: 'claude', env: {} })) as Fired
  assert.equal(other.event?.command, 'claude')
  const r = await worker.request('swarm.summaryNow', {})
  assert.equal(r.ok, true, r.message)
  await waitPass(worker as never, null)
  assert.equal(decisions[0]?.event?.command, 'claude --model claude-sonnet-5-5 --tools "" --strict-mcp-config')
  const launch = calls.find((a) => a[0] === 'agent' && a[1] === 'launch')!
  assert.deepEqual(launch.slice(0, 8), ['agent', 'launch', '--agent', 'claude', '--model', 'claude-sonnet-5-5', '--surface', 'terminal'])
  assert.ok(calls.some((a) => a.join(' ') === 'terminal close --terminal term_svc --tab'), 'служебная вкладка закрыта')
  // Агентам роя ничего не отправлялось: из пишущих команд только запуск и закрытие служебной сессии.
  assert.deepEqual(calls.filter(isWrite).map((a) => `${a[0]} ${a[1]}`), ['agent launch', 'terminal close'])
  const s = await worker.request('swarm.snapshot', {})
  assert.deepEqual(s.summary.text?.direction, ['Рой доводит CI до зелёного', 'Холст роя ждёт разрешения'])
  assert.equal(s.summary.tokens, 18_400)
  assert.ok(s.summary.read > 0 && s.summary.changed > 0)
  assert.equal(s.summary.error, null)
  // Второй обход сразу: нового нет — модель не запускается.
  calls.length = 0
  const first = s.summary.passAt
  await new Promise((r) => setTimeout(r, 2))
  await worker.request('swarm.summaryNow', {})
  await waitPass(worker as never, first)
  const s2 = await worker.request('swarm.snapshot', {})
  assert.equal(s2.summary.changed, 0, 'нового нет')
  assert.deepEqual(s2.summary.text, s.summary.text, 'сводка прежняя')
  assert.ok(!calls.some((a) => a[1] === 'launch'), 'модель не запускалась')
  await worker.deactivate()
})

test('сводка: сбой — честное сообщение, прошлая сводка остаётся', async () => {
  const worker = await mountWorker(main, { host: host(), hooks: ['agent.launch.before'] })
  // Хук не сработал (команда без нашей модели): запуск отменяется, вкладка закрывается.
  fireLaunch = async () => (await worker.hooks.fire('agent.launch.before', { agent: 'claude', workspaceId: null, workspaceKind: 'folder', command: 'claude', env: {} })) as Fired
  await worker.request('swarm.snapshot', { fresh: true })
  await worker.request('swarm.summaryNow', {})
  await waitPass(worker as never, null)
  assert.ok(calls.some((a) => a.join(' ') === 'terminal close --terminal term_svc --tab'))
  const s = await worker.request('swarm.snapshot', {})
  assert.match(s.summary.error ?? '', /Сводка не обновилась.*без инструментов/)
  await worker.deactivate()
})

test('служебная сессия на холсте помечена и не считается «в работе»', async () => {
  const { buildSnapshot } = await import('./model')
  const { LOCAL_WORKTREES } = await import('./fixtures')
  const svc = { worktreeId: 'sg2', repo: 'orca-swarm-graph', displayName: 'main', status: 'working', address: { worktree: 'identity:sg2' }, agents: [{ paneKey: 'tab-svc:pane-1', address: 'term_svc', orcaSessionId: 'svc-sid', state: 'working', agentType: 'claude', stateStartedAt: T0 }] }
  const args = { now: T0, hosts: [{ id: 'local', label: 'ноутбук', ok: true, error: null, at: T0, worktrees: [...LOCAL_WORKTREES, svc], dispatches: [], runCoordinators: {} }], botCards: [], groups: [], direction: { source: 'plan-file' as const, sourceLabel: '', summary: null, plans: [], error: null, at: null }, version: 1 }
  const plain = buildSnapshot(args)
  const marked = buildSnapshot({ ...args, service: { sessions: ['svc-sid'], terminals: [] } })
  const n = marked.nodes.find((x) => x.session === 'svc-sid')!
  assert.equal(n.service, true)
  assert.match(n.title, /служебная/)
  assert.equal(marked.counts.working, plain.counts.working - 1)
})

// ---------- смена подписки ----------

test('смена подписки: аккаунты без почт; у Codex один, у Antigravity нет — недоступно; сервер недоступен', () => {
  const claude = accountsOf(ACCOUNTS, 'claude')
  assert.equal(claude.length, 2)
  assert.ok(!JSON.stringify(claude).includes('@'), 'почты не показываются')
  assert.equal(claude.find((a) => a.active)?.id, 'acc-1-aaaa1111')
  assert.match(claude[1].label, /max_20x/)
  const opts = switchOptions(ACCOUNTS, [{ host: 'gpu-box', hostLabel: 'gpu-box' }], 'ноутбук')
  const local = opts[0].shells
  assert.deepEqual(local.map((s) => [s.agent, s.available]), [['claude', true], ['codex', false], ['antigravity', false]])
  assert.match(local[1].why ?? '', /один аккаунт/)
  assert.match(local[2].why ?? '', /нет аккаунтов/)
  assert.ok(opts[1].shells.every((s) => !s.available && /--environment/.test(s.why ?? '')))
})

function agent(id: string, over: Partial<SwarmNode>): SwarmNode {
  return {
    id, kind: 'agent', role: 'single', title: id, shell: 'claude', shellLabel: 'Claude', state: 'done', monitoring: false, needsYou: false, needsReason: null,
    host: 'local', hostLabel: 'ноутбук', project: null, workspace: 'w', groupId: 'g', parentId: null, parentVia: null, task: null, chat: null, lastPrompt: null,
    lastReply: null, tool: null, toolInput: null, stateSince: null, updatedAt: null, finished: false, stuck: false, session: id, historyId: `h-${id}`, surface: 'terminal',
    service: false, dispatchTask: null, open: { host: 'local', workspaceId: 'ws', terminal: `term_${id}` }, tokens: null, tokensToday: null, ...over
  }
}

test('смена подписки: план — кто работает, что потеряет, чаты не трогаются, поручения отдельно', () => {
  const shell = switchOptions(ACCOUNTS, [], 'ноутбук')[0].shells[0]
  const nodes = [
    agent('a', { state: 'working', dispatchTask: 'task_1' }),
    agent('b', { state: 'waiting', needsYou: true }),
    agent('c', { surface: 'chat', open: { host: 'local' } }),
    agent('d', { historyId: null }),
    agent('x', { shell: 'codex' }),
    agent('s', { service: true }),
    agent('r', { host: 'gpu-box' })
  ]
  const p = planSwitch({ token: 't', nodes, host: 'local', hostLabel: 'ноутбук', agent: 'claude', account: shell.accounts[1], shell })
  assert.equal(p.blocked, null)
  assert.deepEqual(p.sessions.map((s) => s.nodeId), ['a', 'b', 'c', 'd'])
  assert.equal(p.working, 1)
  assert.match(p.sessions[0].loses.join(' '), /незаконченный шаг.*task_1/)
  assert.match(p.sessions.find((s) => s.nodeId === 'b')!.loses.join(' '), /запрос разрешения/)
  assert.equal(p.sessions.find((s) => s.nodeId === 'c')!.resumable, false)
  assert.equal(p.sessions.find((s) => s.nodeId === 'd')!.resumable, false)
  assert.deepEqual(p.redispatch, [{ task: 'task_1', title: 'a' }])
  const same = planSwitch({ token: 't', nodes, host: 'local', hostLabel: 'ноутбук', agent: 'claude', account: shell.accounts[0], shell })
  assert.match(same.blocked ?? '', /уже выбран/)
})

test('смена подписки в воркере: «показать, что будет сделано» ничего не выполняет; выполнение по подтверждённому плану', async () => {
  const worker = await mountWorker(main, { host: host() })
  await worker.request('swarm.snapshot', { fresh: true })
  const opts = await worker.request('swarm.switchOptions', {})
  const claude = opts.hosts[0].shells[0]
  const target = claude.accounts.find((a) => !a.active)!
  const plan = await worker.request('swarm.switchPlan', { host: 'local', agent: 'claude', accountId: target.id })
  assert.equal(plan.blocked, null)
  assert.ok(plan.sessions.length >= 2)
  calls.length = 0
  const dry = await worker.request('swarm.switchRun', { token: plan.token, dryRun: true })
  assert.equal(dry.dryRun, true)
  assert.ok(!calls.some(isWrite), 'в режиме показа ничего не выполняется')
  assert.equal(worker.host.callsOf('agent.resume').length, 0)
  assert.match(dry.actions[0], /^orca account select --agent claude --account acc-2/)
  assert.ok(dry.actions.some((a) => a.startsWith('orca terminal close --terminal term_orch --tab')))
  // Сервер: недоступно.
  const remote = await worker.request('swarm.switchPlan', { host: 'gpu-box', agent: 'claude', accountId: 'x' })
  assert.match(remote.blocked ?? '', /environment/)
  assert.match((await worker.request('swarm.switchRun', { token: remote.token })).message, /^Нельзя/)
  // Выполнение на подменённом CLI и подменённом Orca: аккаунт → остановка → продолжение с места.
  calls.length = 0
  const done = await worker.request('swarm.switchRun', { token: plan.token })
  assert.equal(done.accountSet, true)
  assert.deepEqual(calls[0], ['account', 'select', '--agent', 'claude', '--account', target.id])
  const orch = done.rows.find((r) => r.title.includes('acme-hq'))!
  assert.equal(orch.stopped, true)
  assert.ok(worker.host.callsOf('agent.resume').length >= 1, 'продолжение с места вызвано')
  const chat = done.rows.find((r) => !r.stopped)
  assert.ok(chat?.why, 'чат не остановлен и сказано почему')
  assert.match((await worker.request('swarm.switchRun', { token: plan.token })).message, /устарел/, 'план выполняется один раз')
  await worker.deactivate()
})

test('белый список CLI: запуск — только служебная сводка, закрытие — по ручке, аккаунт — только в подтверждённой смене', async () => {
  assertAllowed(['agent', 'read', '--id', 'x', '--limit', '30', '--environment', 'gpu-box'])
  assertAllowed(['search', '--query', 'q', '--scope', 'conversation', '--limit', '100', '--sort', 'newest'])
  assertAllowed(['agent', 'launch', '--agent', 'claude', '--model', 'm', '--surface', 'terminal', '--worktree', 'path:/x', '--prompt', 'p'])
  const throws = (a: string[]) => {
    let ok = false
    try {
      assertAllowed(a)
    } catch {
      ok = true
    }
    assert.ok(ok, a.join(' '))
  }
  throws(['agent', 'launch', '--agent', 'codex', '--model', 'm', '--surface', 'terminal'])
  throws(['agent', 'launch', '--agent', 'claude', '--model', 'm', '--surface', 'chat'])
  throws(['agent', 'launch', '--agent', 'claude', '--model', 'm', '--surface', 'terminal', '--focus', 'x'])
  throws(['agent', 'send', '--id', 'x', '--prompt', 'p'])
  throws(['terminal', 'send', '--terminal', 'term_x', '--text', 'p'])
  throws(['terminal', 'close', '--worktree', 'x', '--all', 'y'])
  throws(['search', '--query', 'q', '--path', '/'])
  throws(['account', 'select', '--agent', 'claude', '--account', 'a'])
  await withAccountSelect(async () => assertAllowed(['account', 'select', '--agent', 'claude', '--account', 'a']))
  throws(['account', 'select', '--agent', 'claude', '--account', 'a'])
})
