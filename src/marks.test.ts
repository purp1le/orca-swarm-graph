// Дополнение «Пометки на картинке»: фигуры в долях, свёртка только дополняемого файла, письмо агенту, обработчики воркера.
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bbox, checkMark, currentMarks, foldMarks, mailFor, markCounts, normShape, simplify, type MarkCard, type MarkRecord } from './marks'
import { mt, placesWord } from './marksdict'
import { STRINGS } from './strings'
import { openMarks } from './marksworker'
import * as main from './worker'

const img = (hash: string) => ({ hash: hash.repeat(64).slice(0, 64), mime: 'image/png', bytes: 100, host: 'local' })
const CARD: MarkCard = {
  id: 'demo-alpha',
  ver: 2,
  title: 'Иконки: панель',
  project: 'Демо',
  host: 'local',
  reply: 'term_demo',
  to: 'исполнитель · ноутбук',
  pairs: [
    { label: 'панель · кнопка', before: img('a'), after: img('b') },
    { label: null, before: img('c'), after: img('d') }
  ]
}

test('словарь: у английского и русского одни и те же ключи, без пустых строк', () => {
  for (const [k, e] of Object.entries(STRINGS)) if (k.startsWith('mk.')) assert.ok(e.en.length > 0 && e.ru.length > 0, k)
  assert.equal(mt('ru', 'sendOk', { n: 3 }), 'Пометки ушли агенту: 3')
  assert.equal(mt('en', 'sendOk', { n: 3 }), 'Marks sent to the agent: 3')
  assert.deepEqual([1, 2, 5, 11, 21, 22].map((n) => placesWord('ru', n)), ['место', 'места', 'мест', 'мест', 'место', 'места'])
  assert.equal(placesWord('en', 2), 'places')
})

test('фигура: доли 0…1, прямоугольник разворачивается и обрезается, точка — не фигура', () => {
  assert.deepEqual(normShape({ kind: 'rect', x: 0.8, y: 0.9, w: -0.3, h: 0.5 }), { kind: 'rect', x: 0.5, y: 0.9, w: 0.3, h: 0.1 })
  assert.deepEqual(normShape({ kind: 'rect', x: 0.123456, y: 0, w: 0.2, h: 0.2 }), { kind: 'rect', x: 0.1235, y: 0, w: 0.2, h: 0.2 })
  assert.equal(normShape({ kind: 'rect', x: 0.5, y: 0.5, w: 0, h: 0.2 }), null)
  assert.equal(normShape({ kind: 'path', points: [[0.5, 0.5], [0.5, 0.5]] }), null)
  assert.equal(normShape({ kind: 'path', points: [[0.1, 'x']] }), null)
  assert.equal(normShape({ kind: 'circle' }), null)
  const p = normShape({ kind: 'path', points: [[-1, 0.2], [0.4, 2]] })
  assert.deepEqual(p, { kind: 'path', points: [[0, 0.2], [0.4, 1]] })
  assert.deepEqual(bbox(p!), [0, 0.2, 0.4, 0.8])
})

test('обводка упрощается до предела точек, концы сохраняются', () => {
  const pts: [number, number][] = Array.from({ length: 1000 }, (_, i) => [i / 999, 0.5 + 0.3 * Math.sin(i / 40)])
  const s = simplify(pts, 40)
  assert.ok(s.length <= 40 && s.length >= 2, String(s.length))
  assert.deepEqual(s[0], pts[0])
  assert.deepEqual(s[s.length - 1], pts[999])
  assert.equal(simplify(pts.slice(0, 10), 40).length, 10)
})

