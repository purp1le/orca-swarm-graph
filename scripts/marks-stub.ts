// Заглушка воркера для проверки и снимков дополнения «Пометки на картинке» в браузере, без Orca.
// Только демо-данные: картинки рисуются здесь же на canvas, пометки живут в памяти страницы,
// письма не уходят — складываются в window.__stub.sent. Собирается scripts/shot-marks.mjs.
import { buildSnapshot, DEFAULT_GROUPS } from '../src/model'
import { checkMark, currentMarks, foldMarks, mailFor, markCard, markCounts, type MarkCard, type MarkRecord } from '../src/marks'
import { asLang, mt } from '../src/marksdict'
import type { Card, CardsView, ImgRef } from '../src/protocol'

type Handler = (input: any) => unknown
const now = Date.now()
const W = 640
const H = 480

function figure(color: string, hole?: [number, number, number, number], patch?: [[number, number, number, number], string]): string {
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const g = c.getContext('2d') as CanvasRenderingContext2D
  g.fillStyle = color
  g.beginPath()
  g.ellipse(320, 100, 60, 60, 0, 0, Math.PI * 2)
  g.fill()
  const rr = (x0: number, y0: number, x1: number, y1: number, r: number) => {
    g.beginPath()
    g.roundRect(x0, y0, x1 - x0, y1 - y0, r)
    g.fill()
  }
  rr(220, 170, 420, 380, 28)
  rr(150, 190, 215, 360, 24)
  rr(425, 190, 490, 360, 24)
  rr(240, 385, 305, 470, 18)
  rr(335, 385, 400, 470, 18)
  if (hole) {
    g.save()
    g.globalCompositeOperation = 'destination-out'
    rr(...hole, 20)
    g.restore()
  }
  if (patch) {
    g.fillStyle = patch[1]
    rr(...patch[0], 20)
  }
  return c.toDataURL('image/png').split(',')[1]
}

const ARM: [number, number, number, number] = [425, 190, 490, 360]
const CAPE: [number, number, number, number] = [220, 250, 420, 380]
const IMG: Record<string, string> = {}
const ref = (key: string, data: string): ImgRef => {
  const hash = Array.from(key.padEnd(8, '0'))
    .map((ch) => ch.charCodeAt(0).toString(16).padStart(2, '0'))
    .join('')
    .padEnd(64, '0')
    .slice(0, 64)
  IMG[hash] = data
  return { hash, mime: 'image/png', bytes: Math.round((data.length * 3) / 4), host: 'local' }
}
const jb = ref('jester-b', figure('rgb(214,92,64)', ARM))
const ja = ref('jester-a', figure('rgb(214,92,64)', undefined, [ARM, 'rgb(196,104,70)']))
const kb = ref('knight-b', figure('rgb(88,120,190)', CAPE))
const ka = ref('knight-a', figure('rgb(88,120,190)', undefined, [CAPE, 'rgb(60,72,110)']))
const mb = ref('mage-b', figure('rgb(120,160,96)'))
const ma = ref('mage-a', figure('rgb(120,160,96)', undefined, [[300, 150, 340, 240], 'rgb(230,210,120)']))

const from = (name: string) => ({ name, shell: 'claude', workspace: 'demo', host: 'local', hostLabel: 'ноутбук', session: null })
const base = { versions: 1, firstAt: now, host: 'local', project: 'Демо', links: [], owner: false, step: null, answer: null, waiting: false }
const CARDS: Card[] = [
  {
    ...base,
    id: 'demo-alpha',
    ver: 1,
    at: now - 6 * 60_000,
    type: 'compare',
    title: 'Шут и рыцарь: скрытые части после правки альфы',
    from: from('исполнитель дорисовки'),
    reply: 'term_demo',
    compare: { pairs: [{ label: 'шут · рука с картой', before: jb, after: ja }, { label: 'рыцарь · плащ', before: kb, after: ka }], engine: 'Ming · N5', checkedBy: 'ревьюер-2', note: 'Рука и плащ больше не прозрачные; граница цвета видна вблизи.' }
  },
  {
    ...base,
    id: 'demo-mage',
    ver: 1,
    at: now - 25 * 60_000,
    type: 'compare',
    owner: true,
    waiting: true,
    title: 'Маг: посох после ручной правки',
    from: from('исполнитель правки'),
    reply: null,
    compare: { pairs: [{ label: null, before: mb, after: ma }], engine: 'Qwen-Edit', checkedBy: null, note: 'Посох дорисован по описанию; посмотри, не лишний ли он.' }
  }
]

