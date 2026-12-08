// Дополнение «Пометки на картинке» в воркере: запись пометок в хранилище карточек (только дополнением)
// и письмо агенту по кнопке владельца — по адресу ответа из карточки, тем же путём, что и ответ на решение.
import type { OrcaWorkerApi } from 'orca/worker'
import { randomBytes } from 'node:crypto'
import type { Card } from './protocol'
import { appendFileSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { currentMarks, foldMarks, isMarkRecord, MARK_LIMITS, MARKS_FILE, checkMark, mailFor, markCard, markCounts, type Mark, type MarkCard, type MarkRecord } from './marks'
import { asLang, mt } from './marksdict'
import { withMailSend, type CliRunner } from './sources'
import { MAIL_FROM } from './shows'

export type MarksCtx = {
  orca: OrcaWorkerApi
  run: CliRunner
  /** Карточки и папка хранилища — из среды показов. */
  shows: { cards: () => Card[]; storeDir: () => string; load: () => Promise<void> }
  collectorOnly: () => boolean
}

function uid(): string {
  return `${Date.now().toString(36)}${randomBytes(5).toString('hex')}`
}

function fail(code: string, message: string): Error {
  return Object.assign(new Error(message), { code })
}

export function installMarks(ctx: MarksCtx) {
  const { orca, run } = ctx
  let file: MarksFile | null = null

  async function open(): Promise<MarksFile> {
    await ctx.shows.load()
    const dir = ctx.shows.storeDir()
    if (!file || file.dir !== dir) file = openMarks(dir)
    return file
  }

  function cardOf(id: unknown): MarkCard | null {
    const c = ctx.shows.cards().find((x) => x.id === id)
    return c ? markCard(c) : null
  }

  function changed(): void {
    orca.panels.post('swarm.marksChanged', { at: Date.now() })
  }

  orca.panels.handle('swarm.marks', async (input) => {
    const f = await open()
    const all = f.marks()
    const cards = ctx.shows.cards().map(markCard).filter((c): c is MarkCard => Boolean(c))
    const card = input?.card ? (cards.find((c) => c.id === input.card) ?? null) : null
    const marks = card ? currentMarks(all, card) : []
    return {
      counts: markCounts(all, cards),
      replyable: cards.filter((c) => c.reply).map((c) => c.id),
      card,
      marks,
      stale: card ? all.filter((m) => m.card === card.id).length - marks.length : 0
    }
  })

  orca.panels.handle('swarm.markAdd', async (input) => {
    const lang = asLang(input?.lang)
    if (ctx.collectorOnly()) throw fail('not_permitted', mt(lang, 'errCollector'))
    const f = await open()
    const c = ctx.shows.cards().find((x) => x.id === input?.card)
    if (!c) throw fail('invalid_params', mt(lang, 'errNoCard'))
    const card = markCard(c)
    const checked = checkMark(input, card, lang)
    if (!checked.ok) throw fail('invalid_params', checked.error)
    if (currentMarks(f.marks(), card as MarkCard).length >= MARK_LIMITS.perCard) throw fail('invalid_params', mt(lang, 'errTooMany', { max: MARK_LIMITS.perCard }))
    const m = checked.input
    const rec = { v: 1 as const, rec: 'mark' as const, uid: uid(), at: Date.now(), card: m.card, ver: c.ver, pair: m.pair, side: m.side, image: checked.image, size: m.size, shape: m.shape, text: m.text }
    f.append(rec)
    changed()
    const mark = f.marks().find((x) => x.uid === rec.uid) as Mark
    return { ok: true as const, mark }
  })

  orca.panels.handle('swarm.markDel', async (input) => {
    const lang = asLang(input?.lang)
    if (ctx.collectorOnly()) throw fail('not_permitted', mt(lang, 'errCollector'))
    const f = await open()
    const m = f.marks().find((x) => x.uid === input?.uid)
    if (!m) throw fail('invalid_params', mt(lang, 'errNoMark'))
    if (m.sentAt !== null) throw fail('invalid_params', mt(lang, 'errSentMark'))
    f.append({ v: 1, rec: 'unmark', uid: uid(), at: Date.now(), mark: m.uid })
    changed()
    return { ok: true as const }
  })

  orca.panels.handle('swarm.markSend', async (input) => {
    const lang = asLang(input?.lang)
    if (ctx.collectorOnly()) throw fail('not_permitted', mt(lang, 'errCollector'))
    const f = await open()
    const c = ctx.shows.cards().find((x) => x.id === input?.card)
    const card = c ? markCard(c) : null
    if (!card) throw fail('invalid_params', mt(lang, 'errNoCard'))
    const cur = currentMarks(f.marks(), card)
    const unsent = cur.filter((m) => m.sentAt === null)
    if (!card.reply) return { ok: false, message: mt(lang, 'sendNoReply'), delivered: null, sent: 0 }
    if (!unsent.length) return { ok: false, message: mt(lang, 'sendNothing'), delivered: null, sent: 0 }
    const mail = mailFor(card, unsent, lang, cur)
    const env = card.host === 'local' ? [] : ['--environment', card.host]
    let ok = false
    let note: string
    try {
      await withMailSend(() => run(['orchestration', 'send', '--from', MAIL_FROM, '--to', card.reply as string, '--type', 'handoff', '--subject', mail.subject, '--body', mail.body, ...env], 20_000))
      ok = true
      note = `${card.reply}${card.host === 'local' ? '' : ` @ ${card.host}`}`
    } catch (e) {
      note = (e as Error).message.replace(/\s+/g, ' ').slice(0, 160)
    }
    f.append({ v: 1, rec: 'send', uid: uid(), at: Date.now(), card: card.id, marks: unsent.map((m) => m.uid), ok, to: card.reply, note })
    orca.log(`marks of card ${card.id}: ${unsent.length}, ${ok ? 'mail sent' : `mail not sent — ${note}`}`)
    changed()
    return ok
      ? { ok: true, message: mt(lang, 'sendOk', { n: unsent.length }), delivered: true, sent: unsent.length }
      : { ok: false, message: mt(lang, 'sendFail', { why: note }), delivered: false, sent: 0 }
  })
}

// ---------- файл пометок ----------

export type MarksFile = ReturnType<typeof openMarks>

/** marks.jsonl в папке хранилища карточек: только дополняется; испорченная строка пропускается. */
export function openMarks(dir: string) {
  const file = join(dir, MARKS_FILE)
  let cache: MarkRecord[] = []
  let cacheSize = -1
  function all(): MarkRecord[] {
    let size = 0
    try {
      size = statSync(file).size
    } catch {
      return []
    }
    if (size === cacheSize) return cache
    const out: MarkRecord[] = []
    for (const l of readFileSync(file, 'utf8').split('\n')) {
      if (!l.trim()) continue
      try {
        const r = JSON.parse(l)
        if (isMarkRecord(r)) out.push(r)
      } catch {
        // Обрыв записи — строка пропускается.
      }
    }
    cache = out
    cacheSize = size
    return cache
  }
  function append(r: MarkRecord): void {
    mkdirSync(dir, { recursive: true })
    appendFileSync(file, JSON.stringify(r) + '\n')
  }
  return { dir, file, all, append, marks: () => foldMarks(all()) }
}
