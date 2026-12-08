// Дополнение А на холсте: подсказка о лимите внизу холста, «Прогноз» в разделе «Аккаунты»,
// раздел «Цена» (своя кнопка и своя выдвижная панель) и строка «Цена» в пузыре узла.
// Всё своё: свои элементы и стиль; main.ts только вызывает установку и даёт несколько действий холста.
import type { Snapshot } from '../src/protocol'
import type { LimitCostView } from '../src/limitcost'
import { strings } from '../src/limitcost-strings'
import { esc } from './format'
import { bubbleRowHtml, costListHtml, forecastHtml, hintHtml, LC_CSS, type CostTab } from './limitcost-view'

export type LimitCostUi = {
  app: HTMLElement
  /** Пузырь узла (сжатая карточка): в него добавляется строка «Цена». */
  pop: HTMLElement
  snap: () => Snapshot | null
  /** Открыть раздел «Подписка» — там уже есть кнопка смены подписки (с подтверждением). */
  openSwitch: () => void
  /** Закрыть открытый раздел холста (у холста и «Цены» одна сторона экрана). */
  closePane: () => void
  /** Показать узел на холсте. */
  focus: (nodeId: string) => void
}

const ICON_COST =
  '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4.5c0-1.1 2.2-2 5-2s5 .9 5 2-2.2 2-5 2-5-.9-5-2zM3 4.5v7c0 1.1 2.2 2 5 2s5-.9 5-2v-7M3 8c0 1.1 2.2 2 5 2s5-.9 5-2"/></svg>'
const ICON_CLOSE =
  '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>'

export function installLimitCost(ui: LimitCostUi): { refresh: () => Promise<void> } {
  const S = strings()
  const style = document.createElement('style')
  style.textContent = LC_CSS
  document.head.append(style)

  const $ = (id: string) => document.getElementById(id)
  let view: LimitCostView | null = null
  let tab: CostTab = 'workspaces'

  // Подсказка — спокойной плашкой внизу холста; кнопка «Цена» — в полосе сверху рядом с разделами.
  const hint = document.createElement('div')
  hint.className = 'lc-hintbox'
  hint.style.display = 'contents'
  $('stage')?.append(hint)
  // Холст тащится с нажатия по любому месту: по плашке — нет, иначе ссылка не нажмётся.
  hint.addEventListener('pointerdown', (e) => e.stopPropagation())
  const nav = document.createElement('nav')
  nav.className = 'lc-navs'
  nav.innerHTML = `<button class="navb" data-lc-nav="1" title="${esc(S.t('costTip'))}" aria-pressed="false">${ICON_COST}<span>${esc(S.t('costNav'))}</span></button>`
  $('navs')?.after(nav)

  // Своя выдвижная панель «Цена».
  const dock = document.createElement('aside')
  dock.className = 'lc-dock'
  dock.setAttribute('aria-label', S.t('costTitle'))
  dock.innerHTML = `<div class="dock-h"><h2>${esc(S.t('costTitle'))}</h2><button class="ibtn" data-lc-close="1" title="${esc(S.t('close'))}" aria-label="${esc(S.t('close'))}">${ICON_CLOSE}</button></div><div class="dock-b" id="lcBody"></div>`
  ui.app.append(dock)

  // «Прогноз» — над таблицей аккаунтов (раздел «Аккаунты», куда ведёт и крупное число лимита).
  const fc = document.createElement('div')
  fc.id = 'lcForecast'
  $('usage')?.before(fc)

  const isOpen = () => ui.app.classList.contains('lc-open')
  function setOpen(on: boolean): void {
    if (on && ui.app.classList.contains('dock-open')) ui.closePane()
    ui.app.classList.toggle('lc-open', on)
    nav.querySelector('.navb')?.classList.toggle('on', on)
    nav.querySelector('.navb')?.setAttribute('aria-pressed', String(on))
    if (on) draw()
  }

  function draw(): void {
    const now = Date.now()
    hint.innerHTML = hintHtml(view?.forecast ?? null, S, now)
    fc.innerHTML = forecastHtml(view?.forecast ?? null, S, now)
    if (isOpen()) {
      const body = $('lcBody')
      if (body) body.innerHTML = costListHtml(view?.cost ?? null, tab, S)
    }
    decoratePop()
  }

  async function refresh(): Promise<void> {
    try {
      view = await orca.plugin.request('swarm.limitCost', {})
      draw()
    } catch {
      // Воркер старой версии или занят: дополнение просто молчит до следующего раза.
    }
  }

  // Пузырь узла перерисовывается целиком (наведение, сдвиг, масштаб): добавляем строку после «Токенов».
  function decoratePop(): void {
    const id = ui.pop.dataset.node
    const dl = ui.pop.querySelector('dl')
    if (!id || !dl || dl.querySelector('.lc-row')) return
    const n = ui.snap()?.nodes.find((x) => x.id === id)
    const html = bubbleRowHtml(view?.cost.byNode[id], n?.tokens ?? null, view?.cost.price ?? null, S)
    if (!html) return
    const tokRow = dl.querySelector('[data-tok^="total:"]')?.closest('dl > div') ?? null
    if (tokRow) tokRow.insertAdjacentHTML('afterend', html)
    else dl.insertAdjacentHTML('beforeend', html)
  }
  new MutationObserver(() => decoratePop()).observe(ui.pop, { childList: true })

  ui.app.addEventListener(
    'click',
    (e) => {
      const t = e.target as HTMLElement
      // Раздел холста открывается — «Цена» уступает место.
      if (isOpen() && t.closest('[data-pane-btn], [data-kpi-act="usage"]')) setOpen(false)
    },
    true
  )
  ui.app.addEventListener('click', (e) => {
    const t = e.target as HTMLElement
    if (t.closest('[data-lc-nav]')) return setOpen(!isOpen())
    if (t.closest('[data-lc-close]')) return setOpen(false)
    if (t.closest('[data-lc-switch]')) {
      setOpen(false)
      return ui.openSwitch()
    }
    const tb = t.closest<HTMLElement>('[data-lc-tab]')
    if (tb) {
      tab = tb.dataset.lcTab === 'tasks' ? 'tasks' : 'workspaces'
      return draw()
    }
    const f = t.closest<HTMLElement>('[data-lc-focus]')
    if (f?.dataset.lcFocus) ui.focus(f.dataset.lcFocus)
  })
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isOpen() && !document.querySelector('.modal-bg.show')) setOpen(false)
  })

  // Свежий снимок — свежие числа; раз в полминуты — только пересчёт «через сколько».
  let pending: ReturnType<typeof setTimeout> | null = null
  orca.plugin.on('swarm.changed', () => {
    if (pending) return
    pending = setTimeout(() => {
      pending = null
      void refresh()
    }, 1500)
  })
  setInterval(draw, 30_000)
  void refresh()
  return { refresh }
}
