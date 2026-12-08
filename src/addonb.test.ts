// Дополнение Б: детектор застрявших и «Задание»/«Отчёт». Всё на демо-данных (src/addonb-demo.ts).
import { assert, mockHost, mount, mountWorker, test } from 'orca/testing'
import * as panel from './panel'
import { readFileSync } from 'node:fs'
import * as main from './worker'
import { assertAllowed } from './sources'
import { actionSig, detectStuck, historySignals, stuckSettings, STUCK_DEFAULTS, STUCK_KEYS, trailLoop, type TrailStep } from './stuck'
import { parseReport, taskSources } from './taskview'
import { stuckText, tb } from './addonb-strings'
import { setLang } from './i18n'
import { DEMO_LOCAL_DISPATCHES, DEMO_REMOTE_DISPATCHES, DEMO_T, demoCli, demoSnapshot, demoTaskViews } from './addonb-demo'
import { filterLists, whyLine } from './addonb-panel'
import { foldText, tabBody } from '../editor/addonb'
import type { SwarmNode } from './protocol'

const MIN = 60_000
const byTitle = (title: string) => demoSnapshot().nodes.find((n) => n.title === title) as SwarmNode

test('настройки: значения по умолчанию, пределы, выключение чтения истории', () => {
  assert.deepEqual(stuckSettings(null), STUCK_DEFAULTS)
  assert.deepEqual(stuckSettings({ stuckIdleMinutes: 1, stuckLoopRepeats: 99, stuckCompactions: 5.4, stuckPermissionMinutes: 'x', stuckReadHistory: false }), {
    idleMin: 5,
    loopRepeats: 20,
    compactMax: 5,
    permissionMin: STUCK_DEFAULTS.permissionMin,
    readHistory: false
  })
  // Каждая настройка объявлена в манифесте, значения по умолчанию совпадают.
  const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8')) as { contributes: { settings: { key: string; default: unknown }[] } }
  const defaults: Record<string, unknown> = { idleMin: 30, loopRepeats: 4, compactMax: 3, permissionMin: 10, readHistory: true }
  for (const [k, key] of Object.entries(STUCK_KEYS)) {
    const s = manifest.contributes.settings.find((x) => x.key === key)
    assert.ok(s, key)
    assert.equal(s!.default, defaults[k], key)
  }
})

test('демо: у каждого застрявшего одна причина, оранжевый — только ждущий владельца', () => {
  const s = demoSnapshot()
  const why = Object.fromEntries(s.nodes.filter((n) => n.stuckWhy).map((n) => [n.title, n.stuckWhy!.kind]))
  assert.deepEqual(why, {
    'Экспорт отчётов в CSV': 'idle',
    'Починить тесты парсера': 'errors',
    'Перевести справку на английский': 'compact',
    'Обновить зависимости': 'permission',
    'Нагрузочный прогон API': 'loop'
  })
  for (const n of s.nodes) {
    if (!n.stuck) continue
    // Спокойная отметка: «застрял» не делает узел оранжевым; оранжевый — запрос разрешения, он ждёт владельца.
    assert.equal(n.needsYou, n.stuckWhy!.kind === 'permission', n.title)
  }
  // Координатор, который следит за воркерами, и обычная работа — не застряли.
  assert.equal(byTitle('Релиз 2.4: координатор').stuck, false)
  assert.equal(byTitle('Разобраться с кешем сборки').stuck, false)
  assert.equal(byTitle('Заметки к релизу 2.4').stuck, false)
})

