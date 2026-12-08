// Дополнение А на холсте: разметка прогноза лимита и цены результата. Чистые функции (тестируются в Node).
// Тексты — только из словаря src/limitcost-strings.ts.
import type { CostItem, CostView, NodeCost } from '../src/cost'
import type { ForecastRow, ForecastView, WindowForecast } from '../src/forecast'
import type { ShellId } from '../src/protocol'
import type { Price, Strings } from '../src/limitcost-strings'
import { esc } from './format'
import { shellIcon } from './icons'

const SHELL_NAME: Record<ShellId, string> = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' }

export function shellName(p: ShellId): string {
  return SHELL_NAME[p] ?? p
}

/** Одна фраза о самом тесном окне: «при таком темпе Claude кончится через ~2 ч, сброс через 3 ч 10 мин». */
export function forecastSentence(row: ForecastRow, w: WindowForecast, S: Strings, now: number): string {
  const name = shellName(row.provider)
  const reset = w.resetsAt !== null && w.resetsAt > now ? S.duration(w.resetsAt - now) : null
  if (w.used >= 100) return reset ? S.t('spent', { name, reset }) : S.t('spentNoReset', { name })
  if (w.ratePerHour === null) return S.t('learning', { min: w.learnMin })
  if (w.ratePerHour === 0 || w.exhaustAt === null) return reset ? S.t('idle', { name, reset }) : S.t('idleNoReset', { name })
  if (w.beforeReset) {
    const left = S.approx(Math.max(0, w.exhaustAt - now))
    return reset ? S.t('runsOut', { name, left, reset }) : S.t('runsOutNoReset', { name, left })
  }
  return reset ? S.t('enough', { name, reset }) : S.t('enoughNoReset', { name })
}

function switchLink(S: Strings): string {
  return `<button class="link lc-sw" data-lc-switch="1" title="${esc(S.t('switchTip'))}">${esc(S.t('switchLink'))}</button>`
}

/** Подсказка внизу холста — только когда при таком темпе лимит кончится раньше сброса. */
export function hintHtml(v: ForecastView | null, S: Strings, now: number): string {
  const row = v?.rows.find((r) => r.windows[r.main]?.hint)
  if (!row) return ''
  const w = row.windows[row.main]
  const sentence = forecastSentence(row, w, S, now)
  return `<span class="lc-hint"><span class="lc-ht" title="${esc(`${sentence} (${row.label} · ${S.windowLabel(w.label)} · ${S.t('used', { used: w.used })})`)}">${esc(sentence)}</span>${switchLink(S)}</span>`
}

/** Блок «Прогноз» над таблицей аккаунтов: по строке на аккаунт, который выбран или тратится. */
export function forecastHtml(v: ForecastView | null, S: Strings, now: number): string {
  if (!v || v.rows.length === 0) return ''
  const rows = v.rows.map((r) => {
    const w = r.windows[r.main]
    const name = shellName(r.provider)
    const meta = [r.label, S.windowLabel(w.label), S.t('used', { used: w.used })].map(esc).join(' · ')
    return `<div class="lc-fr${w.hint ? ' hint' : ''}">
      <div class="lc-fa"><span class="shellic" title="${esc(name)}">${shellIcon(r.provider, name, esc)}</span><span>${meta}</span></div>
      <div class="lc-ft">${esc(forecastSentence(r, w, S, now))}${w.hint ? ` · ${switchLink(S)}` : ''}</div>
    </div>`
  })
  return `<section class="lc-fc"><h3 class="sum-h">${esc(S.t('forecastTitle'))}</h3>${rows.join('')}<p class="none lc-foot">${esc(S.t('forecastNote'))}</p></section>`
}

/** Части строки «Цена» на узле без повторов: число, равное уже показанному, не дублируется. */
export function nodeCostParts(c: NodeCost, sessionTokens: number | null): { kind: 'pr' | 'workspace' | 'task'; label: string | null; tokens: number }[] {
  const out: { kind: 'pr' | 'workspace' | 'task'; label: string | null; tokens: number }[] = []
  const seen = new Set<number>(sessionTokens !== null ? [sessionTokens] : [])
  const add = (kind: 'pr' | 'workspace' | 'task', label: string | null, tokens: number | null) => {
    if (tokens === null || tokens <= 0 || seen.has(tokens)) return
    seen.add(tokens)
    out.push({ kind, label, tokens })
  }
  add('task', null, c.task)
  add('workspace', null, c.workspace)
  if (c.pr) add('pr', c.pr.label, c.pr.tokens)
  return out
}

/** Строка «Цена» в пузыре узла (в разметке пузыря — пара dt/dd). Пусто — нечего добавить к токенам сессии. */
export function bubbleRowHtml(c: NodeCost | undefined, sessionTokens: number | null, price: Price | null, S: Strings): string {
  if (!c) return ''
  const parts = nodeCostParts(c, sessionTokens)
  if (parts.length === 0) return ''
  const label = (p: (typeof parts)[number]) => (p.kind === 'pr' ? (p.label ?? '') : p.kind === 'task' ? S.t('partTask') : S.t('partWorkspace'))
  const text = parts.map((p) => `${esc(label(p))} <b>${esc(S.tokens(p.tokens))}</b>${price ? ` <span class="lc-money">${esc(S.money(p.tokens, price))}</span>` : ''}`).join(' · ')
  return `<div class="lc-row"><dt>${esc(S.t('bubbleLabel'))}</dt><dd>${text}</dd></div>`
}

export type CostTab = 'workspaces' | 'tasks'

