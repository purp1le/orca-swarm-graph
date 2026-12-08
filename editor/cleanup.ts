// Дополнение «Уборка»: раздел со списком завершённых рабочих пространств и окно подтверждения.
// По умолчанию ничего не отмечено; без «Убрать» в окне ничего не делается. Строки — src/cleanup-strings.ts.
import type { CleanupHost, CleanupKeep, CleanupResult, CleanupRow, CleanupView } from '../src/cleanup'
import { cleanupText, MISSING, type CleanupText } from '../src/cleanup-strings'
import { esc } from './format'
import { shellIcon } from './icons'

/** Значок раздела: метла. */
export const CLEANUP_ICON = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.5 2 7.5 7.5M5 8l5 2.5-1.5 3.5H3z M6 14l1-2.5"/></svg>`

const SHELL_NAME: Record<string, string> = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' }
// Same order as KEEP_ORDER in src/cleanup.ts; a reason missing here still shows, at the end.
const KEEP_GROUPS: CleanupKeep[] = ['live', 'terminal', 'dirty', 'unknown', 'orca', 'pinned', 'main', 'folder', 'recent']
/** Повторная проверка при открытии раздела — не чаще. */
const STALE_MS = 60_000

const CSS = String.raw`
.cl-lead { font-size: 13px; line-height: 1.5; color: var(--sg-muted-fg); margin: 0 0 12px; }
.cl-h { display: flex; gap: 8px; align-items: baseline; margin: 16px 0 6px; font-size: 13px; font-weight: 600; color: var(--sg-muted-fg); }
.cl-h:first-of-type { margin-top: 4px; }
.cl-h b { font-weight: 600; white-space: nowrap; flex: none; }
.cl-h span { font-weight: 400; }
.cl-list { list-style: none; margin: 0; padding: 0; }
.cl-it { padding: 10px 0; border-bottom: 1px solid color-mix(in oklab, var(--sg-line) 50%, transparent); }
.cl-it:first-child { border-top: 1px solid color-mix(in oklab, var(--sg-line) 50%, transparent); }
.cl-row { display: flex; align-items: center; gap: 8px; cursor: pointer; font-size: 14px; font-weight: 600; min-width: 0; }
.cl-row input { accent-color: var(--sg-fg); width: 15px; height: 15px; margin: 0; flex: none; cursor: pointer; }
.cl-row .shellic { display: inline-flex; color: var(--sg-muted-fg); flex: none; }
.cl-row .cl-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cl-meta, .cl-out { font-size: 12px; color: var(--sg-muted-fg); margin: 3px 0 0 23px; line-height: 1.45; }
.cl-out { color: var(--sg-fg); opacity: .85; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.cl-acts { display: flex; align-items: center; gap: 12px; margin: 14px 0 4px; }
.cl-keep { margin-top: 18px; }
.cl-keep summary { cursor: pointer; font-size: 13px; color: var(--sg-muted-fg); }
.cl-keep h4 { margin: 12px 0 4px; font-size: 12px; font-weight: 600; color: var(--sg-muted-fg); }
.cl-klist { list-style: none; margin: 0; padding: 0; font-size: 12px; line-height: 1.5; }
.cl-klist li { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cl-klist span { color: var(--sg-muted-fg); }
.cl-names { font-size: 12px; color: var(--sg-muted-fg); line-height: 1.5; margin: 0; }
.cl-foot { margin-top: 18px; font-size: 12px; color: var(--sg-muted-fg); }
.cl-foot .link { font-size: 12px; }
.cl-res-bad { color: var(--sg-bad); }
`

type Deps = {
  /** id тела раздела в разметке холста; элементы ищутся при первом обращении. */
  bodyId: string
  toast: (text: string, bad: boolean, ms?: number) => void
  lang?: string | null
}

