// Дополнение В: карточка «сводка» в ленте. Чистая разметка из тела карточки и словаря строк; всё из данных — через esc().
// Оранжевый — только в последней сводке и только там, где владелец ещё нужен (по живым данным: карточкам и холсту).
// Клик: карточка — к ней в ленте, узел — на холст, «ждут тебя» — стол решений, токены — аккаунты, отложенные — фильтр ленты.
import type { Card, SwarmNode } from '../src/protocol'
import type { DigestBody, DigestItem, DigestLimit, DigestList } from '../src/digest'
import { digestDay, digestTokens, digestWhen, dt } from '../src/digest-i18n'
import { locale } from '../src/i18n'
import { esc } from './format'
import { shellIcon } from './icons'

/** Живые данные холста: узел по id (снимок роя). Ставит холст; без него узлы считаются как в сводке. */
export type DigestLive = { node: (id: string) => SwarmNode | undefined; ready: () => boolean }
let live: DigestLive | null = null
export function setDigestLive(l: DigestLive | null): void {
  live = l
}

const svg = (d: string) => `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`
const CIRCLE = 'M8 14.5a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13z'
const ICON = {
  workers: svg(`${CIRCLE}M5.5 8.2l1.8 1.8 3.4-3.6`),
  waiting: svg(`${CIRCLE}M8 4.8V8l2.2 1.4`),
  broken: svg('M8 2.2 14.3 13.3H1.7zM8 6.6v2.9M8 11.4h.01'),
  tokens: svg('M2.5 13.5h11M4.5 11V8M8 11V4.5M11.5 11V6.5'),
  deferred: svg('M5.5 3.5v9M10.5 3.5v9'),
  retell: svg('M3 4.5h10M3 8h10M3 11.5h6')
}
const SHELL_NAME: Record<string, string> = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity', gemini: 'Gemini', opencode: 'OpenCode' }

/**
 * Холст подключает сводку: живые узлы для «ещё ждёт» и переход к узлу по клику на его строку.
 * Один вызов из editor/main.ts.
 */
export function wireDigestCanvas(o: { app: HTMLElement; node: DigestLive['node']; ready: () => boolean; focus: (id: string) => void; toast: (text: string, bad: boolean) => void }): void {
  setDigestLive({ node: o.node, ready: o.ready })
  o.app.addEventListener('click', (e) => {
    const g = (e.target as HTMLElement).closest<HTMLElement>('[data-goto-node]')
    if (!g) return
    const id = g.dataset.gotoNode as string
    if (!o.node(id)) return o.toast(dt('nodeGone'), true)
    o.focus(id)
  })
}

/** Последняя сводка этого компьютера среди карточек: только она «живая». */
export function latestDigestId(all: Card[]): string | null {
  const mine = all.filter((c) => c.type === 'digest' && c.host === 'local').sort((a, b) => b.firstAt - a.firstAt || b.at - a.at)
  return mine[0]?.id ?? null
}

/** Ждёт ли ещё владельца строка «ждут тебя» — по живым данным. Нет данных — как было в сводке. */
export function stillWaiting(item: DigestItem, all: Card[] | undefined): boolean {
  if (!item.ref) return true
  if (item.ref.kind === 'card') {
    if (!all) return true
    return Boolean(all.find((c) => c.id === item.ref!.id)?.waiting)
  }
  if (!live || !live.ready()) return true
  return Boolean(live.node(item.ref.id)?.needsYou)
}

function itemText(i: DigestItem): string {
  switch (i.what) {
    case 'decision':
      return dt('w_decision')
    case 'eyes':
      return dt('w_eyes')
    case 'node':
      return dt('w_node')
    case 'stuck':
      return dt('w_stuck')
    case 'offline':
      return dt('w_offline')
    case 'collector':
      return dt('w_collector')
    case 'worse':
      return dt('w_worse', i.n ?? 0)
    case 'undelivered':
      return dt('w_undelivered')
    case 'deferred':
      return dt('w_deferred')
    case 'done':
      return dt('w_done')
  }
}

function chip(i: DigestItem, gone = false): string {
  const shell = i.shell ? shellIcon(i.shell, SHELL_NAME[i.shell] ?? i.shell, esc) : ''
  const kind = i.what === 'done' || i.what === 'deferred' || i.what === 'stuck' || i.what === 'node' ? '' : `<i>${esc(itemText(i))}</i>`
  const tip = [itemText(i), i.label, gone ? dt('gone') : ''].filter(Boolean).join(' · ')
  const cls = `dg-chip${gone ? ' gone' : ''}`
  const inner = `${shell}<span>${esc(i.label)}</span>${kind}`
  if (i.ref?.kind === 'card') return `<button class="${cls}" data-goto-card="${esc(i.ref.id)}" title="${esc(tip)}">${inner}</button>`
  if (i.ref?.kind === 'node') return `<button class="${cls}" data-goto-node="${esc(i.ref.id)}" title="${esc(tip)}">${inner}</button>`
  return `<span class="${cls}" title="${esc(tip)}">${inner}</span>`
}