const RECORDS: MarkRecord[] = [
  { v: 1, rec: 'mark', uid: 'seed1', at: now - 3 * 60_000, card: 'demo-alpha', ver: 1, pair: 1, side: 'after', image: ka.hash, size: [W, H], shape: { kind: 'rect', x: 0.33, y: 0.5, w: 0.33, h: 0.3 }, text: 'плащ темнее тела — выровнять тон' },
  { v: 1, rec: 'send', uid: 'seed-send', at: now - 2 * 60_000, card: 'demo-alpha', marks: ['seed1'], ok: true, to: 'term_demo', note: '' },
  { v: 1, rec: 'mark', uid: 'seed2', at: now - 60_000, card: 'demo-mage', ver: 1, pair: 0, side: 'after', image: ma.hash, size: [W, H], shape: { kind: 'path', points: [[0.44, 0.28], [0.55, 0.27], [0.56, 0.52], [0.45, 0.53], [0.44, 0.28]] }, text: 'посох лишний — убрать' }
]
const sent: { to: string; subject: string; body: string }[] = []

const snap = buildSnapshot({
  now,
  hosts: [{ id: 'local', label: 'ноутбук', ok: true, error: null, at: now, worktrees: [], dispatches: [], runCoordinators: {} }],
  botCards: [],
  groups: DEFAULT_GROUPS,
  direction: { source: 'plan-file', sourceLabel: 'демо', summary: null, plans: [], error: null, at: null },
  version: 1
})

const listeners = new Map<string, ((p: unknown) => void)[]>()
const emit = (name: string, payload: unknown) => (listeners.get(name) ?? []).forEach((f) => f(payload))
const cardOf = (id: unknown): MarkCard | null => {
  const c = CARDS.find((x) => x.id === id)
  return c ? markCard(c) : null
}
let n = 0

const HANDLERS: Record<string, Handler> = {
  'swarm.snapshot': () => snap,
  'swarm.pendingRead': () => ({ nodeId: null }),
  'swarm.cards': (): CardsView => ({ cards: CARDS, passports: {}, store: 'демо', demo: 'Демо', notes: [], at: now }),
  'swarm.image': (i) => ({ mime: 'image/png', data: IMG[i.hash] }),
  'swarm.marks': (i) => {
    const all = foldMarks(RECORDS)
    const cards = CARDS.map(markCard).filter((c): c is MarkCard => Boolean(c))
    const card = i?.card ? cardOf(i.card) : null
    const marks = card ? currentMarks(all, card) : []
    return { counts: markCounts(all, cards), replyable: cards.filter((c) => c.reply).map((c) => c.id), card, marks, stale: 0 }
  },
  'swarm.markAdd': (i) => {
    const card = cardOf(i.card)
    const r = checkMark(i, card, asLang(i.lang))
    if (!r.ok) throw new Error(r.error)
    const uid = `m${++n}`
    RECORDS.push({ v: 1, rec: 'mark', uid, at: Date.now(), card: r.input.card, ver: 1, pair: r.input.pair, side: r.input.side, image: r.image, size: r.input.size, shape: r.input.shape, text: r.input.text })
    emit('swarm.marksChanged', { at: Date.now() })
    return { ok: true, mark: foldMarks(RECORDS).find((m) => m.uid === uid) }
  },
  'swarm.markDel': (i) => {
    RECORDS.push({ v: 1, rec: 'unmark', uid: `u${++n}`, at: Date.now(), mark: i.uid })
    emit('swarm.marksChanged', { at: Date.now() })
    return { ok: true }
  },
  'swarm.markSend': (i) => {
    const lang = asLang(i.lang)
    const card = cardOf(i.card) as MarkCard
    const cur = currentMarks(foldMarks(RECORDS), card)
    const unsent = cur.filter((m) => m.sentAt === null)
    if (!card.reply) return { ok: false, message: mt(lang, 'sendNoReply'), delivered: null, sent: 0 }
    if (!unsent.length) return { ok: false, message: mt(lang, 'sendNothing'), delivered: null, sent: 0 }
    const mail = mailFor(card, unsent, lang, cur)
    sent.push({ to: card.reply, ...mail })
    RECORDS.push({ v: 1, rec: 'send', uid: `s${++n}`, at: Date.now(), card: card.id, marks: unsent.map((m) => m.uid), ok: true, to: card.reply, note: '' })
    emit('swarm.marksChanged', { at: Date.now() })
    return { ok: true, message: mt(lang, 'sendOk', { n: unsent.length }), delivered: true, sent: unsent.length }
  }
}

const off = { dispose() {} }
const w = window as unknown as Record<string, unknown>
w.__stub = { records: RECORDS, sent, marks: () => foldMarks(RECORDS) }
w.orca = {
  plugin: {
    request: async (name: string, input: unknown) => {
      const h = HANDLERS[name]
      if (!h) throw new Error(`нет обработчика ${name}`)
      return h(input)
    },
    on: (name: string, f: (p: unknown) => void) => {
      listeners.set(name, [...(listeners.get(name) ?? []), f])
      return off
    }
  },
  host: { call: async () => null },
  on: () => off,
  document: { get: async () => ({ content: { kind: 'text', text: String(w.__doc ?? '{"view":"feed"}') } }) }
}
