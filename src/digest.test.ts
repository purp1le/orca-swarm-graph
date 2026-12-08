// Дополнение В: утренняя сводка карточкой — расписание, сборка из данных плагина, запись дополнением, вид в ленте.
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import type { OrcaWorkerApi } from 'orca/worker'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkCard, foldCards, waitingCount, withoutDemo, type StoreRecord } from './cards'
import { openStore } from './cardstore'
import { buildDigest, DIGEST_LEDGER_KEY, DIGEST_TIMING, digestDue, digestId, digestTokens, installDigest, parseDigestTime, type DigestBody, type DigestSession } from './digest'
import { demoCards, demoNow, demoSnapshot } from './digest-demo'
import { digestTokens as fmtTok, dt } from './digest-i18n'
import { setLang } from './i18n'
import { STRINGS } from './strings'
import { digestHtml, latestDigestId, setDigestLive } from '../editor/digest'
import { cardHtml } from '../editor/cardview'
import type { Card, OpenResult, SummaryState } from './protocol'
import * as main from './worker'

const H = 3_600_000
const at = (h: number, m = 0, day = 8) => new Date(2026, 11, day, h, m, 0, 0).getTime()

test('расписание: в своё время, если Orca была закрыта — при первом запуске в этот день, не чаще раза в сутки', () => {
  assert.equal(parseDigestTime('09:00'), 540)
  assert.equal(parseDigestTime('7:05'), 425)
  assert.equal(parseDigestTime('25:00'), 540, 'не время — 09:00')
  assert.equal(parseDigestTime(null), 540)
  assert.equal(digestDue(at(8, 59), 540, false), false, 'рано')
  assert.equal(digestDue(at(9, 0), 540, false), true)
  assert.equal(digestDue(at(14, 20), 540, false), true, 'Orca открыли позже — сводка сразу')
  assert.equal(digestDue(at(14, 20), 540, true), false, 'сегодняшняя уже есть')
  assert.equal(digestDue(at(18, 0), parseDigestTime('18:30'), false), false)
  assert.equal(digestId(at(9)), 'digest:2026-12-08')
  assert.equal(checkCard({ id: 'digest:2026-12-08', type: 'decision' }).ok, false)
})

test('сводка из данных плагина: воркеры, ждут тебя, сломалось, отложенные, лимиты', () => {
  const now = demoNow()
  const d = buildDigest({ now, since: now - 24 * H, first: true, snap: demoSnapshot(now), cards: demoCards(now), tokens: { spent: 1, basis: 'today', partial: false } })
  assert.equal(d.workers.done, 2, 'закончили за период: служебная сессия и старая не считаются')
  assert.equal(d.workers.working, 3)
  assert.deepEqual(d.workers.items.map((i) => i.ref?.id), ['local|s-api', 'server-a|s-migrate'])
  assert.deepEqual(
    d.waiting.items.map((i) => [i.what, i.ref?.kind, i.ref?.id]),
    [['decision', 'card', 'export-format'], ['eyes', 'card', 'icons-look'], ['node', 'node', 'local|s-review']]
  )
  assert.deepEqual(d.broken.items.map((i) => i.what), ['offline', 'stuck', 'worse', 'undelivered'])
  assert.equal(d.broken.items.find((i) => i.what === 'worse')?.n, 2)
  assert.deepEqual(d.deferred.items.map((i) => i.ref?.id), ['licenses', 'dark-theme'], 'только новые за период')
  assert.equal(d.limits.worst?.used, 94)
  assert.deepEqual(d.limits.tight.map((l) => `${l.provider} ${l.host} ${l.window} ${l.used}`), ['Codex server-a неделя 94', 'Claude ноутбук 5 ч 82'])
  assert.equal(d.retell, null)
  // Длинные списки — числом, в карточке не больше 8 строк.
  const many = Array.from({ length: 12 }, (_, i) => ({ ...demoCards(now)[3], id: `d${i}`, title: `отложено ${i}` }))
  const big = buildDigest({ now, since: now - 24 * H, first: true, snap: demoSnapshot(now), cards: many, tokens: { spent: null, basis: 'today', partial: false } })
  assert.equal(big.deferred.total, 12)
  assert.equal(big.deferred.items.length, 8)
})

