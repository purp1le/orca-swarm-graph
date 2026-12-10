// Воркер на подменённом CLI: собирает снимок со всех компьютеров, открывает сессии, хранит группы.
import { afterEach, assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'
import { FIXTURE_GROUPS, fakeCli } from './fixtures'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setLang } from './i18n'

// The original assertions are in Russian; English is covered in i18n.test.ts.
setLang('ru')

const calls: string[][] = []
main.setCliRunnerForTests(async (args) => {
  calls.push(args)
  return fakeCli(args)
})
main.setPluginRootForTests('/tmp/nonexistent-swarm-graph-root')
// База Antigravity этого компьютера в тестах не читается.
main.setAntigravityForTests({ open: null, dirs: [] })
// Переименования проверяются отдельно (stage2.test.ts).
main.setRenameHoldForTests(true)

afterEach(() => {
  calls.length = 0
})

function host() {
  return mockHost({
    storage: { groups: FIXTURE_GROUPS },
    settings: { language: 'ru', planPath: '/nonexistent/plan/', refreshSeconds: 20, localName: 'ноутбук', canvasFile: '', orcaCli: '' },
    results: {
      'workspace.list': { workspaces: [], truncated: false },
      'terminal.focus': { focused: true },
      'workspace.open': { opened: true },
      'statusBar.update': { ok: true }
    }
  })
}