function more(list: DigestList): string {
  const rest = list.total - list.items.length
  return rest > 0 ? `<span class="dg-more" title="${esc(dt('moreTip', rest))}">${esc(dt('more', rest))}</span>` : ''
}

function row(icon: string, key: string, head: string, chips: string, cls = ''): string {
  return `<li class="dg-row${cls ? ` ${cls}` : ''}"><span class="dg-i">${icon}</span><span class="dg-k">${esc(key)}</span><div class="dg-v">${head}${chips}</div></li>`
}

const none = () => `<span class="dg-none">${esc(dt('none'))}</span>`

function limitText(l: DigestLimit): string {
  return dt('limit', l.used, `${l.provider} · ${l.host} · ${l.window}`)
}

function tokensRow(d: DigestBody): string {
  const t = d.tokens
  const spent =
    t.spent === null
      ? `<span class="dg-none">${esc(dt('noTokens'))}</span>`
      : `<button class="dg-n" data-kpi-act="usage" title="${esc(dt('tipUsage'))}"><b>${esc(digestTokens(t.spent))}</b> ${esc(dt(t.basis === 'today' ? 'spentToday' : 'spentLedger', undefined, '').trim())}</button>`
  const partial = t.spent !== null && t.partial ? `<span class="dg-note">${esc(dt('partial'))}</span>` : ''
  const l = d.limits
  const limits = l.tight.length
    ? l.tight
        .map((x) => `<button class="dg-chip${x.used >= 90 ? ' bad' : ''}" data-kpi-act="usage" title="${esc(x.resetsAt ? dt('reset', undefined, digestWhen(x.resetsAt)) : dt('tipUsage'))}"><span>${esc(limitText(x))}</span></button>`)
        .join('')
    : `<span class="dg-note">${esc(l.worst ? `${dt('limitsOk')} · ${dt('limitsWorst', undefined, limitText(l.worst))}` : dt('noLimits'))}</span>`
  return row(ICON.tokens, dt('tokens'), spent + partial, limits)
}

/** Разметка карточки «сводка». `all` — все карточки ленты (для живого состояния и «последней»). */
export function digestHtml(c: Card, all?: Card[]): string {
  const d = c.digest
  // Сводки других компьютеров (пришли вместе с их карточками) не показываем: у этого компьютера своя.
  if (!d || c.host !== 'local') return ''
  ensureStyle()
  const latest = !all || latestDigestId(all) === c.id
  const waitingLive = latest ? d.waiting.items.filter((i) => stillWaiting(i, all)).length + (d.waiting.total - d.waiting.items.length) : 0

  const w = d.workers
  const workersHead =
    w.done || w.working
      ? `<button class="dg-n" data-view="canvas" title="${esc(dt('tipCanvas'))}">${esc(dt('done', w.done))} · ${esc(dt('working', w.working))}</button>`
      : none()
  const workers = row(ICON.workers, dt('workers'), workersHead, w.items.map((i) => chip(i)).join('') + (w.done > w.items.length ? more({ total: w.done, items: w.items }) : ''))

  // В последней сводке число — сколько ждут сейчас (отвеченные строки зачёркнуты); в прежних — как было тогда.
  const waitingN = latest ? waitingLive : d.waiting.total
  const waitingHead = d.waiting.total ? `<button class="dg-n" data-kpi-act="needs" title="${esc(dt('tipNeeds'))}"><b>${waitingN}</b></button>` : none()
  const waiting = row(ICON.waiting, dt('waiting'), waitingHead, d.waiting.items.map((i) => chip(i, latest && !stillWaiting(i, all))).join('') + more(d.waiting), waitingLive > 0 ? 'attn' : '')

  const broken = row(ICON.broken, dt('broken'), d.broken.total ? `<b class="dg-c">${d.broken.total}</b>` : none(), d.broken.items.map((i) => chip(i)).join('') + more(d.broken))

  const deferredHead = d.deferred.total ? `<button class="dg-n" data-f-type="deferred" title="${esc(dt('tipDeferred'))}"><b>${d.deferred.total}</b></button>` : none()
  const deferred = row(ICON.deferred, dt('deferred'), deferredHead, d.deferred.items.map((i) => chip(i)).join('') + more(d.deferred))

  const r = d.retell
  const retell = r
    ? `<div class="dg-retell"><span class="dg-i">${ICON.retell}</span><div><span class="c-k">${esc(dt('retell'))}</span>${
        r.lines.length ? r.lines.map((x) => `<p>${esc(x)}</p>`).join('') : ''
      }${r.error ? `<p class="dg-note">${esc(dt('retellFail', undefined, r.error))}</p>` : !r.lines.length ? `<p class="dg-note">${esc(dt('retellEmpty'))}</p>` : ''}</div></div>`
    : ''

  const since = d.first ? dt('first') : dt('since', undefined, digestWhen(d.since))
  return `<article class="card t-digest${latest ? '' : ' old'}" data-card="${esc(c.id)}">
    <header class="c-top"><span class="c-type">${esc(dt('type'))}</span><span class="c-proj">${esc(since)}</span><time class="c-at" title="${esc(new Date(c.firstAt || c.at).toLocaleString(locale()))}">${esc(digestWhen(c.firstAt || c.at).split(' ')[1])}</time></header>
    <h3 class="c-title">${esc(dt('title', undefined, digestDay(c.firstAt || c.at)))}</h3>
    <ul class="dg">${workers}${waiting}${broken}${tokensRow(d)}${deferred}</ul>
    ${retell}
  </article>`
}