test('токены: первая сводка — за сегодня, дальше — по отметке прошлой сводки; неизвестное честно помечено', () => {
  const now = demoNow()
  const snap = demoSnapshot(now)
  const sessions: DigestSession[] = [
    { host: 'local', id: 'a', agent: 'claude', total: 5_000, createdAt: now - 48 * H },
    { host: 'server-a', id: 'b', agent: 'codex', total: 2_000, createdAt: now - 48 * H },
    { host: 'local', id: 'ag', agent: 'antigravity', total: 0, createdAt: now - 48 * H }
  ]
  const first = digestTokens(null, sessions, snap, now)
  assert.deepEqual(first.tokens, { spent: 2_460_000, basis: 'today', partial: true }, 'server-b не на связи')
  assert.deepEqual(first.ledger.totals, { 'local|a': 5_000, 'server-a|b': 2_000 }, 'Antigravity без данных не отмечается')
  const later = [
    { ...sessions[0], total: 7_500 },
    { ...sessions[1], total: 2_000 },
    { host: 'local', id: 'new', agent: 'claude', total: 900, createdAt: now + H },
    { host: 'local', id: 'unseen', agent: 'claude', total: 50_000, createdAt: now - 72 * H }
  ]
  const okSnap = { ...snap, hosts: snap.hosts.filter((h) => h.ok) }
  const next = digestTokens(first.ledger, later, okSnap, now + 24 * H)
  assert.equal(next.tokens.spent, 2_500 + 900)
  assert.equal(next.tokens.basis, 'ledger')
  assert.equal(next.tokens.partial, true, 'старая сессия, которой не было в отметке')
  assert.equal(digestTokens(first.ledger, [], okSnap, now).tokens.spent, null)
})

test('новый тип: агент прислать не может; в свёртке тело сохраняется; счёт «ждут тебя» и демо не трогает', () => {
  const r = checkCard({ type: 'digest', project: 'x', title: 't', from: 'a' })
  assert.equal(r.ok, false)
  const body = buildDigest({ now: demoNow(), since: demoNow() - H, first: false, snap: demoSnapshot(), cards: [], tokens: { spent: null, basis: 'ledger', partial: false } })
  const rec: StoreRecord = { v: 1, rec: 'card', uid: 'u1', at: 1, host: 'local', id: 'digest:2026-12-08', ver: 1, card: { type: 'digest', id: 'digest:2026-12-08', project: '', title: 't', links: [], owner: false, step: null, from: { name: 'Swarm Graph', shell: null, workspace: null, host: 'local', hostLabel: 'ноутбук', session: null }, reply: null, digest: body } }
  const demo: StoreRecord = { ...rec, uid: 'u2', id: 'demo-1', card: { ...rec.card, type: 'deferred', project: 'Демо', digest: undefined, deferred: { by: 'b', since: '2026-12-08', why: 'w' }, owner: true } }
  const cards = foldCards([rec, demo])
  assert.equal(cards.find((c) => c.type === 'digest')?.digest?.workers.working, 3)
  assert.equal(waitingCount(cards), 1, 'демо считается: сводка — не «настоящая» карточка')
  assert.equal(withoutDemo(cards).length, 2)
})

type Fake = { orca: OrcaWorkerApi; settings: Record<string, unknown>; storage: Map<string, unknown>; posts: string[] }
function fakeOrca(settings: Record<string, unknown>): Fake {
  const storage = new Map<string, unknown>()
  const posts: string[] = []
  const orca = {
    settings: { get: async () => settings },
    storage: { get: async (k: string) => storage.get(k) ?? null, set: async (k: string, v: unknown) => void storage.set(k, v) },
    panels: { post: (e: string) => void posts.push(e) },
    log: () => undefined
  } as unknown as OrcaWorkerApi
  return { orca, settings, storage, posts }
}