test('снимок: ноутбук и сервер, недоступный mini помечен, ничего не пишет агентам', async () => {
  const worker = await mountWorker(main, { host: host() })
  const s = await worker.request('swarm.snapshot', { fresh: true })
  assert.deepEqual(
    s.hosts.map((h) => [h.label, h.ok]),
    [['ноутбук', true], ['gpu-box', true], ['mini', false]]
  )
  assert.ok(s.nodes.some((n) => n.hostLabel === 'gpu-box' && n.state === 'working'))
  assert.equal(s.direction.error?.startsWith('нет файла или папки'), true)
  assert.equal(s.direction.source, 'plan-file')
  // Только команды чтения.
  const heads = new Set(calls.map((a) => `${a[0]} ${a[1]}`))
  for (const h of heads) assert.ok(['worktree ps', 'environment list', 'bot list', 'bot item', 'bot chats', 'orchestration worker-list', 'orchestration run-show', 'orchestration inbox', 'terminal list', 'account list', 'plugin dev'].includes(h), h)
  assert.ok(worker.posts.some((p) => p.event === 'swarm.changed'))
  assert.deepEqual(s.limits.map((l) => l.label), ['Claude', 'Codex'], 'лимиты подписок в снимке')
  // Обрамление одно (полоса сверху): выбора варианта ни в снимке, ни в настройках нет.
  assert.equal('ui' in s, false)
  const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8')) as { contributes: { settings: { language: 'ru', key: string }[] } }
  assert.equal(manifest.contributes.settings.some((x) => x.key === 'frame'), false)
  assert.equal(worker.host.callsOf('statusBar.update').length > 0, true)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('клик открывает сессию: локальный терминал, сервер через CLI', async () => {
  const worker = await mountWorker(main, { host: host() })
  const s = await worker.request('swarm.snapshot', { fresh: true })
  const orch = s.nodes.find((n) => n.title === 'acme-hq · main')!
  const r1 = await worker.request('swarm.open', { nodeId: orch.id })
  assert.equal(r1.ok, true)
  assert.deepEqual(worker.host.callsOf('terminal.focus'), [{ terminalId: 'term_orch' }])
  const ci = s.nodes.find((n) => n.title === 'CI: подтвердить запасной путь')!
  calls.length = 0
  const r2 = await worker.request('swarm.open', { nodeId: ci.id })
  // Чат на сервере Orca открывает только в окне сервера: честно говорим и даём запасной путь.
  assert.equal(r2.ok, false)
  assert.match(r2.message, /Projects.*acme-tools.*ci-fallback-check.*gpu-box/)
  assert.deepEqual(calls, [['worktree', 'activate', '--worktree', 'identity:wt2:local:ci', '--environment', 'gpu-box']])
  const sa = s.nodes.find((n) => n.title === 'side-app · main')!
  calls.length = 0
  await worker.request('swarm.open', { nodeId: sa.id })
  assert.deepEqual(calls, [['terminal', 'switch', '--terminal', 'term_sa', '--environment', 'gpu-box']])
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('группы владельца сохраняются в хранилище плагина', async () => {
  const h = host()
  const worker = await mountWorker(main, { host: h })
  await worker.request('swarm.snapshot', { fresh: true })
  const s = await worker.request('swarm.setGroups', {
    groups: [
      { id: 'acme', name: 'Acme', projects: ['acme-tools', 'acme-hq'] },
      { id: 'side', name: 'Side app', projects: ['side-app'] }
    ]
  })
  assert.deepEqual(s.groups.map((g) => g.name), ['Acme', 'Side app', 'Прочее'])
  assert.equal(s.nodes.find((n) => n.title === 'side-app · main')!.groupId, 'side')
  const stored = h.data().storage.groups as { id: string }[]
  assert.deepEqual(stored.map((g) => g.id), ['acme', 'side', 'other'])
  await worker.deactivate()
})

test('холст не открывается без единого пространства и честно говорит почему', async () => {
  const worker = await mountWorker(main, { host: host() })
  const r = await worker.request('swarm.openCanvas', {})
  assert.equal(r.ok, false)
  assert.match(r.message, /нет пространств/)
  await worker.deactivate()
})

/** A worker whose Orca shows `shown` until `workspace.open` names another workspace (or never moves, with `stuck`). */
function openHost(dir: string, shown: string | null, opts: { stuck?: boolean; canvasFile?: string; capabilities?: string[] } = {}) {
  let current = shown
  return mockHost({
    ...(opts.capabilities ? { capabilities: opts.capabilities } : {}),
    settings: { language: 'ru', planPath: '/nonexistent/plan/', refreshSeconds: 20, localName: 'ноутбук', canvasFile: opts.canvasFile ?? join(dir, 'sub', 'SWARM GRAPH.swarm'), orcaCli: '' },
    results: {
      'workspace.list': { workspaces: [{ id: 'ws1', kind: 'folder', name: 'swarm', path: dir, branch: null, hostId: 'local' }, { id: 'bot', kind: 'folder', name: 'Planner', path: join(dir, '..', 'bot'), branch: null, hostId: 'local' }], truncated: false },
      'workspace.readContext': () => (current ? { workspaceId: current, branch: '', displayName: current, terminals: [] } : null),
      'workspace.open': ({ workspaceId }: { workspaceId: string }) => {
        if (!opts.stuck) current = workspaceId
        return { opened: true }
      },
      'editor.open': { opened: true },
      'notifications.show': { delivered: true },
      'statusBar.update': { ok: true }
    }
  })
}

test('холст открывается во вкладке пространства по пути относительно него', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'swarm-graph-'))
  mkdirSync(join(dir, 'sub'))
  const worker = await mountWorker(main, { host: openHost(dir, 'ws1') })
  const r = await worker.request('swarm.openCanvas', {})
  assert.equal(r.ok, true, r.message)
  assert.deepEqual(worker.host.callsOf('editor.open'), [{ workspaceId: 'ws1', path: 'sub/SWARM GRAPH.swarm' }])
  // Shown even when it already is focused: that also leaves Settings.
  assert.deepEqual(worker.host.callsOf('workspace.open'), [{ workspaceId: 'ws1' }])
  assert.ok(worker.logs.some((l) => /open canvas \(panel\): opened in workspace “swarm”/.test(l)), worker.logs.join('\n'))
  await worker.deactivate()
  rmSync(dir, { recursive: true, force: true })
})

test('из чата бота холст открывается в своём пространстве и Orca переходит туда', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'swarm-graph-'))
  mkdirSync(join(dir, 'sub'))
  const worker = await mountWorker(main, { host: openHost(dir, 'bot') })
  const r = await worker.request('swarm.openCanvas', {})
  assert.equal(r.ok, true, r.message)
  const order = worker.host.calls.map((c) => c.method).filter((m) => m === 'workspace.open' || m === 'editor.open')
  assert.deepEqual(order, ['workspace.open', 'editor.open'])
  assert.ok(worker.logs.some((l) => /opened in workspace “swarm” \(was showing folder workspace “Planner”\)/.test(l)), worker.logs.join('\n'))
  assert.equal(worker.host.callsOf('notifications.show').length, 0)
  await worker.deactivate()
  rmSync(dir, { recursive: true, force: true })
})