test('причины одной строкой на двух языках', () => {
  setLang('ru')
  assert.equal(stuckText({ kind: 'idle', minutes: 47 }), 'нет активности 47 мин')
  assert.equal(stuckText({ kind: 'permission', minutes: 75 }), 'висит на запросе разрешения 1 ч 15 мин')
  assert.equal(stuckText({ kind: 'errors', count: 6, what: 'Bash' }), 'ходит по кругу: 6 ошибок подряд (Bash)')
  assert.equal(stuckText({ kind: 'compact', count: 3 }), 'сжимал контекст 3 раза')
  setLang('en')
  assert.equal(stuckText({ kind: 'idle', minutes: 47 }), 'no activity for 47 min')
  assert.equal(tb().filterStuck, 'Stuck')
  setLang('ru')
  assert.equal(tb().filterStuck, 'Застряли')
  for (const n of demoSnapshot().nodes.filter((x) => x.stuckWhy)) assert.ok(!stuckText(n.stuckWhy!).includes('\n'))
})

test('круг по следу действий: два чередующихся действия — да, обычная работа — нет', () => {
  const step = (sig: string, i: number): TrailStep => ({ sig, what: sig, at: DEMO_T + i })
  const ab = ['A', 'B', 'A', 'B', 'A', 'B', 'A', 'B'].map(step)
  assert.deepEqual(trailLoop(ab, 4), { count: 4, what: 'A' })
  assert.equal(trailLoop(ab.slice(0, 6), 4), null)
  // Правка разных мест и тесты — много разных действий, не круг.
  const work = ['Edit a', 'Bash test', 'Edit b', 'Bash test', 'Edit c', 'Bash test', 'Read d', 'Bash test'].map(step)
  assert.equal(trailLoop(work, 4), null)
  assert.deepEqual(actionSig({ tool: 'Bash', toolInput: '  npm   test ' }), { sig: 'Bash\u0000npm test', what: 'Bash: npm test' })
  assert.equal(actionSig({ tool: null, toolInput: null }), null)
  // След превращается в причину только у работающей сессии, не у следящего координатора.
  const n = { ...byTitle('Разобраться с кешем сборки') }
  assert.equal(detectStuck(n, DEMO_T, STUCK_DEFAULTS, ab)?.kind, 'loop')
  assert.equal(detectStuck({ ...n, monitoring: true }, DEMO_T, STUCK_DEFAULTS, ab), null)
})

test('история: ошибки подряд, повтор ответа, сжатия', () => {
  const h = historySignals(
    {
      entries: [
        { kind: 'message', role: 'user', text: '/compact' },
        { kind: 'tool', name: 'Bash', state: 'completed' },
        { kind: 'message', role: 'system', text: 'Conversation compacted' },
        { kind: 'tool', name: 'Bash', state: 'failed' },
        { kind: 'message', role: 'assistant', text: 'Пробую ещё раз.' },
        { kind: 'tool', name: 'Bash', state: 'failed' },
        { kind: 'tool', name: 'Bash', state: 'running' }
      ]
    },
    4
  )
  assert.deepEqual(h, { loop: null, errors: { count: 2, what: 'Bash' }, compactions: 2 })
  // Агент сам пишет слово «compact» — это не сжатие.
  assert.equal(historySignals({ entries: [{ kind: 'message', role: 'assistant', text: 'Conversation compacted, done' }] }, 4).compactions, 0)
  assert.equal(historySignals(null, 4).errors, null)
  const loop = historySignals({ entries: Array.from({ length: 3 }, () => ({ kind: 'message', role: 'assistant', text: 'Жду, пока поднимется сервис.' })) }, 4)
  assert.equal(loop.loop?.count, 3)
})

