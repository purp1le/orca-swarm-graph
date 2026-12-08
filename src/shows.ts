// Shows in the worker: an agent sends a card (a file in the inbox folder, or a request to a dev-loaded plugin),
// the plugin checks it against the form, appends it to the store and draws it in one style. The owner's answer is
// written to the store word for word and mailed to the agent through Orca. Cards from other computers are pulled
// over the same channel as the collector data; images on demand, when a card is opened.
import type { OrcaWorkerApi } from 'orca/worker'
import { randomBytes } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkCard, DEMO_PROJECT, foldCards, imageMime, isRecord, LIMITS, parsePassport, STORE_V, waitingCount, type StoreRecord, type StoredCard } from './cards'
import { defaultStoreDir, openStore, type CardStore } from './cardstore'
import type { Card, CardFrom, CardsView, ImgRef } from './protocol'
import { CARDS_PULL, IMAGE_REQUEST, withMailSend, type CliRunner } from './sources'
import { t } from './i18n'

export const CURSOR_KEY = 'cardsCursor'
/** Отправитель писем с ответами владельца (в почте Orca так и видно: «swarm-graph»). */
export const MAIL_FROM = 'swarm-graph'
/** За один забор с сервера — не больше стольких записей (остальные — в следующий раз). */
export const PULL_MAX = 300

export type AgentInfo = { name: string; shell: string | null; workspace: string | null; address: string | null; session: string | null }

export type ShowsCtx = {
  orca: OrcaWorkerApi
  run: CliRunner
  /** Агент этого компьютера по ручке терминала или id сессии Orca; null — не нашёлся. */
  agentByRef: (ref: string, fresh: boolean) => Promise<AgentInfo | null>
  localLabel: () => string
  /** Подключённые компьютеры на связи. */
  remotes: () => { host: string; hostLabel: string }[]
  collectorOnly: () => boolean
  /** Пересчитать счёт «ждут тебя» в строке состояния. */
  changed: () => void
  /** Для тестов: папка хранилища. */
  storeDir?: string
  /** Demo mode: made-up cards instead of the store. */
  demo?: () => { cards: Card[]; image: (hash: string) => Buffer | null } | null
  /** Inbox poll period, ms (0 — no timer; tests call drainInbox). */
  inboxMs?: number
}

/** Inbox: agents drop `<name>.json` here; the plugin answers with `<name>.json.result` and renames the card to `.json.done`. */
export const INBOX_DIR = 'inbox'
/** Processed inbox files older than this are removed. */
export const INBOX_KEEP_MS = 24 * 60 * 60 * 1000

function uid(): string {
  return `${Date.now().toString(36)}${randomBytes(5).toString('hex')}`
}

function fail(code: string, message: string): Error {
  return Object.assign(new Error(message), { code })
}

/**
 * Текст файла карточки. PowerShell 5.1 пишет UTF-8 с BOM (Set-Content -Encoding UTF8) и UTF-16 (Out-File, >):
 * принимаются оба. Не UTF-8 без BOM (кодировка ANSI) — отказ с подсказкой, а не кракозябры в карточке.
 */
export function decodeCardFile(b: Buffer): string {
  if (b[0] === 0xff && b[1] === 0xfe) return b.subarray(2).toString('utf16le')
  if (b[0] === 0xfe && b[1] === 0xff) return Buffer.from(b.subarray(2)).swap16().toString('utf16le')
  const body = b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? b.subarray(3) : b
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(body)
  } catch {
    throw new Error(t('cards.notUtf8'))
  }
}