test('если Orca так и не показала холст — сообщение владельцу и строка в журнале', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'swarm-graph-'))
  mkdirSync(join(dir, 'sub'))
  const worker = await mountWorker(main, { host: openHost(dir, 'bot', { stuck: true }) })
  const r = await worker.request('swarm.openCanvas', {})
  assert.equal(r.ok, false)
  assert.match(r.message, /Orca показывает другое/)
  assert.equal(worker.host.callsOf('notifications.show').length, 1)
  assert.ok(worker.logs.some((l) => /open canvas \(panel\): failed: /.test(l)))
  // 0.3.1 lacked notifications:show, so Orca refused this call and nothing reached the screen.
  await flush()
  assert.deepEqual(worker.host.refusals, [])
  assert.ok(worker.logs.some((l) => /open canvas \(panel\): notification shown/.test(l)), worker.logs.join('\n'))
  await worker.deactivate()
  rmSync(dir, { recursive: true, force: true })
})

test('отказ Orca в уведомлении попадает в журнал, а не теряется', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'swarm-graph-'))
  mkdirSync(join(dir, 'sub'))
  const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8')) as { capabilities: { kind: string }[] }
  const without = manifest.capabilities.map((c) => c.kind).filter((k) => k !== 'notifications:show')
  const worker = await mountWorker(main, { host: openHost(dir, 'bot', { stuck: true, capabilities: without }) })
  const r = await worker.request('swarm.openCanvas', {})
  assert.equal(r.ok, false)
  await flush()
  assert.deepEqual(worker.host.refusals.map((x) => [x.method, x.code]), [['notifications.show', 'capability_denied']])
  assert.ok(worker.logs.some((l) => /open canvas \(panel\): notification refused: /.test(l)), worker.logs.join('\n'))
  await worker.deactivate()
  rmSync(dir, { recursive: true, force: true })
})

test('файл холста вне пространств: не молчит', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'swarm-graph-'))
  const worker = await mountWorker(main, { host: openHost(dir, 'ws1', { canvasFile: '/nowhere/x.swarm' }) })
  const r = await worker.request('swarm.openCanvas', {})
  assert.equal(r.ok, false)
  assert.deepEqual(worker.host.callsOf('notifications.show'), [{ title: 'Swarm Graph', body: r.message }])
  assert.ok(worker.logs.some((l) => l.includes('failed') && l.includes('/nowhere/x.swarm')))
  assert.equal(worker.host.callsOf('editor.open').length, 0)
  await worker.deactivate()
  rmSync(dir, { recursive: true, force: true })
})

test('событие смены состояния агента перечитывает данные', async () => {
  const worker = await mountWorker(main, { host: host() })
  await worker.request('swarm.snapshot', { fresh: true })
  calls.length = 0
  await worker.emit('agent.status.changed', { workspaceId: null, paneKey: 'p', state: 'working', receivedAt: 1 })
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

/** Lets the notification's fire-and-forget promise settle. */
function flush(): Promise<void> {
  return new Promise((r) => setTimeout(r, 0))
}