test('пороги: нет активности, запрос разрешения, ожидание ответа без инструмента', () => {
  const base = byTitle('Разобраться с кешем сборки')
  assert.equal(detectStuck({ ...base, updatedAt: DEMO_T - 29 * MIN }, DEMO_T, STUCK_DEFAULTS), null)
  assert.deepEqual(detectStuck({ ...base, updatedAt: DEMO_T - 31 * MIN }, DEMO_T, STUCK_DEFAULTS), { kind: 'idle', minutes: 31 })
  assert.equal(detectStuck({ ...base, updatedAt: DEMO_T - 31 * MIN }, DEMO_T, { ...STUCK_DEFAULTS, idleMin: 60 }), null)
  const wait = { ...base, state: 'waiting' as const, needsYou: true, stateSince: DEMO_T - 11 * MIN }
  assert.equal(detectStuck(wait, DEMO_T, STUCK_DEFAULTS)?.kind, 'permission')
  // Ждёт ответа на вопрос (нет инструмента) — это не «висит на разрешении».
  assert.equal(detectStuck({ ...wait, tool: null }, DEMO_T, STUCK_DEFAULTS), null)
  assert.equal(detectStuck({ ...wait, stateSince: DEMO_T - 5 * MIN }, DEMO_T, STUCK_DEFAULTS), null)
  assert.equal(detectStuck({ ...base, finished: true, updatedAt: 0 }, DEMO_T, STUCK_DEFAULTS), null)
  assert.equal(detectStuck({ ...base, service: true, updatedAt: 0 }, DEMO_T, STUCK_DEFAULTS), null)
})

test('панель: фильтр «Застряли» без повторов в «Все», причина одной строкой', () => {
  const s = demoSnapshot()
  const all = filterLists(s.nodes, 'all')
  assert.deepEqual(all.needs.map((n) => n.title), ['Обновить зависимости'])
  assert.equal(all.stuck.some((n) => n.needsYou), false)
  const stuck = filterLists(s.nodes, 'stuck')
  assert.equal(stuck.needs.length, 0)
  assert.equal(stuck.stuck.length, 5)
  assert.deepEqual(filterLists(s.nodes, 'needs').stuck, [])
  assert.equal(whyLine(byTitle('Экспорт отчётов в CSV'), 'x'), 'нет активности 47 мин')
  assert.equal(whyLine(byTitle('Разобраться с кешем сборки'), 'прежний текст'), 'прежний текст')
})

test('панель «Кто над чем»: фильтр «Застряли» показывает всех застрявших с причиной', async () => {
  setLang('ru')
  const s = demoSnapshot()
  const view = await mount(panel, { host: mockHost({ requests: { 'swarm.snapshot': () => s } }) })
  // «Все»: ждущий тебя — в «Ждут тебя» с причиной; остальные застрявшие — ниже, без повтора.
  assert.ok(view.find({ text: 'висит на запросе разрешения 26 мин' }) || view.find({ text: /висит на запросе разрешения/ }))
  assert.ok(view.find({ text: 'нет активности 47 мин' }))
  await view.press({ text: 'Застряли 5' })
  const text = view.summary().join('\n')
  assert.ok(!/^Ждут тебя$/m.test(text), text)
  for (const t of ['Экспорт отчётов в CSV', 'Починить тесты парсера', 'Перевести справку на английский', 'Обновить зависимости', 'Нагрузочный прогон API']) assert.ok(view.find({ text: t }), t)
  assert.ok(view.find({ text: /ходит по кругу: 6 ошибок подряд/ }))
  assert.ok(!view.find({ text: 'Разобраться с кешем сборки' }))
  await view.press({ text: 'Ждут тебя 1' })
  assert.ok(view.find({ text: 'Обновить зависимости' }))
  assert.ok(!view.find({ text: 'Экспорт отчётов в CSV' }))
  assert.deepEqual(view.errors, [])
  view.unmount()
})

test('белый список: task-list только читает', () => {
  assertAllowed(['orchestration', 'task-list', '--run', 'run_demo', '--full'])
  assertAllowed(['orchestration', 'task-list', '--run', 'run_demo', '--full', '--environment', 'server-1'])
  for (const bad of [['orchestration', 'task-create'], ['orchestration', 'task-update'], ['orchestration', 'brief'], ['agent', 'send']]) {
    assert.throws(() => assertAllowed(bad), /not allowed/)
  }
})

