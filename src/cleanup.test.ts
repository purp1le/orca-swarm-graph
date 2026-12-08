// Дополнение «Уборка»: правила «похоже на завершённое», повторная проверка перед удалением, белый список, сборщик.
// Все данные — демонстрационные.
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkOne, clampDays, firstLine, folderSize, installCleanup, precheck, removeLocal, scanLocal, type CleanupCtx, type CleanupWorktree, type GitRunner, type ScanDeps } from './cleanup'
import { cleanupAllowed, CLEANUP_LOCAL, CLEANUP_SCAN, withWorktreeRemove } from './cleanup-allow'
import { cleanupText } from './cleanup-strings'
import { setLang } from './i18n'
import { assertAllowed, type CliRunner } from './sources'
import * as main from './worker'

const NOW = Date.UTC(2026, 11, 8, 12)
const DAY = 86_400_000

function wt(name: string, over: Partial<CleanupWorktree> = {}): CleanupWorktree {
  return {
    worktreeId: `repo-1::/demo/ws/${name}`,
    workspaceKind: 'git',
    repo: 'demo-app',
    path: `/demo/ws/${name}`,
    branch: `refs/heads/feature/${name}`,
    displayName: `Demo · ${name}`,
    isMainWorktree: false,
    defaultBranch: false,
    status: 'inactive',
    lastActivityAt: NOW - 20 * DAY,
    address: { worktree: `identity:wt2:local:${name}` },
    agents: [{ state: 'done', agentType: 'claude', updatedAt: NOW - 20 * DAY, lastAssistantMessage: `## Готово\n**Сделал** ${name}: тесты зелёные.` }],
    ...over
  }
}

/** git по таблице: путь → состояние; всё, чего нет в таблице, — ошибка. */
function fakeGit(table: Record<string, { status?: string; ahead?: number; subject?: string; broken?: boolean }>): GitRunner {
  return async (cwd, args) => {
    const t = table[cwd]
    if (!t || t.broken) throw new Error('fatal: not a git repository')
    if (args[0] === 'status') return t.status ?? ''
    if (args[0] === 'rev-parse' && args[1] === '--abbrev-ref') return 'origin/main\n'
    if (args[0] === 'rev-parse') {
      if (args.at(-1) === 'refs/heads/main') return 'abc\n'
      throw new Error('no ref')
    }
    if (args[0] === 'rev-list') return `${t.ahead ?? 0}\n`
    if (args[0] === 'log') return `${t.subject ?? ''}\n`
    throw new Error(`unexpected git ${args.join(' ')}`)
  }
}

function deps(run: CliRunner, git: GitRunner, over: Partial<ScanDeps> = {}): ScanDeps {
  return { run, git, size: () => ({ bytes: 340 * 1024 * 1024, more: false }), exists: (p) => p.startsWith('/demo/'), now: () => NOW, ...over }
}

/** Orca на подмене: проверяет каждую команду белым списком, как настоящий запуск. */
function fakeOrca(worktrees: () => CleanupWorktree[], calls: string[][], extra: (args: string[]) => unknown = () => undefined): CliRunner {
  return async (args) => {
    assertAllowed(args)
    calls.push(args)
    const x = extra(args)
    if (x !== undefined) return x
    if (args[0] === 'worktree' && args[1] === 'ps') return { worktrees: worktrees() }
    if (args[0] === 'workspace') return { evaluatedAt: NOW, rows: [] }
    if (args[0] === 'worktree' && args[1] === 'rm') return { removed: true }
    throw new Error(`unexpected ${args.join(' ')}`)
  }
}

