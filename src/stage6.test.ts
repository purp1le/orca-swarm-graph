// Этап 6: среда показов — проверка карточек по форме, хранилище только дополняется, ответ владельца, забор с сервера.
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkCard, foldCards, parsePassport, shortEngine, stepCards, stepDecision, pipelineSteps, waitingCount, withoutDemo, type StoreRecord } from './cards'
import { openStore } from './cardstore'
import { decodeCardFile, relabel } from './shows'
import { assertAllowed, withMailSend, CARDS_PULL, IMAGE_REQUEST } from './sources'
import * as main from './worker'
import { collectorName, COLLECTOR_MARK } from './worker'
import { setLang } from './i18n'

// The original assertions are in Russian; English is covered in i18n.test.ts.
setLang('ru')

// Настоящий PNG 1×1 (прозрачный).
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex')
const DIR = mkdtempSync(join(tmpdir(), 'sg-shows-'))
const IMG = join(DIR, 'a.png')
writeFileSync(IMG, PNG)

const DECISION = {
  type: 'decision',
  project: 'Демо',
  title: 'Чем собирать?',
  from: 'тест',
  reply: 'term_test',
  question: 'Layerer или Painter?',
  options: ['Layerer', 'Painter'],
  recommended: 'Layerer',
  loses: 'При Painter — вдвое медленнее.'
}

test('решение без строки «что пропадёт» не принимается; ошибки — все сразу и понятно', () => {
  const { loses: _l, ...rest } = DECISION
  const r = checkCard({ ...rest, options: ['Layerer'], extra: 1, title: 'x'.repeat(81) })
  assert.equal(r.ok, false)
  const text = (r as { errors: string[] }).errors.join('\n')
  for (const part of ['loses: обязательно', 'options: 2–4', 'extra: такого поля', 'title: длиннее 80']) assert.ok(text.includes(part), part)
})

test('пять типов по форме принимаются; HTML и относительный путь картинки — нет', () => {
  assert.equal(checkCard(DECISION).ok, true)
  assert.equal(checkCard({ type: 'compare', project: 'Демо', title: 't', from: 'a', pairs: [{ before: IMG, after: IMG }], engine: 'Layerer', note: 'n' }).ok, true)
  assert.equal(checkCard({ type: 'run', project: 'Демо', title: 't', from: 'a', suite: 's', variant: 'v', better: 1, same: 0, worse: 1, worseItems: [{ name: 'x', card: 'c1' }] }).ok, true)
  assert.equal(checkCard({ type: 'step', project: 'Демо', title: 'Сборка', from: 'a', order: 1, engine: 'Layerer' }).ok, true)
  assert.equal(checkCard({ type: 'deferred', project: 'Демо', title: 't', from: 'a', by: 'b', since: '2026-12-08', why: 'w' }).ok, true)
  assert.equal(checkCard({ ...DECISION, question: '<b>жирно</b>' }).ok, false)
  assert.equal(checkCard({ type: 'compare', project: 'Демо', title: 't', from: 'a', pairs: [{ before: 'a.png', after: IMG }], engine: 'E', note: 'n' }).ok, false)
  assert.equal(checkCard({ type: 'run', project: 'Демо', title: 't', from: 'a', suite: 's', variant: 'v', better: 1, same: 0, worse: 2 }).ok, false, 'ухудшения без списка')
  assert.equal(checkCard({ type: 'deferred', project: 'Демо', title: 't', from: 'a', by: 'b', since: '08.12', why: 'w' }).ok, false)
})