function setup(settings: Record<string, unknown>, opts: { collector?: boolean; course?: { state: () => SummaryState | undefined; pass: () => Promise<OpenResult> } | null } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'sg-digest-'))
  const f = fakeOrca(settings)
  let now = at(8)
  let snapCalls = 0
  const d = installDigest({
    orca: f.orca,
    ensureSnapshot: async () => {
      snapCalls += 1
      return demoSnapshot(now)
    },
    shows: { storeDir: () => dir, load: async () => undefined },
    collectorOnly: () => Boolean(opts.collector),
    localLabel: () => 'ноутбук',
    sessions: () => [{ host: 'local', id: 'a', agent: 'claude', total: 1000, createdAt: 0 }],
    course: opts.course ?? null,
    now: () => now
  })
  d.dispose()
  const records = () => openStore(dir).all()
  return { d, f, dir, records, setNow: (t: number) => (now = t), snapCalls: () => snapCalls }
}

test('в воркере: одна карточка в день, дополнением в то же хранилище, без уведомлений; пересказ выключен по умолчанию', async () => {
  let passes = 0
  const s = setup({}, { course: { state: () => undefined, pass: async () => ((passes += 1), { ok: true, message: '' }) } })
  assert.equal(await s.d.check(), 'early')
  assert.equal(s.records().length, 0)
  assert.equal(s.snapCalls(), 0, 'до времени сводки данные не собираются')
  s.setNow(at(9, 1))
  assert.equal(await s.d.check(), 'made')
  assert.equal(await s.d.check(), 'done')
  s.setNow(at(23, 50))
  assert.equal(await s.d.check(), 'done', 'не чаще раза в сутки')
  const recs = s.records()
  assert.equal(recs.length, 1)
  const r = recs[0] as Extract<StoreRecord, { rec: 'card' }>
  assert.equal(r.id, 'digest:2026-12-08')
  assert.equal(r.host, 'local')
  assert.equal(r.card.type, 'digest')
  assert.equal(r.card.owner, false, 'сводка не ждёт владельца и не красит строку состояния')
  assert.equal(r.card.digest?.first, true)
  assert.equal(passes, 0, 'модель не звали')
  assert.deepEqual(s.f.posts, ['swarm.cardsChanged'])
  assert.ok(s.f.storage.get(DIGEST_LEDGER_KEY))
  const lines = readFileSync(join(s.dir, 'cards.jsonl'), 'utf8').trim().split('\n')
  assert.equal(lines.length, 1)
  // Следующий день: Orca открыли только в 11:30 — сводка сразу, период — с прошлой.
  s.setNow(at(11, 30, 9))
  assert.equal(await s.d.check(), 'made')
  const second = s.records()[1] as Extract<StoreRecord, { rec: 'card' }>
  assert.equal(second.id, 'digest:2026-12-09')
  assert.equal(second.card.digest?.since, at(9, 1))
  assert.equal(second.card.digest?.tokens.basis, 'ledger')
  assert.equal(readFileSync(join(s.dir, 'cards.jsonl'), 'utf8').trim().split('\n')[0], lines[0], 'прежние записи не трогаются')
})

test('выключена, на сборщике и при сводке с другого компьютера — свои правила', async () => {
  const off = setup({ digestOn: false })
  off.setNow(at(10))
  assert.equal(await off.d.check(), 'off')
  const coll = setup({}, { collector: true })
  coll.setNow(at(10))
  assert.equal(await coll.d.check(), 'off')
  assert.equal(coll.records().length, 0)
  // С другого компьютера пришла его сводка с тем же id дня: своя всё равно пишется.
  const s = setup({ digestTime: '06:15' })
  const body = buildDigest({ now: at(6, 15), since: 0, first: true, snap: demoSnapshot(), cards: [], tokens: { spent: null, basis: 'today', partial: false } })
  openStore(s.dir).append({ v: 1, rec: 'card', uid: 'digest:2026-12-08#1', at: at(6, 15), host: 'server-a', id: 'digest:2026-12-08', ver: 1, card: { type: 'digest', id: 'digest:2026-12-08', project: '', title: 't', links: [], owner: false, step: null, from: { name: 'Swarm Graph', shell: null, workspace: null, host: 'server-a', hostLabel: 'server-a', session: null }, reply: null, digest: body } })
  s.setNow(at(6, 20))
  assert.equal(await s.d.check(), 'made')
  assert.equal(s.records().filter((r) => r.host === 'local').length, 1)
})

