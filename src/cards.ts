// Среда показов: карточки агентов. Чистые функции без ввода-вывода: проверка по форме и свёртка записей хранилища.
// Агент присылает данные карточки (тип и поля), а не страницу. Свободной вёрстки нет: только эти пять форм,
// поля — простой текст с жёсткими пределами длины. Карточка не по форме отклоняется со списком, что исправить.
import type { Card, CardAnswer, CardFrom, CardLink, CardType, ImgRef, PassportStep } from './protocol'
import { locale, t, type StringKey } from './i18n'

/** Версия формата записи хранилища. */
export const STORE_V = 1

export const LIMITS = {
  title: 80,
  project: 40,
  name: 60,
  question: 200,
  option: 60,
  options: [2, 4] as const,
  loses: 200,
  note: 160,
  engine: 40,
  person: 40,
  suite: 60,
  variant: 40,
  why: 200,
  lastRun: 80,
  decisionRef: 120,
  links: 4,
  linkLabel: 30,
  url: 300,
  pairs: 4,
  pairLabel: 40,
  worseItems: 8,
  answer: 1000,
  id: 40
}

/** Картинка до 8 МБ: png, jpeg, webp, gif (по первым байтам файла). */
export const IMAGE_MAX_BYTES = 8 * 1024 * 1024

/** What an agent may send. A digest is written only by the plugin itself. */
export type AgentCardType = Exclude<CardType, 'digest'>
export const CARD_TYPES: AgentCardType[] = ['decision', 'compare', 'run', 'step', 'deferred']
/** Card type name in the interface language. */
export function typeLabel(type: CardType): string {
  return t(`ctype.${type}` as StringKey)
}

const COMMON = ['type', 'id', 'project', 'title', 'session', 'from', 'reply', 'links', 'owner', 'step']
const FIELDS: Record<AgentCardType, string[]> = {
  decision: ['question', 'options', 'recommended', 'loses'],
  compare: ['pairs', 'engine', 'checkedBy', 'note'],
  run: ['suite', 'variant', 'better', 'same', 'worse', 'worseItems'],
  step: ['order', 'engine', 'decision', 'lastRun'],
  deferred: ['by', 'since', 'why']
}

/** Карточка от агента после проверки; картинки — ещё пути на его компьютере. */
export type CardInput = {
  type: CardType
  id: string | null
  project: string
  title: string
  session: string | null
  from: string | null
  reply: string | null
  links: CardLink[]
  owner: boolean
  step: string | null
  decision?: { question: string; options: string[]; recommended: string; loses: string }
  compare?: { pairs: { label: string | null; before: string; after: string }[]; engine: string; checkedBy: string | null; note: string }
  run?: { suite: string; variant: string; better: number; same: number; worse: number; worseItems: { name: string; card: string | null; before: string | null; after: string | null }[] }
  step_?: { order: number; engine: string; decision: string | null; lastRun: string | null }
  deferred?: { by: string; since: string; why: string }
  digest?: import('./digest').DigestBody
}

export type CheckResult = { ok: true; card: CardInput } | { ok: false; errors: string[] }

/** Строка одной строкой: пробелы схлопнуты, края обрезаны. */
function line(v: unknown): string | null {
  if (typeof v !== 'string') return null
  return v.replace(/\s+/g, ' ').trim()
}