test('хранилище: только дополняется, картинки по контрольной сумме, не картинка — отказ', () => {
  const s = openStore(mkdtempSync(join(tmpdir(), 'sg-store-')))
  const ref = s.importImage(IMG, 'local')
  assert.equal(ref.mime, 'image/png')
  assert.equal(s.readImage(ref.hash)?.length, PNG.length)
  const txt = join(DIR, 'not.png')
  writeFileSync(txt, 'не картинка')
  assert.throws(() => s.importImage(txt, 'local'), /не png/)
  const rec = (id: string, ver: number, at: number): StoreRecord => ({ v: 1, rec: 'card', uid: `u${id}${ver}`, at, host: 'local', id, ver, card: { ...((checkCard(DECISION) as unknown as { card: object }).card), from: { name: 'a', shell: null, workspace: null, host: 'local', hostLabel: 'ноутбук', session: null }, reply: 'term_test' } as never })
  assert.equal(s.append(rec('c1', 1, 1)), true)
  assert.equal(s.append(rec('c1', 1, 1)), false, 'повтор по uid не пишется')
  s.append(rec('c1', 2, 2))
  s.append({ v: 1, rec: 'answer', uid: 'a1', at: 3, host: 'local', id: 'c1', ver: 2, choice: 'Layerer', text: '', by: 'owner' })
  const lines = readFileSync(s.file, 'utf8').trim().split('\n')
  assert.equal(lines.length, 3)
  const [c] = foldCards(s.all())
  assert.equal(c.ver, 2)
  assert.equal(c.versions, 2)
  assert.equal(c.answer?.choice, 'Layerer')
  assert.equal(c.waiting, false)
  // Новая версия после ответа — снова ждёт владельца.
  s.append(rec('c1', 3, 4))
  assert.equal(foldCards(s.all())[0].waiting, true)
})

test('паспорт: таблица Markdown, шаг без решения помечается, карточки шага находятся', () => {
  const rows = parsePassport('# Пайплайн\n\n| # | Шаг | Движок | Решение | Прогон |\n|---|---|---|---|---|\n| 2 | Проверка | Painter | — | 01:07 |\n| 1 | Сборка | Layerer | docs/decisions.md:12 | ок |\n')
  assert.deepEqual(rows.map((r) => [r.order, r.name, r.decision]), [[1, 'Сборка', 'docs/decisions.md:12'], [2, 'Проверка', null]])
  const mk = (id: string, card: Record<string, unknown>, at = 1): StoreRecord => ({ v: 1, rec: 'card', uid: id, at, host: 'local', id, ver: 1, card: { ...((checkCard({ project: 'Демо', from: 'a', ...card }) as unknown as { card: object }).card), from: { name: 'a', shell: null, workspace: null, host: 'local', hostLabel: 'н', session: null }, reply: null } as never })
  const cards = foldCards([
    mk('s1', { type: 'step', title: 'Сборка', order: 1, engine: 'Layerer', decision: 'card:d1' }),
    mk('s2', { type: 'step', title: 'Проверка', order: 2, engine: 'Painter' }),
    mk('d1', { ...DECISION, from: 'a' }),
    mk('r1', { type: 'run', title: 'прогон', suite: 's', variant: 'v', better: 1, same: 0, worse: 0, step: 'Сборка' })
  ])
  const steps = pipelineSteps(cards, 'Демо')
  assert.deepEqual(steps.map((s) => s.title), ['Сборка', 'Проверка'])
  assert.equal(stepDecision(steps[1], cards).label, 'решения нет')
  assert.equal(stepDecision(steps[0], cards).label, 'решение ждёт ответа')
  assert.deepEqual(stepCards(steps[0], cards).map((c) => c.id).sort(), ['d1', 'r1'])
})