test('пересказ моделью: только по настройке, через сводку «курса»; свежий курс модель не зовёт', async () => {
  let passes = 0
  let state: SummaryState | undefined
  const text = { direction: ['Экспорт почти готов', 'Ждёт решение по формату'], groups: [] }
  const course = {
    state: () => state,
    pass: async () => {
      passes += 1
      state = { ...demoSnapshot().summary, text, at: at(9, 3) }
      return { ok: true, message: 'ok' }
    }
  }
  const s = setup({ digestRetell: true }, { course })
  s.setNow(at(9, 2))
  assert.equal(await s.d.check(), 'made')
  assert.equal(passes, 1)
  const recs = s.records() as Extract<StoreRecord, { rec: 'card' }>[]
  assert.deepEqual(recs.map((r) => r.ver), [1, 2], 'сначала числа, затем новая версия с пересказом')
  assert.deepEqual(recs[1].card.digest?.retell?.lines, text.direction)
  const folded = foldCards(recs)
  assert.equal(folded.length, 1)
  assert.equal(folded[0].digest?.retell?.lines.length, 2)
  // Назавтра курс свежее прошлой сводки — второй обход модели не нужен.
  state = { ...state!, at: at(20) }
  s.setNow(at(9, 5, 9))
  assert.equal(await s.d.check(), 'made')
  assert.equal(passes, 1)
  // Обход не удался — сводка всё равно есть, с честной пометкой.
  const bad = setup({ digestRetell: true }, { course: { state: () => undefined, pass: async () => ({ ok: false, message: 'модель не ответила' }) } })
  bad.setNow(at(9, 30))
  await bad.d.check()
  const last = bad.records().at(-1) as Extract<StoreRecord, { rec: 'card' }>
  assert.equal(last.card.digest?.retell?.error, 'модель не ответила')
})

function digestCard(body: DigestBody, p: Partial<Card> = {}): Card {
  return { id: 'digest:2026-12-08', ver: 1, versions: 1, at: demoNow(), firstAt: demoNow(), host: 'local', type: 'digest', project: '', title: 't', from: { name: 'Swarm Graph', shell: null, workspace: null, host: 'local', hostLabel: 'ноутбук', session: null }, reply: null, links: [], owner: false, step: null, answer: null, waiting: false, digest: body, ...p }
}

