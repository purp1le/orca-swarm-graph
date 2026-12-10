// “Waiting for you”: every open question of every bot in one list, next to the canvas, the feed and the desk.
// Data: `Snapshot.asks` (the worker reads the bots' Needs-you items). Answering happens in Orca itself: the plugin API
// has no way to comment on a bot's item as the owner, so the button opens the bot's chat that owns the item.
// The bots' texts are data: everything goes through `esc`, nothing is parsed as markup.
import type { OwnerAsk, Snapshot } from '../src/protocol'
import { esc, fmtDuration } from './format'
import { t } from '../src/i18n'

export const ASKS_CSS = `
.vtab .vcount { font-style: normal; font-size: 11px; font-weight: 700; min-width: 18px; padding: 0 5px; border-radius: 9px; background: var(--sg-attn); color: #1a1205; text-align: center; line-height: 17px; }
.node .nmeta .bmeta { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; margin-right: 8px; }
.node .nmeta .bmeta.attn { color: var(--sg-attn); }
.pop dd .muted { color: var(--sg-muted-fg); }
.asks { grid-column: 1 / -1; grid-row: 2; overflow-y: auto; min-height: 0; background: var(--sg-bg); }
.asks[hidden] { display: none; }
.on-asks .stage { display: none; }
.on-asks [data-act="fit"] { display: none; }
.ak-wrap { max-width: 860px; margin: 0 auto; padding: 22px 20px 60px; }
.ak-head { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
.ak-head h2 { margin: 0; font-size: 18px; }
.ak-head .ak-n { color: var(--sg-attn); font-weight: 600; }
.ak-lead { color: var(--sg-muted-fg); font-size: 13px; margin: 6px 0 16px; line-height: 1.45; }
.ak-list { display: flex; flex-direction: column; gap: 12px; }
.ak { border: 1px solid var(--sg-border); border-left: 3px solid var(--sg-attn); border-radius: var(--sg-radius); background: var(--sg-card); padding: 12px 14px; }
.ak-meta { display: flex; gap: 8px; flex-wrap: wrap; align-items: baseline; font-size: 12px; color: var(--sg-muted-fg); }
.ak-meta b { color: var(--sg-fg); font-weight: 600; }
.ak-meta .ak-wait { color: var(--sg-attn); margin-left: auto; white-space: nowrap; }
.ak-q { font-size: 15px; font-weight: 600; margin: 8px 0 6px; line-height: 1.4; white-space: pre-wrap; overflow-wrap: anywhere; }
.ak details { margin: 4px 0 8px; }
.ak summary { cursor: pointer; color: var(--sg-muted-fg); font-size: 12px; }
.ak .ak-ctx { white-space: pre-wrap; overflow-wrap: anywhere; font-size: 13px; line-height: 1.45; margin-top: 6px; padding: 8px 10px; border-radius: 8px; background: var(--sg-muted); max-height: 320px; overflow-y: auto; }
.ak-opts-h { font-size: 11px; color: var(--sg-muted-fg); margin: 8px 0 4px; text-transform: uppercase; letter-spacing: .04em; }
.ak-opts { display: flex; flex-wrap: wrap; gap: 6px; }
.ak-opt { border: 1px solid var(--sg-border); background: var(--sg-bg); color: var(--sg-fg); font: inherit; font-size: 13px; padding: 5px 10px; border-radius: 8px; cursor: pointer; text-align: left; max-width: 100%; }
.ak-opt:hover { border-color: var(--sg-ring); }
.ak-opt.rec { border-color: var(--sg-attn); }
.ak-opt .ak-rec { color: var(--sg-attn); font-size: 11px; margin-left: 6px; white-space: nowrap; }
.ak-opt .ak-det { display: block; color: var(--sg-muted-fg); font-size: 12px; }
.ak-foot { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; margin-top: 10px; }
.ak-btn { border: 1px solid var(--sg-attn); background: var(--sg-attn-tint); color: var(--sg-fg); font: inherit; font-size: 13px; font-weight: 600; padding: 6px 12px; border-radius: 8px; cursor: pointer; }
.ak-btn:hover { background: color-mix(in oklab, var(--sg-attn) 22%, transparent); }
.ak-own { color: var(--sg-muted-fg); font-size: 12px; }
.ak-opt.on { background: var(--sg-attn-tint); border-color: var(--sg-attn); }
.ak-opt:disabled, .ak-btn:disabled, .ak-plain:disabled { opacity: .55; cursor: default; }
.ak-confirm { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-top: 8px; padding: 8px 10px; border-radius: 8px; background: var(--sg-attn-tint); font-size: 13px; }
.ak-confirm span { flex: 1 1 200px; overflow-wrap: anywhere; }
.ak-ownrow { display: flex; gap: 8px; align-items: flex-end; margin-top: 10px; }
.ak-text { flex: 1; min-width: 0; resize: vertical; font: inherit; font-size: 13px; color: var(--sg-fg); background: var(--sg-bg); border: 1px solid var(--sg-border); border-radius: 8px; padding: 6px 8px; }
.ak-text:focus { outline: none; border-color: var(--sg-ring); }
.ak-plain { border: 0; background: transparent; color: var(--sg-muted-fg); font: inherit; font-size: 12px; cursor: pointer; padding: 4px 2px; text-decoration: underline; text-underline-offset: 3px; }
.ak-plain:hover { color: var(--sg-fg); }
.ak-err { color: var(--sg-bad); font-size: 13px; margin-top: 8px; }
.ak.is-sent { border-left-color: var(--sg-muted-fg); }
.ak-sent { margin-top: 8px; font-size: 13px; color: var(--sg-muted-fg); overflow-wrap: anywhere; }
.ak-late { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; margin-top: 8px; font-size: 13px; color: var(--sg-attn); }
.ak-why { color: var(--sg-muted-fg); font-size: 12px; margin-top: 18px; line-height: 1.45; }
.ak-empty { text-align: center; padding: 70px 10px; }
.ak-empty b { display: block; font-size: 16px; margin-bottom: 6px; }
.ak-empty span { color: var(--sg-muted-fg); font-size: 13px; }
`