export function installShows(ctx: ShowsCtx) {
  const { orca, run } = ctx
  let store: CardStore = openStore(ctx.storeDir ?? defaultStoreDir())
  let passportSetting = ''
  const pullNotes = new Map<string, string>()
  let cursor: Record<string, number> | null = null

  async function loadSettings(): Promise<void> {
    try {
      const s = (await orca.settings.get()) as Record<string, unknown>
      const dir = typeof s.showsDir === 'string' && s.showsDir.trim() ? s.showsDir.trim() : ctx.storeDir ?? defaultStoreDir()
      if (dir !== store.dir) store = openStore(dir)
      passportSetting = typeof s.passports === 'string' ? s.passports : ''
    } catch {
      // Настройки недоступны: по умолчанию.
    }
  }

  function cards(): Card[] {
    return foldCards(store.all())
  }

  // ---------- приём карточки от агента ----------

  async function receive(raw: unknown): Promise<{ ok: true; id: string; ver: number; host: string }> {
    await loadSettings()
    let input = raw
    // Длинную карточку можно положить в файл: {"file": "/путь/card.json"} (удобно в PowerShell).
    const o = raw as Record<string, unknown> | null
    if (o && typeof o === 'object' && Object.keys(o).length === 1 && typeof o.file === 'string') {
      try {
        if (statSync(o.file).size > 64 * 1024) throw fail('invalid_params', t('cards.fileTooBig'))
        input = JSON.parse(decodeCardFile(readFileSync(o.file)))
      } catch (e) {
        throw fail('invalid_params', t('cards.fileUnread', { file: o.file, message: (e as Error).message }))
      }
    }
    const checked = checkCard(input)
    if (!checked.ok) throw fail('invalid_params', `${t('cards.rejected')}\n- ${checked.errors.join('\n- ')}\n${t('cards.formHint')}`)
    const c = checked.card
    const ref = c.reply ?? c.session
    const agent = ref ? ((await ctx.agentByRef(ref, false)) ?? (await ctx.agentByRef(ref, true))) : null
    // Ответ уходит туда, куда агент сказал; иначе — по адресу его сессии.
    const reply = c.reply ?? agent?.address ?? null
    if (c.type === 'decision' && !reply) {
      throw fail('invalid_params', `${t('cards.rejected')}\n- ${t('cards.needReply')}`)
    }
    if (!agent && !c.from) throw fail('invalid_params', `${t('cards.rejected')}\n- ${t('cards.needFrom', { ref: ref ?? '' })}`)
    const from: CardFrom = {
      name: c.from ?? agent?.name ?? t('agent'),
      shell: agent?.shell ?? null,
      workspace: agent?.workspace ?? null,
      host: 'local',
      hostLabel: ctx.localLabel(),
      session: agent?.session ?? c.session
    }
    const imageErrors: string[] = []
    const img = (p: string | null, key: string): ImgRef | null => {
      if (!p) return null
      try {
        return store.importImage(p, 'local')
      } catch (e) {
        imageErrors.push(`${key}: ${(e as Error).message}`)
        return null
      }
    }
    const stored: StoredCard = {
      type: c.type,
      id: null,
      project: c.project,
      title: c.title,
      links: c.links,
      owner: c.owner,
      step: c.step,
      from,
      reply,
      decision: c.decision,
      step_: c.step_,
      deferred: c.deferred
    }
    if (c.compare) {
      stored.compare = {
        ...c.compare,
        pairs: c.compare.pairs.map((p, i) => ({ label: p.label, before: img(p.before, `pairs[${i}].before`) as ImgRef, after: img(p.after, `pairs[${i}].after`) as ImgRef }))
      }
    }
    if (c.run) {
      stored.run = {
        ...c.run,
        worseItems: c.run.worseItems.map((w, i) => ({ name: w.name, card: w.card, before: img(w.before, `worseItems[${i}].before`), after: img(w.after, `worseItems[${i}].after`) }))
      }
    }
    if (imageErrors.length) throw fail('invalid_params', `${t('cards.rejected')}\n- ${imageErrors.join('\n- ')}`)
    const all = store.all()
    const id = c.id ?? `c-${Date.now().toString(36)}`
    const prev = all.filter((r): r is Extract<StoreRecord, { rec: 'card' }> => r.rec === 'card' && r.id === id)
    if (prev.length && prev[prev.length - 1].card.type !== c.type) throw fail('invalid_params', t('cards.idTaken', { id }))
    const ver = prev.reduce((m, r) => Math.max(m, r.ver), 0) + 1
    stored.id = id
    store.append({ v: STORE_V, rec: 'card', uid: uid(), at: Date.now(), host: 'local', id, ver, card: stored })
    orca.log(`card ${id} v${ver} (${c.type}) from ${from.name}`)
    notify()
    return { ok: true, id, ver, host: ctx.localLabel() }
  }

  function notify(): void {
    orca.panels.post('swarm.cardsChanged', { at: Date.now() })
    ctx.changed()
  }

  orca.panels.handle('card', async (input) => receive(input))

  // ---------- inbox folder: works for an installed plugin (dev requests are refused for installed plugins) ----------

  function inboxDir(): string {
    return join(store.dir, INBOX_DIR)
  }

  let draining = false
  /** Take every `*.json` in the inbox: accept or reject, write `<name>.result`, rename the card to `.done`. */
  async function drainInbox(): Promise<number> {
    if (draining) return 0
    draining = true
    let done = 0
    try {
      await loadSettings()
      const dir = inboxDir()
      try {
        mkdirSync(dir, { recursive: true })
      } catch {
        return 0
      }
      const names = readdirSync(dir)
      const now = Date.now()
      for (const n of names.filter((x) => x.endsWith('.json')).sort()) {
        const file = join(dir, n)
        // A file still being written (no tmp + rename): wait for the next round.
        try {
          if (now - statSync(file).mtimeMs < 700) continue
        } catch {
          continue
        }
        let result: Record<string, unknown>
        try {
          result = { ...(await receive({ file })) }
        } catch (e) {
          result = { ok: false, error: (e as Error).message }
        }
        try {
          writeFileSync(`${file}.result`, JSON.stringify(result, null, 2) + '\n')
          renameSync(file, `${file}.done`)
        } catch (e) {
          orca.log(`inbox: ${n} not moved: ${(e as Error).message}`)
        }
        done += 1
      }
      // Old answers and processed cards go away after a day.
      for (const n of names.filter((x) => x.endsWith('.done') || x.endsWith('.result'))) {
        try {
          if (now - statSync(join(dir, n)).mtimeMs > INBOX_KEEP_MS) unlinkSync(join(dir, n))
        } catch {
          // Already gone.
        }
      }
    } finally {
      draining = false
    }
    return done
  }

  const inboxMs = ctx.inboxMs ?? 3_000
  let inboxTimer: ReturnType<typeof setInterval> | null = null
  if (inboxMs > 0) {
    inboxTimer = setInterval(() => void drainInbox().catch((e) => orca.log(`inbox: ${(e as Error).message}`)), inboxMs)
    ;(inboxTimer as { unref?: () => void }).unref?.()
  }

  // ---------- выдача видам ----------

  function passports(): CardsView['passports'] {
    const out: CardsView['passports'] = {}
    let map: Record<string, unknown> = {}
    try {
      map = passportSetting.trim() ? (JSON.parse(passportSetting) as Record<string, unknown>) : {}
    } catch {
      return { '': { file: '', steps: [], error: t('cards.passportsNotJson') } }
    }
    for (const [project, file] of Object.entries(map)) {
      if (typeof file !== 'string') continue
      try {
        const st = statSync(file)
        if (st.size > 256 * 1024) throw new Error(t('cards.passportTooBig'))
        out[project] = { file, steps: parsePassport(readFileSync(file, 'utf8')), error: null, at: Math.round(st.mtimeMs) }
      } catch (e) {
        out[project] = { file, steps: [], error: (e as Error).message.slice(0, 160) }
      }
    }
    return out
  }

  orca.panels.handle('swarm.cards', async (input) => {
    await loadSettings()
    if (input?.fresh) await pullAll()
    const demo = ctx.demo?.() ?? null
    if (demo) return { cards: demo.cards, passports: {}, store: store.dir, inbox: inboxDir(), demo: DEMO_PROJECT, notes: [], at: Date.now() }
    return { cards: cards(), passports: passports(), store: store.dir, inbox: inboxDir(), demo: DEMO_PROJECT, notes: [...pullNotes.values()], at: Date.now() }
  })

  // Холст другого компьютера забирает записи этого (только сборщик отдаёт свои, ноутбук — тоже может).
  orca.panels.handle('swarm.cardsPull', async (input) => {
    await loadSettings()
    const all = store.all()
    const since = Math.max(0, Math.floor(Number(input?.since) || 0))
    return { records: all.slice(since, since + PULL_MAX), total: all.length }
  })

  orca.panels.handle('swarm.image', async (input) => {
    await loadSettings()
    const hash = String(input?.hash ?? '')
    if (!/^[0-9a-f]{64}$/.test(hash)) throw fail('invalid_params', t('cards.noImage'))
    let bytes = store.readImage(hash) ?? ctx.demo?.()?.image(hash) ?? null
    const host = input?.host && input.host !== 'local' ? input.host : null
    if (!bytes && host && !ctx.collectorOnly()) {
      // Картинка с другого компьютера: тянем по требованию тем же каналом и оставляем копию здесь.
      const r = (await run([...IMAGE_REQUEST, '--data', JSON.stringify({ hash }), '--timeout-ms', '60000', '--environment', host], 90_000)) as { result?: { mime?: string; data?: string } }
      const got = r?.result?.data ? Buffer.from(r.result.data, 'base64') : null
      if (!got || !store.saveVerified(hash, got)) throw fail('action_failed', t('cards.imageBad', { host }))
      bytes = got
    }
    if (!bytes) throw fail('not_found', host ? t('cards.imageNowhere', { host }) : t('cards.imageNotStored'))
    return { mime: imageMime(bytes) ?? 'application/octet-stream', data: bytes.toString('base64') }
  })

  // ---------- ответ владельца ----------

  orca.panels.handle('swarm.answer', async (input) => {
    await loadSettings()
    if (ctx.collectorOnly()) throw fail('not_permitted', t('cards.collectorNoAnswer'))
    if (ctx.demo?.()) return { ok: false, message: t('cards.demoNoAnswer'), delivered: null }
    const card = cards().find((c) => c.id === input?.id)
    if (!card) return { ok: false, message: t('cards.notFound'), delivered: null }
    const text = (typeof input.text === 'string' ? input.text : '').trim().slice(0, LIMITS.answer)
    const choice = typeof input.choice === 'string' && input.choice ? input.choice : null
    if (card.type === 'decision' && choice && !card.decision?.options.includes(choice)) return { ok: false, message: t('cards.noOption'), delivered: null }
    if (!choice && !text) return { ok: false, message: t('cards.emptyAnswer'), delivered: null }
    const answer: StoreRecord = { v: STORE_V, rec: 'answer', uid: uid(), at: Date.now(), host: 'local', id: card.id, ver: card.ver, choice, text, by: 'owner' }
    // Сначала — запись дословно: ответ не теряется, даже если письмо не уйдёт.
    store.append(answer)
    let ok = false
    let note: string
    if (!card.reply) note = t('cards.noReplyAddress')
    else {
      const env = card.host === 'local' ? [] : ['--environment', card.host]
      const verdict = choice ? (card.type === 'decision' ? t('mail.choice', { choice }) : `${choice}.`) : ''
      const body = [t('mail.head', { title: card.title, id: card.id, ver: card.ver, project: card.project }), verdict, text ? t('mail.words', { text }) : '', t('mail.recorded')]
        .filter(Boolean)
        .join('\n')
      try {
        await withMailSend(() => run(['orchestration', 'send', '--from', MAIL_FROM, '--to', card.reply as string, '--type', 'handoff', '--subject', t('mail.subject', { title: card.title }).slice(0, 120), '--body', body, ...env], 20_000))
        ok = true
        note = card.host === 'local' ? t('mail.sent', { to: card.reply }) : t('mail.sentOn', { to: card.reply, host: card.host })
      } catch (e) {
        note = t('mail.notSent', { message: (e as Error).message.replace(/\s+/g, ' ').slice(0, 160) })
      }
    }
    store.append({ v: STORE_V, rec: 'delivery', uid: uid(), at: Date.now(), host: 'local', id: card.id, answer: answer.uid, ok, to: card.reply, note })
    orca.log(`answer to card ${card.id}: ${note}`)
    notify()
    return { ok: true, message: ok ? t('cards.answerSent') : t('cards.answerKept', { note }), delivered: card.reply ? ok : null }
  })

  // ---------- забор карточек с других компьютеров ----------

  async function pullFrom(host: string, hostLabel: string): Promise<number> {
    if (!cursor) cursor = ((await orca.storage.get(CURSOR_KEY).catch(() => null)) as Record<string, number> | null) ?? {}
    let since = cursor[host] ?? 0
    let added = 0
    for (let round = 0; round < 10; round++) {
      const r = (await run([...CARDS_PULL, '--data', JSON.stringify({ since }), '--timeout-ms', '20000', '--environment', host], 30_000)) as { result?: { records?: unknown[]; total?: number } }
      const recs = r?.result?.records ?? []
      const total = Number(r?.result?.total ?? 0)
      // Хранилище сервера начали заново: забираем с начала (повторы отсекаются по uid).
      if (total < since) {
        since = 0
        continue
      }
      for (const x of recs) if (isRecord(x) && store.append(relabel(x, host, hostLabel))) added += 1
      since += recs.length
      if (recs.length === 0 || since >= total) break
    }
    cursor[host] = since
    await orca.storage.set(CURSOR_KEY, cursor).catch(() => undefined)
    return added
  }

  async function pullAll(): Promise<void> {
    if (ctx.collectorOnly()) return
    let added = 0
    for (const h of ctx.remotes()) {
      try {
        added += await pullFrom(h.host, h.hostLabel)
        pullNotes.delete(h.host)
      } catch (e) {
        const m = (e as Error).message
        pullNotes.set(h.host, /unknown_method|swarm\.cardsPull/.test(m) ? t('cards.oldCollector', { host: h.hostLabel }) : t('cards.pullFailed', { host: h.hostLabel, message: m.replace(/\s+/g, ' ').slice(0, 120) }))
      }
    }
    if (added) notify()
  }

  return {
    pullAll,
    drainInbox,
    inboxDir,
    dispose: () => {
      if (inboxTimer) clearInterval(inboxTimer)
      inboxTimer = null
    },
    waiting: () => waitingCount(cards()),
    cards,
    storeDir: () => store.dir,
    load: loadSettings
  }
}

/** Запись с другого компьютера: «local» сервера становится его именем здесь (копия, оригинал не трогается). */
export function relabel(r: StoreRecord, host: string, hostLabel: string): StoreRecord {
  if (r.rec !== 'card') return { ...r, host }
  const fix = (i: ImgRef | null): ImgRef | null => (i ? { ...i, host: i.host === 'local' ? host : i.host } : i)
  const c = r.card
  return {
    ...r,
    host,
    card: {
      ...c,
      from: { ...c.from, host, hostLabel },
      compare: c.compare ? { ...c.compare, pairs: c.compare.pairs.map((p) => ({ ...p, before: fix(p.before) as ImgRef, after: fix(p.after) as ImgRef })) } : undefined,
      run: c.run ? { ...c.run, worseItems: c.run.worseItems.map((w) => ({ ...w, before: fix(w.before), after: fix(w.after) })) } : undefined
    }
  }
}