test('правила без git: главная ветка, папка, закреплено, живой агент, недавно — не трогаю', () => {
  assert.equal(precheck(wt('a', { isMainWorktree: true }), NOW, 7), 'main')
  assert.equal(precheck(wt('a', { branch: 'refs/heads/master' }), NOW, 7), 'main')
  assert.equal(precheck(wt('a', { defaultBranch: true }), NOW, 7), 'main')
  assert.equal(precheck(wt('a', { workspaceKind: 'folder-workspace' }), NOW, 7), 'folder')
  assert.equal(precheck(wt('a', { botHome: true }), NOW, 7), 'folder')
  assert.equal(precheck(wt('a', { isPinned: true }), NOW, 7), 'pinned')
  assert.equal(precheck(wt('a', { agents: [{ state: 'working' }] }), NOW, 7), 'live')
  assert.equal(precheck(wt('a', { agents: [{ state: 'waiting' }] }), NOW, 7), 'live')
  assert.equal(precheck(wt('a', { agents: [{ state: 'something-new' }] }), NOW, 7), 'live', 'незнакомое состояние — живой')
  assert.equal(precheck(wt('a', { status: 'working', agents: [] }), NOW, 7), 'live')
  assert.equal(precheck(wt('a', { lastActivityAt: NOW - 2 * DAY, agents: [] }), NOW, 7), 'recent')
  assert.equal(precheck(wt('a', { lastOutputAt: NOW - DAY }), NOW, 7), 'recent', 'свежий вывод терминала — активность')
  assert.equal(precheck(wt('a', { address: { worktree: 'path:/demo/ws/a' } }), NOW, 7), 'unknown', 'без устойчивого адреса не убираем')
  assert.equal(precheck(wt('a'), NOW, 7), null)
  assert.equal(precheck(wt('a'), NOW, 30), 'recent', 'порог из настройки')
})

test('проверка с git: незакоммиченное, неизвестное, запрет Orca; влита ли ветка, итог, размер', async () => {
  const git = fakeGit({
    '/demo/ws/clean': { ahead: 0 },
    '/demo/ws/ahead': { ahead: 3 },
    '/demo/ws/dirty': { status: ' M src/a.ts\n?? notes.md\n' },
    '/demo/ws/nolog': { ahead: 0, subject: 'Fix login redirect' },
    '/demo/ws/veto': { ahead: 0 }
  })
  const d = deps(async () => ({}), git)
  const none = new Map<string, string>()
  const clean = await checkOne(d, wt('clean'), 7, none)
  assert.equal(clean.keep, null)
  assert.equal(clean.merge, 'merged')
  assert.equal(clean.outcome, 'Готово')
  assert.equal(clean.outcomeFrom, 'agent')
  assert.equal(clean.size, 340 * 1024 * 1024)
  assert.equal(clean.project, 'demo-app')
  assert.equal(clean.branch, 'feature/clean')
  assert.equal(clean.shell, 'claude')
  const ahead = await checkOne(d, wt('ahead'), 7, none)
  assert.deepEqual([ahead.keep, ahead.merge, ahead.ahead], [null, 'ahead', 3])
  const dirty = await checkOne(d, wt('dirty'), 7, none)
  assert.deepEqual([dirty.keep, dirty.detail], ['dirty', '2'])
  assert.equal(dirty.size, null, 'размер считается только у кандидатов')
  const nolog = await checkOne(d, wt('nolog', { agents: [] }), 7, none)
  assert.deepEqual([nolog.outcome, nolog.outcomeFrom], ['Fix login redirect', 'commit'])
  const broken = await checkOne(d, wt('broken'), 7, none)
  assert.equal(broken.keep, 'unknown')
  const gone = await checkOne(d, wt('gone', { path: '/elsewhere/gone' }), 7, none)
  assert.deepEqual([gone.keep, gone.detail], ['unknown', 'missing'])
  const veto = await checkOne(d, wt('veto'), 7, new Map([['repo-1::/demo/ws/veto', 'not-removable']]))
  assert.equal(veto.keep, 'orca')
  const pr = await checkOne(d, wt('ahead', { linkedPR: { number: 12, state: 'closed' } }), 7, none)
  assert.equal(pr.merge, 'pr-closed', 'PR известен — он главнее «не влита»')
})