/** Проверка карточки агента. Все ошибки сразу, каждая — что исправить. */
export function checkCard(raw: unknown): CheckResult {
  const errors: string[] = []
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, errors: [t('card.needObject')] }
  const o = raw as Record<string, unknown>
  const type = o.type as AgentCardType
  if (!CARD_TYPES.includes(type)) return { ok: false, errors: [t('card.badType', { types: CARD_TYPES.join(', '), now: JSON.stringify(o.type ?? null) })] }
  const allowed = new Set([...COMMON, ...FIELDS[type]])
  for (const k of Object.keys(o)) if (!allowed.has(k)) errors.push(t('card.unknownField', { key: k, type: typeLabel(type), fields: [...COMMON, ...FIELDS[type]].join(', ') }))

  const str = (key: string, max: number, need: boolean, v: unknown = o[key]): string | null => {
    if (v === undefined || v === null || v === '') {
      if (need) errors.push(t('card.required', { key, max }))
      return null
    }
    const s = line(v)
    if (s === null) {
      errors.push(t('card.notString', { key }))
      return null
    }
    if (!s && need) errors.push(t('card.empty', { key, max }))
    if (s.length > max) errors.push(t('card.tooLong', { key, max, now: s.length }))
    if (/[<>]/.test(s) && /<\/?[a-z][^>]*>/i.test(s)) errors.push(t('card.noHtml', { key }))
    return s || null
  }
  const int = (key: string, v: unknown, min: number, max: number): number => {
    if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
      errors.push(t('card.int', { key, min, max }))
      return 0
    }
    return v
  }

  const id = str('id', LIMITS.id, false)
  if (id && !/^[a-z0-9][a-z0-9._-]*$/i.test(id)) errors.push(t('card.badId'))
  const project = str('project', LIMITS.project, true) ?? ''
  const title = str('title', LIMITS.title, true) ?? ''
  const session = normalizeSession(str('session', 80, false))
  const from = str('from', LIMITS.person, false)
  const reply = str('reply', 120, false)
  const step = str('step', LIMITS.name, false)
  for (const [k, v] of [['reply', reply], ['session', session]] as const) {
    if (v && v.includes('$')) errors.push(t('card.unexpanded', { key: k, value: v.slice(0, 40) }))
  }
  if (o.owner !== undefined && typeof o.owner !== 'boolean') errors.push(t('card.owner'))

  const links: CardLink[] = []
  if (o.links !== undefined) {
    if (!Array.isArray(o.links)) errors.push(t('card.links'))
    else {
      if (o.links.length > LIMITS.links) errors.push(t('card.linksMax', { max: LIMITS.links }))
      o.links.slice(0, LIMITS.links).forEach((l, i) => {
        const x = (l ?? {}) as Record<string, unknown>
        const label = str(`links[${i}].label`, LIMITS.linkLabel, true, x.label)
        const url = str(`links[${i}].url`, LIMITS.url, true, x.url)
        if (url && !/^(https?:\/\/|orca_session_id:|card:)/.test(url)) errors.push(t('card.linkUrl', { i }))
        if (label && url) links.push({ label, url })
      })
    }
  }

  const card: CardInput = { type, id, project, title, session, from, reply, links, owner: o.owner === true, step }
  if (!reply && !session && !from) errors.push(t('card.reply'))

  if (type === 'decision') {
    const question = str('question', LIMITS.question, true) ?? ''
    const options: string[] = []
    if (!Array.isArray(o.options)) errors.push(t('card.options', { min: LIMITS.options[0], max: LIMITS.options[1] }))
    else {
      if (o.options.length < LIMITS.options[0] || o.options.length > LIMITS.options[1]) errors.push(t('card.optionsCount', { min: LIMITS.options[0], max: LIMITS.options[1], now: o.options.length }))
      o.options.slice(0, LIMITS.options[1]).forEach((v, i) => {
        const s = str(`options[${i}]`, LIMITS.option, true, v)
        if (s) options.push(s)
      })
      if (new Set(options).size !== options.length) errors.push(t('card.optionsDup'))
    }
    const recommended = str('recommended', LIMITS.option, true) ?? ''
    if (recommended && options.length && !options.includes(recommended)) errors.push(t('card.recommended'))
    const loses = str('loses', LIMITS.loses, false)
    if (!loses) errors.push(t('card.loses'))
    card.decision = { question, options, recommended, loses: loses ?? '' }
    card.owner = true
  } else if (type === 'compare') {
    const pairs: NonNullable<CardInput['compare']>['pairs'] = []
    if (!Array.isArray(o.pairs) || o.pairs.length === 0) errors.push(t('card.pairs', { max: LIMITS.pairs }))
    else {
      if (o.pairs.length > LIMITS.pairs) errors.push(t('card.pairsMax', { max: LIMITS.pairs }))
      o.pairs.slice(0, LIMITS.pairs).forEach((p, i) => {
        const x = (p ?? {}) as Record<string, unknown>
        for (const k of Object.keys(x)) if (!['before', 'after', 'label'].includes(k)) errors.push(t('card.pairField', { i, key: k }))
        const before = imagePath(`pairs[${i}].before`, x.before, errors)
        const after = imagePath(`pairs[${i}].after`, x.after, errors)
        const label = str(`pairs[${i}].label`, LIMITS.pairLabel, false, x.label)
        if (before && after) pairs.push({ label, before, after })
      })
    }
    const engine = str('engine', LIMITS.engine, false)
    if (!engine) errors.push(t('card.engine'))
    card.compare = { pairs, engine: engine ?? '', checkedBy: str('checkedBy', LIMITS.person, false), note: str('note', LIMITS.note, true) ?? '' }
  } else if (type === 'run') {
    const worseItems: NonNullable<CardInput['run']>['worseItems'] = []
    const worse = int('worse', o.worse, 0, 100_000)
    if (o.worseItems !== undefined) {
      if (!Array.isArray(o.worseItems)) errors.push(t('card.worseItems'))
      else {
        if (o.worseItems.length > LIMITS.worseItems) errors.push(t('card.worseMax', { max: LIMITS.worseItems }))
        o.worseItems.slice(0, LIMITS.worseItems).forEach((w, i) => {
          const x = (w ?? {}) as Record<string, unknown>
          for (const k of Object.keys(x)) if (!['name', 'card', 'before', 'after'].includes(k)) errors.push(t('card.worseField', { i, key: k }))
          const name = str(`worseItems[${i}].name`, LIMITS.name, true, x.name)
          const ref = str(`worseItems[${i}].card`, LIMITS.id, false, x.card)
          const before = x.before === undefined ? null : imagePath(`worseItems[${i}].before`, x.before, errors)
          const after = x.after === undefined ? null : imagePath(`worseItems[${i}].after`, x.after, errors)
          if (Boolean(before) !== Boolean(after)) errors.push(t('card.worsePair', { i }))
          if (name) worseItems.push({ name, card: ref, before, after })
        })
      }
    } else if (worse > 0) errors.push(t('card.worseList'))
    card.run = {
      suite: str('suite', LIMITS.suite, true) ?? '',
      variant: str('variant', LIMITS.variant, true) ?? '',
      better: int('better', o.better, 0, 100_000),
      same: int('same', o.same, 0, 100_000),
      worse,
      worseItems
    }
  } else if (type === 'step') {
    if (title.length > LIMITS.name) errors.push(t('card.stepTitle', { max: LIMITS.name }))
    card.step_ = {
      order: int('order', o.order, 1, 99),
      engine: str('engine', LIMITS.engine, true) ?? '',
      decision: str('decision', LIMITS.decisionRef, false),
      lastRun: str('lastRun', LIMITS.lastRun, false)
    }
  } else if (type === 'deferred') {
    const since = str('since', 10, true) ?? ''
    if (since && !/^\d{4}-\d{2}-\d{2}$/.test(since)) errors.push(t('card.since'))
    card.deferred = { by: str('by', LIMITS.person, true) ?? '', since, why: str('why', LIMITS.why, true) ?? '' }
  }
  return errors.length ? { ok: false, errors } : { ok: true, card }
}