test('итог поручения: строка JSON, объект, простой текст, пусто', () => {
  assert.deepEqual(parseReport('{"subject":"S","body":"B","outcome":"succeeded","filesModified":["a","b"],"completedAt":"2026-12-08T09:40:00Z"}'), {
    subject: 'S',
    body: 'B',
    outcome: 'succeeded',
    at: Date.parse('2026-12-08T09:40:00Z'),
    files: 2
  })
  assert.equal(parseReport({ subject: 'S', filesModified: "['a', 'b', 'c']" })?.files, 3)
  assert.equal(parseReport('просто текст', '2026-12-08 09:40:00')?.at, Date.parse('2026-12-08T09:40:00Z'))
  assert.equal(parseReport(null), null)
  assert.equal(parseReport('{"provenance":"x"}'), null)
  const n = byTitle('Нагрузочный прогон API')
  assert.deepEqual(taskSources(n, (h) => (h === 'local' ? DEMO_LOCAL_DISPATCHES : DEMO_REMOTE_DISPATCHES)), [{ host: 'server-1', runId: 'run_demo_srv' }])
})

test('вкладки: длинное задание свёрнуто, отчёт с итогом, без поручения — честно', () => {
  const s = demoSnapshot()
  const views = demoTaskViews(s)
  const exp = views[byTitle('Экспорт отчётов в CSV').id]
  const open = new Set<string>()
  const folded = tabBody(exp, 'task', 700, open)
  assert.match(folded, /data-tb-whole/)
  assert.ok(!folded.includes('Если формат дат'), 'конец длинного задания свёрнут')
  open.add(`${exp.nodeId}|task`)
  assert.match(tabBody(exp, 'task', 700, open), /Если формат дат.*data-tb-less/s)
  assert.match(tabBody(exp, 'report', 700, open), /Отчёта ещё нет/)
  const notes = views[byTitle('Заметки к релизу 2.4').id]
  const rep = tabBody(notes, 'report', 2400, new Set())
  assert.match(rep, /сдано · .*файлов изменено: 1/)
  assert.match(rep, /Заметки к 2\.4 готовы/)
  assert.match(rep, /<code>limit<\/code>/)
  assert.match(tabBody(views[byTitle('Разобраться с кешем сборки').id], 'task', 700, new Set()), /Не поручение Orca/)
  assert.match(tabBody({ ...notes, error: 'missing' }, 'task', 700, new Set()), /не нашлось/)
  assert.match(tabBody('loading', 'task', 700, new Set()), /Читаю/)
  assert.equal(foldText('коротко', 'k', 700, new Set()), '<p>коротко</p>')
})

// ---------- в воркере ----------

main.setCliRunnerForTests(async (args) => demoCli(args))
main.setPluginRootForTests('/tmp/nonexistent-swarm-graph-root')
main.setAntigravityForTests({ open: null, dirs: [] })
main.setRenameHoldForTests(true)

function host(extra: Record<string, unknown> = {}) {
  return mockHost({
    settings: { planPath: '/nonexistent/plan/', refreshSeconds: 20, localName: 'ноутбук', canvasFile: '', orcaCli: '', summaryOn: false, autoRename: false, ...extra },
    results: { 'workspace.list': { workspaces: [], truncated: false }, 'statusBar.update': { ok: true } }
  })
}