test('обход: кандидаты первыми, старые выше; предпросмотр Orca только читается', async () => {
  const calls: string[][] = []
  const list = [wt('new', { lastActivityAt: NOW - 9 * DAY, agents: [] }), wt('main', { isMainWorktree: true }), wt('old', { lastActivityAt: NOW - 40 * DAY, agents: [] })]
  const rows = await scanLocal(deps(fakeOrca(() => list, calls), fakeGit({ '/demo/ws/new': {}, '/demo/ws/old': {} })), 7)
  assert.deepEqual(rows.map((r) => [r.name, r.keep]), [['Demo · old', null], ['Demo · new', null], ['Demo · main', 'main']])
  assert.deepEqual(calls.map((a) => a.slice(0, 3).join(' ')), ['worktree ps --limit', 'workspace cleanup preview', 'terminal list --limit'])
})

test('удаление: только выбранное, каждое проверяется заново прямо перед удалением, без --force', async () => {
  const calls: string[][] = []
  let list = [wt('a'), wt('b'), wt('c')]
  const git = fakeGit({ '/demo/ws/a': {}, '/demo/ws/b': {}, '/demo/ws/c': { status: ' M x\n' } })
  // Пока владелец смотрел окно, в «b» снова заработал агент, а в «c» появились правки.
  list = [wt('a'), wt('b', { agents: [{ state: 'working' }] }), wt('c')]
  const rows = await removeLocal(deps(fakeOrca(() => list, calls), git), ['identity:wt2:local:a', 'identity:wt2:local:b', 'identity:wt2:local:c', 'identity:wt2:local:zzz', 'path:/x'], 7)
  assert.deepEqual(
    rows.map((r) => [r.id.split(':').pop(), r.code, r.keep]),
    [['a', 'removed', null], ['b', 'kept', 'live'], ['c', 'kept', 'dirty'], ['zzz', 'gone', null], ['/x', 'gone', null]]
  )
  const rm = calls.filter((a) => a[0] === 'worktree' && a[1] === 'rm')
  assert.deepEqual(rm, [['worktree', 'rm', '--worktree', 'identity:wt2:local:a']])
})

test('удаление: ошибка Orca — «не убрано» с текстом, остальные идут дальше', async () => {
  const calls: string[][] = []
  const run = fakeOrca(() => [wt('a'), wt('b')], calls, (args) => {
    if (args[1] === 'rm' && args[3].endsWith(':a')) throw new Error('worktree has running terminals')
    return undefined
  })
  const rows = await removeLocal(deps(run, fakeGit({ '/demo/ws/a': {}, '/demo/ws/b': {} })), ['identity:wt2:local:a', 'identity:wt2:local:b'], 7)
  assert.deepEqual(rows.map((r) => [r.code, r.detail]), [['failed', 'worktree has running terminals'], ['removed', null]])
})

test('белый список: удаление только по identity, без флагов, только внутри подтверждённой уборки', async () => {
  assert.equal(cleanupAllowed(['workspace', 'cleanup', 'preview']), true)
  assert.throws(() => cleanupAllowed(['workspace', 'cleanup', 'run']), /not allowed/)
  assert.throws(() => cleanupAllowed(['workspace', 'cleanup', 'preview', '--environment', 'x']), /not allowed/)
  assert.throws(() => assertAllowed(['worktree', 'rm', '--worktree', 'identity:wt2:local:a']), /owner confirmed/)
  await withWorktreeRemove(async () => {
    ok(() => assertAllowed(['worktree', 'rm', '--worktree', 'identity:wt2:local:a']))
    for (const bad of [
      ['worktree', 'rm', '--worktree', 'identity:wt2:local:a', '--force'],
      ['worktree', 'rm', '--worktree', 'identity:wt2:local:a', '--delete-branch'],
      ['worktree', 'rm', '--worktree', 'identity:wt2:local:a', '--environment', 'server-a'],
      ['worktree', 'rm', '--worktree', 'path:/demo/ws/a'],
      ['worktree', 'rm', '--worktree', 'name:main'],
      ['worktree', 'rm', '--worktree', 'identity:a', '--worktree', 'identity:b'],
      ['worktree', 'rm']
    ])
      assert.throws(() => assertAllowed(bad))
  })
  assert.throws(() => assertAllowed(['worktree', 'rm', '--worktree', 'identity:wt2:local:a']), /owner confirmed/)
  ok(() => assertAllowed([...CLEANUP_SCAN, '--data', '{"idleDays":7}', '--environment', 'server-a']))
  assert.throws(() => assertAllowed([...CLEANUP_SCAN, '--data', '{"idleDays":7,"x":1}', '--environment', 'server-a']))
  assert.throws(() => assertAllowed([...CLEANUP_SCAN, '--data', '{"idleDays":7}']), /--environment/)
  ok(() => assertAllowed([...CLEANUP_LOCAL, '--data', '{"ids":["identity:wt2:local:a","identity:wt2:local:b"],"idleDays":7}', '--environment', 'server-a']))
  assert.throws(() => assertAllowed([...CLEANUP_LOCAL, '--data', '{"ids":["path:/x"],"idleDays":7}', '--environment', 'server-a']))
  assert.throws(() => assertAllowed([...CLEANUP_LOCAL, '--data', '{"ids":["identity:a\\"],\\"force\\":true"],"idleDays":7}', '--environment', 'server-a']))
  assert.throws(() => assertAllowed(['plugin', 'dev', 'request', 'local.swarm-graph', 'swarm.cleanupRemove', '--data', '{}', '--environment', 'server-a']))
})

