// Дополнение В: утренняя сводка карточкой. Раз в день плагин сам собирает из своих данных одну карточку «сводка»:
// воркеры, что ждёт владельца, что сломалось, токены и лимиты, новые отложенные. Без модели и без затрат.
// Пересказ моделью — отдельная настройка (по умолчанию выключена): берётся существующая сводка «курса» (stage3).
// Карточка пишется в то же хранилище карточек, только дополнением. Агенты такую карточку прислать не могут:
// её типа нет среди принимаемых (CARD_TYPES), а id с двоеточием им недоступен.
import type { OrcaWorkerApi } from 'orca/worker'
import { randomBytes } from 'node:crypto'
import { foldCards, STORE_V, withoutDemo, type StoreRecord } from './cards'
import { openStore } from './cardstore'
import { digestDay, dt } from './digest-i18n'
import type { Card, OpenResult, Snapshot, SummaryState } from './protocol'
import { dayKey } from './tokens'

export const DIGEST_TYPE = 'digest' as const
export const DIGEST_LEDGER_KEY = 'digestLedger'
export const DEFAULT_DIGEST_TIME = '09:00'
/** Сколько строк каждого вида хранить в карточке (остальные — числом). */
export const DIGEST_ITEMS = 8
/** Окно лимита, начиная с которого оно попадает в сводку как тесное (процент израсходованного). */
export const DIGEST_TIGHT = 70
/** Первая проверка после запуска воркера и период проверок. */
export const DIGEST_TIMING = { firstMs: 30_000, everyMs: 60_000 }

export type DigestWhat = 'done' | 'decision' | 'eyes' | 'node' | 'stuck' | 'offline' | 'collector' | 'worse' | 'undelivered' | 'deferred'
/** Куда ведёт строка: карточка ленты или узел холста. */
export type DigestRef = { kind: 'card' | 'node'; id: string } | null
export type DigestItem = { what: DigestWhat; label: string; ref: DigestRef; shell?: string | null; n?: number }
export type DigestList = { total: number; items: DigestItem[] }
export type DigestLimit = { provider: string; host: string; window: string; used: number; resetsAt: number | null }

/** Тело карточки «сводка». Только числа, названия и ссылки — строки интерфейса берутся из словаря при показе. */
export type DigestBody = {
  v: 1
  /** Начало периода: прошлая сводка или сутки назад. */
  since: number
  /** Прошлой сводки нет: период — последние сутки. */
  first: boolean
  workers: { done: number; working: number; items: DigestItem[] }
  waiting: DigestList
  broken: DigestList
  deferred: DigestList
  /** `ledger` — по отметке прошлой сводки; `today` — первая сводка, счёт за сегодня. null — данных нет. */
  tokens: { spent: number | null; basis: 'ledger' | 'today'; partial: boolean }
  limits: { worst: DigestLimit | null; tight: DigestLimit[] }
  /** Пересказ моделью (настройка «digestRetell»); null — выключен. */
  retell: { lines: string[]; at: number | null; error: string | null } | null
}

/** Сессия истории для счёта токенов: этот компьютер и данные сборщиков других. */
export type DigestSession = { host: string; id: string; agent: string; total: number; createdAt: number | null }
/** Отметка токенов на момент прошлой сводки: счёт каждой сессии. */
export type DigestLedger = { at: number; totals: Record<string, number> }

// ---------- расписание ----------

/** «9:00», «09:30» → минуты от полуночи; не время — 09:00. */
export function parseDigestTime(v: unknown): number {
  const m = typeof v === 'string' ? /^\s*([01]?\d|2[0-3]):([0-5]\d)\s*$/.exec(v) : null
  return m ? Number(m[1]) * 60 + Number(m[2]) : 9 * 60
}

/** Id сводки дня: двоеточие агентам недоступно, поэтому id не пересечётся с их карточками. */
export function digestId(now: number): string {
  return `${DIGEST_TYPE}:${dayKey(now)}`
}

