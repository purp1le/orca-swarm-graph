// Shows on the canvas: the feed, the decision desk and the live pipeline passport. Data comes only from the worker.
import type { Card, CardsView } from '../src/protocol'
import { isDemoProject, stepKey } from '../src/cards'
import { cardHtml, typeLabel } from './cardview'
import { esc, fmtClock } from './format'
import { locale, t, t as tr } from '../src/i18n'

export type ShowsView = 'feed' | 'desk' | 'pipe'
type Filter = { project: string | null; type: Card['type'] | null; waiting: boolean; session: string | null; who: string | null }

export type ShowsCtx = {
  root: HTMLElement
  toast: (text: string, bad: boolean, ms?: number) => void
  /** Показать на холсте узел этой сессии. */
  gotoSession: (session: string) => void
  /** Пришли новые карточки: обновить счётчики полосы и узлов. */
  onData: () => void
}

const TYPES: Card['type'][] = ['decision', 'compare', 'run', 'step', 'deferred']

export function createShows(ctx: ShowsCtx) {
  const { root } = ctx
  let data: CardsView | null = null
  let view: ShowsView | null = null
  const filter: Filter = { project: null, type: null, waiting: false, session: null, who: null }
  /** Стол решений: какая карточка и какой вариант выбран. */
  let deskId: string | null = null
  let pick = 0
  let custom = false
  let pipeProject: string | null = null
  let pipeStep: string | null = null
  let highlight: string | null = null
  const images = new Map<string, string | Promise<string>>()
  let loading: Promise<void> | null = null

  async function load(fresh = false): Promise<void> {
    if (loading && !fresh) return loading
    loading = (async () => {
      try {
        data = await orca.plugin.request('swarm.cards', { fresh })
        ctx.onData()
        if (view) render()
      } catch (e) {
        if (view) root.innerHTML = `<p class="sh-empty">${esc(t('sh.noCards', { message: (e as Error).message }))}</p>`
      } finally {
        loading = null
      }
    })()
    return loading
  }
  orca.plugin.on('swarm.cardsChanged', () => void load())

  /** Все карточки, включая демо (для пайплайна). */
  const everything = (): Card[] => data?.cards ?? []
  /** Показать проект «Демо», когда есть настоящие карточки (по умолчанию скрыт). */
  let showDemo = false
  const demoHidden = (): boolean => !showDemo && demoCount() > 0 && everything().some((c) => !isDemoProject(c.project) && c.type !== 'digest')
  const demoCount = (): number => everything().filter((c) => isDemoProject(c.project)).length
  /** Лента, стол и счёт «ждут тебя»: без демо, если есть настоящие карточки и переключатель выключен. */
  const all = (): Card[] => (demoHidden() ? everything().filter((c) => !isDemoProject(c.project)) : everything())
  const queue = (): Card[] => all().filter((c) => c.waiting).sort((a, b) => a.at - b.at)

  // ---------- лента ----------

  function feedCards(): Card[] {
    return all().filter(
      (c) =>
        (!filter.project || c.project === filter.project) &&
        (!filter.type || c.type === filter.type) &&
        (!filter.waiting || c.waiting) &&
        (!filter.session || c.from.session === filter.session)
    )
  }

  function chip(label: string, on: boolean, attr: string, n?: number, attn = false): string {
    return `<button class="sh-chip${on ? ' on' : ''}${attn && n ? ' attn' : ''}" ${attr}>${esc(label)}${n !== undefined ? `<i>${n}</i>` : ''}</button>`
  }

  function renderFeed(): string {
    const cards = all()
    const projects = [...new Set(cards.filter((c) => c.type !== 'digest').map((c) => c.project))].sort((a, b) => a.localeCompare(b))
    const base = cards.filter((c) => !filter.project || c.project === filter.project)
    const rowA = [
      projects.length > 1 ? chip(t('sh.allProjects'), !filter.project, 'data-f-project=""') + projects.map((p) => chip(p, filter.project === p, `data-f-project="${esc(p)}"`)).join('') : '',
      demoCount() && everything().some((c) => !isDemoProject(c.project) && c.type !== 'digest')
        ? chip(t('demo.show'), showDemo, `data-f-demo="1" title="${esc(t('sh.demoHidden'))}"`, demoCount())
        : '',
      filter.session ? `<button class="sh-chip on who" data-f-who="1" title="${esc(t('sh.clearWho'))}">${esc(t('sh.from', { who: filter.who ?? t('agent') }))}<span aria-hidden="true">×</span></button>` : ''
    ].join('')
    const rowB =
      chip(t('panel.needsYou'), filter.waiting, 'data-f-waiting="1"', base.filter((c) => c.waiting).length, true) +
      '<span class="sh-sep"></span>' +
      TYPES.map((ty) => chip(typeLabel(ty), filter.type === ty, `data-f-type="${ty}"`, base.filter((c) => c.type === ty).length)).join('')
    const list = feedCards()
    const body = list.length
      ? list.map((c) => cardHtml(c, { stepDecision: c.type === 'step' ? stepDec(c) : undefined, all: everything() })).join('')
      : `<p class="sh-empty">${esc(cards.length ? t('sh.noMatch') : t('sh.noneYet', { inbox: data?.inbox ?? '' }))}</p>`
    const notes = data?.notes.length ? `<p class="sh-note">${data.notes.map(esc).join('<br>')}</p>` : ''
    return `<div class="sh-feed"><div class="sh-filters">${rowA ? `<div class="sh-row">${rowA}</div>` : ''}<div class="sh-row">${rowB}</div></div>${notes}<div class="sh-list">${body}</div></div>`
  }

  // ---------- стол решений ----------

  function deskCard(): Card | null {
    const q = queue()
    if (!q.length) return null
    const c = q.find((x) => x.id === deskId) ?? q[0]
    if (c.id !== deskId) {
      deskId = c.id
      pick = c.decision ? Math.max(0, c.decision.options.indexOf(c.decision.recommended)) : 0
      custom = false
    }
    return c
  }

  function renderDesk(): string {
    const q = queue()
    const c = deskCard()
    if (!c) return `<div class="sh-desk"><p class="sh-empty big">${esc(t('sh.deskEmpty'))}<br><span>${esc(t('sh.deskEmptyHint'))}</span></p></div>`
    const i = q.indexOf(c)
    const dots = q.map((x, k) => `<button class="sh-dot${k === i ? ' on' : ''}" data-desk="${esc(x.id)}" title="${esc(x.title)}" aria-label="${k + 1}: ${esc(x.title)}"></button>`).join('')
    const accept = c.decision ? t('sh.accept', { choice: c.decision.options[pick] ?? '' }) : t('sh.seen')
    const where = c.reply ? t('sh.where', { name: c.from.name, host: c.from.hostLabel }) : t('sh.noWhere')
    return `<div class="sh-desk">
      <div class="sh-queue">${dots}<span>${esc(t('sh.ofN', { i: i + 1, n: q.length }))}${q.length > 1 ? ` · ${esc(t('sh.restWaits'))}` : ''}</span></div>
      ${cardHtml(c, { big: true, pick })}
      <div class="sh-acts">
        <button class="btn primary" data-accept="1">${esc(accept)}<kbd>Enter</kbd></button>
        <button class="btn" data-custom="1">${esc(t('sh.custom'))}<kbd>C</kbd></button>
        <span class="sh-where">${esc(where)}</span>
      </div>
      <div class="sh-custom"${custom ? '' : ' hidden'}>
        <textarea id="shText" rows="3" maxlength="1000" placeholder="${esc(t('sh.customPh'))}"></textarea>
        <div><button class="btn primary" data-send="1">${esc(t('sh.send'))}</button><button class="btn quiet" data-cancel="1">${esc(t('cancel'))}</button></div>
      </div>
      <p class="sh-keys">${c.decision ? `${esc(t('sh.keyPick'))} · ` : ''}${esc(t('sh.keys'))}${q.length > 1 ? ` · ${esc(t('sh.keyOther'))}` : ''}</p>
    </div>`
  }

  async function answer(c: Card, choice: string | null, text: string): Promise<void> {
    try {
      const r = await orca.plugin.request('swarm.answer', { id: c.id, choice, text })
      ctx.toast(r.message, !r.ok || r.delivered === false, r.delivered === false ? 10_000 : 3000)
      if (r.ok) {
        deskId = null
        custom = false
      }
      await load()
    } catch (e) {
      ctx.toast(t('sh.answerFailed', { message: (e as Error).message }), true)
    }
  }

  // ---------- паспорт пайплайна ----------

  function stepDec(step: Card): { ok: boolean; label: string } {
    const ref = step.stepInfo?.decision ?? null
    if (!ref) return { ok: false, label: t('step.noDecision') }
    const id = ref.replace(/^card:/, '')
    const d = all().find((x) => x.id === id && x.type === 'decision')
    if (d) return d.answer ? { ok: true, label: `${t('step.decided', { day: new Date(d.answer.at).toLocaleDateString(locale(), { day: '2-digit', month: '2-digit' }) })}: ${d.answer.choice ?? t('sh.ownWords')}` } : { ok: false, label: t('step.decisionWaits') }
    // Длинный формат паспорта: строка файла решений своими словами — решение есть.
    if (step.stepInfo?.full?.decision) return { ok: true, label: ref }
    return /\.md\b|[:#]\d+$/.test(ref) ? { ok: true, label: ref } : { ok: false, label: t('step.noDecision') }
  }

  /** Шаги проекта: из файла паспорта (если есть) и из карточек «шаг пайплайна»; совпадают по названию. */
  function steps(project: string): Card[] {
    const byName = new Map<string, Card>()
    for (const c of everything()) {
      if (c.type !== 'step' || c.project !== project) continue
      const prev = byName.get(stepKey(c.title))
      if (!prev || c.at > prev.at) byName.set(stepKey(c.title), c)
    }
    const file = data?.passports[project]
    for (const r of file?.steps ?? []) {
      // Карточка шага от агента совпадает с паспортом по названию, полному названию или коду шага (`slice`).
      const key = [r.name, ...r.aliases].map(stepKey).find((k) => byName.has(k))
      const have = key ? byName.get(key) : undefined
      if (key) byName.delete(key)
      const info = { order: r.order, engine: r.engine || have?.stepInfo?.engine || '', decision: r.decision ?? have?.stepInfo?.decision ?? null, lastRun: have?.stepInfo?.lastRun ?? r.lastRun, aliases: r.aliases, full: r.full }
      byName.set(stepKey(r.name), have ? { ...have, stepInfo: info } : synthStep(project, r.name, info, file!.file, file!.at))
    }
    return [...byName.values()].sort((a, b) => (a.stepInfo?.order ?? 0) - (b.stepInfo?.order ?? 0))
  }

  function synthStep(project: string, name: string, info: NonNullable<Card['stepInfo']>, file: string, fileAt?: number): Card {
    return {
      id: `passport:${project}:${name}`,
      ver: 1,
      versions: 1,
      // Время шага из паспорта — когда файл меняли.
      at: fileAt ?? data?.at ?? Date.now(),
      firstAt: 0,
      host: 'local',
      type: 'step',
      project,
      title: name,
      from: { name: t('sh.passportFile'), shell: null, workspace: file, host: 'local', hostLabel: file.split(/[\\/]/).pop() ?? file, session: null },
      reply: null,
      links: [],
      owner: false,
      step: null,
      stepInfo: info,
      answer: null,
      waiting: false
    }
  }

  function cardsOfStep(step: Card): Card[] {
    const ref = step.stepInfo?.decision?.replace(/^card:/, '') ?? null
    const names = new Set([step.id, step.title, ...(step.stepInfo?.aliases ?? [])].map(stepKey))
    return everything().filter((c) => c.id !== step.id && c.project === step.project && ((c.step !== null && names.has(stepKey(c.step))) || c.id === ref))
  }

  function renderPipe(): string {
    const projects = [...new Set([...everything().filter((c) => c.type === 'step').map((c) => c.project), ...Object.keys(data?.passports ?? {}).filter(Boolean)])].sort((a, b) => a.localeCompare(b))
    if (!projects.length) return `<div class="sh-pipe"><p class="sh-empty big">${esc(t('sh.pipeEmpty'))}<br><span>${esc(t('sh.pipeEmptyHint'))}</span></p></div>`
    if (!pipeProject || !projects.includes(pipeProject)) pipeProject = projects.find((p) => !isDemoProject(p)) ?? projects[0]
    const list = steps(pipeProject)
    const tabs = projects.length > 1 ? `<div class="sh-row">${projects.map((p) => chip(p, p === pipeProject, `data-pipe-project="${esc(p)}"`)).join('')}</div>` : ''
    const file = data?.passports[pipeProject]
    const src = file ? `<p class="sh-note">${esc(t('sh.passportSrc', { file: file.file }))}${file.at ? ` · ${esc(t('sh.changedAt', { when: fmtClock(file.at) }))}` : ''}${file.error ? ` — <span class="c-bad">${esc(file.error)}</span>` : ''} ${esc(t('sh.passportTail'))}</p>` : ''
    const missing = list.filter((s) => !stepDec(s).ok).length
    const head = `<div class="sh-pipe-h"><h2>${esc(pipeProject)}</h2><span>${esc(t('sh.stepsN', { n: list.length }))}${missing ? ` · <b class="c-attn">${esc(t('sh.noDecisionN', { n: missing }))}</b>` : ''}</span></div>`
    const row = list
      .map((s, i) => `${i ? '<span class="sh-arrow" aria-hidden="true"></span>' : ''}<div class="sh-step${pipeStep === s.id ? ' on' : ''}" data-step="${esc(s.id)}">${cardHtml(s, { stepDecision: stepDec(s), selected: pipeStep === s.id, stepCount: cardsOfStep(s).length, bare: s.id.startsWith('passport:') })}</div>`)
      .join('')
    const sel = list.find((s) => s.id === pipeStep)
    const below = sel
      ? (() => {
          const cs = cardsOfStep(sel)
          return `${passportHtml(sel)}<section class="sh-stepcards"><h3>${esc(t('sh.stepCards', { title: sel.title }))}</h3>${cs.length ? `<div class="sh-list">${cs.map((c) => cardHtml(c, { stepDecision: c.type === 'step' ? stepDec(c) : undefined })).join('')}</div>` : `<p class="sh-empty">${esc(t('sh.stepNoCards'))}</p>`}</section>`
        })()
      : `<p class="sh-note">${esc(t('sh.stepHint'))}</p>`
    return `<div class="sh-pipe">${tabs}${head}${src}<div class="sh-steps">${row}</div>${below}</div>`
  }

  /** Полные тексты строки паспорта (длинный формат): по клику на шаг. */
  function passportHtml(step: Card): string {
    const f = step.stepInfo?.full
    if (!f) return ''
    const file = data?.passports[step.project]?.file ?? ''
    const row = (k: string, v: string | null, attn = false) => `<div><dt>${esc(k)}</dt><dd${attn ? ' class="c-attn"' : ''}>${v ? ticked(v) : esc(t('step.noDecision'))}</dd></div>`
    return `<section class="sh-passport"><h3>${esc(t('sh.passportRow', { title: step.title }))}<span>${esc(file.split(/[\\/]/).pop() ?? '')} · ${esc(t('rd.readOnly'))}</span></h3>
      <dl>${row(t('sh.step'), f.name)}${row(t('cv.madeWith'), f.engine || '—')}${row(t('sh.decision'), f.decision, !f.decision)}</dl></section>`
  }

  // ---------- общее ----------

  function render(): void {
    if (!view) return
    if (!data) {
      root.innerHTML = `<p class="sh-empty">${esc(t('sh.reading'))}</p>`
      return
    }
    const keepScroll = root.scrollTop
    const focusedText = custom ? ((root.querySelector('#shText') as HTMLTextAreaElement | null)?.value ?? '') : ''
    root.innerHTML = view === 'feed' ? renderFeed() : view === 'desk' ? renderDesk() : renderPipe()
    root.scrollTop = keepScroll
    if (custom) {
      const t = root.querySelector('#shText') as HTMLTextAreaElement | null
      if (t) {
        t.value = focusedText
        t.focus()
      }
    }
    if (highlight) {
      const el = root.querySelector<HTMLElement>(`[data-card="${CSS.escape(highlight)}"]`)
      if (el) {
        el.classList.add('flash')
        el.scrollIntoView({ block: 'center' })
      }
      highlight = null
    }
    wireImages()
  }

  // Картинки: свои — сразу; с другого компьютера — когда карточка попала на экран (тянет воркер и хранит копию).
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue
        io.unobserve(e.target)
        void fillImage(e.target as HTMLElement)
      }
    },
    { root, rootMargin: '200px' }
  )
  function wireImages(): void {
    for (const el of root.querySelectorAll<HTMLElement>('.c-ph[data-img]')) {
      const ready = images.get(el.dataset.img as string)
      if (typeof ready === 'string') setImg(el, ready)
      else io.observe(el)
    }
  }
  function imageUrl(hash: string, host: string): Promise<string> {
    const have = images.get(hash)
    if (typeof have === 'string') return Promise.resolve(have)
    if (have) return have
    const p = orca.plugin
      .request('swarm.image', { hash, host })
      .then((r) => {
        const url = `data:${r.mime};base64,${r.data}`
        images.set(hash, url)
        return url
      })
      .catch((e) => {
        images.delete(hash)
        throw e
      })
    images.set(hash, p)
    return p
  }
  async function fillImage(el: HTMLElement): Promise<void> {
    const hash = el.dataset.img as string
    const host = el.dataset.host ?? 'local'
    const t = el.querySelector('.c-ph-t')
    if (t && host !== 'local') t.textContent = tr('sh.pulling', { host })
    try {
      const url = await imageUrl(hash, host)
      for (const x of root.querySelectorAll<HTMLElement>(`.c-ph[data-img="${hash}"]`)) setImg(x, url)
    } catch (e) {
      if (t) t.textContent = tr('sh.imgFailed', { message: (e as Error).message.slice(0, 80) })
      el.classList.add('err')
    }
  }
  function setImg(el: HTMLElement, url: string): void {
    if (el.querySelector('img')) return
    el.innerHTML = `<img alt="" src="${url}">`
    el.classList.add('ok')
  }

  /** Крупный просмотр: пара «до / после» рядом. */
  function openLightbox(el: HTMLElement): void {
    const pair = el.closest('.c-imgs')
    const figs = pair ? [...pair.querySelectorAll<HTMLElement>('.c-ph[data-img]')] : [el]
    const box = document.createElement('div')
    box.className = 'sh-light'
    box.innerHTML = `<div class="sh-light-in">${figs
      .map((f) => `<figure>${f.querySelector('img')?.outerHTML ?? `<span>${esc(t('sh.notLoaded'))}</span>`}<figcaption>${esc(f.closest('figure')?.querySelector('figcaption')?.textContent ?? '')}</figcaption></figure>`)
      .join('')}</div><p>${esc(t('sh.lightClose'))}</p>`
    box.addEventListener('click', () => box.remove())
    document.body.append(box)
  }

  root.addEventListener('click', (e) => {
    const t = e.target as HTMLElement
    const ph = t.closest<HTMLElement>('.c-ph[data-img]')
    if (ph) {
      if (!ph.querySelector('img')) void fillImage(ph)
      else openLightbox(ph)
      return
    }
    const fp = t.closest<HTMLElement>('[data-f-project]')
    if (fp) {
      filter.project = fp.dataset.fProject || null
      return render()
    }
    const ft = t.closest<HTMLElement>('[data-f-type]')
    if (ft) {
      const v = ft.dataset.fType as Card['type']
      filter.type = filter.type === v ? null : v
      return render()
    }
    if (t.closest('[data-f-demo]')) {
      showDemo = !showDemo
      if (!showDemo && filter.project === data?.demo) filter.project = null
      ctx.onData()
      return render()
    }
    if (t.closest('[data-f-waiting]')) {
      filter.waiting = !filter.waiting
      return render()
    }
    if (t.closest('[data-f-who]')) {
      filter.session = null
      filter.who = null
      return render()
    }
    const gc = t.closest<HTMLElement>('[data-goto-card]')
    if (gc) return gotoCard(gc.dataset.gotoCard as string)
    const gs = t.closest<HTMLElement>('[data-goto-session]')
    if (gs) return ctx.gotoSession(gs.dataset.gotoSession as string)
    const href = t.closest<HTMLElement>('[data-href]')
    if (href) {
      const url = href.dataset.href as string
      if (/^https?:\/\//.test(url) && orca.shell) void orca.shell.openExternal(url)
      else ctx.toast(url, false, 8000)
      return
    }
    // Стол решений.
    const dot = t.closest<HTMLElement>('[data-desk]')
    if (dot) {
      deskId = dot.dataset.desk as string
      return render()
    }
    const opt = t.closest<HTMLElement>('[data-opt]')
    if (opt && view === 'desk') {
      pick = Number(opt.dataset.opt)
      return render()
    }
    if (t.closest('[data-accept]')) return void accept()
    if (t.closest('[data-custom]')) {
      custom = true
      return render()
    }
    if (t.closest('[data-cancel]')) {
      custom = false
      return render()
    }
    if (t.closest('[data-send]')) return void sendCustom()
    // Паспорт.
    const pp = t.closest<HTMLElement>('[data-pipe-project]')
    if (pp) {
      pipeProject = pp.dataset.pipeProject as string
      pipeStep = null
      return render()
    }
    const st = t.closest<HTMLElement>('[data-step]')
    if (st) {
      pipeStep = pipeStep === st.dataset.step ? null : (st.dataset.step as string)
      return render()
    }
  })

  function accept(): Promise<void> | void {
    const c = deskCard()
    if (!c) return
    const choice = c.decision ? (c.decision.options[pick] ?? null) : t('sh.seen')
    return answer(c, choice, '')
  }
  function sendCustom(): Promise<void> | void {
    const c = deskCard()
    const text = ((root.querySelector('#shText') as HTMLTextAreaElement | null)?.value ?? '').trim()
    if (!c) return
    if (!text) return ctx.toast(t('sh.writeOrEsc'), true)
    return answer(c, null, text)
  }

  function gotoCard(id: string): void {
    filter.project = null
    filter.type = null
    filter.waiting = false
    filter.session = null
    filter.who = null
    highlight = id
    show('feed')
  }

  /** Клавиши стола решений. true — нажатие обработано. */
  function onKey(e: KeyboardEvent): boolean {
    if (document.querySelector('.sh-light')) {
      if (e.key === 'Escape') {
        document.querySelector('.sh-light')?.remove()
        return true
      }
      return false
    }
    if (view !== 'desk') return false
    const typing = e.target instanceof Element ? e.target.closest('textarea, input') : null
    if (typing) {
      if (e.key === 'Escape') {
        custom = false
        render()
        return true
      }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault()
        void sendCustom()
        return true
      }
      return false
    }
    const c = deskCard()
    if (!c) return false
    const n = c.decision?.options.length ?? 0
    if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && n) {
      pick = (pick + (e.key === 'ArrowRight' ? 1 : n - 1)) % n
      render()
      return true
    }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const q = queue()
      const i = q.findIndex((x) => x.id === c.id)
      deskId = q[(i + (e.key === 'ArrowDown' ? 1 : q.length - 1)) % q.length].id
      render()
      return true
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      void accept()
      return true
    }
    if (e.key === 'c' || e.key === 'C' || e.key === 'с' || e.key === 'С') {
      e.preventDefault()
      custom = true
      render()
      return true
    }
    return false
  }

  function show(v: ShowsView): void {
    view = v
    root.hidden = false
    render()
    if (!data) void load()
  }

  return {
    show,
    hide: () => {
      view = null
      root.hidden = true
    },
    view: () => view,
    load,
    onKey,
    gotoCard,
    /** Лента с карточками одного агента (переход с узла холста). */
    filterBySession(session: string, who: string) {
      filter.session = session
      filter.who = who
      filter.type = null
      filter.waiting = false
      filter.project = null
      show('feed')
    },
    waiting: () => queue().length,
    /** Для снимков и проверки: показать демо в ленте и на столе. */
    setShowDemo(on: boolean) {
      showDemo = on
      if (view) render()
    },
    countBySession(session: string): number {
      return all().filter((c) => c.from.session === session).length
    },
    /** Для снимков: выбрать шаг паспорта. */
    pickStep(id: string | null) {
      pipeStep = id
      if (view) render()
    }
  }
}

/** Текст паспорта: `код` — моноширинным, остальное как есть. */
function ticked(s: string): string {
  return esc(s).replace(/`([^`]+)`/g, '<code>$1</code>')
}
