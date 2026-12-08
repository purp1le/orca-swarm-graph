// Смена подписки: выбор оболочки и аккаунта по компьютерам, окно подтверждения, итог.
// Без подтверждения в окне ничего не выполняется; «Показать, что будет сделано» ничего не меняет.
import type { ShellId, SwitchHost, SwitchPlan, SwitchResult } from '../src/protocol'
import { esc } from './format'
import { t } from '../src/i18n'
import { shellIcon } from './icons'

export type SwitchDeps = { pane: HTMLElement; modalRoot: HTMLElement; toast: (t: string, bad: boolean, ms?: number) => void; reload: () => void }

export function createSwitch(d: SwitchDeps) {
  let hosts: SwitchHost[] | null = null
  let loading = false
  let plan: SwitchPlan | null = null
  let dry: SwitchResult | null = null
  let result: SwitchResult | null = null
  let busy = false

  async function loadOptions(): Promise<void> {
    if (loading) return
    loading = true
    try {
      hosts = (await orca.plugin.request('swarm.switchOptions', {})).hosts
    } catch (e) {
      d.pane.innerHTML = `<p class="rd-err">${esc(t('err.workerNoAnswer', { message: (e as Error).message }))}</p>`
      loading = false
      return
    }
    loading = false
    drawPane()
  }

  function drawPane(): void {
    if (!hosts) {
      d.pane.innerHTML = `<p class="none">${esc(t('sw.ui.reading'))}</p>`
      return
    }
    d.pane.innerHTML =
      `<p class="sw-lead">${esc(t('sw.ui.lead'))}</p>` +
      hosts
        .map(
          (h) => {
            // Одна причина на весь компьютер — одной строкой, а не у каждой оболочки.
            const whys = [...new Set(h.shells.map((s) => s.why))]
            if (h.shells.every((s) => !s.available) && whys.length === 1) {
              return `<div class="sw-host"><h3>${esc(h.hostLabel)}</h3><div class="sw-row off"><div class="sw-why">${esc(t('sw.ui.unavailable'))} ${esc(whys[0] ?? '')}</div></div></div>`
            }
            return `<div class="sw-host"><h3>${esc(h.hostLabel)}</h3>${h.shells
            .map((s) => {
              const icon = `<span class="shellic" title="${esc(s.label)}">${shellIcon(s.agent, s.label, esc)}</span>`
              if (!s.available) return `<div class="sw-row off">${icon}<div><b>${esc(s.label)}</b><div class="sw-why">${esc(s.why ?? t('sw.ui.unavailableLower'))}</div></div></div>`
              const opts = s.accounts.map((a) => `<option value="${esc(a.id)}" ${a.active ? 'disabled' : ''}>${esc(a.label)}${a.active ? ` — ${esc(t('sw.ui.current'))}` : ''}</option>`).join('')
              const first = s.accounts.find((a) => !a.active)?.id ?? ''
              return `<div class="sw-row">${icon}<div class="sw-pick"><b>${esc(s.label)}</b><select data-sw-acc="${esc(h.host)}|${s.agent}" aria-label="${esc(t('sw.ui.accountOf', { shell: s.label }))}">${opts.replace(`value="${esc(first)}"`, `value="${esc(first)}" selected`)}</select><button class="btn" data-sw-plan="${esc(h.host)}|${s.agent}">${esc(t('sw.ui.switch'))}</button></div></div>`
            })
            .join('')}</div>`
          }
        )
        .join('') +
      `<div class="sw-foot"><button class="link" data-sw-reload="1">${esc(t('sw.ui.reread'))}</button></div>`
  }

  d.pane.addEventListener('click', async (e) => {
    const el = e.target as HTMLElement
    if (el.closest('[data-sw-reload]')) {
      hosts = null
      drawPane()
      return void loadOptions()
    }
    const b = el.closest<HTMLElement>('[data-sw-plan]')
    if (!b) return
    const [host, agent] = (b.dataset.swPlan as string).split('|')
    const sel = d.pane.querySelector<HTMLSelectElement>(`select[data-sw-acc="${CSS.escape(`${host}|${agent}`)}"]`)
    try {
      plan = await orca.plugin.request('swarm.switchPlan', { host, agent: agent as ShellId, accountId: sel?.value ?? '' })
      dry = null
      result = null
      drawModal()
    } catch (err) {
      d.toast(t('sw.ui.planFailed', { message: (err as Error).message }), true)
    }
  })

  function drawModal(): void {
    if (!plan) {
      d.modalRoot.className = 'modal-bg'
      d.modalRoot.innerHTML = ''
      return
    }
    const p = plan
    const stop = p.sessions.filter((s) => s.stoppable)
    const keep = p.sessions.filter((s) => !stop.includes(s))
    const shellName = p.agent === 'claude' ? 'Claude' : p.agent === 'codex' ? 'Codex' : 'Antigravity'
    const sess = (s: SwitchPlan['sessions'][number], stopping: boolean) =>
      `<li><b>${esc(s.title)}</b>${s.working ? ` <span class="sw-tag">${esc(t('st.working'))}</span>` : ''}${s.waitingPermission ? ` <span class="sw-tag attn">${esc(t('panel.waitsAnswer'))}</span>` : ''}
        ${stopping && s.loses.length ? `<div class="sw-loss">${esc(t('sw.ui.loses', { what: s.loses.join('; ') }))}</div>` : ''}
        <div class="sw-why">${stopping ? (s.resumable ? esc(t('sw.ui.willResume')) : esc(s.why ?? '')) : esc(s.why ?? '')}</div></li>`
    let bodyHtml: string
    if (result) {
      const ok = result.rows.filter((r) => r.resumed)
      const not = result.rows.filter((r) => !r.resumed)
      bodyHtml = `<p class="${result.ok ? 'sw-lead' : 'rd-err'}">${esc(result.message)}</p>
        ${ok.length ? `<h3>${esc(t('sw.ui.resumed'))}</h3><ul class="sw-list">${ok.map((r) => `<li>${esc(r.title)}</li>`).join('')}</ul>` : ''}
        ${not.length ? `<h3>${esc(t('sw.ui.notResumed'))}</h3><ul class="sw-list">${not.map((r) => `<li><b>${esc(r.title)}</b><div class="sw-why">${esc(r.stopped ? t('sw.ui.stopped') : t('s3.notStoppedShort'))}${r.why ? ` — ${esc(r.why)}` : ''}</div></li>`).join('')}</ul>` : ''}
        ${result.redispatch.length ? `<h3>${esc(t('sw.ui.redispatch'))}</h3><ul class="sw-list">${result.redispatch.map((r) => `<li>${esc(r.task)} — ${esc(r.title)}</li>`).join('')}</ul>` : ''}`
    } else {
      const n = stop.length
      bodyHtml = `<p class="sw-lead">${n === 0 ? esc(t('sw.ui.noneStopped', { shell: shellName, host: p.hostLabel })) : esc(t('sw.ui.willStop', { n, shell: shellName, host: p.hostLabel }))} ${esc(t('sw.ui.workingNow', { n: p.working }))}</p>
        ${p.blocked ? `<p class="rd-err">${esc(t('s3.blocked', { why: p.blocked }))}</p>` : ''}
        ${stop.length ? `<h3>${esc(t('sw.ui.toStop', { host: p.hostLabel }))}</h3><ul class="sw-list">${stop.map((s) => sess(s, true)).join('')}</ul>` : ''}
        ${keep.length ? `<h3>${esc(t('sw.ui.untouched'))}</h3><ul class="sw-list">${keep.map((s) => sess(s, false)).join('')}</ul>` : ''}
        ${p.redispatch.length ? `<h3>${esc(t('sw.ui.redispatch'))}</h3><ul class="sw-list">${p.redispatch.map((r) => `<li>${esc(r.task)} — ${esc(r.title)}</li>`).join('')}</ul>` : ''}
        <h3>${esc(t('sw.ui.order'))}</h3><ol class="sw-steps">${p.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
        ${dry ? `<h3>${esc(t('sw.ui.whatDone'))}</h3><pre class="sw-dry">${esc(dry.actions.join('\n'))}</pre><p class="none">${esc(dry.message)}</p>` : ''}`
    }
    const actions = result
      ? `<button class="btn" data-m="close">${esc(t('close'))}</button>`
      : `<button class="btn quiet" data-m="close">${esc(t('cancel'))}</button><button class="btn" data-m="dry" ${p.blocked || busy ? 'disabled' : ''}>${esc(t('sw.ui.dry'))}</button><button class="btn danger" data-m="run" ${p.blocked || busy ? 'disabled' : ''}>${esc(t('sw.ui.run'))}</button>`
    d.modalRoot.className = 'modal-bg show'
    d.modalRoot.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="swTitle">
      <h2 id="swTitle">${result ? esc(t('sw.ui.resultTitle')) : esc(t('sw.ui.title', { shell: shellName, account: p.accountLabel }))}</h2>
      <div class="modal-b">${bodyHtml}</div>
      <div class="modal-a">${actions}</div></div>`
    d.modalRoot.querySelector<HTMLButtonElement>('[data-m="close"]')?.focus()
  }

  d.modalRoot.addEventListener('click', async (e) => {
    const el = e.target as HTMLElement
    if (el === d.modalRoot) return close()
    const m = el.closest<HTMLElement>('[data-m]')?.dataset.m
    if (!m || !plan) return
    if (m === 'close') return close()
    busy = true
    drawModal()
    try {
      const r = await orca.plugin.request('swarm.switchRun', { token: plan.token, dryRun: m === 'dry' })
      if (m === 'dry') dry = r
      else {
        result = r
        d.reload()
        hosts = null
        void loadOptions()
      }
    } catch (err) {
      d.toast(t('err.failed', { message: (err as Error).message }), true)
    }
    busy = false
    drawModal()
  })

  function close(): void {
    plan = null
    dry = null
    result = null
    drawModal()
  }

  return {
    /** Раздел открыт: читаем аккаунты (не чаще, чем раздел открывают). */
    show: () => {
      drawPane()
      if (!hosts) void loadOptions()
    },
    isModalOpen: () => plan !== null,
    close
  }
}