/** Свои стили — своим элементом, общий styles.ts не трогаем. Переменные темы — те же, что у остальных карточек. */
export const DIGEST_CSS = String.raw`
.card.t-digest { gap: 10px; }
.t-digest .c-at { margin-left: auto; }
.dg { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
.dg-row { display: grid; grid-template-columns: 16px 168px minmax(0, 1fr); column-gap: 10px; align-items: baseline; padding: 7px 0; border-top: 1px solid var(--sg-border); font-size: 14px; }
.dg-row:first-child { border-top: 0; padding-top: 2px; }
.dg-i { display: grid; color: var(--sg-muted-fg); align-self: start; padding-top: 2px; }
.dg-i svg { width: 16px; height: 16px; }
.dg-k { color: var(--sg-muted-fg); font-size: 13px; }
.dg-v { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; min-width: 0; }
.dg-n { border: 0; background: transparent; padding: 0; margin-right: 4px; font: inherit; color: var(--sg-fg); cursor: pointer; font-variant-numeric: tabular-nums; }
.dg-n:hover { text-decoration: underline; text-underline-offset: 3px; }
.dg-n b, .dg-c { font-weight: 650; font-variant-numeric: tabular-nums; margin-right: 4px; }
.dg-none, .dg-note { color: var(--sg-muted-fg); font-size: 13px; }
.dg-note { margin: 0; }
.dg-row.attn .dg-i, .dg-row.attn .dg-k, .dg-row.attn .dg-n { color: var(--sg-attn); }
.dg-chip { display: inline-flex; align-items: center; gap: 5px; min-width: 0; max-width: 100%; border: 1px solid var(--sg-border); background: transparent; color: var(--sg-fg); font: inherit; font-size: 12.5px; line-height: 1.5; padding: 0 8px; border-radius: 999px; cursor: pointer; }
button.dg-chip:hover { border-color: var(--sg-muted-fg); }
span.dg-chip { cursor: default; }
.dg-chip span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dg-chip i { font-style: normal; color: var(--sg-muted-fg); white-space: nowrap; }
.dg-chip .sicon { width: 12px; height: 12px; flex: none; color: var(--sg-muted-fg); }
.dg-chip.gone { color: var(--sg-muted-fg); }
.dg-chip.gone span { text-decoration: line-through; }
.dg-chip.bad { border-color: color-mix(in oklab, var(--sg-bad) 60%, transparent); color: var(--sg-bad); }
.dg-more { font-size: 12.5px; color: var(--sg-muted-fg); }
.dg-retell { display: grid; grid-template-columns: 16px minmax(0, 1fr); column-gap: 10px; padding: 8px 10px; border-radius: 8px; background: var(--sg-region); font-size: 14px; line-height: 1.45; }
.dg-retell p { margin: 2px 0 0; overflow-wrap: anywhere; }
@container (max-width: 520px) { .dg-row { grid-template-columns: 16px minmax(0, 1fr); row-gap: 4px; } .dg-v { grid-column: 2; } }
`

let styled = false
function ensureStyle(): void {
  if (styled || typeof document === 'undefined') return
  styled = true
  const s = document.createElement('style')
  s.dataset.sgDigest = '1'
  s.textContent = DIGEST_CSS
  document.head.append(s)
}
