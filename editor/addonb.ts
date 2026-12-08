// Дополнение Б на холсте: спокойная отметка «застрял» с причиной; «Задание» и «Отчёт» воркера
// в пузыре узла и в окне переписки. Подключается одним вызовом из main.ts; разметку холста не трогает —
// дописывает своё в готовые узлы, пузырь и окно переписки. Только чтение.
import type { SwarmNode } from '../src/protocol'
import type { TaskView } from '../src/taskview'
import { stuckText, tb } from '../src/addonb-strings'
import { locale } from '../src/i18n'
import { esc } from './format'
import { md } from './reader'

export const ADDON_B_CSS = `
/* ---------- Дополнение Б: застрявшие, «Задание» и «Отчёт» ---------- */
.node .nstuck { flex: none; font-size: calc(12.5px * var(--tz, 1)); line-height: 1.5; color: var(--sg-muted-fg); border: 1px dashed var(--sg-line); border-radius: 6px; padding: 0 6px; }
.node.stuck:not(.needs) .mark { animation: none; background: transparent; box-shadow: inset 0 0 0 2px var(--sg-muted-fg); }
.node.stuck:not(.needs) .state { color: var(--sg-muted-fg); }
.far .node .nstuck { font-size: calc(14px * var(--tz, 1)); }
.far2 .node .nstuck { display: none; }
.legend .m-stuck { box-shadow: inset 0 0 0 1.5px var(--sg-muted-fg); outline: 1px dashed var(--sg-line); outline-offset: 2px; }
.pop .tb-why { font-size: 13.5px; color: var(--sg-muted-fg); margin: -6px 0 12px; }
.pop .tb { margin-top: 14px; display: flex; flex-direction: column; gap: 8px; }
.tb-tabs { align-self: flex-start; }
.tb-body { font-size: 13px; line-height: 1.5; overflow-wrap: anywhere; }
.pop .tb-body { max-height: 260px; overflow-y: auto; padding-right: 4px; }
.tb-head { font-size: 13px; color: var(--sg-muted-fg); margin-bottom: 4px; }
.tb-subj { font-weight: 650; margin-bottom: 4px; }
.tb-none { font-size: 13px; color: var(--sg-muted-fg); margin: 0; }
.tb-err { font-size: 13px; color: var(--sg-bad); margin: 0; }
.tb-body .link { display: block; margin-top: 4px; }
.tb-body p { margin: 0 0 6px; }
.tb-body ul { margin: 0 0 6px; padding-left: 18px; }
.tb-body code { font-family: var(--sg-mono); font-size: 12.5px; background: var(--sg-region); padding: 0 4px; border-radius: 4px; }
.tb-body pre { margin: 4px 0 8px; padding: 8px 10px; background: var(--sg-region); border-radius: 8px; overflow-x: auto; }
.tb-body pre code { background: transparent; padding: 0; white-space: pre; }
.reader .tb-rtabs { margin: 0 20px 12px; align-self: flex-start; }
.reader .tb-rtabs[hidden] { display: none; }
.reader .tb-rbody { flex: 1; min-height: 0; overflow-y: auto; padding: 12px 20px 24px; border-top: 1px solid var(--sg-border); }
.reader .tb-rbody[hidden], .reader .rd-s[hidden], .reader .rd-b[hidden] { display: none; }
`

type Tab = 'task' | 'report'

export type AddonBEditorDeps = {
  stage: HTMLElement
  layer: HTMLElement
  pop: HTMLElement
  legend: HTMLElement | null
  readerRoot: HTMLElement
  reader: { open: (id: string) => void; close: () => void }
  node: (id: string) => SwarmNode | undefined
  request?: (nodeId: string, fresh: boolean) => Promise<TaskView>
}

/** Предел текста до «показать целиком»: в пузыре короче, в окне переписки — как у переписки. */
export const POP_LIMIT = 700
export const READER_LIMIT = 2400
const CACHE_MS = 30_000

/** Текст поручения или письма: свёрнут, если длинный; ключ помнит, что развернули. */
export function foldText(text: string, key: string, limit: number, open: Set<string>): string {
  const t = tb()
  if (text.length <= limit) return md(text)
  if (!open.has(key)) return `${md(text.slice(0, limit).trimEnd() + '…')}<button class="link" data-tb-whole="${esc(key)}">${esc(t.whole(Math.round(text.length / 1000)))}</button>`
  return `${md(text)}<button class="link" data-tb-less="${esc(key)}">${esc(t.less)}</button>`
}