test('воркер: «Задание» и «Отчёт» читаются task-list, только чтение; агентам ничего', async () => {
  const calls: string[][] = []
  main.setCliRunnerForTests(async (args) => {
    calls.push(args)
    return demoCli(args)
  })
  const worker = await mountWorker(main, { host: host() })
  const s = await worker.request('swarm.snapshot', { fresh: true })
  const exp = s.nodes.find((n) => n.title === 'Экспорт отчётов в CSV')!
  calls.length = 0
  const v = await worker.request('swarm.task', { nodeId: exp.id })
  assert.equal(v.taskId, 'task_export')
  assert.match(v.spec ?? '', /Скачать CSV/)
  assert.equal(v.report, null)
  assert.deepEqual(calls, [['orchestration', 'task-list', '--run', 'run_demo', '--full']])
  // Второй узел того же запуска — из кеша.
  const notes = s.nodes.find((n) => n.title === 'Заметки к релизу 2.4')!
  const r = await worker.request('swarm.task', { nodeId: notes.id })
  assert.equal(r.report?.subject, 'Заметки к 2.4 готовы: CHANGELOG.md')
  assert.equal(calls.length, 1)
  // Сервер — его же Orca, через --environment.
  const load = s.nodes.find((n) => n.title === 'Нагрузочный прогон API')!
  const rv = await worker.request('swarm.task', { nodeId: load.id })
  assert.match(rv.spec ?? '', /server-1/)
  assert.deepEqual(calls.at(-1), ['orchestration', 'task-list', '--run', 'run_demo_srv', '--full', '--environment', 'server-1'])
  const none = await worker.request('swarm.task', { nodeId: s.nodes.find((n) => n.title === 'Разобраться с кешем сборки')!.id })
  assert.equal(none.taskId, null)
  for (const c of calls) assert.ok(!['send', 'reply', 'task-update', 'deny'].includes(c[1]), c.join(' '))
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('воркер: отметка «застрял» в снимке; история читается только у работающих, без записи агентам', async () => {
  const calls: string[][] = []
  main.setCliRunnerForTests(async (args) => {
    calls.push(args)
    return demoCli(args)
  })
  const worker = await mountWorker(main, { host: host({ stuckIdleMinutes: 30 }) })
  const s1 = await worker.request('swarm.snapshot', { fresh: true })
  // Демо-время в прошлом: по снимку «ps» все работающие давно без движения, кроме следящего координатора.
  const idle = s1.nodes.filter((n) => n.stuckWhy?.kind === 'idle').map((n) => n.title)
  assert.ok(idle.includes('Экспорт отчётов в CSV'))
  assert.ok(!idle.includes('Релиз 2.4: координатор'))
  const deps = s1.nodes.find((n) => n.title === 'Обновить зависимости')!
  assert.equal(deps.needsYou, true)
  assert.equal(deps.stuckWhy?.kind, 'permission')
  await worker.deactivate()
  const reads = calls.filter((c) => c[0] === 'agent')
  for (const c of reads) assert.equal(c[1], 'read')
})

test('воркер: проход по истории находит круг, ошибки и сжатия', async () => {
  const { installStuck } = await import('./stuck')
  const calls: string[][] = []
  const s = demoSnapshot()
  let rebuilt = 0
  const st = installStuck({
    orca: { settings: { get: async () => ({ stuckIdleMinutes: 600 }) }, log: () => undefined } as never,
    run: async (args) => {
      calls.push(args)
      return demoCli(args)
    },
    snapshot: () => ({ ...s, nodes: s.nodes.map((n) => ({ ...n, stuck: false, stuckWhy: null })) }),
    rebuild: () => (rebuilt += 1),
    watching: () => true
  })
  const changed = await st.pass(DEMO_T)
  assert.ok(changed > 0)
  assert.equal(rebuilt, 1)
  // Только работающие и не больше 6 за проход; ждущий владельца и законченные не читаются.
  assert.ok(calls.length <= 6)
  assert.ok(calls.every((c) => c[0] === 'agent' && c[1] === 'read'))
  assert.ok(!calls.some((c) => c.includes('w-deps')))
  const out = st.apply({ ...s, at: DEMO_T })
  const kinds = Object.fromEntries(out.nodes.filter((n) => n.stuckWhy).map((n) => [n.title, n.stuckWhy!.kind]))
  assert.equal(kinds['Починить тесты парсера'], 'errors')
  assert.equal(kinds['Перевести справку на английский'], 'compact')
  // Сразу повторно не читает (не чаще раза в 3 минуты на сессию и только если сессия сдвинулась).
  calls.length = 0
  await st.pass(DEMO_T + 1000)
  assert.equal(calls.length, Math.max(0, out.nodes.filter((n) => n.state === 'working' && n.kind === 'agent' && !n.service && n.session).length - 6))
  st.dispose()
})
