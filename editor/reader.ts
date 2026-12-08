// Переписка сессии на холсте: только чтение через `orca agent read`. Агенту ничего не отправляется.
import type { SessionEntry, SessionHit, SessionView, SwarmNode } from '../src/protocol'
import { esc, fmtClock } from './format'
import { locale, t } from '../src/i18n'
import { shellIcon } from './icons'

const LONG = 2400

/** Немного разметки агента: блоки кода, `код`, **жирное**, списки, заголовки. Сначала экранируем. */
export function md(text: string): string {
  const parts = text.split(/```[^\n]*\n?/)
  return parts
    .map((part, i) => {
      if (i % 2 === 1) return `<pre><code>${esc(part.replace(/\n$/, ''))}</code></pre>`
      return part
        .split(/\n{2,}/)
        .map((block) => {
          const lines = block.split('\n')
          const inline = (s: string) =>
            esc(s)
              .replace(/`([^`\n]+)`/g, '<code>$1</code>')
              .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
          if (lines.every((l) => /^\s*([-*]|\d+[.)])\s+/.test(l) || !l.trim())) {
            const items = lines.filter((l) => l.trim()).map((l) => `<li>${inline(l.replace(/^\s*([-*]|\d+[.)])\s+/, ''))}</li>`)
            return items.length ? `<ul>${items.join('')}</ul>` : ''
          }
          return `<p>${lines.map((l) => (/^#{1,6}\s/.test(l) ? `<b>${inline(l.replace(/^#+\s*/, ''))}</b>` : inline(l))).join('<br>')}</p>`
        })
        .join('')
    })
    .join('')
}

function toolsLine(e: Extract<SessionEntry, { kind: 'tools' }>): string {
  const names = Object.entries(e.names)
    .map(([n, c]) => (c > 1 ? `${n} ×${c}` : n))
    .join(', ')
  return `<div class="rd-tools${e.running ? ' run' : ''}">${esc(e.running ? t('rd.running') : t('rd.tools'))}: ${esc(names)}</div>`
}

function entryHtml(e: SessionEntry, i: number, open: Set<number>): string {
  if (e.kind === 'tools') return toolsLine(e)
  const long = e.text.length > LONG && !open.has(i)
  const text = long ? e.text.slice(0, LONG) : e.text
  return `<div class="rd-msg ${e.role}"><div class="rd-who">${esc(e.role === 'user' ? t('sum.user') : t('sum.agent'))}</div><div class="rd-text">${md(text)}${long ? `<button class="link" data-whole="${i}">${esc(t('rd.whole', { k: Math.round(e.text.length / 1000) }))}</button>` : ''}</div></div>`
}

export type ReaderDeps = {
  root: HTMLElement
  node: (id: string) => SwarmNode | undefined
  openInOrca: (id: string) => void
  onClose: () => void
}

const ICON = {
  close: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
  open: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h7v7M13 3 4 12"/></svg>'
}

