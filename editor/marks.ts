// Дополнение «Пометки на картинке» на холсте. Картинка карточки «до и после» открывается крупно:
// шторка «до | после» (тянуть или Пробел), колесо — масштаб, перетаскивание — сдвиг; прямоугольник или обводка
// плюс короткий текст. Пометки хранит воркер; «Отправить агенту» — письмом по адресу ответа карточки.
// Подключение — одна строка в main.ts: installMarks({ root, toast }). Вид ленты не меняется: число пометок
// дописывается в шапку карточки после каждой её отрисовки.
import { stageWheel, zoomView } from './wheel'
import { bbox, mailFor, type Mark, type MarkCard, type MarkShape, type MarkSide, type MarksView } from '../src/marks'
import { defaultLang, mt, type Lang, type MarksKey } from '../src/marksdict'
import { fmtWhen } from './cardview'
import { esc } from './format'
import { MARKS_CSS } from './markscss'

export type MarksCtx = {
  /** Корень среды показов (лента, стол, паспорт). */
  root: HTMLElement
  toast: (text: string, bad: boolean, ms?: number) => void
  lang?: Lang
}

type Tool = 'hand' | 'rect' | 'path'
type Rect = { x: number; y: number; w: number; h: number }

const svg = (d: string) =>
  `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`
const ICON = {
  pen: svg('M10.5 2.5l3 3L6 13H3v-3zM9 4l3 3'),
  hand: svg('M5.5 8V3.5a1 1 0 0 1 2 0V7M7.5 7V2.5a1 1 0 0 1 2 0V7M9.5 7V3.5a1 1 0 0 1 2 0V9c0 3-1.5 5-4 5-2 0-3-1-4.5-3.5L2 8.5a1 1 0 0 1 1.6-1.2L5.5 9.5'),
  rect: svg('M2.5 3.5h11v9h-11z'),
  path: svg('M2.5 11c1.5-4 3-6 5-6s1 4 3 4 2-3 3-5'),
  plus: svg('M3 8h10M8 3v10'),
  minus: svg('M3 8h10'),
  fit: svg('M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10'),
  close: svg('M4 4l8 8M12 4l-8 8')
}

