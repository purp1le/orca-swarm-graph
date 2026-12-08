// Этап 4: сборщик на каждом компьютере, аккаунты по компьютерам без почт, токены Antigravity из его базы.
import { afterEach, assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'
import { FIXTURE_GROUPS, ACCOUNTS, fakeCli, SESSIONS, T0 } from './fixtures'
import { assertAllowed, COLLECT_REQUEST } from './sources'
import { accountsView, buildReport, collectAccounts, fingerprint, isReport } from './collect'
import { decodeFields, genTokens, readConversation, stepAt, type AgyDb } from './agy'
import type { CollectReport } from './protocol'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setLang } from './i18n'

// The original assertions are in Russian; English is covered in i18n.test.ts.
setLang('ru')

// ---------- protobuf для учебной базы Antigravity ----------

function varint(n: number): number[] {
  const out: number[] = []
  while (n >= 128) {
    out.push((n % 128) | 128)
    n = Math.floor(n / 128)
  }
  out.push(n)
  return out
}
const vf = (f: number, n: number) => [...varint(f * 8), ...varint(n)]
const lf = (f: number, body: number[]) => [...varint(f * 8 + 2), ...varint(body.length), ...body]
/** Ответ модели: поле 1.4 = { 1: модель, 2: вход, 3: выход, 5: из кэша }. */
const gen = (input: number, output: number) => new Uint8Array([...lf(3, vf(1, 1532)), ...lf(1, [...lf(2, vf(1, 7)), ...lf(4, [...vf(1, 1532), ...vf(2, input), ...vf(3, output), ...vf(5, 99_999)])])])
/** Шаг: поле 1.1 = секунды. */
const step = (ms: number) => new Uint8Array([...lf(1, [...vf(1, Math.floor(ms / 1000)), ...vf(2, 5)])])

function fakeDb(rows: { gens: Uint8Array[]; steps: Uint8Array[] }): AgyDb {
  return {
    all(sql) {
      if (sql.includes('gen_metadata')) return rows.gens.map((data) => ({ data }))
      const list = rows.steps.map((metadata) => ({ metadata }))
      return sql.includes('desc') ? list.slice(-1) : list.slice(0, 1)
    },
    close() {}
  }
}

test('Antigravity: токены ответа — вход + выход, время шага, битый буфер не роняет', () => {
  assert.equal(genTokens(gen(2295, 669)), 2964)
  assert.equal(genTokens(new Uint8Array([...lf(3, vf(1, 5))])), null, 'без блока расхода — нет данных')
  assert.equal(stepAt(step(T0)), Math.floor(T0 / 1000) * 1000)
  assert.deepEqual(decodeFields(new Uint8Array([0x0a, 0x50, 1, 2])), [], 'длина за концом буфера')
  assert.equal(varint(2 ** 40).length > 5, true)
  assert.equal((decodeFields(new Uint8Array(vf(1, 2 ** 40)))[0].v as number) === 2 ** 40, true, 'большие числа без потери')
  const s = readConversation(fakeDb({ gens: [gen(1000, 200), gen(3000, 300), new Uint8Array([1])], steps: [step(T0 - 3_600_000), step(T0 - 60_000)] }), 'conv-1', T0 - 1, T0)
  assert.deepEqual(s && { id: s.sessionId, agent: s.agent, total: s.totalTokens, created: s.createdAt, updated: s.updatedAt, running: s.running }, {
    id: 'agy:conv-1',
    agent: 'antigravity',
    total: 4500,
    created: Math.floor((T0 - 3_600_000) / 1000) * 1000,
    updated: Math.floor((T0 - 60_000) / 1000) * 1000,
    running: true
  })
  assert.equal(readConversation(fakeDb({ gens: [], steps: [] }), 'empty', T0, T0), null, 'беседа без расхода не считается')
})

// ---------- аккаунты без почт ----------