export type AsksCtx = {
  root: HTMLElement
  snap: () => Snapshot | null
  toast: (text: string, bad: boolean, ms?: number) => void
}

/** What the owner is doing on one question: picked options, the confirmation, their own words, sending, an error. */
export type AskUi = { picked: string[]; confirm: boolean; sending: boolean; error: string | null; draft: string }
export const emptyUi = (): AskUi => ({ picked: [], confirm: false, sending: false, error: null, draft: '' })

/** After this long with the answer sent and the question still open, the list says the bot has not recorded it. */
export const NOT_RECORDED_MS = 3 * 60_000

/** The list as HTML. Pure: tested on made-up data. */
export function asksHtml(asks: OwnerAsk[], now: number, demo = false, ui: Record<string, AskUi> = {}): string {
  if (asks.length === 0) {
    return `<div class="ak-wrap"><div class="ak-empty"><b>${esc(t('ask.empty'))}</b><span>${esc(t('ask.emptyHint'))}</span></div></div>`
  }
  const items = asks.map((a) => askHtml(a, now, ui[a.id] ?? emptyUi())).join('')
  return `<div class="ak-wrap">
    <div class="ak-head"><h2>${esc(t('ask.title'))}</h2><span class="ak-n">${esc(t('ask.count', { n: asks.filter((a) => !a.sent).length }))}</span></div>
    <p class="ak-lead">${esc(t('ask.how'))}${demo ? ` ${esc(t('ask.demoNote'))}` : ''}</p>
    <div class="ak-list">${items}</div>
  </div>`
}