test('проверка пометки: картинку берёт из карточки, не от холста; пара, сторона, текст', () => {
  const ok = checkMark({ pair: 0, side: 'after', shape: { kind: 'rect', x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, text: '  кисть   слиплась ', size: [640, 480], image: 'подделка' }, CARD, 'ru')
  assert.equal(ok.ok, true)
  if (ok.ok) {
    assert.equal(ok.image, CARD.pairs[0].after.hash)
    assert.equal(ok.input.text, 'кисть слиплась')
    assert.deepEqual(ok.input.size, [640, 480])
  }
  const bad = (x: Record<string, unknown>) => checkMark({ pair: 0, side: 'after', shape: { kind: 'rect', x: 0, y: 0, w: 0.5, h: 0.5 }, ...x }, CARD, 'ru')
  assert.equal(bad({ pair: 2 }).ok, false)
  assert.equal(bad({ side: 'middle' }).ok, false)
  assert.equal(bad({ text: 'x'.repeat(201) }).ok, false)
  assert.equal(bad({ shape: null }).ok, false)
  assert.equal(checkMark({}, null, 'en').ok, false)
  assert.equal((bad({ size: [0, 5] }) as { input: { size: unknown } }).input.size, null)
})

const rec = (uid: string, extra: Partial<Extract<MarkRecord, { rec: 'mark' }>> = {}): MarkRecord => ({
  v: 1,
  rec: 'mark',
  uid,
  at: 1,
  card: CARD.id,
  ver: 2,
  pair: 0,
  side: 'after',
  image: CARD.pairs[0].after.hash,
  size: [640, 480],
  shape: { kind: 'rect', x: 0.6, y: 0.4, w: 0.2, h: 0.3 },
  text: 'кисть',
  ...extra
})

test('свёртка: удаление и отправка — новые записи; пометки на прежних картинках не считаются', () => {
  const records: MarkRecord[] = [
    rec('m1'),
    rec('m2', { pair: 1, side: 'before', image: CARD.pairs[1].before.hash, shape: { kind: 'path', points: [[0.1, 0.1], [0.3, 0.2], [0.2, 0.4]] }, text: '' }),
    rec('m3'),
    { v: 1, rec: 'unmark', uid: 'u1', at: 2, mark: 'm3' },
    { v: 1, rec: 'send', uid: 's0', at: 3, card: CARD.id, marks: ['m1'], ok: false, to: 'term_demo', note: 'нет связи' },
    { v: 1, rec: 'send', uid: 's1', at: 4, card: CARD.id, marks: ['m1'], ok: true, to: 'term_demo', note: '' },
    rec('old', { image: 'e'.repeat(64) })
  ]
  const marks = foldMarks(records)
  assert.deepEqual(marks.map((m) => m.uid), ['m1', 'm2', 'old'])
  assert.equal(marks[0].sentAt, 4, 'неудачная отправка не считается')
  assert.equal(marks[1].sentAt, null)
  const cur = currentMarks(marks, CARD)
  assert.deepEqual(cur.map((m) => m.uid), ['m1', 'm2'])
  assert.deepEqual(markCounts(marks, [CARD]), { [CARD.id]: { total: 2, unsent: 1 } })
})

test('письмо агенту: строки для человека и JSON с долями; номера с 1, пары с 0', () => {
  const marks = currentMarks(foldMarks([rec('m1'), rec('m2', { pair: 1, side: 'before', image: CARD.pairs[1].before.hash, shape: { kind: 'path', points: [[0.1, 0.1], [0.3, 0.2], [0.2, 0.4]] }, text: '' })]), CARD)
  const ru = mailFor(CARD, marks, 'ru')
  assert.equal(ru.subject, 'Пометки владельца: Иконки: панель')
  assert.ok(ru.body.startsWith('Владелец пометил 2 места на картинках карточки «Иконки: панель» (id demo-alpha, версия 2, проект Демо).'), ru.body)
  assert.ok(ru.body.includes('1. пара 1 «панель · кнопка», «после»: прямоугольник x 0.60–0.80, y 0.40–0.70 — «кисть»'), ru.body)
  assert.ok(ru.body.includes('2. пара 2, «до»: обводка в рамке x 0.10–0.30, y 0.10–0.40 — (без текста)'), ru.body)
  const json = JSON.parse(ru.body.split('\n').find((l) => l.startsWith('{')) as string)
  assert.equal(json.card, 'demo-alpha')
  assert.deepEqual(json.marks[0], { n: 1, pair: 0, label: 'панель · кнопка', side: 'after', image: CARD.pairs[0].after.hash, px: [640, 480], shape: 'rect', box: [0.6, 0.4, 0.2, 0.3], text: 'кисть' })
  assert.deepEqual(json.marks[1].points, [[0.1, 0.1], [0.3, 0.2], [0.2, 0.4]])
  assert.deepEqual(json.marks[1].box, [0.1, 0.1, 0.2, 0.3])
  // Номера — как в списке у владельца: вторая пометка карточки остаётся «2.», даже если первая уже ушла.
  const only2 = mailFor(CARD, [marks[1]], 'ru', marks)
  assert.ok(only2.body.includes('\n2. пара 2, «до»'), only2.body)
  assert.equal(JSON.parse(only2.body.split('\n').find((l) => l.startsWith('{')) as string).marks[0].n, 2)
  assert.ok(only2.body.startsWith('Владелец пометил 1 место'), only2.body)
  const en = mailFor(CARD, marks, 'en')
  assert.ok(en.body.includes('1. pair 1 “панель · кнопка”, “after”: rectangle x 0.60–0.80, y 0.40–0.70 — “кисть”'), en.body)
  assert.ok(en.body.includes('The owner marked 2 places'), en.body)
})

test('файл пометок: только дополняется, испорченная строка пропускается', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sg-marks-'))
  const f = openMarks(dir)
  assert.deepEqual(f.all(), [])
  f.append(rec('m1'))
  writeFileSync(f.file, readFileSync(f.file, 'utf8') + '{"v":1,"rec":"mark","uid"\n')
  f.append({ v: 1, rec: 'unmark', uid: 'u1', at: 2, mark: 'm1' })
  assert.equal(f.all().length, 2)
  assert.deepEqual(f.marks(), [])
  assert.equal(readFileSync(f.file, 'utf8').trim().split('\n').length, 3, 'старые строки не переписаны')
})