test('аккаунты: отпечаток без почты, одинаковый на разных компьютерах; выбран; остаток лимита', () => {
  const laptop = collectAccounts(ACCOUNTS)
  const text = JSON.stringify(laptop)
  assert.equal(text.includes('@'), false, 'почт в ответе нет')
  assert.equal(text.includes('example'), false)
  assert.deepEqual(
    laptop.map((a) => [a.provider, a.label, a.active]),
    [
      ['claude', 'Аккаунт 1 · max_5x', true],
      ['claude', 'Студия · max_20x', false],
      ['codex', 'Системный вход · promax', true]
    ]
  )
  assert.deepEqual(laptop[0].windows.map((w) => w.used), [36, 11])
  assert.equal(laptop[0].key, fingerprint('claude', 'A@example.invalid'), 'регистр почты не важен')
  assert.match(laptop[0].key, /^[0-9a-f]{12}$/)
  // Тот же аккаунт на «сервере» под другим id Orca — та же строка таблицы; у неактивного нет `status` — лимит всё равно читается.
  const server = collectAccounts({
    claude: { activeAccountId: 'srv-9', accounts: [{ id: 'srv-9', email: 'b@example.invalid', organizationName: 'Студия' }] },
    rateLimits: {
      claude: { provider: 'claude', status: 'ok', planType: 'max_20x', session: { usedPercent: 92, windowMinutes: 300, resetsAt: T0 } },
      inactiveClaudeAccounts: []
    }
  })
  assert.equal(server[0].key, laptop[1].key)
  const inactive = collectAccounts({
    claude: { activeAccountId: 'x', accounts: [{ id: 'x', email: 'a@example.invalid' }, { id: 'y', email: 'b@example.invalid' }] },
    rateLimits: { inactiveClaudeAccounts: [{ accountId: 'y', rateLimits: { provider: 'claude', session: { usedPercent: 40, windowMinutes: 300 }, error: null } }] }
  })
  assert.deepEqual(inactive[1].windows.map((w) => w.used), [40])

  const report = (accounts: unknown): CollectReport => buildReport({ now: T0, platform: 'x', accountsRaw: accounts, accountsError: null, sessions: null, day: null, agyCount: 0, agyError: null })
  const view = accountsView([
    { host: 'local', label: 'ноутбук', report: report(ACCOUNTS), status: 'ok', note: null },
    { host: 'gpu-box', label: 'gpu-box', report: report({ claude: { activeAccountId: 'srv-9', accounts: [{ id: 'srv-9', email: 'b@example.invalid' }] }, rateLimits: { claude: { provider: 'claude', status: 'ok', session: { usedPercent: 92, windowMinutes: 300 } } } }), status: 'ok', note: null },
    { host: 'mini', label: 'mini', report: null, status: 'offline', note: 'компьютер не на связи' }
  ])
  assert.deepEqual(view.hosts.map((h) => [h.label, h.status]), [['ноутбук', 'ok'], ['gpu-box', 'ok'], ['mini', 'offline']])
  const studio = view.rows.find((r) => r.label.startsWith('Студия'))!
  assert.deepEqual(Object.keys(studio.cells), ['local', 'gpu-box'], 'аккаунт есть на двух компьютерах')
  assert.deepEqual([studio.cells.local.active, studio.cells['gpu-box'].active, studio.cells['gpu-box'].left], [false, true, 8])
  assert.equal(view.rows.filter((r) => r.provider === 'claude').length, 2, 'строки сведены по отпечатку')
  assert.equal(JSON.stringify(view).includes('@'), false)
})

test('белый список: сборщик зовётся только своим ключом и только пустым запросом', () => {
  assertAllowed([...COLLECT_REQUEST, '--data', '{}', '--timeout-ms', '20000', '--environment', 'gpu-box'])
  assert.throws(() => assertAllowed(['plugin', 'dev', 'request', 'local.swarm-graph', 'swarm.switchRun', '--environment', 'gpu-box']))
  assert.throws(() => assertAllowed(['plugin', 'dev', 'request', 'acme.other', 'swarm.collect']))
  assert.throws(() => assertAllowed([...COLLECT_REQUEST, '--data', '{"x":1}']))
  assert.throws(() => assertAllowed(['plugin', 'install', 'x']))
  assert.throws(() => assertAllowed(['plugin', 'dev', 'load', '/x', '--environment', 'gpu-box']))
})

// ---------- воркер: холст забирает данные сборщика сервера ----------

const SERVER_REPORT: CollectReport = {
  ...buildReport({
    now: T0,
    platform: 'win32',
    accountsRaw: { claude: { activeAccountId: 'srv-9', accounts: [{ id: 'srv-9', email: 'b@example.invalid', organizationName: 'Студия' }] }, rateLimits: { claude: { provider: 'claude', status: 'ok', session: { usedPercent: 50, windowMinutes: 300 } } } },
    accountsError: null,
    sessions: null,
    day: null,
    agyCount: 0,
    agyError: null
  }),
  sessions: [{ sessionId: 'srv-ci', agent: 'claude', title: 'Проверь запасной путь CI', workspaceId: 'identity:wt2:local:ci', createdAt: T0 - 600_000, updatedAt: T0, totalTokens: 700_000, running: true, today: 120_000 }],
  tokens: { today: 345_000, since: null, note: null }
}