function clock(at: number): string {
  const d = new Date(at)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function askHtml(a: OwnerAsk, now: number, u: AskUi = emptyUi()): string {
  const id = esc(a.id)
  const waits = a.since ? `<span class="ak-wait" data-ak-since="${a.since}">${esc(t('ask.waits', { d: fmtDuration(Math.max(0, now - a.since)) }))}</span>` : ''
  const part = a.of > 1 ? `<span>${esc(t('ask.part', { i: a.index, of: a.of }))}</span>` : ''
  const ctx = a.context ? `<details><summary>${esc(t('ask.context'))}</summary><div class="ak-ctx">${esc(a.context)}</div></details>` : ''
  const openBtn = (cls: string) => `<button class="${cls}" data-ak-open="${id}" title="${esc(t('ask.answerTip'))}">${esc(t('ask.openOrca'))}</button>`
  let body: string
  if (a.sent) {
    const late = now - a.sent.at >= NOT_RECORDED_MS
    body = `<div class="ak-sent">${esc(t('ask.sent', { time: clock(a.sent.at), a: a.sent.answer }))}</div>${late ? `<div class="ak-late"><span>${esc(t('ask.notRecorded'))}</span>${openBtn('ak-btn')}</div>` : ''}`
  } else {
    const dis = u.sending ? ' disabled' : ''
    const opts = a.options.length
      ? `<div class="ak-opts-h">${esc(a.multi ? t('ask.pickMulti') : t('ask.options'))}</div><div class="ak-opts">${a.options
          .map(
            (o) =>
              `<button class="ak-opt${o.recommended ? ' rec' : ''}${u.picked.includes(o.label) ? ' on' : ''}" data-ak-pick="${esc(o.label)}" aria-pressed="${u.picked.includes(o.label)}"${dis}>${esc(o.label)}${o.recommended ? `<span class="ak-rec">★ ${esc(t('ask.recommended'))}</span>` : ''}${o.detail ? `<span class="ak-det">${esc(o.detail)}</span>` : ''}</button>`
          )
          .join('')}</div>`
      : ''
    const confirm =
      u.picked.length > 0 && (u.confirm || a.multi)
        ? `<div class="ak-confirm"><span>${esc(t('ask.pick', { a: u.picked.join(', ') }))}</span><button class="ak-btn" data-ak-send="pick"${dis}>${esc(u.sending ? t('ask.sending') : t('ask.send'))}</button><button class="ak-plain" data-ak-cancel="1"${dis}>${esc(t('ask.cancel'))}</button></div>`
        : ''
    const own = `<div class="ak-ownrow"><textarea class="ak-text" data-ak-draft="${id}" rows="2" placeholder="${esc(t('ask.own'))}" aria-label="${esc(t('ask.own'))}"${dis}>${esc(u.draft)}</textarea><button class="ak-btn" data-ak-send="text"${dis || (u.draft.trim() ? '' : ' disabled')}>${esc(u.sending && !u.picked.length ? t('ask.sending') : t('ask.send'))}</button></div>`
    const err = u.error ? `<div class="ak-err" role="alert">${esc(u.error)}</div>` : ''
    body = `${opts}${confirm}${own}${err}<div class="ak-foot">${openBtn('ak-plain')}</div>`
  }
  return `<article class="ak${a.sent ? ' is-sent' : ''}" data-ak="${id}">
    <div class="ak-meta"><b>${esc(a.bot)}</b><span>${esc(a.title)}</span><span>${esc(t('ask.item', { n: a.number }))}</span>${part}${waits}</div>
    <div class="ak-q">${esc(a.question)}</div>
    ${ctx}${body}
  </article>`
}

export function createAsks(ctx: AsksCtx) {
  const { root } = ctx
  let shown = false
  /** Which contexts the owner unfolded: kept across redraws. */
  const open = new Set<string>()
  const ui = new Map<string, AskUi>()
  let lastKey = ''
  const stateOf = (id: string): AskUi => ui.get(id) ?? (ui.set(id, emptyUi()), ui.get(id) as AskUi)
  const asks = (): OwnerAsk[] => ctx.snap()?.asks ?? []

  function keepOpen(): void {
    for (const d of root.querySelectorAll<HTMLDetailsElement>('.ak[data-ak] details')) {
      const id = (d.closest('.ak') as HTMLElement).dataset.ak as string
      if (d.open) open.add(id)
      else open.delete(id)
    }
  }
  function restore(scope: ParentNode, focusId: string | null): void {
    for (const d of scope.querySelectorAll<HTMLDetailsElement>('details')) {
      if (open.has((d.closest('.ak') as HTMLElement).dataset.ak as string)) d.open = true
    }
    if (focusId) {
      const ta = root.querySelector<HTMLTextAreaElement>(`textarea[data-ak-draft="${CSS.escape(focusId)}"]`)
      if (ta && !ta.disabled) {
        ta.focus()
        ta.setSelectionRange(ta.value.length, ta.value.length)
      }
    }
  }
  const focused = (): string | null => (document.activeElement as HTMLElement | null)?.dataset?.akDraft ?? null

  function render(force = false): void {
    if (!shown) return
    const s = ctx.snap()
    if (!s) {
      root.innerHTML = `<div class="ak-wrap"><div class="ak-empty"><span>${esc(t('ui.reading'))}</span></div></div>`
      lastKey = ''
      return
    }
    const list = s.asks ?? []
    for (const id of [...ui.keys()]) if (!list.some((a) => a.id === id)) ui.delete(id)
    const now = Date.now()
    // Redraw only when the list changed, so an unfolded context, a draft or a scroll position stays put.
    const key =
      JSON.stringify(list.map((a) => [a.id, a.eventId, a.question, a.context, a.options.length, a.since, a.sent?.at ?? 0, a.sent ? now - a.sent.at >= NOT_RECORDED_MS : 0])) +
      (s.options?.demo ? 'd' : '')
    if (!force && key === lastKey) return tick()
    lastKey = key
    keepOpen()
    const f = focused()
    root.innerHTML = asksHtml(list, now, Boolean(s.options?.demo), Object.fromEntries(ui))
    restore(root, f)
  }

  /** Redraw one question after the owner acted on it; the others (and their drafts) stay as they are. */
  function redraw(id: string): void {
    const el = root.querySelector<HTMLElement>(`.ak[data-ak="${CSS.escape(id)}"]`)
    const a = asks().find((x) => x.id === id)
    if (!el || !a) return render(true)
    keepOpen()
    const f = focused()
    const box = document.createElement('div')
    box.innerHTML = askHtml(a, Date.now(), stateOf(id))
    const next = box.firstElementChild as HTMLElement
    el.replaceWith(next)
    restore(next, f)
  }

  function tick(): void {
    const now = Date.now()
    for (const el of root.querySelectorAll<HTMLElement>('[data-ak-since]')) {
      el.textContent = t('ask.waits', { d: fmtDuration(Math.max(0, now - Number(el.dataset.akSince))) })
    }
  }
  // Also turns “sent” into “not recorded yet” after three minutes.
  setInterval(() => shown && render(), 15_000)

  async function send(id: string, answer: string): Promise<void> {
    const a = asks().find((x) => x.id === id)
    const u = stateOf(id)
    if (!a || !answer.trim() || u.sending) return
    u.sending = true
    u.error = null
    redraw(id)
    try {
      const r = await orca.plugin.request('swarm.answerAsk', { askId: id, eventId: a.eventId, answer })
      u.sending = false
      if (r.ok && r.sent) {
        ui.delete(id)
        a.sent = r.sent
        ctx.toast(r.message, false, 3000)
        render(true)
        return
      }
      u.error = r.message
    } catch (err) {
      u.sending = false
      u.error = t('w.answerFailed', { message: (err as Error).message })
    }
    redraw(id)
  }

  root.addEventListener('input', (e) => {
    const ta = (e.target as HTMLElement).closest<HTMLTextAreaElement>('textarea[data-ak-draft]')
    if (!ta) return
    const u = stateOf(ta.dataset.akDraft as string)
    u.draft = ta.value
    const btn = ta.parentElement?.querySelector<HTMLButtonElement>('[data-ak-send="text"]')
    if (btn) btn.disabled = !ta.value.trim() || u.sending
  })
  root.addEventListener('keydown', (e) => {
    const ta = (e.target as HTMLElement).closest<HTMLTextAreaElement>('textarea[data-ak-draft]')
    if (ta && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault()
      void send(ta.dataset.akDraft as string, ta.value)
    }
  })
  root.addEventListener('click', (e) => {
    const el = e.target as HTMLElement
    const card = el.closest<HTMLElement>('.ak[data-ak]')
    const openB = el.closest<HTMLElement>('[data-ak-open]')
    if (openB) {
      void orca.plugin
        .request('swarm.openAsk', { askId: openB.dataset.akOpen as string })
        .then((r) => ctx.toast(r.message, !r.ok, r.ok ? 5000 : 7000))
        .catch((err) => ctx.toast((err as Error).message, true))
      return
    }
    if (!card) return
    const id = card.dataset.ak as string
    const a = asks().find((x) => x.id === id)
    const u = stateOf(id)
    if (!a || u.sending) return
    const pick = el.closest<HTMLElement>('[data-ak-pick]')
    if (pick) {
      const label = pick.dataset.akPick as string
      if (a.multi) u.picked = u.picked.includes(label) ? u.picked.filter((x) => x !== label) : [...u.picked, label]
      else u.picked = [label]
      u.confirm = u.picked.length > 0
      u.error = null
      return redraw(id)
    }
    if (el.closest('[data-ak-cancel]')) {
      u.picked = []
      u.confirm = false
      u.error = null
      return redraw(id)
    }
    const sendB = el.closest<HTMLElement>('[data-ak-send]')
    if (sendB) void send(id, sendB.dataset.akSend === 'pick' ? u.picked.join(', ') : u.draft)
  })

  return {
    show(): void {
      shown = true
      root.hidden = false
      render(true)
    },
    hide(): void {
      shown = false
      root.hidden = true
    },
    /** A new snapshot arrived. */
    refresh(): void {
      render()
    },
    count(): number {
      return asks().filter((a) => !a.sent).length
    }
  }
}