export function installMarks(ctx: MarksCtx) {
  const { root } = ctx
  const lang = ctx.lang ?? defaultLang()
  const t = (key: MarksKey, vars?: Record<string, string | number>) => mt(lang, key, vars)
  const style = document.createElement('style')
  style.textContent = MARKS_CSS
  document.head.append(style)

  let counts: MarksView['counts'] = {}
  let replyable = new Set<string>()
  const images = new Map<string, Promise<HTMLImageElement>>()

  async function loadCounts(): Promise<void> {
    try {
      const v = await orca.plugin.request('swarm.marks', {})
      counts = v.counts
      replyable = new Set(v.replyable)
      decorate()
    } catch {
      // Воркер старой версии без пометок — лента как была.
    }
  }

  // ---------- число пометок в ленте ----------

  const observer = new MutationObserver(() => decorate())
  function decorate(): void {
    observer.disconnect()
    for (const el of root.querySelectorAll<HTMLElement>('.card.t-compare[data-card]')) {
      el.querySelector('.mk-count')?.remove()
      const id = el.dataset.card as string
      const n = counts[id]
      if (!n) continue
      const attn = n.unsent > 0 && replyable.has(id)
      const tip = [t('feedCount', { n: n.total }), n.unsent ? t('feedUnsent', { n: n.unsent }) : ''].filter(Boolean).join(' · ')
      const html = `<button class="mk-count${attn ? ' attn' : ''}" data-mk-open="1" title="${esc(tip)}" aria-label="${esc(tip)}">${ICON.pen}<span>${n.total}</span></button>`
      const at = el.querySelector('.c-top .c-at')
      if (at) at.insertAdjacentHTML('beforebegin', html)
      else el.querySelector('.c-top')?.insertAdjacentHTML('beforeend', html)
    }
    observer.observe(root, { childList: true })
  }
  observer.observe(root, { childList: true })

  // Клик по картинке карточки «до и после» (уже загруженной) — крупный просмотр с пометками, а не простой.
  root.addEventListener(
    'click',
    (e) => {
      const el = e.target as HTMLElement
      const cardEl = el.closest<HTMLElement>('.card.t-compare[data-card]')
      if (!cardEl) return
      const count = el.closest('[data-mk-open]')
      const ph = el.closest<HTMLElement>('.c-ph[data-img]')
      if (!count && !(ph && ph.querySelector('img'))) return
      const pairEl = ph?.closest('.c-pair')
      const pair = pairEl ? [...cardEl.querySelectorAll('.c-pair')].indexOf(pairEl) : 0
      const side: MarkSide = ph && ph.closest('.c-img') !== pairEl?.querySelector('.c-img') ? 'after' : 'before'
      e.stopPropagation()
      e.preventDefault()
      void openViewer(cardEl.dataset.card as string, Math.max(0, pair), count ? null : side)
    },
    true
  )

  orca.plugin.on('swarm.marksChanged', () => void loadCounts())
  orca.plugin.on('swarm.cardsChanged', () => void loadCounts())
  void loadCounts()

  function image(hash: string, host: string): Promise<HTMLImageElement> {
    const have = images.get(hash)
    if (have) return have
    const p = orca.plugin.request('swarm.image', { hash, host }).then(
      (r) =>
        new Promise<HTMLImageElement>((resolve, reject) => {
          const img = new Image()
          img.onload = () => resolve(img)
          img.onerror = () => reject(new Error('decode'))
          img.src = `data:${r.mime};base64,${r.data}`
        })
    )
    p.catch(() => images.delete(hash))
    images.set(hash, p)
    return p
  }

  // ---------- крупный просмотр ----------

  let close: (() => void) | null = null

  async function openViewer(cardId: string, startPair: number, side: MarkSide | null): Promise<void> {
    close?.()
    let view: MarksView
    try {
      view = await orca.plugin.request('swarm.marks', { card: cardId })
    } catch (e) {
      ctx.toast((e as Error).message, true)
      return
    }
    if (!view.card) return
    const card: MarkCard = view.card
    let marks: Mark[] = view.marks
    let stale = view.stale
    let pair = Math.min(startPair, card.pairs.length - 1)
    // Шторка: доля рамки слева, где видно «до». Клик по «после» — начать с «после», по «до» — с «до».
    let cur = side === 'after' ? 0 : side === 'before' ? 1 : 0.5
    let tool: Tool = 'rect'
    let k = 1
    let tx = 0
    let ty = 0
    let imgs: { before: HTMLImageElement | null; after: HTMLImageElement | null } = { before: null, after: null }
    let loadErr: string | null = null
    let draft: { side: MarkSide; shape: MarkShape } | null = null
    let drawing: { side: MarkSide; start: [number, number]; points: [number, number][]; sx: number; sy: number } | null = null
    let drag: { kind: 'pan' | 'curtain'; x: number; y: number; tx: number; ty: number } | null = null
    let confirm = false
    let busy = false
    let selected: string | null = null

    const box = document.createElement('div')
    box.className = 'mk'
    box.setAttribute('role', 'dialog')
    box.setAttribute('aria-label', `${t('title')}: ${card.title}`)
    box.innerHTML = `<div class="mk-main">
      <header class="mk-bar">
        <div class="mk-h"><b>${esc(card.title)}</b><span>${esc(card.project)}</span></div>
        <div class="mk-pairs"></div>
        <div class="mk-tools">
          <button class="ibtn" data-tool="hand" title="${esc(t('toolHand'))}" aria-label="${esc(t('toolHand'))}">${ICON.hand}</button>
          <button class="ibtn" data-tool="rect" title="${esc(t('toolRect'))}" aria-label="${esc(t('toolRect'))}">${ICON.rect}</button>
          <button class="ibtn" data-tool="path" title="${esc(t('toolPath'))}" aria-label="${esc(t('toolPath'))}">${ICON.path}</button>
          <span class="mk-sep"></span>
          <button class="ibtn" data-zoom="-1" title="${esc(t('zoomOut'))}" aria-label="${esc(t('zoomOut'))}">${ICON.minus}</button>
          <span class="mk-pct"></span>
          <button class="ibtn" data-zoom="1" title="${esc(t('zoomIn'))}" aria-label="${esc(t('zoomIn'))}">${ICON.plus}</button>
          <button class="ibtn" data-fit="1" title="${esc(t('fit'))}" aria-label="${esc(t('fit'))}">${ICON.fit}</button>
        </div>
        <button class="ibtn mk-x" data-close="1" title="${esc(t('close'))}" aria-label="${esc(t('close'))}">${ICON.close}</button>
      </header>
      <div class="mk-stage">
        <div class="mk-world"><img class="mk-ib" alt=""><img class="mk-ia" alt=""></div>
        <svg class="mk-svg" aria-hidden="true"></svg>
        <div class="mk-cur" title="${esc(t('curtain'))}"><i></i><b></b><span class="mk-lb">${esc(t('before'))}</span><span class="mk-la">${esc(t('after'))}</span></div>
        <form class="mk-input" hidden><input maxlength="200" placeholder="${esc(t('inputPh'))}"><button class="btn primary" type="submit">${esc(t('save'))}</button></form>
        <p class="mk-msg" hidden></p>
        <p class="mk-toast" role="status" hidden></p>
      </div>
      <p class="mk-keys">${esc(t('keys'))}</p>
    </div>
    <aside class="mk-side"></aside>`
    document.body.append(box)
    const $ = <T extends Element>(sel: string) => box.querySelector(sel) as T
    const stage = $<HTMLElement>('.mk-stage')
    const world = $<HTMLElement>('.mk-world')
    const ib = $<HTMLImageElement>('.mk-ib')
    const ia = $<HTMLImageElement>('.mk-ia')
    const over = $<SVGSVGElement>('.mk-svg')
    const curEl = $<HTMLElement>('.mk-cur')
    const form = $<HTMLFormElement>('.mk-input')
    const input = $<HTMLInputElement>('.mk-input input')
    const msg = $<HTMLElement>('.mk-msg')
    const toastEl = $<HTMLElement>('.mk-toast')
    let toastTimer: ReturnType<typeof setTimeout> | null = null
    /** Сообщение поверх просмотра (общее сообщение холста было бы под ним). */
    function say(text: string, bad: boolean, ms = bad ? 8000 : 2500): void {
      toastEl.textContent = text
      toastEl.hidden = false
      toastEl.classList.toggle('bad', bad)
      if (toastTimer) clearTimeout(toastTimer)
      toastTimer = setTimeout(() => (toastEl.hidden = true), ms)
    }
    const side_ = $<HTMLElement>('.mk-side')

    // ---------- геометрия: рамка — размер «после», каждая картинка вписана в неё ----------

    function frame(): { w: number; h: number } {
      const a = imgs.after ?? imgs.before
      return a ? { w: a.naturalWidth, h: a.naturalHeight } : { w: 4, h: 3 }
    }
    function rectOf(s: MarkSide): Rect {
      const f = frame()
      const img = imgs[s]
      if (!img) return { x: 0, y: 0, w: f.w, h: f.h }
      const sc = Math.min(f.w / img.naturalWidth, f.h / img.naturalHeight)
      const w = img.naturalWidth * sc
      const h = img.naturalHeight * sc
      return { x: (f.w - w) / 2, y: (f.h - h) / 2, w, h }
    }
    /** Доли картинки → точка экрана (внутри сцены). */
    function toScreen(s: MarkSide, fx: number, fy: number): [number, number] {
      const r = rectOf(s)
      return [tx + (r.x + fx * r.w) * k, ty + (r.y + fy * r.h) * k]
    }
    /** Точка сцены → доли картинки стороны. */
    function toFrac(s: MarkSide, sx: number, sy: number): [number, number] {
      const r = rectOf(s)
      const clamp = (n: number) => Math.min(1, Math.max(0, n))
      return [clamp(((sx - tx) / k - r.x) / r.w), clamp(((sy - ty) / k - r.y) / r.h)]
    }
    function sideAt(sx: number): MarkSide {
      return (sx - tx) / k < cur * frame().w ? 'before' : 'after'
    }
    function fit(): void {
      const f = frame()
      const W = stage.clientWidth
      const H = stage.clientHeight
      k = Math.max(0.02, Math.min((W - 48) / f.w, (H - 48) / f.h, 8))
      tx = (W - f.w * k) / 2
      ty = (H - f.h * k) / 2
      layout()
    }
    function zoomAt(factor: number, cx: number, cy: number): void {
      const v = zoomView({ x: tx, y: ty, k }, factor, cx, cy, 0.02, 32)
      tx = v.x
      ty = v.y
      k = v.k
      layout()
    }

    // ---------- отрисовка ----------

    function layout(): void {
      const f = frame()
      world.style.width = `${f.w}px`
      world.style.height = `${f.h}px`
      world.style.transform = `translate(${tx}px, ${ty}px) scale(${k})`
      const cx = cur * f.w
      for (const [el, s] of [[ib, 'before'], [ia, 'after']] as const) {
        const r = rectOf(s)
        Object.assign(el.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` })
        // «До» видно слева от шторки, «после» — справа: прозрачные места одной не показывают другую.
        el.style.clipPath = s === 'before' ? `inset(0 ${pct(Math.max(0, r.x + r.w - cx) / r.w)} 0 0)` : `inset(0 0 0 ${pct(Math.max(0, cx - r.x) / r.w)})`
      }
      curEl.style.left = `${tx + cx * k}px`
      curEl.classList.toggle('edge-l', cur <= 0.001)
      curEl.classList.toggle('edge-r', cur >= 0.999)
      $<HTMLElement>('.mk-pct').textContent = `${Math.round(k * 100)}%`
      drawOverlay()
      placeInput()
    }

    function shapeSvg(s: MarkSide, shape: MarkShape, cls: string): string {
      if (shape.kind === 'rect') {
        const [x0, y0] = toScreen(s, shape.x, shape.y)
        const [x1, y1] = toScreen(s, shape.x + shape.w, shape.y + shape.h)
        const r = `x="${x0.toFixed(1)}" y="${y0.toFixed(1)}" width="${(x1 - x0).toFixed(1)}" height="${(y1 - y0).toFixed(1)}" rx="3"`
        return `<g class="${cls}"><rect class="halo" ${r}/><rect class="ink" ${r}/></g>`
      }
      const pts = shape.points.map(([x, y]) => toScreen(s, x, y).map((n) => n.toFixed(1)).join(',')).join(' ')
      return `<g class="${cls}"><polyline class="halo" points="${pts}"/><polyline class="ink" points="${pts}"/></g>`
    }

    function drawOverlay(): void {
      const W = stage.clientWidth
      const H = stage.clientHeight
      over.setAttribute('viewBox', `0 0 ${W} ${H}`)
      const parts: string[] = []
      marks.forEach((m, i) => {
        if (m.pair !== pair) return
        const hidden = (m.side === 'before' && cur <= 0.001) || (m.side === 'after' && cur >= 0.999)
        parts.push(shapeSvg(m.side, m.shape, `mk-m${hidden ? ' dim' : ''}${selected === m.uid ? ' sel' : ''}${m.sentAt ? ' sent' : ''}`))
        const [bx, by] = bbox(m.shape)
        const [x, y] = toScreen(m.side, bx, by)
        parts.push(`<g class="mk-num${hidden ? ' dim' : ''}"><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="10"/><text x="${x.toFixed(1)}" y="${(y + 4).toFixed(1)}">${i + 1}</text></g>`)
      })
      const d = draft ?? (drawing ? { side: drawing.side, shape: drawingShape() } : null)
      if (d?.shape) parts.push(shapeSvg(d.side, d.shape, 'mk-m draft'))
      over.innerHTML = parts.join('')
    }

    function drawingShape(): MarkShape | null {
      if (!drawing) return null
      if (tool === 'path') return drawing.points.length > 1 ? { kind: 'path', points: drawing.points } : null
      const [x0, y0] = drawing.start
      const [x1, y1] = drawing.points[drawing.points.length - 1] ?? drawing.start
      return { kind: 'rect', x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) }
    }

    function placeInput(): void {
      if (!draft) {
        form.hidden = true
        return
      }
      const [bx, by, bw, bh] = bbox(draft.shape)
      const [x0] = toScreen(draft.side, bx, by)
      const [, y1] = toScreen(draft.side, bx + bw, by + bh)
      form.hidden = false
      const W = stage.clientWidth
      const H = stage.clientHeight
      form.style.left = `${Math.min(Math.max(8, x0), W - form.offsetWidth - 8)}px`
      form.style.top = `${Math.min(Math.max(8, y1 + 8), H - form.offsetHeight - 8)}px`
    }

    function renderBar(): void {
      for (const b of box.querySelectorAll<HTMLElement>('[data-tool]')) b.classList.toggle('on', b.dataset.tool === tool)
      stage.dataset.tool = tool
      $<HTMLElement>('.mk-pairs').innerHTML =
        card.pairs.length > 1
          ? card.pairs.map((p, i) => `<button class="sh-chip${i === pair ? ' on' : ''}" data-pair="${i}">${i + 1}${p.label ? ` · ${esc(p.label)}` : ''}${countOn(i) ? `<i>${countOn(i)}</i>` : ''}</button>`).join('')
          : card.pairs[0]?.label
            ? `<span class="mk-plabel">${esc(card.pairs[0].label)}</span>`
            : ''
    }
    const countOn = (i: number) => marks.filter((m) => m.pair === i).length

    function where(m: Mark): string {
      const p = card.pairs[m.pair]
      const pairTxt = card.pairs.length > 1 ? `${t('mailPair', { n: m.pair + 1 })}${p?.label ? ` · ${p.label}` : ''} · ` : ''
      return `${pairTxt}${t(m.side === 'before' ? 'before' : 'after')}`
    }

    function renderSide(): void {
      const unsent = marks.filter((m) => m.sentAt === null)
      const list = marks.length
        ? `<ol class="mk-list">${marks
            .map(
              (m, i) => `<li class="mk-item${selected === m.uid ? ' sel' : ''}${m.sentAt ? ' sent' : ''}" data-mk="${esc(m.uid)}">
              <b class="mk-n">${i + 1}</b>
              <div class="mk-body"><span class="mk-where">${esc(where(m))}</span><span class="mk-text${m.text ? '' : ' none'}">${esc(m.text || t('noText'))}</span></div>
              ${m.sentAt ? `<span class="mk-sent">${esc(t('sentAt', { when: fmtWhen(m.sentAt) }))}</span>` : `<button class="ibtn mk-del" data-del="${esc(m.uid)}" title="${esc(t('del'))}" aria-label="${esc(t('del'))}">${ICON.close}</button>`}
            </li>`
            )
            .join('')}</ol>`
        : `<p class="mk-empty">${esc(t('noMarks'))}</p>`
      const staleNote = stale > 0 ? `<p class="mk-why">${esc(t('stale', { n: stale }))}</p>` : ''
      let send: string
      if (confirm && card.reply && unsent.length) {
        const mail = mailFor(card, unsent, lang, marks)
        send = `<div class="mk-confirm"><p>${esc(t('confirmTitle'))}</p><pre>${esc(mail.body)}</pre>
          <div class="mk-row"><button class="btn primary" data-send-ok="1"${busy ? ' disabled' : ''}>${esc(t('confirmSend'))}</button><button class="btn quiet" data-send-no="1">${esc(t('cancel'))}</button></div>
          <p class="mk-why">${esc(t('sendTo', { who: card.to }))}</p></div>`
      } else if (!card.reply) {
        send = `<button class="btn" disabled>${esc(t('sendBtn'))}</button><p class="mk-why">${esc(t('sendWhyNoReply'))}</p>`
      } else if (!unsent.length) {
        send = `<button class="btn" disabled>${esc(t('sendBtn'))}</button>${marks.length ? `<p class="mk-why">${esc(t('sendWhyNothing'))}</p>` : ''}`
      } else {
        send = `<button class="btn primary" data-send="1">${esc(t('sendBtn'))} · ${unsent.length}</button><p class="mk-why">${esc(t('sendTo', { who: card.to }))}</p>`
      }
      side_.innerHTML = `<h3>${esc(t('title'))}${marks.length ? `<i>${marks.length}</i>` : ''}</h3>${list}${staleNote}<div class="mk-send">${send}</div>`
    }

    function showMsg(text: string | null): void {
      msg.hidden = !text
      msg.textContent = text ?? ''
    }

    async function loadPair(): Promise<void> {
      const p = card.pairs[pair]
      imgs = { before: null, after: null }
      loadErr = null
      ib.removeAttribute('src')
      ia.removeAttribute('src')
      showMsg(t('loading'))
      try {
        const [b, a] = await Promise.all([image(p.before.hash, p.before.host), image(p.after.hash, p.after.host)])
        if (card.pairs[pair] !== p) return
        imgs = { before: b, after: a }
        ib.src = b.src
        ia.src = a.src
        const same = Math.abs(b.naturalWidth / b.naturalHeight - a.naturalWidth / a.naturalHeight) < 0.01
        showMsg(same ? null : t('diffSize'))
      } catch (e) {
        loadErr = (e as Error).message
        showMsg(t('loadFail', { why: loadErr.slice(0, 120) }))
      }
      fit()
    }

    async function reload(): Promise<void> {
      try {
        const v = await orca.plugin.request('swarm.marks', { card: card.id })
        if (v.card) {
          Object.assign(card, v.card)
          marks = v.marks
          stale = v.stale
        }
      } catch (e) {
        say((e as Error).message, true)
      }
      renderBar()
      renderSide()
      drawOverlay()
    }

    // ---------- пометка ----------

    async function saveDraft(): Promise<void> {
      if (!draft || busy) return
      const d = draft
      const img = imgs[d.side]
      busy = true
      try {
        const r = await orca.plugin.request('swarm.markAdd', { card: card.id, pair, side: d.side, shape: d.shape, text: input.value, size: img ? [img.naturalWidth, img.naturalHeight] : null, lang })
        draft = null
        input.value = ''
        input.blur()
        selected = r.mark.uid
        await reload()
        say(t('saved'), false, 1500)
      } catch (e) {
        say(t('saveFail', { why: (e as Error).message }), true)
      } finally {
        busy = false
        layout()
      }
    }
    function dropDraft(): void {
      draft = null
      input.value = ''
      input.blur()
      layout()
    }

    async function send(): Promise<void> {
      if (busy) return
      busy = true
      renderSide()
      try {
        const r = await orca.plugin.request('swarm.markSend', { card: card.id, lang })
        say(r.message, !r.ok, r.ok ? 3000 : 10_000)
        confirm = false
      } catch (e) {
        say((e as Error).message, true, 10_000)
      } finally {
        busy = false
        await reload()
      }
    }

    // ---------- указатель ----------

    function local(e: PointerEvent | WheelEvent): [number, number] {
      const r = stage.getBoundingClientRect()
      return [e.clientX - r.left, e.clientY - r.top]
    }

    stage.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('.mk-input')) return
      const [sx, sy] = local(e)
      if (draft) {
        if (input.value.trim()) void saveDraft()
        else dropDraft()
      }
      stage.setPointerCapture(e.pointerId)
      const onCurtain = Math.abs(sx - (tx + cur * frame().w * k)) < 10 || (e.target as HTMLElement).closest('.mk-cur b')
      if (e.button === 0 && onCurtain) drag = { kind: 'curtain', x: sx, y: sy, tx, ty }
      else if (e.button === 1 || e.button === 2 || tool === 'hand') drag = { kind: 'pan', x: sx, y: sy, tx, ty }
      else if (e.button === 0 && !loadErr && imgs.after) {
        const s = sideAt(sx)
        const p = toFrac(s, sx, sy)
        drawing = { side: s, start: p, points: [p], sx, sy }
      }
      e.preventDefault()
    })
    stage.addEventListener('pointermove', (e) => {
      const [sx, sy] = local(e)
      if (drag?.kind === 'pan') {
        tx = drag.tx + sx - drag.x
        ty = drag.ty + sy - drag.y
        layout()
      } else if (drag?.kind === 'curtain') {
        cur = Math.min(1, Math.max(0, (sx - tx) / (frame().w * k)))
        layout()
      } else if (drawing) {
        const p = toFrac(drawing.side, sx, sy)
        const last = drawing.points[drawing.points.length - 1]
        const [lx, ly] = toScreen(drawing.side, last[0], last[1])
        if (tool === 'rect') drawing.points = [p]
        else if (Math.hypot(sx - lx, sy - ly) >= 2) drawing.points.push(p)
        drawOverlay()
      }
    })
    const end = (e: PointerEvent) => {
      if (stage.hasPointerCapture(e.pointerId)) stage.releasePointerCapture(e.pointerId)
      drag = null
      if (!drawing) return
      const [sx, sy] = local(e)
      const shape = drawingShape()
      const small = Math.hypot(sx - drawing.sx, sy - drawing.sy) < 6 && (!shape || shape.kind === 'rect')
      const s = drawing.side
      drawing = null
      if (!shape || small) return drawOverlay()
      draft = { side: s, shape }
      layout()
      input.focus()
    }
    stage.addEventListener('pointerup', end)
    stage.addEventListener('pointercancel', end)
    stage.addEventListener('contextmenu', (e) => e.preventDefault())
    stage.addEventListener(
      'wheel',
      (e) => {
        // Only zoom, toward the cursor; the marks list beside the image scrolls on its own.
        const [sx, sy] = local(e)
        stageWheel(e, false, (f) => zoomAt(f, sx, sy))
      },
      { passive: false }
    )
    form.addEventListener('submit', (e) => {
      e.preventDefault()
      void saveDraft()
    })

    box.addEventListener('click', (e) => {
      const el = e.target as HTMLElement
      if (el.closest('[data-close]')) return close?.()
      const tb = el.closest<HTMLElement>('[data-tool]')
      if (tb) {
        tool = tb.dataset.tool as Tool
        return renderBar()
      }
      const z = el.closest<HTMLElement>('[data-zoom]')
      if (z) return zoomAt(z.dataset.zoom === '1' ? 1.25 : 0.8, stage.clientWidth / 2, stage.clientHeight / 2)
      if (el.closest('[data-fit]')) return fit()
      const pb = el.closest<HTMLElement>('[data-pair]')
      if (pb) return void switchPair(Number(pb.dataset.pair))
      const del = el.closest<HTMLElement>('[data-del]')
      if (del) {
        void orca.plugin
          .request('swarm.markDel', { uid: del.dataset.del as string, lang })
          .then(() => reload())
          .catch((err: Error) => say(err.message, true))
        return
      }
      if (el.closest('[data-send]')) {
        confirm = true
        return renderSide()
      }
      if (el.closest('[data-send-no]')) {
        confirm = false
        return renderSide()
      }
      if (el.closest('[data-send-ok]')) return void send()
      const item = el.closest<HTMLElement>('[data-mk]')
      if (item) {
        const m = marks.find((x) => x.uid === item.dataset.mk)
        if (!m) return
        selected = selected === m.uid ? null : m.uid
        if (m.pair !== pair) return void switchPair(m.pair)
        // Пометку не видно за шторкой — сдвинуть шторку на её сторону.
        if (m.side === 'before' && cur <= 0.001) cur = 1
        if (m.side === 'after' && cur >= 0.999) cur = 0
        renderSide()
        layout()
      }
    })

    async function switchPair(i: number): Promise<void> {
      if (i === pair || !card.pairs[i]) return
      pair = i
      draft = null
      renderBar()
      await loadPair()
    }

    // Клавиши — только просмотру, пока он открыт (стол решений под ним их не получает).
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation()
      const typing = e.target === input && !form.hidden
      if (typing) {
        if (e.key === 'Escape') {
          e.preventDefault()
          dropDraft()
        }
        return
      }
      if (e.code === 'Space' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault()
        cur = cur > 0.5 ? 0 : 1
        return layout()
      }
      if ((e.target as HTMLElement).closest?.('button') && e.key === 'Enter') return
      if (e.key === 'Escape') {
        e.preventDefault()
        if (confirm) {
          confirm = false
          return renderSide()
        }
        if (draft) return dropDraft()
        return close?.()
      }
      const keyTool: Record<string, Tool> = { KeyH: 'hand', KeyV: 'hand', KeyR: 'rect', KeyD: 'path', KeyP: 'path' }
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (keyTool[e.code]) {
        tool = keyTool[e.code]
        return renderBar()
      }
      if (e.code === 'Digit0' || e.code === 'KeyF') return fit()
      if (e.key === '+' || e.key === '=') return zoomAt(1.25, stage.clientWidth / 2, stage.clientHeight / 2)
      if (e.key === '-' || e.key === '_') return zoomAt(0.8, stage.clientWidth / 2, stage.clientHeight / 2)
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        cur = Math.min(1, Math.max(0, cur + (e.key === 'ArrowRight' ? 0.05 : -0.05)))
        return layout()
      }
      const digit = /^Digit([1-4])$/.exec(e.code)
      if (digit) return void switchPair(Number(digit[1]) - 1)
    }
    window.addEventListener('keydown', onKey, true)
    const onResize = () => layout()
    window.addEventListener('resize', onResize)

    close = () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('resize', onResize)
      if (toastTimer) clearTimeout(toastTimer)
      box.remove()
      close = null
    }

    renderBar()
    renderSide()
    await loadPair()
  }

  return { refresh: loadCounts, isOpen: () => close !== null }
}

function pct(n: number): string {
  return `${(Math.min(1, Math.max(0, n)) * 100).toFixed(3)}%`
}