/**
 * Пора ли собирать: настало время сводки сегодня, а сегодняшней ещё нет. Если Orca в это время была закрыта,
 * условие выполняется при первом запуске в этот день (позже времени сводки). Чаще раза в сутки — нет: id дня.
 */
export function digestDue(now: number, minutes: number, haveToday: boolean): boolean {
  if (haveToday) return false
  const slot = new Date(now)
  slot.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0)
  return now >= slot.getTime()
}

// ---------- сборка ----------

function cap(items: DigestItem[]): DigestList {
  return { total: items.length, items: items.slice(0, DIGEST_ITEMS) }
}

const PROVIDER: Record<string, string> = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' }

/** Токены с прошлой сводки по отметке; первой сводке — счёт за сегодня из снимка. */
export function digestTokens(
  ledger: DigestLedger | null,
  sessions: DigestSession[],
  snap: Snapshot,
  now: number
): { tokens: DigestBody['tokens']; ledger: DigestLedger } {
  const hasData = (s: DigestSession) => !(s.agent === 'antigravity' && !s.total)
  const totals: Record<string, number> = {}
  for (const s of sessions) if (hasData(s)) totals[`${s.host}|${s.id}`] = s.total
  const next = { at: now, totals }
  const offline = snap.hosts.some((h) => !h.ok)
  if (!ledger) {
    const known = snap.tokens.filter((t) => t.today !== null)
    const spent = known.length ? known.reduce((a, t) => a + (t.today as number), 0) : null
    return { tokens: { spent, basis: 'today', partial: offline || known.length < snap.tokens.length }, ledger: next }
  }
  let spent = 0
  let any = false
  let partial = offline
  for (const s of sessions) {
    if (!hasData(s)) continue
    const base = ledger.totals[`${s.host}|${s.id}`]
    any = true
    if (base !== undefined) spent += Math.max(0, s.total - base)
    else if ((s.createdAt ?? 0) >= ledger.at) spent += s.total
    // Сессия старше прошлой сводки, но тогда её не было видно: её часть счёта неизвестна.
    else partial = true
  }
  return { tokens: { spent: any ? spent : null, basis: 'ledger', partial }, ledger: next }
}

function limitsOf(snap: Snapshot): DigestBody['limits'] {
  const all: DigestLimit[] = []
  const hostLabel = new Map((snap.accounts?.hosts ?? []).map((h) => [h.host, h.label]))
  for (const row of snap.accounts?.rows ?? []) {
    for (const [host, cell] of Object.entries(row.cells)) {
      if (!cell.active || !cell.windows.length) continue
      const w = [...cell.windows].sort((a, b) => b.used - a.used)[0]
      all.push({ provider: PROVIDER[row.provider] ?? row.provider, host: hostLabel.get(host) ?? host, window: w.label, used: w.used, resetsAt: w.resetsAt })
    }
  }
  // Сборщиков нет — лимиты этого компьютера из снимка.
  if (!all.length) {
    const local = snap.hosts.find((h) => h.id === 'local')?.label ?? ''
    for (const l of snap.limits ?? []) {
      if (!l.windows.length) continue
      const w = [...l.windows].sort((a, b) => b.used - a.used)[0]
      all.push({ provider: l.label, host: local, window: w.label, used: w.used, resetsAt: w.resetsAt })
    }
  }
  all.sort((a, b) => b.used - a.used)
  return { worst: all[0] ?? null, tight: all.filter((l) => l.used >= DIGEST_TIGHT).slice(0, 4) }
}

export type DigestInput = {
  now: number
  since: number
  first: boolean
  snap: Snapshot
  cards: Card[]
  tokens: DigestBody['tokens']
}