function fmtWhen(at: number | null): string {
  if (!at) return ''
  return new Date(at).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

/** Содержимое вкладки «Задание» или «Отчёт». */
export function tabBody(v: TaskView | null | 'loading', tab: Tab, limit: number, open: Set<string>): string {
  const t = tb()
  if (v === 'loading' || v === null) return `<p class="tb-none">${esc(t.loading)}</p>`
  if (!v.taskId) return `<p class="tb-none">${esc(t.noTask)}</p>`
  if (v.error) return `<p class="${v.error === 'missing' ? 'tb-none' : 'tb-err'}">${esc(v.error === 'missing' ? t.taskMissing : t.readError(v.error))}</p>`
  const status = v.status ? (t.status[v.status] ?? v.status) : ''
  if (tab === 'task') {
    if (!v.spec) return `<p class="tb-none">${esc(t.taskMissing)}</p>`
    return `${status ? `<div class="tb-head">${esc(status)}</div>` : ''}${foldText(v.spec, `${v.nodeId}|task`, limit, open)}`
  }
  const r = v.report
  if (!r) return `<p class="tb-none">${esc(v.status && v.status !== 'dispatched' && v.status !== 'ready' && v.status !== 'pending' ? t.noReportStatus(status) : t.noReport)}</p>`
  const head = [r.outcome ? (t.outcome[r.outcome] ?? r.outcome) : '', fmtWhen(r.at), r.files ? t.files(r.files) : ''].filter(Boolean).join(' · ')
  return `${head ? `<div class="tb-head">${esc(head)}</div>` : ''}${r.subject ? `<div class="tb-subj">${esc(r.subject)}</div>` : ''}${r.body ? foldText(r.body, `${v.nodeId}|report`, limit, open) : ''}`
}

export function tabsHtml(active: Tab | 'chat', withChat: boolean, attr: string): string {
  const t = tb()
  const items: [Tab | 'chat', string][] = [...(withChat ? [['chat', t.tabChat] as [Tab | 'chat', string]] : []), ['task', t.tabTask], ['report', t.tabReport]]
  return items.map(([id, label]) => `<button class="vtab${active === id ? ' on' : ''}" ${attr}="${id}" aria-pressed="${active === id}">${esc(label)}</button>`).join('')
}

export function installAddonBEditor(d: AddonBEditorDeps) {
  const style = document.createElement('style')
  style.textContent = ADDON_B_CSS
  document.head.append(style)
  const request = d.request ?? ((nodeId: string, fresh: boolean) => orca.plugin.request('swarm.task', { nodeId, fresh }))
  const cache = new Map<string, { at: number; view: TaskView | 'loading' }>()
  const open = new Set<string>()
  let popTab: Tab = 'task'
  let readerNode: string | null = null
  let readerTab: Tab | 'chat' = 'chat'

  function view(id: string, redraw: () => void): TaskView | 'loading' {
    const hit = cache.get(id)
    if (hit && (hit.view === 'loading' || Date.now() - hit.at < CACHE_MS)) return hit.view
    cache.set(id, { at: Date.now(), view: hit && hit.view !== 'loading' ? hit.view : 'loading' })
    request(id, false)
      .then((v) => cache.set(id, { at: Date.now(), view: v }))
      .catch((e: Error) => cache.set(id, { at: Date.now(), view: { nodeId: id, taskId: d.node(id)?.dispatchTask ?? null, title: null, status: null, spec: null, report: null, error: e.message || '—' } }))
      .finally(redraw)
    return cache.get(id)!.view
  }

  // ---------- узлы: спокойная отметка ----------

  function markNodes(): void {
    for (const el of d.layer.querySelectorAll<HTMLElement>('[data-node]')) {
      const n = d.node(el.dataset.node ?? '')
      const why = n?.stuck && n.stuckWhy ? stuckText(n.stuckWhy) : null
      if (el.classList.contains('stuck') !== Boolean(why)) el.classList.toggle('stuck', Boolean(why))
      let chip = el.querySelector<HTMLElement>('.nstuck')
      if (!why) {
        chip?.remove()
        continue
      }
      if (!chip) {
        chip = document.createElement('span')
        chip.className = 'nstuck'
        chip.textContent = tb().stuck
        const top = el.querySelector('.ntop')
        const after = top?.querySelector('.role') ?? top?.querySelector('.state')
        if (after) after.after(chip)
        else top?.append(chip)
      }
      if (chip.title !== why) chip.title = why
    }
  }
  let markQueued = false
  const queueMark = () => {
    if (markQueued) return
    markQueued = true
    queueMicrotask(() => {
      markQueued = false
      markNodes()
      // Окно переписки могли открыть до прихода снимка: вкладки появляются, когда узел известен.
      if (readerNode && tabsBar.hidden === Boolean(d.node(readerNode)?.dispatchTask)) drawReader()
    })
  }
  new MutationObserver(queueMark).observe(d.layer, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] })
  if (d.legend && !d.legend.querySelector('.m-stuck')) {
    const s = document.createElement('span')
    s.innerHTML = `<i class="mark m-stuck"></i>${esc(tb().stuckLegend)}`
    const third = d.legend.querySelector('span:nth-child(3)')
    if (third) third.after(s)
    else d.legend.append(s)
  }

  // ---------- пузырь узла ----------

  function drawPop(): void {
    const id = d.pop.dataset.node
    const n = id ? d.node(id) : undefined
    if (!id || !n || !d.pop.classList.contains('show')) return
    if (n.stuck && n.stuckWhy && !d.pop.querySelector('.tb-why')) {
      const why = document.createElement('div')
      why.className = 'tb-why'
      why.textContent = `${tb().stuck}: ${stuckText(n.stuckWhy)}`
      const anchor = d.pop.querySelector('.reason') ?? d.pop.querySelector('h4')
      anchor?.after(why)
    }
    if (!n.dispatchTask) return
    let box = d.pop.querySelector<HTMLElement>('.tb')
    if (!box) {
      box = document.createElement('div')
      box.className = 'tb'
      box.setAttribute('aria-label', tb().tabsLabel)
      const btns = d.pop.querySelector('.pbtns')
      if (btns) btns.before(box)
      else d.pop.append(box)
    }
    const html = `<nav class="views tb-tabs">${tabsHtml(popTab, false, 'data-tb-tab')}</nav><div class="tb-body">${tabBody(view(id, drawPopAgain), popTab, POP_LIMIT, open)}</div>`
    if (box.dataset.html !== html) {
      box.innerHTML = html
      box.dataset.html = html
      fitPop()
    }
  }
  function drawPopAgain(): void {
    const box = d.pop.querySelector<HTMLElement>('.tb')
    if (box) box.dataset.html = ''
    drawPop()
    if (readerNode) drawReader()
  }
  /** Пузырь вырос после вставки: не даём ему уйти за нижний край. */
  function fitPop(): void {
    const H = d.stage.clientHeight
    const top = d.pop.offsetTop
    const h = d.pop.offsetHeight
    if (H && top + h > H - 8) d.pop.style.top = `${Math.max(8, H - h - 8)}px`
  }
  new MutationObserver(() => queueMicrotask(drawPop)).observe(d.pop, { childList: true, attributes: true, attributeFilter: ['class', 'data-node'] })
  d.pop.addEventListener('click', (e) => {
    const t = e.target as HTMLElement
    const tab = t.closest<HTMLElement>('[data-tb-tab]')
    if (tab) {
      popTab = tab.dataset.tbTab === 'report' ? 'report' : 'task'
      drawPopAgain()
      return
    }
    if (toggleWhole(t)) drawPopAgain()
  })

  function toggleWhole(t: HTMLElement): boolean {
    const whole = t.closest<HTMLElement>('[data-tb-whole]')
    if (whole) {
      open.add(whole.dataset.tbWhole ?? '')
      return true
    }
    const less = t.closest<HTMLElement>('[data-tb-less]')
    if (less) {
      open.delete(less.dataset.tbLess ?? '')
      return true
    }
    return false
  }

  // ---------- окно переписки ----------

  const head = d.readerRoot.querySelector('.rd-h')
  const tabsBar = document.createElement('nav')
  tabsBar.className = 'views tb-tabs tb-rtabs'
  tabsBar.hidden = true
  head?.after(tabsBar)
  const rbody = document.createElement('div')
  rbody.className = 'tb-rbody'
  rbody.hidden = true
  d.readerRoot.append(rbody)
  const search = d.readerRoot.querySelector<HTMLElement>('.rd-s')
  const chatBody = d.readerRoot.querySelector<HTMLElement>('.rd-b')

  function drawReader(): void {
    const n = readerNode ? d.node(readerNode) : undefined
    const hasTask = Boolean(n?.dispatchTask)
    if (!hasTask) readerTab = 'chat'
    tabsBar.hidden = !hasTask
    tabsBar.innerHTML = hasTask ? tabsHtml(readerTab, true, 'data-tb-r') : ''
    const chat = readerTab === 'chat'
    if (search) search.hidden = !chat
    if (chatBody) chatBody.hidden = !chat
    rbody.hidden = chat
    if (!chat && readerNode) rbody.innerHTML = tabBody(view(readerNode, drawPopAgain), readerTab as Tab, READER_LIMIT, open)
  }
  tabsBar.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-tb-r]')
    if (!b) return
    const v = b.dataset.tbR
    readerTab = v === 'task' || v === 'report' ? v : 'chat'
    drawReader()
  })
  rbody.addEventListener('click', (e) => {
    if (toggleWhole(e.target as HTMLElement)) drawReader()
  })
  const openReader = d.reader.open
  d.reader.open = (id: string) => {
    if (readerNode !== id) readerTab = 'chat'
    readerNode = id
    openReader(id)
    drawReader()
  }
  const closeReader = d.reader.close
  d.reader.close = () => {
    readerNode = null
    readerTab = 'chat'
    drawReader()
    closeReader()
  }

  // Свежий снимок: перерисовать отметки; задания перечитываются по истечении кеша.
  return {
    refresh(): void {
      markNodes()
      drawPop()
    },
    /** Для проверок: что сейчас выбрано. */
    state: () => ({ popTab, readerTab, readerNode })
  }
}