/** Команда проходит белый список. */
function ok(fn: () => unknown): void {
  fn()
}

function mountCleanup(ctx: Omit<CleanupCtx, 'orca'>, settings: Record<string, number | boolean> = { cleanupIdleDays: 7 }) {
  return mountWorker({ default: (orca) => installCleanup({ ...ctx, orca }) }, { host: mockHost({ settings }) })
}

test('холст: этот компьютер и сборщики других; без сборщика, старый сборщик и «не на связи» — понятно', async () => {
  const calls: string[][] = []
  const remoteRow = { id: 'identity:wt2:local:r1', project: 'atlas-web', name: 'Atlas · export', branch: 'feature/export', shell: 'codex', lastActive: NOW - 12 * DAY, outcome: 'Export done', outcomeFrom: 'agent', merge: 'merged', ahead: 0, size: 1000, sizeMore: false, keep: null, detail: null }
  const run = fakeOrca(() => [wt('a')], calls, (args) => {
    if (args[4] !== 'swarm.cleanupScan') return undefined
    const env = args[args.indexOf('--environment') + 1]
    if (env === 'server-a') return { result: [remoteRow] }
    if (env === 'server-b') throw Object.assign(new Error('no handler'), { code: 'unknown_method' })
    throw Object.assign(new Error('plugin_not_found'), { code: 'plugin_not_found' })
  })
  const w = await mountCleanup({
    run,
    localLabel: () => 'laptop',
    remotes: () => [
      { host: 'server-a', hostLabel: 'server-a', ok: true },
      { host: 'server-b', hostLabel: 'server-b', ok: true },
      { host: 'server-c', hostLabel: 'server-c', ok: true },
      { host: 'server-d', hostLabel: 'server-d', ok: false }
    ],
    deps: { git: fakeGit({ '/demo/ws/a': {} }), size: () => null, exists: () => true, now: () => NOW }
  })
  const v = await w.request('swarm.cleanup', {})
  assert.equal(v.idleDays, 7)
  assert.deepEqual(v.hosts.map((h) => [h.hostLabel, h.status, h.rows.length]), [['laptop', 'ok', 1], ['server-a', 'ok', 1], ['server-b', 'old', 0], ['server-c', 'none', 0], ['server-d', 'offline', 0]])
  const scanCall = calls.find((a) => a[4] === 'swarm.cleanupScan')
  assert.equal(scanCall?.[scanCall.indexOf('--data') + 1], '{"idleDays":7}')
  assert.ok(!calls.some((a) => a[1] === 'rm'), 'обход ничего не удаляет')
})