// Настоящий PNG 1×1 (прозрачный) и второй — другой по содержимому (другая контрольная сумма).
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex')
const PNG2 = Buffer.concat([PNG, Buffer.from('00', 'hex')])

test('воркер: пометка сохраняется, письмо уходит по адресу ответа, без адреса — только сохраняется', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sg-mw-'))
  const store = mkdtempSync(join(tmpdir(), 'sg-mws-'))
  writeFileSync(join(dir, 'b.png'), PNG)
  writeFileSync(join(dir, 'a.png'), PNG2)
  const calls: string[][] = []
  main.setRenameHoldForTests(true)
  main.setPluginRootForTests(dir)
  main.setAntigravityForTests({ open: null, dirs: [] })
  main.setCliRunnerForTests(async (args) => {
    calls.push(args)
    if (args[0] === 'worktree' && args[1] === 'ps') return { worktrees: [] }
    if (args[0] === 'orchestration' && args[1] === 'send') return { messageId: 'msg_1' }
    return {}
  })
  const w = await mountWorker(main, { host: mockHost({ settings: { language: 'ru', showsDir: store, planPath: '/nonexistent/', localName: 'ноутбук', canvasFile: '', orcaCli: '', summaryOn: false, autoRename: false }, results: { 'workspace.list': { workspaces: [], truncated: false }, 'statusBar.update': { ok: true } } }) })
  const compare = { type: 'compare', project: 'Демо', title: 'Иконки', from: 'исполнитель', reply: 'term_demo', pairs: [{ label: 'панель', before: join(dir, 'b.png'), after: join(dir, 'a.png') }], engine: 'Демо-движок', note: 'проверка' }
  try {
    await w.request('card', { ...compare, id: 'with-reply' })
    await w.request('card', { ...compare, id: 'no-reply', reply: undefined })
    const v0 = (await w.request('swarm.marks', { card: 'with-reply' })) as { card: MarkCard; marks: unknown[] }
    assert.equal(v0.card.reply, 'term_demo')
    assert.equal(v0.marks.length, 0)

    const add = (card: string, text: string) => w.request('swarm.markAdd', { card, pair: 0, side: 'after', shape: { kind: 'rect', x: 0.1, y: 0.2, w: 0.3, h: 0.4 }, text, size: [1, 1] }) as Promise<{ mark: { uid: string } }>
    const m1 = await add('with-reply', 'перерисовать кисть')
    const m2 = await add('with-reply', 'лишнее')
    await w.request('swarm.markDel', { uid: m2.mark.uid })
    const bad = await w.request('swarm.markAdd', { card: 'with-reply', pair: 5, side: 'after', shape: { kind: 'rect', x: 0, y: 0, w: 1, h: 1 } }).catch((e: Error) => e)
    assert.ok(bad instanceof Error && /пары/.test(bad.message), String(bad))

    const all = (await w.request('swarm.marks', {})) as { counts: Record<string, { total: number; unsent: number }>; replyable: string[] }
    assert.deepEqual(all.counts['with-reply'], { total: 1, unsent: 1 })
    assert.deepEqual(all.replyable, ['with-reply'])

    const sent = (await w.request('swarm.markSend', { card: 'with-reply' })) as { ok: boolean; delivered: boolean; sent: number }
    assert.equal(sent.ok, true)
    assert.equal(sent.sent, 1)
    const mail = calls.find((c) => c[0] === 'orchestration' && c[1] === 'send')!
    assert.equal(mail[mail.indexOf('--to') + 1], 'term_demo')
    assert.equal(mail[mail.indexOf('--from') + 1], 'swarm-graph')
    const body = mail[mail.indexOf('--body') + 1]
    assert.ok(body.includes('«перерисовать кисть»') && !body.includes('лишнее'), body)
    assert.ok(body.includes('"box":[0.1,0.2,0.3,0.4]'), body)
    const again = (await w.request('swarm.markSend', { card: 'with-reply', lang: 'en' })) as { ok: boolean; message: string }
    assert.equal(again.ok, false)
    assert.equal(again.message, 'No new marks to send')
    const del = await w.request('swarm.markDel', { uid: m1.mark.uid }).catch((e: Error) => e)
    assert.ok(del instanceof Error, 'отправленную не убрать')

    await add('no-reply', 'без адреса')
    const none = (await w.request('swarm.markSend', { card: 'no-reply' })) as { ok: boolean; message: string; delivered: null }
    assert.equal(none.ok, false)
    assert.equal(none.delivered, null)
    assert.ok(/нет адреса ответа/.test(none.message))
    assert.equal(calls.filter((c) => c[0] === 'orchestration' && c[1] === 'send').length, 1, 'без адреса письма нет')

    const lines = readFileSync(join(store, 'marks.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    assert.deepEqual(lines.map((l) => l.rec), ['mark', 'mark', 'unmark', 'send', 'mark'])
    const notCompare = await w.request('swarm.marks', { card: 'nope' })
    assert.equal((notCompare as { card: null }).card, null)

    // Новая версия карточки с другими картинками: старые пометки не считаются на новых.
    await w.request('card', { ...compare, id: 'with-reply', pairs: [{ before: join(dir, 'a.png'), after: join(dir, 'b.png') }] })
    const v2 = (await w.request('swarm.marks', { card: 'with-reply' })) as { marks: unknown[]; stale: number }
    assert.equal(v2.marks.length, 0)
    assert.equal(v2.stale, 1)
  } finally {
    await w.deactivate()
  }
})
