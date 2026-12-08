// «Синхронизировать аккаунты»: окно — что и куда будет скопировано, выбор галочками, итог по каждому, журнал с «вернуть».
// Без нажатия «Скопировать» ничего не делается; по умолчанию ничего не отмечено.
import type { SyncItem, SyncJournalView, SyncRow } from '../src/protocol'
import { esc, fmtClock } from './format'
import { t } from '../src/i18n'
import { shellIcon } from './icons'

const NAME = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' } as const

export function createSync(d: { modalRoot: HTMLElement; toast: (t: string, bad: boolean) => void; reload: () => void }) {
  let items: SyncItem[] | null = null
  let journal: SyncJournalView[] = []
  let rows: SyncRow[] | null = null
  let busy = false
  let open = false
  const picked = new Set<string>()
  /** Выбранный здесь аккаунт ставится в список только после отдельного «разрешить». */
  const allowed = new Set<string>()

  async function load(): Promise<void> {
    try {
      const r = await orca.plugin.request('swarm.syncPlan', {})
      items = r.items
      journal = r.journal
    } catch (e) {
      d.toast(t('sw.ui.planFailed', { message: (e as Error).message }), true)
      items = []
    }
    draw()
  }

  function itemHtml(it: SyncItem): string {
    const icon = `<span class="shellic">${shellIcon(it.provider, NAME[it.provider], esc)}</span>`
    const locked = it.activeHere && !allowed.has(it.id)
    const box = it.blocked || locked ? '' : `<input type="checkbox" data-sync-pick="${esc(it.id)}" ${picked.has(it.id) ? 'checked' : ''} aria-label="${esc(t('sy.copyTo', { label: it.label, to: it.toLabel }))}">`
    return `<li class="sy-item${it.blocked ? ' off' : ''}"><label>${box}${icon}<b>${esc(it.label)}</b> → ${esc(it.toLabel)}</label>
      ${it.warn && !it.blocked ? `<div class="sw-loss">${esc(it.warn)}${locked ? ` · <button class="link" data-sync-allow="${esc(it.id)}">${esc(t('sy.allow'))}</button>` : ''}</div>` : ''}
      ${it.blocked ? `<div class="sw-why">${esc(t('s3.blocked', { why: it.blocked }))}</div>` : ''}</li>`
  }

  function draw(): void {
    if (!open) {
      d.modalRoot.className = 'modal-bg'
      d.modalRoot.innerHTML = ''
      return
    }
    let body: string
    if (!items) body = `<p class="none">${esc(t('sy.reading'))}</p>`
    else if (rows) {
      body = `<ul class="sw-list">${rows
        .map((r) => {
          const it = items!.find((x) => x.id === r.id)
          return `<li><b>${esc(it ? `${it.label} → ${it.toLabel}` : r.id)}</b><div class="${r.ok ? 'sw-why' : 'rd-err'}">${esc(r.ok ? t('sy.copied') : t('sy.notCopied'))}: ${esc(r.message)}</div></li>`
        })
        .join('')}</ul>`
    } else {
      const can = items.filter((x) => !x.blocked)
      body = `<p class="sw-lead">${esc(t('sy.lead'))}</p>
        <p class="sw-why">${esc(t('sy.warn'))}</p>
        ${can.length ? `<ul class="sw-list sy-list">${can.map(itemHtml).join('')}</ul>` : `<p class="none">${esc(items.length === 0 ? t('sy.nothing') : t('sy.nothingNow'))}</p>`}
        ${items.length > can.length ? `<details class="sy-off"><summary>${esc(t('sy.blockedN', { n: items.length - can.length }))}</summary><ul class="sw-list">${items.filter((x) => x.blocked).map(itemHtml).join('')}</ul></details>` : ''}`
    }
    const hist = journal.length
      ? `<h3>${esc(t('sy.journal'))}</h3><ul class="sw-list">${journal
          .slice(0, 8)
          .map((j) => `<li><b>${esc(NAME[j.provider])} · …${esc(j.key.slice(-4))} → ${esc(j.to)}</b> · ${fmtClock(j.at)}<div class="sw-why">${esc(j.message)}${j.undoneAt ? ` · ${esc(t('ui.rn.reverted'))}` : j.ok ? ` · <button class="link" data-sync-undo="${esc(j.id)}">${esc(t('sy.undo'))}</button>` : ''}</div></li>`)
          .join('')}</ul>`
      : ''
    const n = picked.size
    const actions = rows
      ? `<button class="btn" data-sy="close">${esc(t('close'))}</button>`
      : `<button class="btn quiet" data-sy="close">${esc(t('cancel'))}</button><button class="btn danger" data-sy="run" ${n === 0 || busy ? 'disabled' : ''}>${esc(busy ? t('sy.copying') : t('sy.copyN', { n }))}</button>`
    d.modalRoot.className = 'modal-bg show'
    d.modalRoot.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="syTitle"><h2 id="syTitle">${esc(rows ? t('sy.resultTitle') : t('sy.title'))}</h2><div class="modal-b">${body}${hist}</div><div class="modal-a">${actions}</div></div>`
  }

  d.modalRoot.addEventListener('click', async (e) => {
    if (!open) return
    const el = e.target as HTMLElement
    if (el === d.modalRoot) return close()
    const pick = el.closest<HTMLInputElement>('[data-sync-pick]')
    if (pick) {
      if (pick.checked) picked.add(pick.dataset.syncPick as string)
      else picked.delete(pick.dataset.syncPick as string)
      return draw()
    }
    const allow = el.closest<HTMLElement>('[data-sync-allow]')
    if (allow) {
      allowed.add(allow.dataset.syncAllow as string)
      return draw()
    }
    const undo = el.closest<HTMLElement>('[data-sync-undo]')
    if (undo) {
      const r = await orca.plugin.request('swarm.syncUndo', { id: undo.dataset.syncUndo as string }).catch((err: Error) => ({ ok: false, message: err.message }))
      d.toast(r.ok ? t('sy.undone', { message: r.message }) : t('err.failed', { message: r.message }), !r.ok)
      return void load()
    }
    const act = el.closest<HTMLElement>('[data-sy]')?.dataset.sy
    if (act === 'close') return close()
    if (act === 'run' && picked.size > 0 && !busy) {
      busy = true
      draw()
      try {
        rows = (await orca.plugin.request('swarm.syncRun', { ids: [...picked] })).rows
        d.reload()
      } catch (err) {
        d.toast(t('err.failed', { message: (err as Error).message }), true)
      }
      busy = false
      picked.clear()
      const r = await orca.plugin.request('swarm.syncPlan', {}).catch(() => null)
      if (r) journal = r.journal
      draw()
    }
  })

  function close(): void {
    open = false
    rows = null
    picked.clear()
    allowed.clear()
    draw()
  }

  return {
    open: () => {
      open = true
      items = null
      rows = null
      draw()
      void load()
    },
    isOpen: () => open,
    close
  }
}