function imagePath(key: string, v: unknown, errors: string[]): string | null {
  if (typeof v !== 'string' || !v.trim()) {
    errors.push(t('card.imagePath', { key }))
    return null
  }
  const p = v.trim()
  if (!/^(\/|[A-Za-z]:[\\/]|~[\\/])/.test(p)) errors.push(t('card.imageAbs', { key, now: p.slice(0, 60) }))
  return p
}

export function normalizeSession(s: string | null): string | null {
  if (!s) return null
  return s.replace(/^orca_session_id:/, '').trim() || null
}

/** Тип картинки по первым байтам; null — не картинка из разрешённых. */
export function imageMime(b: Uint8Array): string | null {
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png'
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b.length > 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp'
  if (b.length > 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif'
  return null
}

// ---------- записи хранилища ----------

/** Запись хранилища. Только дополняется: новая версия карточки и ответ владельца — новые записи. */
export type StoreRecord =
  | { v: 1; rec: 'card'; uid: string; at: number; host: string; id: string; ver: number; card: StoredCard }
  | { v: 1; rec: 'answer'; uid: string; at: number; host: string; id: string; ver: number; choice: string | null; text: string; by: 'owner' }
  | { v: 1; rec: 'delivery'; uid: string; at: number; host: string; id: string; answer: string; ok: boolean; to: string | null; note: string }

/** Карточка в хранилище: картинки уже заменены ссылками на копии по контрольной сумме. */
export type StoredCard = Omit<CardInput, 'compare' | 'run' | 'session' | 'from' | 'reply'> & {
  from: CardFrom
  reply: string | null
  compare?: { pairs: { label: string | null; before: ImgRef; after: ImgRef }[]; engine: string; checkedBy: string | null; note: string }
  run?: { suite: string; variant: string; better: number; same: number; worse: number; worseItems: { name: string; card: string | null; before: ImgRef | null; after: ImgRef | null }[] }
}

export function isRecord(x: unknown): x is StoreRecord {
  const r = x as StoreRecord
  return Boolean(r && typeof r === 'object' && r.v === 1 && typeof r.uid === 'string' && typeof r.id === 'string' && (r.rec === 'card' || r.rec === 'answer' || r.rec === 'delivery'))
}

/** Свёртка: последняя версия каждой карточки, её ответ (если ответили на эту версию) и доставка ответа. */
export function foldCards(records: StoreRecord[]): Card[] {
  const cards = new Map<string, { rec: Extract<StoreRecord, { rec: 'card' }>; firstAt: number; versions: number }>()
  const answers = new Map<string, Extract<StoreRecord, { rec: 'answer' }>>()
  const deliveries = new Map<string, Extract<StoreRecord, { rec: 'delivery' }>>()
  for (const r of records) {
    if (r.rec === 'card') {
      const prev = cards.get(r.id)
      if (!prev) cards.set(r.id, { rec: r, firstAt: r.at, versions: 1 })
      else cards.set(r.id, { rec: r.ver >= prev.rec.ver ? r : prev.rec, firstAt: Math.min(prev.firstAt, r.at), versions: prev.versions + 1 })
    } else if (r.rec === 'answer') answers.set(r.id, r)
    else deliveries.set(r.answer, r)
  }
  const out: Card[] = []
  for (const { rec, firstAt, versions } of cards.values()) {
    const a = answers.get(rec.id)
    const d = a ? deliveries.get(a.uid) : undefined
    const answer: CardAnswer | null =
      a && a.ver === rec.ver ? { at: a.at, choice: a.choice, text: a.text, delivered: d ? d.ok : null, deliveryNote: d ? d.note : null, to: d?.to ?? null } : null
    const c = rec.card
    const card: Card = {
      id: rec.id,
      ver: rec.ver,
      versions,
      at: rec.at,
      firstAt,
      host: rec.host,
      type: c.type,
      project: c.project,
      title: c.title,
      from: c.from,
      reply: c.reply,
      links: c.links,
      owner: c.owner,
      step: c.step,
      decision: c.decision,
      compare: c.compare,
      run: c.run,
      stepInfo: c.step_,
      deferred: c.deferred,
      digest: c.digest,
      answer,
      waiting: c.owner && !answer
    }
    // Мост Orca принимает только JSON: поля без значения не передаются.
    for (const k of Object.keys(card) as (keyof Card)[]) if (card[k] === undefined) delete card[k]
    out.push(card)
  }
  return out.sort((x, y) => y.at - x.at)
}

/** Demo project: hidden by default when there are real cards. Older stores used the Russian name. */
export const DEMO_PROJECT = 'Demo'
const DEMO_NAMES = new Set([DEMO_PROJECT, 'Демо'])

export function isDemoProject(project: string): boolean {
  return DEMO_NAMES.has(project)
}

/** Cards without the demo project if there is at least one real card; otherwise all. */
export function withoutDemo(cards: Card[]): Card[] {
  return cards.some((c) => !isDemoProject(c.project) && c.type !== 'digest') ? cards.filter((c) => !isDemoProject(c.project)) : cards
}

/** Сколько карточек ждут владельца (решения без ответа и карточки «нужны глаза»). Демо не считается, если есть настоящие. */
export function waitingCount(cards: Card[]): number {
  return withoutDemo(cards).filter((c) => c.waiting).length
}

/** Ссылка шага на решение владельца есть, если указана карточка-решение (с ответом) или строка файла решений. */
export function stepDecision(step: Card, cards: Card[]): { ok: boolean; label: string; card: Card | null } {
  const ref = step.stepInfo?.decision ?? null
  if (!ref) return { ok: false, label: t('step.noDecision'), card: null }
  const id = ref.replace(/^card:/, '')
  const c = cards.find((x) => x.id === id && x.type === 'decision')
  if (c) return c.answer ? { ok: true, label: t('step.decided', { day: fmtDay(c.answer.at) }), card: c } : { ok: false, label: t('step.decisionWaits'), card: c }
  // Строка паспорта в длинном формате: ссылка на файл решений своими словами.
  if (step.stepInfo?.full?.decision) return { ok: true, label: ref, card: null }
  // Строка файла решений: «docs/decisions.md:42».
  if (/[:#]\d+$|\.md\b/.test(ref)) return { ok: true, label: ref, card: null }
  return { ok: false, label: t('step.noDecision'), card: null }
}

function fmtDay(ms: number): string {
  return new Date(ms).toLocaleDateString(locale(), { day: '2-digit', month: '2-digit' })
}

/** Шаги пайплайна проекта: по названию последняя карточка шага, по порядку. */
export function pipelineSteps(cards: Card[], project: string): Card[] {
  const byName = new Map<string, Card>()
  for (const c of cards) {
    if (c.type !== 'step' || c.project !== project) continue
    const prev = byName.get(c.title)
    if (!prev || c.at > prev.at) byName.set(c.title, c)
  }
  return [...byName.values()].sort((a, b) => (a.stepInfo?.order ?? 0) - (b.stepInfo?.order ?? 0))
}

/** Карточки шага: прислано с `step` = id или название шага, и решение, на которое шаг ссылается. */
export function stepCards(step: Card, cards: Card[]): Card[] {
  const ref = step.stepInfo?.decision?.replace(/^card:/, '') ?? null
  const names = new Set([step.id, step.title, ...(step.stepInfo?.aliases ?? [])].map(stepKey))
  return cards.filter((c) => c.id !== step.id && c.project === step.project && ((c.step !== null && names.has(stepKey(c.step))) || c.id === ref))
}

/** Сравнение названий шагов: без регистра, кавычек и лишних пробелов. */
export function stepKey(s: string): string {
  return s.replace(/[`«»"']/g, '').replace(/\s+/g, ' ').trim().toLowerCase()
}

// ---------- паспорт пайплайна из файла проекта ----------

export type PassportRow = PassportStep

const FULL_MAX = 800
const cut = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s)
const squash = (s: string): string => s.replace(/\s+/g, ' ').trim()
const ticks = (s: string): string[] => [...s.matchAll(/`([^`]+)`/g)].map((m) => m[1].trim()).filter(Boolean)
function noParens(s: string): string {
  let prev = ''
  while (prev !== s) {
    prev = s
    s = s.replace(/\([^()]*\)/g, ' ')
  }
  return s
}

/** Короткое название шага: без пояснения в скобках. «Сборка (`build`)» → «Сборка». */
export function shortStepName(text: string): string {
  return cut(squash(noParens(text).replace(/`/g, '')) || squash(text.replace(/`/g, '')), LIMITS.name)
}

/**
 * Короткое имя движка из длинного описания: имена моделей в `кавычках` первой фразы и где запущен.
 * «План `Plan7` (…) на Cloud → `Layerer` (…) на Cloud (…); флаги…» → «Plan7 → Layerer · Cloud».
 */
export function shortEngine(text: string): string {
  if (text.length <= LIMITS.engine && !text.includes('`')) return text
  const clause = noParens(text).split(/[;,]/)[0]
  // Флаги, переменные окружения, пути и номера задач — не имена движка.
  const names = [...new Set(ticks(clause).filter((t) => !/^[-#]|=|\/|^[A-Z0-9_]+$/.test(t)))]
  const placeIn = (s: string): string | null => {
    for (const m of s.matchAll(/(?:^|\s)(?:на|on)\s+`?([^\s`(),;—]+)`?/g)) if (!names.some((n) => n.startsWith(m[1]))) return m[1]
    return null
  }
  if (!names.length) return cut(squash(clause.replace(/[`«»:]/g, '')) || squash(text.replace(/`/g, '')), LIMITS.engine)
  const place = placeIn(clause) ?? placeIn(text)
  const joined = names.join(clause.includes('→') ? ' → ' : ' + ')
  return cut(place ? `${joined} · ${place}` : joined, LIMITS.engine)
}

/** Короткая ссылка на строку файла решений: «`2026-12-06` стр. 37 (…), стр. 64 …» → «2026-12-06 стр. 37 (+1)». */
export function shortDecision(text: string): string {
  const flat = squash(text.replace(/`/g, ''))
  const date = flat.match(/\d{4}-\d{2}-\d{2}/)?.[0]
  const lines = flat.match(/(?:стр\.|line|l\.)\s*\d+(?:\s*[–-]\s*\d+)?/gi) ?? []
  if (!date) return cut(flat, LIMITS.engine)
  const more = lines.length > 1 ? ` (+${lines.length - 1})` : ''
  return `${date}${lines[0] ? ` ${lines[0].replace(/\s+/g, ' ')}` : ''}${more}`
}

/**
 * Таблица Markdown паспорта. Два формата, файл читается как есть:
 *  — короткий: | # | Шаг | Движок | Решение | Прогон |;
 *  — long: | Step | Made with (model / engine, where it runs) | Line in `docs/DECISIONS.md` |.
 * Столбцы узнаются по заголовку, лишние пропускаются. Пустая ячейка или «—» — нет значения.
 * Длинные тексты сокращаются для шага; полный текст — в `full`.
 */
export function parsePassport(text: string): PassportRow[] {
  const rows: PassportRow[] = []
  let cols: string[] | null = null
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim()
    if (!l.startsWith('|')) {
      cols = null
      continue
    }
    const cells = l
      .replace(/^\||\|$/g, '')
      .split(/(?<!\\)\|/)
      .map((c) => c.replace(/\\\|/g, '|').trim())
    if (!cols) {
      cols = cells.map((c) => squash(c.replace(/`/g, '').toLowerCase()))
      continue
    }
    if (cells.every((c) => /^:?-{2,}:?$/.test(c))) continue
    const at = (...tests: ((h: string) => boolean)[]): number => {
      for (const t of tests) {
        const i = cols!.findIndex(t)
        if (i >= 0) return i
      }
      return -1
    }
    const val = (i: number): string | null => {
      const v = i >= 0 ? (cells[i] ?? '') : ''
      return v && v !== '—' && v !== '-' ? v : null
    }
    const is = (...names: string[]) => (h: string) => names.includes(h)
    const nameRaw = val(at(is('шаг', 'step'), (h) => h.startsWith('шаг') || h.startsWith('step')))
    if (!nameRaw) continue
    const engineRaw = val(at(is('движок', 'engine'), (h) => h.startsWith('чем сделан') || h.startsWith('made with') || h.includes('движок') || h.includes('engine') || h.includes('модель') || h.includes('model')))
    const decisionRaw = val(at(is('решение', 'decision'), (h) => h.includes('decision') || h.startsWith('строка') || h.startsWith('line') || h.includes('решени')))
    const order = Number(val(at(is('#', 'порядок', 'order'))))
    const name = shortStepName(nameRaw)
    const engine = engineRaw ? shortEngine(engineRaw) : ''
    const decision = decisionRaw ? (decisionRaw.length > LIMITS.engine || decisionRaw.includes('`') ? shortDecision(decisionRaw) : decisionRaw) : null
    const long = name !== nameRaw || engine !== (engineRaw ?? '') || decision !== decisionRaw
    rows.push({
      order: Number.isFinite(order) && order > 0 ? order : rows.length + 1,
      name,
      engine,
      decision,
      lastRun: val(at(is('прогон', 'последний прогон', 'last run', 'run'))),
      aliases: [...new Set([nameRaw.replace(/`/g, ''), ...ticks(nameRaw)])].filter((a) => a !== name),
      full: long ? { name: cut(squash(nameRaw), FULL_MAX), engine: cut(squash(engineRaw ?? ''), FULL_MAX), decision: decisionRaw ? cut(squash(decisionRaw), FULL_MAX) : null } : null
    })
  }
  return rows.sort((a, b) => a.order - b.order)
}