test('паспорт Acme: три длинных столбца читаются как есть, на шаге — короткое, полное — в full', () => {
  const md = [
    '# Паспорт',
    '',
    '| Шаг | Чем сделан (модель / движок, где запущен) | Строка `memory/DECISIONS.md` |',
    '|---|---|---|',
    '| Сборка (`build`) | План `Plan7` (`plan7-small`) на Cloud → `Layerer` (`Layerer-0.2-base`) на Cloud (шлюз `gpu-box`); `acme-cli` `--fast`, `OPAQUE_MIN=250` | `2026-12-06` стр. 37 (Plan7), стр. 64 |',
    '| «Пересобрать» в «Панели» (`op=edit`) | `Editor-2511 + Turbo` на Cloud (выкатывается 08.12); до выкатки — `Painter-4B` локально на `gpu-box` | `2026-12-08` стр. 92 и 95 |',
    '| План анимации `Clips` (`animate`) | `Opus 5.5` (Claude CLI на `gpu-box`), запасной `ChatGPT` | |',
    '| Кнопка «Собрать всё» (этап «Пакеты») | Отключена (`#315`); в работе `Layerer` + ревьюер | — |'
  ].join('\n')
  const rows = parsePassport(md)
  assert.deepEqual(
    rows.map((r) => [r.order, r.name, r.engine, r.decision]),
    [
      [1, 'Сборка', 'Plan7 → Layerer · Cloud', '2026-12-06 стр. 37 (+1)'],
      [2, '«Пересобрать» в «Панели»', 'Editor-2511 + Turbo · Cloud', '2026-12-08 стр. 92'],
      [3, 'План анимации Clips', 'Opus 5.5 · gpu-box', null],
      [4, 'Кнопка «Собрать всё»', 'Отключена', null]
    ]
  )
  assert.ok(rows[0].full?.engine.includes('OPAQUE_MIN=250'))
  assert.ok(rows[0].aliases.includes('build'))
  assert.equal(rows[2].full?.decision, null)
  // Шаг паспорта с длинной ссылкой на файл решений — решение есть; пустая колонка — «решения нет».
  const step = (r: (typeof rows)[number]) => ({ id: 'p', type: 'step', project: 'Acme', title: r.name, stepInfo: { order: r.order, engine: r.engine, decision: r.decision, lastRun: null, aliases: r.aliases, full: r.full } }) as never
  assert.equal(stepDecision(step(rows[0]), []).ok, true)
  assert.equal(stepDecision(step(rows[2]), []).label, 'решения нет')
  // Карточка агента с кодом шага находит шаг паспорта.
  const run = { id: 'r', project: 'Acme', step: 'build', type: 'run' } as never
  assert.deepEqual(stepCards(step(rows[0]), [run]).length, 1)
  // Короткий формат не трогается.
  assert.equal(shortEngine('Layerer · v5'), 'Layerer · v5')
  assert.equal(parsePassport('| # | Шаг | Движок | Решение | Прогон |\n|---|---|---|---|---|\n| 1 | Сборка | Layerer | docs/d.md:1 | ок |')[0].full, null)
})

test('демо скрыто в счёте, когда есть настоящие карточки; без них — видно', () => {
  const c = (project: string, waiting: boolean) => ({ project, waiting }) as never
  assert.equal(waitingCount([c('Демо', true), c('Демо', true)]), 2)
  assert.equal(waitingCount([c('Демо', true), c('Acme', false)]), 0)
  assert.equal(withoutDemo([c('Демо', true), c('Acme', true)]).length, 1)
})

test('сборщик называет себя именем компьютера: из метки deploy.sh, иначе сетевым', () => {
  const root = mkdtempSync(join(tmpdir(), 'sg-mark-'))
  assert.equal(collectorName(root, 'WS-X1'), 'WS-X1')
  writeFileSync(join(root, COLLECTOR_MARK), '')
  assert.equal(collectorName(root, 'WS-X1'), 'WS-X1')
  writeFileSync(join(root, COLLECTOR_MARK), 'gpu-box \r\n')
  assert.equal(collectorName(root, 'WS-X1'), 'gpu-box')
})

test('файл карточки из PowerShell: UTF-8 с BOM и UTF-16 читаются, ANSI — отказ с подсказкой', () => {
  const json = '{"title":"Шут"}'
  assert.equal(decodeCardFile(Buffer.from(json, 'utf8')), json)
  assert.equal(decodeCardFile(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(json, 'utf8')])), json)
  assert.equal(decodeCardFile(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(json, 'utf16le')])), json)
  assert.equal(decodeCardFile(Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(json, 'utf16le').swap16()])), json)
  assert.throws(() => decodeCardFile(Buffer.from([0x7b, 0xd8, 0xf3, 0xf2, 0x7d])), /UTF-8/)
})