test('вид в ленте: строки ведут к карточкам и узлам; оранжевый — только в последней и пока нужен владелец', () => {
  setLang('ru')
  const now = demoNow()
  const cards = demoCards(now)
  const body = buildDigest({ now, since: now - 24 * H, first: false, snap: demoSnapshot(now), cards, tokens: { spent: 2_460_000, basis: 'ledger', partial: false } })
  const c = digestCard(body)
  const all = [c, ...cards]
  setDigestLive({ node: (id) => demoSnapshot(now).nodes.find((n) => n.id === id), ready: () => true })
  const html = cardHtml(c, { all })
  for (const part of ['data-goto-card="export-format"', 'data-goto-node="local|s-review"', 'data-goto-node="server-a|s-migrate"', 'data-kpi-act="usage"', 'data-kpi-act="needs"', 'data-f-type="deferred"', 'data-view="canvas"', '2,5 млн', 'Ждут тебя', 'Codex · server-a · неделя 94%'])
    assert.ok(html.includes(part), part)
  assert.ok(/dg-row attn/.test(html), 'есть, что ждёт')
  // Владелец ответил на всё и узел больше не ждёт — оранжевого нет, строки помечены.
  const answered = cards.map((x) => ({ ...x, waiting: false }))
  setDigestLive({ node: (id) => ({ ...demoSnapshot(now).nodes.find((n) => n.id === id)!, needsYou: false }), ready: () => true })
  const calm = digestHtml(c, [c, ...answered])
  assert.equal(/dg-row attn/.test(calm), false)
  assert.ok(calm.includes('dg-chip gone'))
  // Вчерашняя сводка — без оранжевого, даже если что-то ещё ждёт.
  setDigestLive(null)
  const today = digestCard(body, { id: 'digest:2026-12-09', at: now + 24 * H, firstAt: now + 24 * H })
  assert.equal(latestDigestId([c, today, ...cards]), 'digest:2026-12-09')
  assert.equal(/dg-row attn/.test(digestHtml(c, [c, today, ...cards])), false)
  // Сводка другого компьютера не показывается; текст из данных экранируется.
  assert.equal(digestHtml({ ...c, host: 'server-a' }, all), '')
  const evil = { ...body, waiting: { total: 1, items: [{ what: 'decision' as const, label: '<img src=x onerror=alert(1)>', ref: { kind: 'card' as const, id: '"x' } }] } }
  const safe = digestHtml(digestCard(evil), undefined)
  assert.equal(safe.includes('<img src=x'), false)
  assert.ok(safe.includes('&lt;img'))
})

test('словарь: английский и русский с одинаковыми ключами, формы чисел', () => {
  for (const [k, e] of Object.entries(STRINGS)) if (k.startsWith('dg.')) assert.ok(e.en && e.ru, k)
  setLang('ru')
  assert.equal(dt('done', 1), 'закончил 1')
  assert.equal(dt('done', 3), 'закончили 3')
  assert.equal(fmtTok(2_460_000), '2,5 млн')
  setLang('en')
  assert.equal(dt('done', 3), '3 finished')
  assert.equal(fmtTok(2_460_000), '2.5M')
  const now = demoNow()
  const html = digestHtml(digestCard(buildDigest({ now, since: now - H, first: true, snap: demoSnapshot(now), cards: demoCards(now), tokens: { spent: null, basis: 'today', partial: false } })))
  setLang('ru')
  for (const part of ['Waiting for you', 'Broken or stuck', 'last 24 hours', 'no token data', 'Digest · December 8']) assert.ok(html.includes(part), part)
})

test('воркер: сводка подключена, пишется в хранилище из настройки и видна в ленте', async () => {
  const store = mkdtempSync(join(tmpdir(), 'sg-dw-'))
  const saved = { ...DIGEST_TIMING }
  DIGEST_TIMING.firstMs = 0
  main.setPluginRootForTests(store)
  main.setAntigravityForTests({ open: null, dirs: [] })
  main.setRenameHoldForTests(true)
  main.setCliRunnerForTests(async (args) => (args[0] === 'worktree' && args[1] === 'ps' ? { worktrees: [] } : args[0] === 'environment' ? { environments: [] } : {}))
  const w = await mountWorker(main, { host: mockHost({ settings: { language: 'ru', showsDir: store, digestTime: '00:00', planPath: '/nonexistent/', localName: 'ноутбук', canvasFile: '', orcaCli: '' }, results: { 'workspace.list': { workspaces: [], truncated: false }, 'statusBar.update': { ok: true } } }) })
  try {
    let view: { cards: Card[] } = { cards: [] }
    for (let i = 0; i < 100 && !view.cards.some((c) => c.type === 'digest'); i++) {
      await new Promise((r) => setTimeout(r, 30))
      view = (await w.request('swarm.cards', {})) as { cards: Card[] }
    }
    const d = view.cards.find((c) => c.type === 'digest')
    assert.ok(d, 'сводка появилась в ленте')
    assert.equal(d!.waiting, false)
    assert.ok(w.posts.some((p) => p.event === 'swarm.cardsChanged'))
    assert.deepEqual(w.refusals, [])
  } finally {
    Object.assign(DIGEST_TIMING, saved)
    await w.deactivate()
  }
})