export function createReader(d: ReaderDeps) {
  d.root.innerHTML = `
    <div class="rd-h">
      <div class="rd-t"><b id="rdTitle"></b><span id="rdMeta"></span></div>
      <button class="ibtn" id="rdOpen" title="${esc(t('panel.openTip'))}" aria-label="${esc(t('ui.pop.open'))}">${ICON.open}</button>
      <button class="ibtn" id="rdClose" title="${esc(t('closeEsc'))}" aria-label="${esc(t('close'))}">${ICON.close}</button>
    </div>
    <div class="rd-s"><input id="rdQ" type="search" placeholder="${esc(t('rd.find'))}" aria-label="${esc(t('rd.find'))}" autocomplete="off"><span id="rdCount"></span></div>
    <div class="rd-b" id="rdBody" tabindex="0"></div>`
  const q = (id: string) => d.root.querySelector<HTMLElement>(`#${id}`) as HTMLElement
  const body = q('rdBody')
  const input = q('rdQ') as HTMLInputElement
  let nodeId: string | null = null
  let view: SessionView | null = null
  let limit = 30
  let hit: { query: string; hit: SessionHit | null; message: string } | null = null
  let searching = false
  const whole = new Set<number>()
  let current = -1

  function header(): void {
    const n = nodeId ? d.node(nodeId) : undefined
    const title = view?.title ?? n?.title ?? t('session')
    q('rdTitle').textContent = title
    const shell = view?.shell ?? n?.shell ?? ''
    const shellLabel = view?.shellLabel ?? n?.shellLabel ?? ''
    const state = view?.state === 'working' ? t('st.working') : view?.state === 'blocked' || view?.state === 'waiting' ? t('s3.waiting') : ''
    q('rdMeta').innerHTML = `${shell && shell !== 'unknown' ? `<span class="shellic" title="${esc(shellLabel)}">${shellIcon(shell, shellLabel, esc)}</span>` : ''}${esc(view?.hostLabel ?? n?.hostLabel ?? '')}${state ? ` · ${esc(state)}` : ''} · ${esc(t('rd.readOnly'))}`
    ;(q('rdOpen') as HTMLButtonElement).hidden = !(view?.local ?? n?.host === 'local')
  }

  function draw(keepBottom: boolean): void {
    header()
    const atBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 40
    const prevH = body.scrollHeight
    const prevTop = body.scrollTop
    if (!view) {
      body.innerHTML = `<p class="none">${esc(t('rd.reading'))}</p>`
      return
    }
    if (view.error) {
      body.innerHTML = `<p class="rd-err">${esc(view.error)}</p>`
      return
    }
    const top = view.more
      ? `<button class="btn quiet rd-more" data-more="1">${esc(t('rd.earlier'))}</button>`
      : view.limit >= 100
        ? `<p class="none rd-note">${esc(t('rd.limit'))}</p>`
        : ''
    const found = hit?.hit
      ? `<div class="rd-hit"><div class="rd-who">${esc(t('rd.foundEarlier'))}${hit.hit.at ? ` · ${esc(fmtDate(hit.hit.at))}` : ''} · ${esc(hit.hit.role === 'user' ? t('rd.request') : t('agent'))}</div><div class="rd-text">${esc(hit.hit.snippet).replace(/\[\[(.+?)\]\]/g, '<mark>$1</mark>')}</div></div>`
      : ''
    const list = view.entries.length ? view.entries.map((e, i) => entryHtml(e, i, whole)).join('') : `<p class="none">${esc(t('rd.empty'))}</p>`
    body.innerHTML = top + found + list
    highlight()
    if (keepBottom || atBottom) body.scrollTop = body.scrollHeight
    else body.scrollTop = prevTop + (body.scrollHeight - prevH)
  }

  function highlight(): void {
    const needle = input.value.trim().toLowerCase()
    const count = q('rdCount')
    current = -1
    if (!needle) {
      count.innerHTML = ''
      return
    }
    let n = 0
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT)
    const texts: Text[] = []
    while (walker.nextNode()) {
      const t = walker.currentNode as Text
      if (!t.parentElement?.closest('.rd-hit, button') && t.data.toLowerCase().includes(needle)) texts.push(t)
    }
    for (const t of texts) {
      const frag = document.createDocumentFragment()
      const s = t.data
      const low = s.toLowerCase()
      let i = 0
      for (let j = low.indexOf(needle); j >= 0; j = low.indexOf(needle, i)) {
        frag.append(s.slice(i, j))
        const m = document.createElement('mark')
        m.textContent = s.slice(j, j + needle.length)
        frag.append(m)
        n += 1
        i = j + needle.length
      }
      frag.append(s.slice(i))
      t.replaceWith(frag)
    }
    if (n > 0) count.textContent = t('rd.matches', { n })
    else if (searching) count.textContent = t('rd.searching')
    else if (hit && hit.query === needle) count.textContent = hit.message
    else count.innerHTML = `${esc(t('rd.notLoaded'))} · <button class="link" data-deep="1">${esc(t('rd.searchAll'))}</button>`
  }

  async function load(keepBottom = false): Promise<void> {
    if (!nodeId) return
    const id = nodeId
    try {
      const v = await orca.plugin.request('swarm.read', { nodeId: id, limit })
      if (nodeId !== id) return
      view = v
    } catch (e) {
      if (nodeId !== id) return
      view = { nodeId: id, title: d.node(id)?.title ?? t('session'), hostLabel: '', shell: '', shellLabel: '', local: false, state: null, entries: [], limit, more: false, error: t('err.workerNoAnswer', { message: (e as Error).message }) }
    }
    draw(keepBottom)
  }

  async function deep(): Promise<void> {
    if (!nodeId) return
    const query = input.value.trim()
    searching = true
    highlight()
    try {
      const r = await orca.plugin.request('swarm.readSearch', { nodeId, query })
      hit = { query: query.toLowerCase(), ...r }
    } catch (e) {
      hit = { query: query.toLowerCase(), hit: null, message: t('rd.searchFailed', { message: (e as Error).message }) }
    }
    searching = false
    draw(false)
    if (hit?.hit) body.scrollTop = 0
  }

  body.addEventListener('click', (e) => {
    const t = e.target as HTMLElement
    if (t.closest('[data-more]')) {
      limit = Math.min(100, limit + 30)
      void load(false)
    } else if (t.closest('[data-whole]')) {
      whole.add(Number(t.closest<HTMLElement>('[data-whole]')!.dataset.whole))
      draw(false)
    }
  })
  d.root.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('[data-deep]')) void deep()
  })
  input.addEventListener('input', () => {
    hit = null
    draw(false)
    highlightJump()
  })
  /** Ищут обычно недавнее: сразу к последнему совпадению. */
  function highlightJump(): void {
    const marks = body.querySelectorAll('mark')
    if (marks.length) {
      current = marks.length - 1
      marks[current].classList.add('cur')
      marks[current].scrollIntoView({ block: 'center' })
    }
  }
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      if (input.value) {
        input.value = ''
        draw(false)
      } else close()
      return
    }
    if (e.key !== 'Enter') return
    const marks = [...body.querySelectorAll<HTMLElement>('mark')]
    if (marks.length === 0) {
      if (input.value.trim()) void deep()
      return
    }
    marks[current]?.classList.remove('cur')
    // Enter — к более раннему совпадению (снизу вверх), Shift+Enter — обратно.
    current = (current + (e.shiftKey ? 1 : marks.length - 1)) % marks.length
    marks[current].classList.add('cur')
    marks[current].scrollIntoView({ block: 'center' })
  })
  q('rdClose').addEventListener('click', () => close())
  q('rdOpen').addEventListener('click', () => nodeId && d.openInOrca(nodeId))

  function open(id: string): void {
    if (nodeId !== id) {
      view = null
      limit = 30
      hit = null
      whole.clear()
      input.value = ''
    }
    nodeId = id
    d.root.classList.add('show')
    draw(true)
    void load(true)
    setTimeout(() => body.focus(), 0)
  }

  function close(): void {
    nodeId = null
    d.root.classList.remove('show')
    d.onClose()
  }

  return {
    open,
    close,
    isOpen: () => nodeId !== null,
    /** Свежий снимок: работающую сессию перечитываем. */
    refresh: () => {
      if (nodeId && d.node(nodeId)?.state === 'working') void load(false)
    }
  }
}

function fmtDate(at: number): string {
  const d = new Date(at)
  const today = new Date()
  return d.toDateString() === today.toDateString() ? fmtClock(at) : d.toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}