export function createCleanup(d: Deps) {
  const T: CleanupText = cleanupText()
  let view: CleanupView | null = null
  let scanning = false
  let error: string | null = null
  const picked = new Set<string>()
  let modal: 'confirm' | 'result' | null = null
  let results: CleanupResult[] | null = null
  let busy = false
  let modalRoot: HTMLElement | null = null

  const style = document.createElement('style')
  style.textContent = CSS
  document.head.append(style)

  const body = () => document.getElementById(d.bodyId)
  const key = (host: string, id: string) => `${host}\n${id}`
  const candidates = (): { host: CleanupHost; row: CleanupRow }[] => (view?.hosts ?? []).flatMap((h) => h.rows.filter((r) => !r.keep).map((row) => ({ host: h, row })))
  const multiHost = () => (view?.hosts.length ?? 0) > 1

  async function scan(): Promise<void> {
    if (scanning) return
    scanning = true
    error = null
    draw()
    try {
      view = await orca.plugin.request('swarm.cleanup', {})
      const live = new Set(candidates().map((c) => key(c.host.host, c.row.id)))
      for (const k of [...picked]) if (!live.has(k)) picked.delete(k)
    } catch (e) {
      error = (e as Error).message
    }
    scanning = false
    draw()
  }

  /** Когда работал, размер, ветка — без проекта и компьютера (они показаны рядом). */
  function facts(r: CleanupRow): string[] {
    const parts = [r.lastActive ? T.ago(Date.now() - r.lastActive) : T.never]
    if (r.size !== null) parts.push(T.size(r.size, r.sizeMore))
    if (r.merge === 'merged') parts.push(T.merged)
    else if (r.merge === 'pr-merged') parts.push(T.prMerged)
    else if (r.merge === 'pr-closed') parts.push(T.prClosed)
    else if (r.merge === 'ahead' && r.ahead) parts.push(T.ahead(r.ahead))
    return parts
  }

  function icon(shell: string | null): string {
    if (!shell) return ''
    const name = SHELL_NAME[shell] ?? shell
    return `<span class="shellic" title="${esc(name)}">${shellIcon(shell, name, esc)}</span>`
  }

  function itemHtml(h: CleanupHost, r: CleanupRow): string {
    const k = key(h.host, r.id)
    const out = r.outcome ? `${r.outcomeFrom === 'commit' ? `${esc(T.fromCommit)}: ` : ''}${esc(r.outcome)}` : esc(T.noOutcome)
    return `<li class="cl-it"><label class="cl-row"><input type="checkbox" data-cl-pick="${esc(k)}" ${picked.has(k) ? 'checked' : ''} aria-label="${esc(T.pick(r.name))}">${icon(r.shell)}<span class="cl-name" title="${esc(r.branch ?? r.name)}">${esc(r.name)}</span></label>
      <div class="cl-meta">${[r.project, ...facts(r)].map(esc).join(' · ')}</div><div class="cl-out" title="${esc(r.outcome ?? '')}">${out}</div></li>`
  }

  function keepHtml(): string {
    const all = (view?.hosts ?? []).flatMap((h) => h.rows.filter((r) => r.keep).map((row) => ({ h, row })))
    if (!all.length) return ''
    const order = [...KEEP_GROUPS, ...new Set(all.map((x) => x.row.keep as CleanupKeep).filter((k) => !KEEP_GROUPS.includes(k)))]
    const groups = order.map((g) => ({ g, rows: all.filter((x) => x.row.keep === g) })).filter((x) => x.rows.length)
    const line = (x: { h: CleanupHost; row: CleanupRow }) => {
      const extra = [x.row.project, multiHost() ? x.h.hostLabel : '', x.row.keep === 'dirty' && x.row.detail ? T.dirtyFiles(Number(x.row.detail)) : x.row.keep === 'unknown' ? (x.row.detail === MISSING ? T.noFolder : (x.row.detail ?? '')) : ''].filter(Boolean)
      return `<li title="${esc(x.row.branch ?? '')}"><b>${esc(x.row.name)}</b> <span>· ${esc(extra.join(' · '))}</span></li>`
    }
    return `<details class="cl-keep"><summary>${esc(T.keepTitle(all.length))}</summary>${groups
      .map(({ g, rows }) =>
        g === 'recent' || g === 'main' || g === 'folder'
          ? `<h4>${esc(T.keep[g])} · ${rows.length}</h4><p class="cl-names">${rows.map((x) => esc(x.row.name === 'main' || x.row.name === 'master' ? `${x.row.name} · ${x.row.project}` : x.row.name)).join(', ')}</p>`
          : `<h4>${esc(T.keep[g])} · ${rows.length}</h4><ul class="cl-klist">${rows.map(line).join('')}</ul>`
      )
      .join('')}</details>`
  }

  function draw(): void {
    const el = body()
    if (el) el.innerHTML = paneHtml()
    drawModal()
  }

  function paneHtml(): string {
    if (!view) return `<p class="none">${esc(error ? T.failed(error) : T.scanning)}</p>`
    const cands = candidates()
    const hostBlocks = view.hosts
      .map((h) => {
        const rows = h.rows.filter((r) => !r.keep)
        const note = h.status === 'ok' ? '' : `<span>${esc(T.hostStatus[h.status])}${h.note ? ` (${esc(h.note)})` : ''}</span>`
        if (!multiHost()) return rows.length ? `<ul class="cl-list">${rows.map((r) => itemHtml(h, r)).join('')}</ul>` : ''
        if (!rows.length && !note) return ''
        return `<h3 class="cl-h"><b>${esc(h.hostLabel)}</b>${note}</h3>${rows.length ? `<ul class="cl-list">${rows.map((r) => itemHtml(h, r)).join('')}</ul>` : ''}`
      })
      .join('')
    const n = picked.size
    const acts = cands.length
      ? `<div class="cl-acts"><button class="btn" data-cl-act="ask" ${n === 0 ? 'disabled' : ''}>${esc(T.removeBtn(n))}</button><button class="link" data-cl-act="${n === cands.length ? 'none' : 'all'}">${esc(n === cands.length ? T.pickNone : T.pickAll)}</button></div>`
      : `<p class="none">${esc(T.empty(view.idleDays))}</p>`
    const foot = `<div class="cl-foot">${esc(T.checkedAt(new Date(view.at).toLocaleTimeString(T.locale, { hour: '2-digit', minute: '2-digit' })))} · ${scanning ? esc(T.scanning) : `<button class="link" data-cl-act="scan">${esc(T.recheck)}</button>`}</div>`
    return `<p class="cl-lead">${esc(T.lead(view.idleDays))}</p>${hostBlocks}${acts}${keepHtml()}${foot}`
  }

  function pickedRows(): { host: CleanupHost; row: CleanupRow }[] {
    return candidates().filter((c) => picked.has(key(c.host.host, c.row.id)))
  }

  function drawModal(): void {
    if (!modalRoot) {
      if (!modal) return
      modalRoot = document.createElement('div')
      document.body.append(modalRoot)
      modalRoot.addEventListener('click', onModalClick)
    }
    if (!modal) {
      modalRoot.className = 'modal-bg'
      modalRoot.innerHTML = ''
      return
    }
    let title: string
    let inner: string
    let acts: string
    if (modal === 'confirm') {
      const rows = pickedRows()
      title = T.confirmTitle(rows.length)
      inner = `<p class="sw-lead">${esc(T.confirmLead)}</p><ul class="sw-list">${rows
        .map((c) => `<li><b>${esc(c.row.name)}</b><div class="sw-why">${esc([c.row.project, c.host.hostLabel, c.row.branch ?? ''].filter(Boolean).join(' · '))}</div><div class="sw-why">${facts(c.row).map(esc).join(' · ')}</div></li>`)
        .join('')}</ul><p class="sw-why">${esc(T.confirmKeep)}</p>`
      acts = `<button class="btn quiet" data-cl-m="cancel">${esc(T.cancel)}</button><button class="btn danger" data-cl-m="run" ${busy || rows.length === 0 ? 'disabled' : ''}>${esc(busy ? T.removing : T.confirmBtn(rows.length))}</button>`
    } else {
      title = T.resultTitle
      const name = (r: CleanupResult) => {
        const c = (view?.hosts ?? []).find((h) => h.host === r.host)?.rows.find((x) => x.id === r.id)
        return c ? c.name : r.id
      }
      inner = `<ul class="sw-list">${(results ?? [])
        .map((r) => {
          const why = r.code === 'kept' && r.keep ? T.keep[r.keep] : r.detail ?? ''
          return `<li><b>${esc(name(r))}</b><div class="${r.code === 'failed' ? 'cl-res-bad' : 'sw-why'}">${esc(T.result[r.code])}${why ? `: ${esc(why)}` : ''}</div></li>`
        })
        .join('')}</ul>`
      acts = `<button class="btn" data-cl-m="cancel">${esc(T.close)}</button>`
    }
    modalRoot.className = 'modal-bg show'
    modalRoot.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="clTitle"><h2 id="clTitle">${esc(title)}</h2><div class="modal-b">${inner}</div><div class="modal-a">${acts}</div></div>`
  }

  async function onModalClick(e: MouseEvent): Promise<void> {
    const t = e.target as HTMLElement
    if (t === modalRoot && !busy) return close()
    const m = t.closest<HTMLElement>('[data-cl-m]')?.dataset.clM
    if (m === 'cancel' && !busy) return close()
    if (m !== 'run' || busy) return
    const items = pickedRows().map((c) => ({ host: c.host.host, id: c.row.id }))
    if (!items.length) return
    busy = true
    drawModal()
    try {
      results = (await orca.plugin.request('swarm.cleanupRemove', { items })).rows
      modal = 'result'
      const ok = results.filter((r) => r.code === 'removed').length
      d.toast(T.done(ok, items.length), ok < items.length)
    } catch (err) {
      d.toast(T.failed((err as Error).message), true)
    }
    busy = false
    picked.clear()
    drawModal()
    void scan()
  }

  function close(): void {
    modal = null
    results = null
    drawModal()
  }

  // Раздел сам слушает свои кнопки, кнопку раздела в полосе и Esc — холсту не нужно о нём знать.
  document.addEventListener('click', (e) => {
    const t = e.target as HTMLElement
    if (t.closest('[data-pane-btn="cleanup"]')) {
      setTimeout(() => {
        if (body()?.closest('#dockBody') && !scanning && (!view || Date.now() - view.at > STALE_MS)) void scan()
      }, 0)
      return
    }
    if (!body()?.contains(t)) return
    const pick = t.closest<HTMLInputElement>('[data-cl-pick]')
    if (pick) {
      if (pick.checked) picked.add(pick.dataset.clPick as string)
      else picked.delete(pick.dataset.clPick as string)
      return draw()
    }
    const act = t.closest<HTMLElement>('[data-cl-act]')?.dataset.clAct
    if (act === 'scan') return void scan()
    if (act === 'all') {
      for (const c of candidates()) picked.add(key(c.host.host, c.row.id))
      return draw()
    }
    if (act === 'none') {
      picked.clear()
      return draw()
    }
    if (act === 'ask' && picked.size) {
      modal = 'confirm'
      return drawModal()
    }
  })
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape' || !modal || busy) return
      e.stopImmediatePropagation()
      close()
    },
    { capture: true }
  )

  return { title: T.title, short: T.short, scan, isOpen: () => modal !== null, close }
}
