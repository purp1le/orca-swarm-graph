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

/** The list as HTML. Pure: tested on demo data. */
export function asksHtml(asks: OwnerAsk[], now: number, demo = false): string {
  if (asks.length === 0) {
    return `<div class="ak-wrap"><div class="ak-empty"><b>${esc(t('ask.empty'))}</b><span>${esc(t('ask.emptyHint'))}</span></div></div>`
  }
  const items = asks.map((a) => askHtml(a, now)).join('')
  return `<div class="ak-wrap">
    <div class="ak-head"><h2>${esc(t('ask.title'))}</h2><span class="ak-n">${esc(t('ask.count', { n: asks.length }))}</span></div>
    <p class="ak-lead">${esc(t('ask.lead'))}${demo ? ` ${esc(t('ask.demoNote'))}` : ''}</p>
    <div class="ak-list">${items}</div>
    <p class="ak-why">${esc(t('ask.whyNoReply'))}</p>
  </div>`
}

function askHtml(a: OwnerAsk, now: number): string {
  const id = esc(a.id)
  const waits = a.since ? `<span class="ak-wait" data-ak-since="${a.since}">${esc(t('ask.waits', { d: fmtDuration(Math.max(0, now - a.since)) }))}</span>` : ''
  const part = a.of > 1 ? `<span>${esc(t('ask.part', { i: a.index, of: a.of }))}</span>` : ''
  const ctx = a.context ? `<details><summary>${esc(t('ask.context'))}</summary><div class="ak-ctx">${esc(a.context)}</div></details>` : ''
  const opts = a.options.length
    ? `<div class="ak-opts-h">${esc(t('ask.options'))}${a.multi ? ` · ${esc(t('ask.multi'))}` : ''}</div><div class="ak-opts">${a.options
        .map(
          (o) =>
            `<button class="ak-opt${o.recommended ? ' rec' : ''}" data-ak-open="${id}" title="${esc(t('ask.optionTip', { label: o.label }))}">${esc(o.label)}${o.recommended ? `<span class="ak-rec">★ ${esc(t('ask.recommended'))}</span>` : ''}${o.detail ? `<span class="ak-det">${esc(o.detail)}</span>` : ''}</button>`
        )
        .join('')}</div>`
    : ''
  return `<article class="ak" data-ak="${id}">
    <div class="ak-meta"><b>${esc(a.bot)}</b><span>${esc(a.title)}</span><span>${esc(t('ask.item', { n: a.number }))}</span>${part}${waits}</div>
    <div class="ak-q">${esc(a.question)}</div>
    ${ctx}${opts}
    <div class="ak-foot"><button class="ak-btn" data-ak-open="${id}" title="${esc(t('ask.answerTip'))}">${esc(t('ask.answer'))}</button><span class="ak-own">${esc(t('ask.ownWords'))}</span></div>
  </article>`
}

export function createAsks(ctx: AsksCtx) {
  const { root } = ctx
  let shown = false
  /** Which contexts the owner unfolded: kept across redraws. */
  const open = new Set<string>()
  let lastKey = ''

  function render(force = false): void {
    if (!shown) return
    const s = ctx.snap()
    if (!s) {
      root.innerHTML = `<div class="ak-wrap"><div class="ak-empty"><span>${esc(t('ui.reading'))}</span></div></div>`
      lastKey = ''
      return
    }
    const asks = s.asks ?? []
    // Redraw only when the list changed, so an unfolded context or a scroll position stays put.
    const key = JSON.stringify(asks.map((a) => [a.id, a.question, a.context, a.options.length, a.since])) + (s?.options?.demo ? 'd' : '')
    if (!force && key === lastKey) return tick()
    lastKey = key
    for (const d of root.querySelectorAll<HTMLDetailsElement>('.ak[data-ak] details')) {
      const id = (d.closest('.ak') as HTMLElement).dataset.ak as string
      if (d.open) open.add(id)
      else open.delete(id)
    }
    root.innerHTML = asksHtml(asks, Date.now(), Boolean(s?.options?.demo))
    for (const d of root.querySelectorAll<HTMLDetailsElement>('.ak[data-ak] details')) {
      if (open.has((d.closest('.ak') as HTMLElement).dataset.ak as string)) d.open = true
    }
  }

  function tick(): void {
    const now = Date.now()
    for (const el of root.querySelectorAll<HTMLElement>('[data-ak-since]')) {
      el.textContent = t('ask.waits', { d: fmtDuration(Math.max(0, now - Number(el.dataset.akSince))) })
    }
  }
  setInterval(() => shown && tick(), 30_000)

  root.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-ak-open]')
    if (!b) return
    const askId = b.dataset.akOpen as string
    void orca.plugin
      .request('swarm.openAsk', { askId })
      .then((r) => ctx.toast(r.message, !r.ok, r.ok ? 5000 : 7000))
      .catch((err) => ctx.toast((err as Error).message, true))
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
      return ctx.snap()?.asks?.length ?? 0
    }
  }
}