/** Сводка из снимка роя и карточек. Чистая функция. */
export function buildDigest(input: DigestInput): DigestBody {
  const { snap, since } = input
  const cards = withoutDemo(input.cards.filter((c) => c.type !== DIGEST_TYPE))
  const agents = snap.nodes.filter((n) => n.kind === 'agent' && !n.service)
  const doneNodes = agents
    .filter((n) => n.state === 'done' && !n.needsYou && (n.stateSince ?? n.updatedAt ?? 0) >= since)
    .sort((a, b) => (b.stateSince ?? b.updatedAt ?? 0) - (a.stateSince ?? a.updatedAt ?? 0))
  const nodeItem = (what: DigestWhat, n: (typeof agents)[number]): DigestItem => ({ what, label: n.title, ref: { kind: 'node', id: n.id }, shell: n.kind === 'agent' ? n.shell : null })
  const cardItem = (what: DigestWhat, c: Card, n?: number): DigestItem => ({ what, label: c.title, ref: { kind: 'card', id: c.id }, ...(n === undefined ? {} : { n }) })

  const waiting: DigestItem[] = [
    ...cards
      .filter((c) => c.waiting)
      .sort((a, b) => a.at - b.at)
      .map((c) => cardItem(c.type === 'decision' ? 'decision' : 'eyes', c)),
    ...snap.nodes.filter((n) => n.needsYou && !n.service).map((n) => nodeItem('node', n))
  ]
  const broken: DigestItem[] = [
    ...snap.hosts.filter((h) => !h.ok).map((h): DigestItem => ({ what: 'offline', label: h.label, ref: null })),
    ...(snap.accounts?.hosts ?? []).filter((h) => h.status === 'error').map((h): DigestItem => ({ what: 'collector', label: h.label, ref: null })),
    ...agents.filter((n) => n.stuck).map((n) => nodeItem('stuck', n)),
    ...cards.filter((c) => c.type === 'run' && c.run && c.run.worse > 0 && c.at >= since).map((c) => cardItem('worse', c, c.run!.worse)),
    ...cards.filter((c) => c.answer?.delivered === false && c.answer.at >= since).map((c) => cardItem('undelivered', c))
  ]
  const deferred = cards
    .filter((c) => c.type === 'deferred' && c.firstAt >= since)
    .sort((a, b) => b.firstAt - a.firstAt)
    .map((c) => cardItem('deferred', c))

  return {
    v: 1,
    since,
    first: input.first,
    workers: { done: doneNodes.length, working: agents.filter((n) => n.state === 'working').length, items: doneNodes.slice(0, DIGEST_ITEMS).map((n) => nodeItem('done', n)) },
    waiting: cap(waiting),
    broken: cap(broken),
    deferred: cap(deferred),
    tokens: input.tokens,
    limits: limitsOf(snap),
    retell: null
  }
}

/** Пересказ моделью: строки «курса» из существующей сводки направления. Пусто и без ошибки — модель ещё не писала. */
export function retellOf(state: SummaryState | undefined | null, error: string | null): NonNullable<DigestBody['retell']> {
  const lines = (state?.text?.direction ?? []).slice(0, 5)
  return { lines, at: state?.at ?? null, error }
}

// ---------- в воркере ----------

export type DigestCtx = {
  orca: OrcaWorkerApi
  /** Свежий снимок роя (с забором карточек с серверов). */
  ensureSnapshot: (fresh: boolean) => Promise<Snapshot>
  /** Хранилище карточек: папка (из настройки «Папка хранилища карточек») и перечитать настройки. */
  shows: { storeDir: () => string; load: () => Promise<void> }
  collectorOnly: () => boolean
  localLabel: () => string
  sessions: () => DigestSession[]
  /** Существующая сводка «курса» (stage3): её состояние и внеочередной обход. */
  course: { state: () => SummaryState | undefined; pass: () => Promise<OpenResult> } | null
  now?: () => number
}

export type DigestCheck = 'off' | 'early' | 'done' | 'busy' | 'made'