test('холст: удалить на другом компьютере — делает сборщик там; ответ сводится по каждому', async () => {
  const calls: string[][] = []
  const run = fakeOrca(() => [wt('a')], calls, (args) => {
    if (args[4] === 'swarm.cleanupLocal') return { result: [{ host: 'local', id: 'identity:wt2:local:r1', code: 'removed', keep: null, detail: null }] }
    return undefined
  })
  const w = await mountCleanup(
    { run, localLabel: () => 'laptop', remotes: () => [{ host: 'server-a', hostLabel: 'server-a', ok: true }], deps: { git: fakeGit({ '/demo/ws/a': {} }), size: () => null, exists: () => true, now: () => NOW } },
    { cleanupIdleDays: 10 }
  )
  const r = await w.request('swarm.cleanupRemove', {
    items: [
      { host: 'local', id: 'identity:wt2:local:a' },
      { host: 'server-a', id: 'identity:wt2:local:r1' },
      { host: 'server-a', id: 'identity:wt2:local:r2' }
    ]
  })
  assert.deepEqual(r.rows.map((x) => [x.host, x.id.split(':').pop(), x.code]), [['local', 'a', 'removed'], ['server-a', 'r1', 'removed'], ['server-a', 'r2', 'failed']])
  const remote = calls.find((a) => a[4] === 'swarm.cleanupLocal') as string[]
  assert.equal(remote[remote.indexOf('--data') + 1], '{"ids":["identity:wt2:local:r1","identity:wt2:local:r2"],"idleDays":10}')
  assert.equal(remote[remote.indexOf('--environment') + 1], 'server-a')
  assert.deepEqual(calls.filter((a) => a[1] === 'rm').map((a) => a[3]), ['identity:wt2:local:a'], 'здесь удалено только своё')
})

test('сборщик: убирает у себя только то, что и сейчас под уборку', async () => {
  const calls: string[][] = []
  const list = [wt('a'), wt('b', { lastActivityAt: NOW - DAY / 2 })]
  const w = await mountCleanup(
    { run: fakeOrca(() => list, calls), localLabel: () => 'server-a', remotes: () => [], deps: { git: fakeGit({ '/demo/ws/a': {}, '/demo/ws/b': {} }), size: () => null, exists: () => true, now: () => NOW } },
    { cleanupIdleDays: 7, cleanupRemote: true }
  )
  const rows = await w.request('swarm.cleanupLocal', { ids: ['identity:wt2:local:a', 'identity:wt2:local:b'], idleDays: 7 })
  assert.deepEqual(rows.map((r) => [r.code, r.keep]), [['removed', null], ['kept', 'recent']])
  const scan = await w.request('swarm.cleanupScan', { idleDays: 0 })
  assert.equal(scan.find((r) => r.name === 'Demo · b')?.keep, 'recent', 'порог не меньше одного дня')
})

test('воркер плагина отвечает на «Уборку»', async () => {
  main.setCliRunnerForTests(fakeOrca(() => [wt('a', { path: '/nonexistent/demo/a' })], []))
  main.setPluginRootForTests('/tmp/nonexistent-swarm-graph-root')
  main.setAntigravityForTests({ open: null, dirs: [] })
  main.setRenameHoldForTests(true)
  const w = await mountWorker(main, { host: mockHost({ settings: { cleanupIdleDays: 7, localName: 'laptop' }, results: { 'statusBar.update': { ok: true } } }) })
  const v = await w.request('swarm.cleanup', {})
  assert.equal(v.hosts[0].host, 'local')
  assert.deepEqual(v.hosts[0].rows.map((r) => [r.name, r.keep, r.detail]), [['Demo · a', 'unknown', 'missing']])
  await w.deactivate()
  main.setCliRunnerForTests(null)
})

test('мелочи: порог, первая строка итога, размер с бюджетом', () => {
  assert.deepEqual([clampDays(undefined), clampDays(0), clampDays(3.6), clampDays(9999)], [7, 1, 4, 365])
  assert.equal(firstLine('\n\n- **Итог**: всё `готово`\nвторая'), 'Итог: всё готово')
  assert.equal(firstLine('x'.repeat(300))?.length, 140)
  assert.equal(firstLine('  \n'), null)
  const dir = mkdtempSync(join(tmpdir(), 'sg-clean-'))
  mkdirSync(join(dir, 'sub'))
  for (let i = 0; i < 5; i++) writeFileSync(join(dir, 'sub', `f${i}`), 'abcd')
  assert.deepEqual(folderSize(dir), { bytes: 20, more: false })
  assert.equal(folderSize(dir, 2)?.more, true)
  assert.equal(folderSize(join(dir, 'nope')), null)
})