function itemHtml(it: CostItem, max: number, price: Price | null, S: Strings): string {
  const meta: string[] = []
  if (it.kind === 'pr') meta.push(...it.workspaces)
  else if (it.kind === 'task') meta.push(...it.workspaces)
  if (it.project && it.kind !== 'task') meta.unshift(it.project)
  meta.push(it.hostLabel)
  if (it.kind === 'task') meta.push(it.workers === 1 ? S.t('worker1') : it.workers > 1 ? S.t('workers', { n: it.workers }) : '')
  else meta.push(it.sessions === 1 ? S.t('session1') : S.t('sessions', { n: it.sessions }))
  const pct = max > 0 ? Math.max(2, Math.round((it.tokens / max) * 100)) : 0
  const tag = it.pr ? `<span class="lc-pr">${esc(it.pr)}</span>` : ''
  const label = it.kind === 'pr' ? '' : esc(it.label)
  const focus = it.nodeId ? ` data-lc-focus="${esc(it.nodeId)}" title="${esc(S.t('showOnCanvas'))}"` : ''
  return `<li class="lc-it${it.nodeId ? ' go' : ''}"${focus}>
    <div class="lc-il"><span class="lc-name">${tag}${label}</span><span class="lc-tok"><b>${esc(S.tokens(it.tokens))}</b>${price ? `<span class="lc-money">${esc(S.money(it.tokens, price))}</span>` : ''}</span></div>
    <div class="lc-meta">${meta.filter(Boolean).map(esc).join(' · ')}</div>
    <div class="lc-bar"><i style="width:${pct}%"></i></div>
  </li>`
}

/** Список «Цена»: по убыванию токенов; переключатель «Пространства | Задачи». */
export function costListHtml(v: CostView | null, tab: CostTab, S: Strings): string {
  const tabs = (['workspaces', 'tasks'] as CostTab[])
    .map((t) => `<button class="sh-chip${t === tab ? ' on' : ''}" data-lc-tab="${t}" aria-pressed="${t === tab}">${esc(S.t(t === 'workspaces' ? 'byWorkspace' : 'byTask'))}<i>${(t === 'workspaces' ? v?.workspaces : v?.tasks)?.length ?? 0}</i></button>`)
    .join('')
  const items = (tab === 'workspaces' ? v?.workspaces : v?.tasks) ?? []
  const max = items[0]?.tokens ?? 0
  const list = items.length ? `<ol class="lc-list">${items.map((it) => itemHtml(it, max, v?.price ?? null, S)).join('')}</ol>` : `<p class="none">${esc(S.t('costEmpty'))}</p>`
  const foot = [S.t('costFoot'), v?.price ? S.t('costFootMoney', { price: `${v.price.perMillion} ${v.price.unit}`.trim() }) : ''].filter(Boolean).join(' ')
  return `<div class="sh-row lc-tabs">${tabs}</div>${list}<p class="none lc-foot">${esc(foot)}</p>`
}

/** Оформление дополнения: те же переменные темы, что у холста. Оранжевого нет — подсказка спокойная. */
export const LC_CSS = String.raw`
.lc-hint { position: absolute; z-index: 15; left: 50%; bottom: 16px; transform: translateX(-50%); max-width: calc(100% - 320px); display: flex; align-items: baseline; gap: 10px; padding: 8px 14px; border-radius: 10px; background: var(--sg-card); border: 1px solid var(--sg-border); font-size: 13px; white-space: nowrap; cursor: default; }
.lc-hint .lc-ht { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.lc-hint .lc-sw { flex: none; }
.lc-navs { display: flex; gap: 4px; margin-left: -28px; }
.lc-dock { display: none; }
.lc-open .lc-dock { display: flex; flex-direction: column; grid-column: 1 / -1; grid-row: 2; position: relative; z-index: 25; justify-self: start; width: 380px; min-height: 0; background: var(--orca-popover, var(--sg-card)); border-right: 1px solid var(--sg-border); box-shadow: 12px 0 32px -20px color-mix(in oklab, #000 50%, transparent); }
.lc-fc { margin: 4px 0 20px; }
.lc-fr { padding: 8px 0; border-bottom: 1px solid color-mix(in oklab, var(--sg-line) 50%, transparent); }
.lc-fa { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--sg-muted-fg); }
.lc-fa .shellic { display: inline-flex; }
.lc-fa .sicon { width: 14px; height: 14px; }
.lc-ft { font-size: 14px; margin-top: 2px; }
.lc-sw { font-size: 13px; }
.lc-foot { font-size: 11px; margin-top: 8px; }
.lc-tabs { margin: 4px 0 12px; }
.lc-list { list-style: none; margin: 0; padding: 0; }
.lc-it { padding: 8px 6px; margin: 0 -6px; border-radius: 8px; }
.lc-it.go { cursor: pointer; }
.lc-it.go:hover { background: var(--sg-accent); }
.lc-il { display: flex; align-items: baseline; gap: 12px; }
.lc-name { flex: 1; min-width: 0; font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lc-pr { font-weight: 600; margin-right: 6px; }
.lc-tok { white-space: nowrap; font-variant-numeric: tabular-nums; }
.lc-tok b { font-weight: 650; }
.lc-money { font-size: 12px; color: var(--sg-muted-fg); margin-left: 6px; font-variant-numeric: tabular-nums; }
.lc-meta { font-size: 12px; color: var(--sg-muted-fg); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-top: 1px; }
.lc-bar { height: 3px; border-radius: 3px; margin-top: 6px; background: color-mix(in oklab, var(--sg-fg) 8%, var(--sg-bg)); overflow: hidden; }
.lc-bar i { display: block; height: 100%; background: color-mix(in oklab, var(--sg-fg) 45%, var(--sg-bg)); }
.pop .lc-row dd b { font-weight: 650; }
@media (max-width: 1100px) { .lc-navs .navb span { display: none; } }
`