export function installDigest(ctx: DigestCtx) {
  const { orca } = ctx
  const clock = ctx.now ?? Date.now
  let busy = false

  async function settings(): Promise<{ on: boolean; minutes: number; retell: boolean }> {
    try {
      const s = (await orca.settings.get()) as Record<string, unknown>
      return { on: s.digestOn !== false, minutes: parseDigestTime(s.digestTime ?? DEFAULT_DIGEST_TIME), retell: s.digestRetell === true }
    } catch {
      return { on: true, minutes: parseDigestTime(DEFAULT_DIGEST_TIME), retell: false }
    }
  }

  /** Сводки этого компьютера (пришедшие с других компьютеров не считаются). */
  function localDigests(records: StoreRecord[]): Extract<StoreRecord, { rec: 'card' }>[] {
    return records.filter((r): r is Extract<StoreRecord, { rec: 'card' }> => r.rec === 'card' && r.host === 'local' && r.card.type === DIGEST_TYPE)
  }

  async function check(): Promise<DigestCheck> {
    if (busy) return 'busy'
    busy = true
    try {
      const cfg = await settings()
      if (!cfg.on || ctx.collectorOnly()) return 'off'
      await ctx.shows.load()
      const store = openStore(ctx.shows.storeDir())
      const now = clock()
      const id = digestId(now)
      const haveToday = localDigests(store.all()).some((r) => r.id === id)
      if (!digestDue(now, cfg.minutes, haveToday)) return haveToday ? 'done' : 'early'
      const snap = await ctx.ensureSnapshot(true)
      const records = store.all()
      const mine = localDigests(records)
      if (mine.some((r) => r.id === id)) return 'done'
      const prev = mine.reduce<number | null>((m, r) => (m === null || r.at > m ? r.at : m), null)
      const since = prev ?? now - 86_400_000
      const ledgerPrev = ((await orca.storage.get(DIGEST_LEDGER_KEY).catch(() => null)) as DigestLedger | null) ?? null
      const t = digestTokens(prev === null ? null : ledgerPrev, ctx.sessions(), snap, now)
      const body = buildDigest({ now, since, first: prev === null, snap, cards: foldCards(records), tokens: t.tokens })
      append(store, id, 1, now, body)
      await orca.storage.set(DIGEST_LEDGER_KEY, t.ledger).catch(() => undefined)
      orca.log(dt('logMade', undefined, id))
      if (cfg.retell && ctx.course) {
        let error: string | null = null
        const st = ctx.course.state()
        // Своя сводка курса свежее прошлой сводки — модель второй раз не зовём.
        if (!st?.text || (st.at ?? 0) < since) {
          const r = await ctx.course.pass().catch((e: Error) => ({ ok: false, message: e.message }))
          if (!r.ok) error = r.message.replace(/\s+/g, ' ').slice(0, 200)
        }
        append(store, id, 2, clock(), { ...body, retell: retellOf(ctx.course.state(), error) })
        orca.log(dt('logRetell', undefined, id))
      }
      return 'made'
    } catch (e) {
      orca.log(dt('logFail', undefined, (e as Error).message))
      return 'off'
    } finally {
      busy = false
    }
  }

  function append(store: ReturnType<typeof openStore>, id: string, ver: number, at: number, digest: DigestBody): void {
    store.append({
      v: STORE_V,
      rec: 'card',
      // Своя запись: случайная часть, чтобы не совпасть с записью сводки, пришедшей с другого компьютера.
      uid: `${id}#${ver}#${randomBytes(5).toString('hex')}`,
      at,
      host: 'local',
      id,
      ver,
      card: {
        type: DIGEST_TYPE,
        id,
        project: '',
        title: dt('title', undefined, digestDay(at)),
        links: [],
        owner: false,
        step: null,
        from: { name: 'Swarm Graph', shell: null, workspace: null, host: 'local', hostLabel: ctx.localLabel(), session: null },
        reply: null,
        digest
      }
    })
    // Без уведомлений и звуков: открытые виды просто перечитывают карточки.
    orca.panels.post('swarm.cardsChanged', { at })
  }

  let timer: ReturnType<typeof setInterval> | null = null
  const first = setTimeout(() => {
    void check()
    timer = setInterval(() => void check(), DIGEST_TIMING.everyMs)
    ;(timer as { unref?: () => void }).unref?.()
  }, DIGEST_TIMING.firstMs)
  ;(first as { unref?: () => void }).unref?.()

  return {
    check,
    dispose: () => {
      clearTimeout(first)
      if (timer) clearInterval(timer)
      timer = null
    }
  }
}