test('словарь: оба языка с одинаковыми ключами, русские числа', () => {
  setLang('ru')
  const ru = cleanupText()
  assert.equal(ru.keep.terminal, 'открыт терминал')
  assert.deepEqual([ru.ago(0), ru.ago(DAY), ru.ago(2 * DAY), ru.ago(5 * DAY), ru.ago(21 * DAY)], ['сегодня', 'вчера', '2 дня назад', '5 дней назад', '21 день назад'])
  assert.equal(ru.confirmTitle(3), 'Убрать 3 рабочих пространства?')
  assert.equal(ru.size(340 * 1024 * 1024, false), '340 МБ')
  assert.equal(ru.size(1.5 * 1024 ** 3, true), 'больше 1,5 ГБ')
  setLang('en')
  assert.equal(cleanupText().size(1.5 * 1024 ** 3, false), '1.5 GB')
  assert.equal(cleanupText().keep.terminal, 'open terminal')
  setLang('ru')
})

test('открытый терминал, даже без агента: не трогаю — по счёту Orca и по списку терминалов, и перед самым удалением', async () => {
  assert.equal(precheck(wt('a', { agents: [], liveTerminalCount: 1 }), NOW, 7), 'terminal')
  assert.equal(precheck(wt('a', { agents: [], unverifiableTerminalCount: 1 }), NOW, 7), 'terminal')
  assert.equal(precheck(wt('a', { agents: [], hasAttachedPty: true }), NOW, 7), 'terminal')
  assert.equal(precheck(wt('a', { agents: [], terminalVerdict: 'something-new' }), NOW, 7), 'terminal', 'незнакомый вердикт — открыт')
  assert.equal(precheck(wt('a', { agents: [], liveTerminalCount: 0, terminalVerdict: 'none' }), NOW, 7), null)
  assert.equal(precheck(wt('a'), NOW, 7, { ids: new Set(), paths: new Set(['/demo/ws/a']) }), 'terminal')
  assert.equal(precheck(wt('a'), NOW, 7, { ids: new Set(['repo-1::/demo/ws/a']), paths: new Set() }), 'terminal')
  // Терминал открыли между обходом и удалением: пространство остаётся.
  const calls: string[][] = []
  let terminals: { worktreeId: string; worktreePath: string }[] = []
  const run = fakeOrca(() => [wt('a')], calls, (args) => (args[0] === 'terminal' && args[1] === 'list' ? { terminals } : undefined))
  const d = deps(run, fakeGit({ '/demo/ws/a': {} }))
  assert.equal((await scanLocal(d, 7))[0].keep, null)
  terminals = [{ worktreeId: 'repo-1::/demo/ws/a', worktreePath: '/demo/ws/a' }]
  assert.equal((await scanLocal(d, 7))[0].keep, 'terminal')
  const res = await removeLocal(d, ['identity:wt2:local:a'], 7)
  assert.deepEqual(res.map((r) => [r.code, r.keep]), [['kept', 'terminal']])
  assert.ok(!calls.some((a) => a[1] === 'rm'), 'ничего не удалено')
})

test('сборщик: удаление по просьбе другого компьютера выключено по умолчанию — понятный отказ, ничего не удалено', async () => {
  setLang('en')
  const calls: string[][] = []
  const w = await mountCleanup({ run: fakeOrca(() => [wt('a')], calls), localLabel: () => 'server-a', remotes: () => [], deps: { git: fakeGit({ '/demo/ws/a': {} }), size: () => null, exists: () => true, now: () => NOW } })
  await assert.rejects(() => w.request('swarm.cleanupLocal', { ids: ['identity:wt2:local:a'], idleDays: 7 }), /removal requested from another computer is off on “server-a”/)
  assert.ok(!calls.some((a) => a[1] === 'rm'))
  // Обход (только чтение) работает и без настройки.
  assert.equal((await w.request('swarm.cleanupScan', { idleDays: 7 })).length, 1)
  setLang('ru')
})