test('белый список: забор карточек и картинок — только заданные запросы; письмо — только ответ владельца', async () => {
  assertAllowed([...CARDS_PULL, '--data', '{"since":12}', '--environment', 'gpu-box'])
  assertAllowed([...IMAGE_REQUEST, '--data', `{"hash":"${'a'.repeat(64)}"}`, '--environment', 'gpu-box'])
  assert.throws(() => assertAllowed([...CARDS_PULL, '--data', '{"since":"x"}']))
  assert.throws(() => assertAllowed([...IMAGE_REQUEST, '--data', '{"hash":"../etc"}']))
  const send = ['orchestration', 'send', '--from', 'swarm-graph', '--to', 'term_x', '--type', 'handoff', '--subject', 's', '--body', 'b']
  assert.throws(() => assertAllowed(send), /only the owner's answer/)
  await withMailSend(async () => assertAllowed(send))
  await withMailSend(async () => assert.throws(() => assertAllowed([...send.slice(0, 6), '--type', 'dispatch', '--subject', 's'])))
})

test('запись с сервера: «local» становится именем сервера, у картинок — тоже', () => {
  const r: StoreRecord = {
    v: 1, rec: 'card', uid: 'x', at: 1, host: 'local', id: 'c', ver: 1,
    card: { type: 'compare', id: 'c', project: 'Демо', title: 't', links: [], owner: false, step: null, reply: null, from: { name: 'a', shell: 'claude', workspace: 'w', host: 'local', hostLabel: 'ноутбук', session: null }, compare: { pairs: [{ label: null, before: { hash: 'h', mime: 'image/png', bytes: 1, host: 'local' }, after: { hash: 'h', mime: 'image/png', bytes: 1, host: 'local' } }], engine: 'E', checkedBy: null, note: 'n' } }
  }
  const x = relabel(r, 'gpu-box', 'gpu-box') as Extract<StoreRecord, { rec: 'card' }>
  assert.equal(x.host, 'gpu-box')
  assert.equal(x.card.from.hostLabel, 'gpu-box')
  assert.equal(x.card.compare?.pairs[0].before.host, 'gpu-box')
  assert.equal((r as Extract<StoreRecord, { rec: 'card' }>).card.from.host, 'local', 'оригинал не тронут')
})

test('воркер: карточка одной командой, ответ записан дословно и ушёл письмом агенту', async () => {
  const calls: string[][] = []
  main.setRenameHoldForTests(true)
  main.setPluginRootForTests(DIR)
  main.setAntigravityForTests({ open: null, dirs: [] })
  main.setCliRunnerForTests(async (args) => {
    calls.push(args)
    if (args[0] === 'worktree' && args[1] === 'ps') return { worktrees: [{ displayName: 'main', path: '/p', agents: [{ address: 'term_agent', orcaSessionId: 's1', agentType: 'claude', state: 'working', paneKey: 'p1' }] }] }
    if (args[0] === 'orchestration' && args[1] === 'send') return { messageId: 'msg_1' }
    return {}
  })
  const store = mkdtempSync(join(tmpdir(), 'sg-w-'))
  const w = await mountWorker(main, { host: mockHost({ settings: { language: 'ru', showsDir: store, planPath: '/nonexistent/', localName: 'ноутбук', canvasFile: '', orcaCli: '' }, results: { 'workspace.list': { workspaces: [], truncated: false }, 'statusBar.update': { ok: true } } }) })
  try {
    const bad = await w.request('card', { ...DECISION, loses: '' }).catch((e: Error) => e)
    assert.ok(bad instanceof Error && /loses/.test(bad.message))
    const { from: _f, ...noFrom } = DECISION
    const ok = (await w.request('card', { ...noFrom, reply: 'term_agent' })) as { id: string; ver: number }
    assert.equal(ok.ver, 1)
    const view = (await w.request('swarm.cards', {})) as { cards: { id: string; from: { shell: string | null; session: string | null }; waiting: boolean }[] }
    assert.equal(view.cards[0].from.shell, 'claude')
    assert.equal(view.cards[0].from.session, 's1')
    assert.equal(view.cards[0].waiting, true)
    const a = (await w.request('swarm.answer', { id: ok.id, choice: 'Painter', text: 'только для теста' })) as { ok: boolean; delivered: boolean }
    assert.equal(a.delivered, true)
    const mail = calls.find((c) => c[0] === 'orchestration' && c[1] === 'send')!
    assert.equal(mail[mail.indexOf('--to') + 1], 'term_agent')
    assert.ok(mail[mail.indexOf('--body') + 1].includes('Выбор: Painter.') && mail[mail.indexOf('--body') + 1].includes('«только для теста»'))
    const lines = readFileSync(join(store, 'cards.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    assert.deepEqual(lines.map((l) => l.rec), ['card', 'answer', 'delivery'])
    assert.equal(lines[1].text, 'только для теста')
    const after = (await w.request('swarm.cards', {})) as { cards: { waiting: boolean }[] }
    assert.equal(after.cards[0].waiting, false)
  } finally {
    await w.deactivate()
  }
})