const calls: string[][] = []
let serverCollector: 'report' | 'missing' = 'report'
main.setCliRunnerForTests(async (args) => {
  calls.push(args)
  assertAllowed(args)
  if (args[0] === 'plugin') {
    const env = args[args.indexOf('--environment') + 1]
    if (env === 'gpu-box' && serverCollector === 'report') return { pluginKey: 'local.swarm-graph', name: 'swarm.collect', result: SERVER_REPORT }
  }
  return fakeCli(args)
})
main.setPluginRootForTests('/tmp/nonexistent-swarm-graph-root')
main.setRenameHoldForTests(true)
const NOW = Date.now()
// Файл беседы нужен только ради имени и времени изменения; содержимое отдаёт подменённая база.
const AGY_DIR = mkdtempSync(join(tmpdir(), 'sg-agy-'))
writeFileSync(join(AGY_DIR, 'conv-1.db'), '')
main.setAntigravityForTests({
  open: () => fakeDb({ gens: [gen(40_000, 2_000)], steps: [step(NOW - 2_000), step(NOW - 1_000)] }),
  dirs: [AGY_DIR]
})

afterEach(() => {
  calls.length = 0
  serverCollector = 'report'
})

function host() {
  return mockHost({
    storage: { groups: FIXTURE_GROUPS },
    settings: { language: 'ru', planPath: '/nonexistent/plan/', refreshSeconds: 20, localName: 'ноутбук', canvasFile: '', orcaCli: '', summaryOn: false },
    results: {
      'workspace.list': { workspaces: [], truncated: false },
      'statusBar.update': { ok: true },
      'agent.listSessions': { sessions: SESSIONS.map((x) => ({ ...x, hostId: 'local', branch: null, messageCount: 1 })), truncated: false }
    }
  })
}

test('сборщик отвечает без почт; холст берёт токены и аккаунты сервера из него', async () => {
  const worker = await mountWorker(main, { host: host() })
  const own = await worker.request('swarm.collect', {})
  assert.equal(isReport(own), true)
  assert.equal(JSON.stringify(own).includes('@'), false, 'почт в ответе сборщика нет')
  assert.deepEqual(own.accounts.map((a) => a.provider), ['claude', 'claude', 'codex'])
  assert.equal(own.sessions.some((s) => s.agent === 'claude'), true)

  const s = await worker.request('swarm.snapshot', { fresh: true })
  const req = calls.filter((a) => a[0] === 'plugin' && a[4] === 'swarm.collect')
  assert.deepEqual(req.map((a) => a[a.indexOf('--environment') + 1]), ['gpu-box'], 'недоступный mini не опрашивается')
  // Карточки показов забираются тем же каналом и тоже только с сервера на связи.
  assert.deepEqual(calls.filter((a) => a[0] === 'plugin' && a[4] === 'swarm.cardsPull').map((a) => a[a.indexOf('--environment') + 1]), ['gpu-box'])
  assert.deepEqual(
    s.tokens.map((t) => [t.label, t.today, t.note]),
    [
      ['ноутбук', s.tokens[0].today, null],
      ['gpu-box', 345_000, null],
      ['mini', null, 'нет данных']
    ]
  )
  const ci = s.nodes.find((n) => n.host === 'gpu-box' && n.state === 'working' && n.kind === 'agent')!
  assert.deepEqual([ci.tokensToday, ci.tokens, ci.historyId], [120_000, 700_000, 'srv-ci'], 'узел сервера с токенами из сборщика')
  assert.deepEqual(s.accounts.hosts.map((h) => [h.label, h.status]), [['ноутбук', 'ok'], ['gpu-box', 'ok'], ['mini', 'offline']])
  const studio = s.accounts.rows.find((r) => r.label.startsWith('Студия'))!
  assert.deepEqual([studio.cells.local?.active, studio.cells['gpu-box']?.active, studio.cells['gpu-box']?.left], [false, true, 50])
  assert.equal(JSON.stringify(s.accounts).includes('@'), false)
  await worker.deactivate()
})

test('сборщика на сервере нет — столбец сервера «нет данных», токены сервера не выдумываются', async () => {
  serverCollector = 'missing'
  const worker = await mountWorker(main, { host: host() })
  const s = await worker.request('swarm.snapshot', { fresh: true })
  const pc = s.accounts.hosts.find((h) => h.label === 'gpu-box')!
  assert.deepEqual([pc.status, pc.note], ['none', 'сборщик не установлен на этом компьютере'])
  assert.equal(s.accounts.rows.some((r) => 'gpu-box' in r.cells), false)
  assert.deepEqual(s.tokens.find((t) => t.label === 'gpu-box'), { host: 'gpu-box', label: 'gpu-box', today: null, since: null, note: 'нет данных' })
  await worker.deactivate()
})

test('Antigravity этого компьютера входит в счёт «сегодня»', async () => {
  const worker = await mountWorker(main, { host: host() })
  const own = await worker.request('swarm.collect', {})
  const agy = own.sessions.find((x) => x.sessionId.startsWith('agy:'))
  assert.equal(agy?.totalTokens, 42_000)
  assert.equal(agy?.today, 42_000, 'беседа начата сегодня — весь её счёт сегодняшний')
  assert.deepEqual(own.antigravity, { conversations: 1, error: null })
  await worker.deactivate()
})
