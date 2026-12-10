// Swarm Graph canvas: the whole swarm in an editor tab. All data comes from the plugin's worker.
import { insideScrollable, stageWheel, zoomView } from './wheel'
import type { AccountCell, AccountsView, Direction, GroupConfig, RenameState, ShellId, Snapshot, SummaryState, SwarmNode } from '../src/protocol'
import { CSS } from './styles'
import { shellIcon } from './icons'
import { bestLayout, type Layout } from './layout'
import { createReader } from './reader'
import { createSwitch } from './switch'
import { createShows, type ShowsView } from './shows'
import { wireDigestCanvas } from './digest'
import { installLimitCost } from './limitcost'
import { installMarks } from './marks'
import { installAddonBEditor } from './addonb'
import { CLEANUP_ICON, createCleanup } from './cleanup'
import { ASKS_CSS, createAsks } from './asks'
import { t } from '../src/i18n'
import { esc, fmtClock, fmtDuration, fmtTokens, limitLine, limitWorst, stateLabel, statusLabel } from './format'

/** Builds the canvas. Called once the worker told the interface language (see main.ts). */
export function startApp(): void {
  const style = document.createElement('style')
  style.textContent = CSS + ASKS_CSS
  document.head.append(style)
  document.title = 'SWARM GRAPH'

  const svg = (d: string) =>
    `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`
  const ICON_PLUS = svg('M3 8h10M8 3v10')
  const ICON_MINUS = svg('M3 8h10')
  const ICON_OPEN = svg('M6 3h7v7M13 3 4 12')
  const ICON_READ = svg('M3 3.5h10M3 6.5h10M3 9.5h6M3 12.5h8')
  const ICON_CARDS = svg('M2.5 4.5h8v8h-8zM5.5 2.5h8v8')

  const ICON_CLOSE = svg('M4 4l8 8M12 4l-8 8')
  const ICON_FIT = svg('M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10')
  const ICON_REFRESH = svg('M13 8a5 5 0 1 1-1.5-3.6M13 2.5v3h-3')
  /** Значки разделов обрамления: простые штрихи 16×16. */
  const PANE_ICON: Record<PaneId, string> = {
    direction: svg('M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M10.5 5.5 9 9 5.5 10.5 7 7z'),
    usage: svg('M2.5 13.5h11M4.5 11V8M8 11V4.5M11.5 11V6.5'),
    renames: svg('M2.5 8.5 8 3h5.5v5.5L8 14zM10.5 5.5h.01'),
    groups: svg('M8 2 14 5 8 8 2 5zM2 8l6 3 6-3M2 11l6 3 6-3'),
    account: svg('M2.5 5.5h10l-2.5-2.5M13.5 10.5h-10l2.5 2.5'),
    cleanup: CLEANUP_ICON
  }

  type PaneId = 'direction' | 'usage' | 'renames' | 'groups' | 'account' | 'cleanup'
  // Workspace cleanup (editor/cleanup.ts): the pane listens to its own buttons and Esc.
  const cleanup = createCleanup({ bodyId: 'cleanupPane', toast: (msg, bad, ms) => toast(msg, bad, ms) })
  const PANES: { id: PaneId; title: string; short: string }[] = [
    { id: 'direction', title: t('ui.pane.direction'), short: t('ui.pane.directionShort') },
    { id: 'usage', title: t('ui.pane.usage'), short: t('ui.pane.usageShort') },
    { id: 'renames', title: t('ui.pane.renames'), short: t('ui.pane.renamesShort') },
    { id: 'groups', title: t('ui.pane.groups'), short: t('ui.pane.groupsShort') },
    { id: 'account', title: t('ui.pane.account'), short: t('ui.pane.accountShort') },
    { id: 'cleanup', title: cleanup.title, short: cleanup.short }
  ]
  const PANE_TOOLS: Partial<Record<PaneId, string>> = {
    renames:
      `<label class="switch" title="${t('ui.autoRenameTip')}"><input type="checkbox" id="autoRename"> ${t('ui.autoRenameShort')}</label>`
  }
  const PANE_BODY: Record<PaneId, string> = { direction: 'plans', groups: 'groups', usage: 'usage', renames: 'renames', account: 'switchPane', cleanup: 'cleanupPane' }
  const ICON_LEGEND = svg('M8 14.5a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM6.2 6.2a1.9 1.9 0 1 1 2.6 1.8c-.5.2-.8.6-.8 1.1v.4M8 11.6h.01')

  const app = document.createElement('div')
  app.className = 'app'
  app.innerHTML = `
    <header class="bar" id="bar">
      <div class="brand">SWARM GRAPH</div>
      <nav class="views" id="views" aria-label="${t('ui.views')}"></nav>
      <div class="kpis" id="kpis"></div>
      <nav class="navs" id="navs" aria-label="${t('ui.panes')}"></nav>
      <div class="hostline" id="hostline"></div>
      <div class="acts"><button class="ibtn" data-act="fit" title="${t('ui.fitTip')}" aria-label="${t('ui.fit')}">${ICON_FIT}</button><button class="ibtn" data-act="refresh" title="${t('ui.rereadTip')}" aria-label="${t('refresh')}">${ICON_REFRESH}</button></div>
    </header>
    <aside class="dock" id="dock">
      <div class="dock-h"><h2 id="dockTitle"></h2><span class="dock-tools" id="dockTools"></span><button class="ibtn" id="dockClose" title="${t('closeEsc')}" aria-label="${t('close')}">${ICON_CLOSE}</button></div>
      <div class="dock-b" id="dockBody"></div>
    </aside>
    <main class="stage" id="stage">
      <div class="world" id="world"><div id="frames"></div><svg class="edges" id="edges"></svg><div id="layer"></div></div>
      <div class="empty" id="empty">${t('ui.reading')}</div>
      <div class="demo-bar" id="demoBar" hidden></div>
      <div class="legend" id="legend">
        <span><i class="mark m-work"></i>${t('ui.lg.working')}</span>
        <span><i class="mark m-attn"></i>${t('ui.lg.needs')}</span>
        <span><i class="mark m-done"></i>${t('ui.lg.done')}</span>
        <span><svg viewBox="0 0 24 8"><path d="M0 4 H24"/></svg>${t('ui.lg.link')}</span>
        <span><svg viewBox="0 0 24 8"><path d="M0 4 H24" stroke-dasharray="5 5"/></svg>${t('ui.lg.dispatch')}</span>
        <span><svg viewBox="0 0 24 8"><path class="dots" d="M1 4 H23"/></svg>${t('ui.lg.mail')}</span>
        <span><svg viewBox="0 0 24 8"><path d="M0 4 H24" stroke-dasharray="9 3 2 3"/></svg>${t('ui.lg.pinned')}</span>
      </div>
      <div class="zoom"><button id="legendBtn" title="${t('ui.legend')}" aria-label="${t('ui.legend')}" aria-expanded="false">${ICON_LEGEND}</button><span class="zsep"></span><button id="zout" title="${t('ui.zoomOut')}" aria-label="${t('ui.zoomOut')}">${ICON_MINUS}</button><span class="pct" id="pct">100%</span><button id="zin" title="${t('ui.zoomIn')}" aria-label="${t('ui.zoomIn')}">${ICON_PLUS}</button></div>
      <div class="pop" id="pop"></div>
      <aside class="reader" id="reader" aria-label="${t('ui.readerLabel')}"></aside>
    </main>
    <main class="shows" id="shows" hidden></main>
    <main class="asks" id="asks" hidden aria-label="${t('ui.v.asks')}"></main>
    <div class="toast" id="toast"></div>
    <div class="modal-bg" id="modal"></div>
    <div class="panes" id="panes" hidden>
      ${PANES.map((p) => `<section class="pane" id="pane-${p.id}" data-pane="${p.id}"><div class="pane-tools">${PANE_TOOLS[p.id] ?? ''}</div><div class="pane-b" id="${PANE_BODY[p.id]}"></div></section>`).join('')}
    </div>
  `
  document.body.append(app)

  const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
  const stage = $('stage')
  const world = $('world')
  const edgesSvg = document.getElementById('edges') as unknown as SVGSVGElement
  const framesEl = $('frames')
  const layer = $('layer')
  const pop = $('pop')

  let snap: Snapshot | null = null
  let lay: Layout | null = null
  const expanded = new Set<string>()
  const view = { x: 40, y: 40, k: 1 }
  let fitted = false
  let userMoved = false
  let lastBoundsKey = ''
  let pinned: string | null = null
  let editing = false
  /** Узел, от которого владелец закрепляет связь: следующий клик по узлу — второй конец. */
  let linkFrom: string | null = null
  let hoverTimer: ReturnType<typeof setTimeout> | null = null
  let hideTimer: ReturnType<typeof setTimeout> | null = null
  const nodeEls = new Map<string, HTMLElement>()

  // ---------- данные ----------

  async function load(fresh = false): Promise<void> {
    try {
      const s = await orca.plugin.request('swarm.snapshot', { fresh, watching: document.visibilityState !== 'hidden' })
      snap = s
      render()
      asks.refresh()
      renderViews()
      reader.refresh()
    } catch (e) {
      $('empty').textContent = t('err.workerNoAnswer', { message: (e as Error).message })
    }
  }

  orca.plugin.on('swarm.changed', () => void load())
  setInterval(() => {
    if (document.visibilityState !== 'hidden') void load()
  }, 30_000)
  setInterval(tickTimes, 1000)

  // Холст — вкладка редактора. Файл холста только читаем: в нём можно задать фокус,
  // например {"focus":"needs"} — сразу показать сжатую карточку первого, кто ждёт владельца.
  // {"focus":"server"} — первая работающая сессия на сервере; {"focus":"renames"} — журнал переименований.
  type Focus = 'needs' | 'working' | 'server' | 'bot' | 'renames' | 'usage' | 'direction'
  // {"view":"asks"} — the bots' questions. {"view":"feed"|"desk"|"pipe"} — открыть вид среды показов; {"view":"pipe","step":"<id>"} — с выбранным шагом.
  let focusWanted: Focus | null = null
  void orca.document
    ?.get()
    .then((doc) => {
      if (doc.content.kind !== 'text') return
      try {
        const f = (JSON.parse(doc.content.text) as { focus?: string }).focus
        if (f === 'needs' || f === 'working' || f === 'server' || f === 'bot' || f === 'renames' || f === 'usage' || f === 'direction') focusWanted = f
        const v = (JSON.parse(doc.content.text) as { view?: string; step?: string }).view
        const step = (JSON.parse(doc.content.text) as { step?: string }).step
        if (v === 'feed' || v === 'desk' || v === 'pipe') {
          if (step) shows.pickStep(step)
          setView(v)
        }
        if (v === 'asks') setView('asks')
        if (snap) render()
      } catch {
        // Пустой или не JSON — просто холст.
      }
    })
    .catch(() => undefined)
  // ---------- переписка и смена подписки ----------

  const reader = createReader({
    root: $('reader'),
    node: (id) => snap?.nodes.find((n) => n.id === id),
    openInOrca: (id) => void openNode(id),
    onClose: () => undefined
  })
  // Stuck mark, «Task» and «Report» in the node bubble and the conversation window (editor/addonb.ts).
  installAddonBEditor({ stage, layer, pop, legend: $('legend'), readerRoot: $('reader'), reader, node: (id) => snap?.nodes.find((n) => n.id === id) })
  function openReader(id: string): void {
    hidePop(true)
    reader.open(id)
  }
  const sw = createSwitch({ pane: $('switchPane'), modalRoot: $('modal'), toast: (t, bad, ms) => toast(t, bad, ms), reload: () => void load(true) })
  // Панель «Кто над чем» просит показать переписку: открытый холст слушает, только что открытый — забирает.
  orca.plugin.on('swarm.read', ({ nodeId }) => openReader(nodeId))
  void orca.plugin
    .request('swarm.pendingRead', {})
    .then((r) => r.nodeId && openReader(r.nodeId))
    .catch(() => undefined)

  // ---------- среда показов: вкладки рядом с холстом ----------

  type ViewId = 'canvas' | ShowsView | 'asks'
  const VIEWS: { id: ViewId; title: string; tip: string }[] = [
    { id: 'canvas', title: t('ui.v.canvas'), tip: t('ui.v.canvasTip') },
    { id: 'asks', title: t('ui.v.asks'), tip: t('ui.v.asksTip') },
    { id: 'feed', title: t('ui.v.feed'), tip: t('ui.v.feedTip') },
    { id: 'desk', title: t('ui.v.desk'), tip: t('ui.v.deskTip') },
    { id: 'pipe', title: t('ui.v.pipe'), tip: t('ui.v.pipeTip') }
  ]
  let activeView: ViewId = 'canvas'
  // Every question the bots wait for (editor/asks.ts).
  const asks = createAsks({ root: $('asks'), snap: () => snap, toast: (msg, bad, ms) => toast(msg, bad, ms) })
  // The panel asks to show the list: the open canvas listens, a canvas that is only opening takes it.
  orca.plugin.on('swarm.view', ({ view }) => view === 'asks' && setView('asks'))
  void orca.plugin
    .request('swarm.pendingView', {})
    .then((r) => r.view === 'asks' && setView('asks'))
    .catch(() => undefined)
  const shows = createShows({
    root: $('shows'),
    toast: (t, bad, ms) => toast(t, bad, ms),
    gotoSession: (session) => {
      const n = snap?.nodes.find((x) => x.session === session)
      if (!n) return toast(t('ui.cardNoSession'), true)
      setView('canvas')
      focusNode(n.id)
    },
    onData: () => {
      renderViews()
      if (snap) renderTop(snap)
      if (snap && activeView === 'canvas') render()
    }
  })
  // Owner marks on card images (editor/marks.ts).
  installMarks({ root: $('shows'), toast: (msg, bad, ms) => toast(msg, bad, ms) })
  function renderViews(): void {
    const waiting = shows.waiting()
    const asked = asks.count()
    $('views').innerHTML = VIEWS.map((v) => {
      const attn = (v.id === 'desk' && waiting) || (v.id === 'asks' && asked)
      const tip = v.id === 'desk' && waiting ? `${v.tip}. ${t('ui.waitingN', { n: waiting })}` : v.id === 'asks' && asked ? `${v.tip}. ${t('ask.count', { n: asked })}` : v.tip
      const count = v.id === 'asks' && asked ? `<i class="vcount">${asked}</i>` : ''
      return `<button class="vtab${activeView === v.id ? ' on' : ''}${attn && v.id !== 'asks' ? ' attn' : ''}" data-view="${v.id}" title="${esc(tip)}" aria-pressed="${activeView === v.id}">${esc(v.title)}${count}</button>`
    }).join('')
  }
  function setView(v: ViewId): void {
    activeView = v
    app.classList.toggle('on-shows', v !== 'canvas' && v !== 'asks')
    app.classList.toggle('on-asks', v === 'asks')
    if (v === 'asks') {
      hidePop(true)
      shows.hide()
      asks.show()
    } else {
      asks.hide()
      if (v === 'canvas') {
        shows.hide()
        if (snap) render()
      } else {
        hidePop(true)
        shows.show(v)
      }
    }
    renderViews()
  }
  renderViews()
  // Сначала снимок роя, затем карточки (без забора с серверов: его делает воркер раз в минуту).
  void load().then(() => shows.load())
  // Digest in the feed sees the live canvas nodes and jumps to a node on click (editor/digest.ts).
  wireDigestCanvas({
    app,
    node: (id) => snap?.nodes.find((n) => n.id === id),
    ready: () => snap !== null,
    focus: (id) => {
      setView('canvas')
      focusNode(id)
    },
    toast: (msg, bad) => toast(msg, bad)
  })

  // ---------- отрисовка ----------

  function render(): void {
    if (!snap) return
    renderTop(snap)
    renderSide(snap)
    lay = bestLayout(snap, expanded, stage.clientWidth || 1400, stage.clientHeight || 900)
    $('empty').style.display = snap.nodes.length === 0 ? 'grid' : 'none'
    if (snap.nodes.length === 0) {
      $('empty').innerHTML = snap.options?.demo
        ? esc(t('ui.noSessions'))
        : `<div class="empty-box"><h3>${esc(t('empty.title'))}</h3><p>${esc(t('empty.text'))}</p><button class="btn" data-demo="1">${esc(t('demo.show'))}</button></div>`
    }
    const demoBar = $('demoBar')
    demoBar.hidden = !snap.options?.demo
    if (snap.options?.demo) demoBar.innerHTML = `<span>${esc(t('demo.banner'))}</span><button class="btn quiet" data-demo="0">${esc(t('demo.hide'))}</button>`
    renderFrames(snap, lay)
    renderNodes(snap, lay)
    renderEdges(lay)
    // Пока владелец сам не двигал холст, держим весь рой вписанным.
    const key = `${Math.round(lay.bounds.w)}x${Math.round(lay.bounds.h)}`
    if ((!fitted || (!userMoved && key !== lastBoundsKey)) && snap.nodes.length > 0) {
      fitted = true
      fit()
    }
    lastBoundsKey = key
    if (focusWanted === 'renames' || focusWanted === 'usage' || focusWanted === 'direction') {
      const pane = focusWanted
      focusWanted = null
      if (activePane !== pane) openPane(pane)
    }
    if (focusWanted && lay) {
      const want = focusWanted
      const pick: Record<Focus, (n: SwarmNode) => boolean> = {
        needs: (n) => n.needsYou && n.kind !== 'bot',
        working: (n) => n.state === 'working' && n.role === 'worker',
        server: (n) => n.host !== 'local' && n.state === 'working',
        bot: (n) => n.kind === 'bot' && n.needsYou,
        renames: () => false,
      usage: () => false,
      direction: () => false
      }
      const target = snap.nodes.find(pick[want]) ?? snap.nodes.find((n) => (want === 'needs' ? n.needsYou : n.state === 'working'))
      if (target) {
        focusWanted = null
        const r = lay.nodes.get(target.id)
        if (r) {
          userMoved = true
          fitRect(r.x - 340, r.y - 160, r.w + 1100, r.h + 520, 1)
        }
        pinned = target.id
      }
    }
    if (pinned) {
      const n = snap.nodes.find((x) => x.id === pinned)
      if (n) showPop(n, true)
      else hidePop(true)
    }
  }

  // ---------- обрамление: каждый факт в одном месте ----------
  // Крупные числа — только итог по рою: в работе, ждут тебя, токены сегодня, самый загруженный лимит.
  // По группам счётчики живут в заголовках рамок на холсте; компьютер и оболочка — на узле.

  function kpiHtml(s: Snapshot): string {
    const local = s.tokens.find((t) => t.host === 'local')
    const silent = s.tokens.filter((t) => t.today === null && s.hosts.find((h) => h.id === t.host)?.ok).map((t) => t.label)
    const tokTitle = `${t('ui.tokTitle')}${silent.length ? `. ${t('ui.tokSilent', { hosts: silent.join(', ') })}` : ''}`
    const worst = (s.limits ?? [])
      .map((l) => ({ l, w: l.windows.reduce((m, x) => (x.used > m.used ? x : m), l.windows[0]) }))
      .sort((x, y) => y.w.used - x.w.used)[0]
    const parts = [
      `<div class="kpi"><b>${s.counts.working}</b><span>${t('ui.kpi.working')}</span></div>`,
      waitingKpi(s),
      local && local.today !== null
        ? `<div class="kpi" title="${esc(tokTitle)}"><b data-tok="host:local">${fmtTokens(shownTok('host:local', local.today))}</b><span>${t('ui.kpi.tokens')}</span></div>`
        : '',
      worst
        ? `<button class="kpi${worst.w.used >= 90 ? ' bad' : ''}" data-kpi-act="usage" title="${esc(`${worst.l.label}: ${limitLine(worst.l)}`)}"><b>${worst.w.used}%</b><span>${esc(worst.l.label)} · ${esc(worst.w.label)}</span></button>`
        : ''
    ]
    return parts.join('')
  }

  /** «Ждут тебя» — сессии и карточки, где нужен ответ или глаза владельца. */
  function waitingKpi(s: Snapshot): string {
    const cards = shows.waiting()
    const n = s.counts.waiting + cards
    const tip = cards ? t('ui.kpi.waitTip', { sessions: s.counts.waiting, cards }) : t('ui.kpi.showOnCanvas')
    return `<button class="kpi${n > 0 ? ' attn' : ''}" data-kpi-act="needs" title="${esc(tip)}"><b>${n}</b><span>${t('ui.kpi.waiting')}</span></button>`
  }

  function renderTop(s: Snapshot): void {
    const k = kpiHtml(s)
    $('kpis').innerHTML = k
    const local = s.tokens.find((t) => t.host === 'local')
    if (local?.today != null) setTok('host:local', local.today)
    // Компьютеры видны, только когда с каким-то нет связи.
    const lost = s.hosts.filter((h) => !h.ok)
    const hosts = lost.length
      ? `<span class="lost" title="${esc(lost.map((h) => `${h.label}: ${h.error ?? t('ui.offline')}`).join('\n'))}">${esc(t('ui.offlineList', { hosts: lost.map((h) => h.label).join(', ') }))}</span>`
      : ''
    $('hostline').innerHTML = hosts
    renderNav(s)
    tickTimes()
  }

  function renderSide(s: Snapshot): void {
    if (!editing) drawEditorIntro()
    $('usage').innerHTML = renderUsage(s)
    $('plans').innerHTML = renderSummary(s.summary) + renderDirection(s.direction, Boolean(s.summary?.enabled))
    $('renames').innerHTML = renderRenames(s.renames)
    ;($('autoRename') as HTMLInputElement).checked = s.renames.auto
  }

  const SHELL_NAME: Record<ShellId, string> = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' }

  /**
   * Аккаунты × компьютеры: где аккаунт есть, где выбран для новых запусков и сколько лимита осталось
   * (по самому тесному окну). Компьютер без сборщика — честное «нет данных». Токены здесь не повторяются.
   */
  function renderUsage(s: Snapshot): string {
    const v: AccountsView = s.accounts ?? { hosts: [], rows: [] }
    if (v.hosts.length === 0) return `<p class="none">${esc(t('ui.acc.notRead'))}</p>`
    // Компьютеры с данными — первыми; без данных — одна объединённая ячейка на весь столбец.
    const rank = { ok: 0, error: 1, none: 2, offline: 3 } as const
    const hosts = [...v.hosts].sort((a, b) => Number(b.host === 'local') - Number(a.host === 'local') || rank[a.status] - rank[b.status])
    const rows = (['claude', 'codex', 'antigravity'] as ShellId[]).flatMap((shell) => v.rows.filter((r) => r.provider === shell))
    const cell = (c: AccountCell | undefined): string => {
      if (!c) return `<td class="acc-no" title="${esc(t('ui.acc.none'))}">—</td>`
      const tip = c.windows.map((w) => t('ui.acc.used', { label: w.label, used: w.used })).join(', ') || `${t('ui.acc.noLimit')}${c.note ? `: ${c.note}` : ''}`
      const tone = c.left !== null && c.left <= 10 ? ' bad' : ''
      const left = c.left === null ? `<span class="acc-w">${esc(t('ui.acc.limitUnknown'))}</span>` : `<b class="acc-left${tone}">${c.left}%</b><span class="acc-w">${esc(c.window ?? '')}</span>`
      return `<td class="acc-c${c.active ? ' on' : ''}" title="${esc(tip)}"><span>${c.active ? t('ui.acc.active') : t('ui.acc.present')}</span>${left}</td>`
    }
    const head = `<tr><th>${esc(t('ui.acc.account'))}</th>${hosts.map((h) => `<th title="${esc(h.note ?? '')}">${esc(h.label)}</th>`).join('')}</tr>`
    const nd = (h: AccountsView['hosts'][number]) => `<td class="acc-nd" rowspan="${Math.max(1, rows.length)}" title="${esc(h.note ?? '')}">${esc(t('noData'))}</td>`
    const body = rows.map((r, i) => {
      const first = i === 0 || rows[i - 1].provider !== r.provider
      const label = `<td class="acc-l"><span class="shellic" title="${esc(SHELL_NAME[r.provider])}">${shellIcon(r.provider, SHELL_NAME[r.provider], esc)}</span>${esc(r.label)}</td>`
      const cells = hosts.map((h) => (h.status === 'ok' ? cell(r.cells[h.host]) : i === 0 ? nd(h) : '')).join('')
      return `<tr${first && i > 0 ? ' class="acc-first"' : ''}>${label}${cells}</tr>`
    })
    if (body.length === 0) body.push(`<tr><td class="none">${esc(t('ui.acc.noneFound'))}</td>${hosts.map((h) => (h.status === 'ok' ? '<td></td>' : nd(h))).join('')}</tr>`)
    const notes = hosts
      .filter((h) => h.note)
      .map((h) => `<li><b>${esc(h.label)}</b>: ${esc(h.note ?? '')}</li>`)
      .join('')
    return `<div class="acc-wrap"><table class="acc">${head}${body.join('')}</table></div>${notes ? `<ul class="acc-notes">${notes}</ul>` : ''}<p class="none acc-foot">${esc(t('ui.acc.foot'))}</p>`
  }

  const KIND_LABEL = { workspace: t('ui.kind.workspace'), chat: t('ui.kind.chat'), terminal: t('ui.kind.terminal') } as const

  function renderRenames(r: RenameState): string {
    const parts: string[] = []
    for (const e of r.log.slice(0, 8)) {
      const state = e.error ? `<span class="attn">${esc(t('ui.rn.failed', { message: e.error }))}</span>` : e.revertedAt ? esc(t('ui.rn.reverted')) : `<button class="link" data-revert="${esc(e.id)}">${esc(t('ui.rn.revert'))}</button>`
      parts.push(`<div class="ren${e.revertedAt || e.error ? ' muted' : ''}">
        <div class="rto">${esc(e.after)}</div>
        <div class="rfrom">${esc(t('ui.rn.was', { name: e.before || t('ui.rn.noName') }))}</div>
        <div class="rmeta2">${esc(KIND_LABEL[e.kind])} · ${esc(e.hostLabel)} · ${fmtClock(e.at)} · ${state}</div>
      </div>`)
    }
    const waiting = r.pending.filter((p) => !r.log.some((e) => e.key === p.key && !e.revertedAt && !e.error))
    for (const p of waiting.slice(0, 6)) {
      parts.push(`<div class="ren pend">
        <div class="rto">${esc(p.after)}</div>
        <div class="rfrom">${esc(t('ui.rn.now', { name: p.before || t('ui.rn.noName') }))}</div>
        <div class="rmeta2">${esc(KIND_LABEL[p.kind])} · ${esc(p.hostLabel)} · ${p.wait ? esc(p.wait) : r.auto ? esc(t('ui.rn.queued')) : `<button class="link" data-rename="${esc(p.key)}">${esc(t('ui.rn.rename'))}</button>`}</div>
      </div>`)
    }
    if (parts.length === 0) return `<p class="none">${esc(t('ui.rn.none'))}</p>`
    return parts.join('')
  }

  /** Сводка модели: «куда движемся», затем по группам. Сбой — честно, с прошлой сводкой и её возрастом. */
  function renderSummary(s: SummaryState | undefined): string {
    if (!s) return ''
    const now = Date.now()
    const btn = `<button class="link" data-summary-now="1" ${s.running ? 'disabled' : ''}>${s.running ? esc(t('ui.sum.updating')) : esc(t('ui.sum.updateNow'))}</button>`
    if (!s.enabled) return `<section class="sum"><h3 class="sum-h">${esc(t('ui.sum.title'))}</h3><p class="none">${esc(t('ui.sum.off'))}</p></section>`
    const meta: string[] = []
    if (s.passAt) meta.push(t('ui.sum.passAt', { time: fmtClock(s.passAt) }))
    if (s.passAt) meta.push(t('ui.sum.read', { read: s.read, changed: s.changed }))
    if (s.tokens !== null) meta.push(t('ui.sum.tokens', { n: fmtTokens(s.tokens) }))
    const parts: string[] = []
    if (s.error) parts.push(`<p class="rd-err">${esc(s.error)}</p>`)
    if (s.text) {
      if (s.error && s.at) parts.push(`<p class="none">${esc(t('ui.sum.previous', { time: fmtClock(s.at), ago: fmtDuration(now - s.at) }))}</p>`)
      parts.push(`<ul class="sum-dir">${s.text.direction.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>`)
      for (const g of s.text.groups) {
        const sec = (title: string, items: string[], cls = '') => (items.length ? `<div class="sum-sec${cls}"><span>${title}</span><ul>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul></div>` : '')
        const inner = sec(t('ui.sum.done'), g.done) + sec(t('ui.sum.stuck'), g.stuck) + sec(t('ui.sum.owner'), g.owner, ' attn')
        if (inner) parts.push(`<div class="sum-g"><h4>${esc(g.name)}</h4>${inner}</div>`)
      }
    } else if (!s.error) {
      parts.push(`<p class="none">${esc(s.running ? t('ui.sum.running') : `${t('ui.sum.none')}${s.nextAt ? ` ${t('ui.sum.first', { time: fmtClock(Math.max(now, s.nextAt)) })}` : ''}`)}</p>`)
    }
    return `<section class="sum"><h3 class="sum-h">${esc(t('ui.sum.title'))}</h3>${parts.join('')}<div class="sum-meta" title="${esc(t('ui.sum.metaTip', { model: s.model, min: s.periodMin }))}">${meta.map(esc).join(' · ')}${meta.length ? ' · ' : ''}${btn}</div></section>`
  }

  function renderDirection(d: Direction, withSummary = false): string {
    const head = withSummary ? `<h3 class="sum-h plan-h">${esc(t('ui.plan.fromFile'))}</h3>` : ''
    const source = `<div class="source">${esc(t('ui.plan.source', { source: d.sourceLabel }))}</div>`
    if (d.plans.length === 0 && !d.summary) {
      return `${head}<p class="none">${esc(t('ui.plan.none'))} ${esc(d.error ?? '')}</p><div class="source">${esc(t('ui.plan.source', { source: d.sourceLabel }))}. ${esc(t('ui.plan.where'))}</div>`
    }
    const summary = d.summary ? `<div class="plan"><p class="goal">${esc(d.summary)}</p></div>` : ''
    return (
      head +
      summary +
      d.plans
        .map((p) => {
          const shown = p.items.slice(0, 5)
          return `<div class="plan" title="${esc(p.file)}">
          <h3>${esc(p.title)}</h3>
          ${p.goal ? `<p class="goal">${esc(p.goal)}</p>` : ''}
          ${shown.length > 0 ? `<ul>${shown.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>` : ''}
          ${p.items.length > shown.length ? `<div class="more">${esc(t('ui.plan.more', { n: p.items.length - shown.length }))}</div>` : ''}
        </div>`
        })
        .join('') +
      source
    )
  }


  function renderFrames(s: Snapshot, l: Layout): void {
    const parts: string[] = []
    if (l.botLane) {
      const r = l.botLane
      parts.push(`<div class="region" style="left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px"><div class="rhead"><span class="rname">${esc(t('ui.bots'))}</span><span class="rmeta">${esc(t('ui.botsMeta'))}</span></div></div>`)
    }
    for (const g of l.groups) {
      const stats = s.groups.find((x) => x.id === g.id)
      const r = g.rect
      const meta = stats
        ? `${esc(t('ui.g.working', { n: stats.working }))}${stats.waiting > 0 ? ` · <span class="attn">${esc(t('ui.g.waiting', { n: stats.waiting }))}</span>` : ''}`
        : ''
      parts.push(`<div class="region" data-frame="${esc(g.id)}" style="left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px">
        <div class="rhead"><span class="rname">${esc(g.name)}</span><span class="rmeta">${meta}</span></div></div>`)
      if (g.looseLabel) parts.push(`<div class="loose" style="left:${g.looseLabel.x}px;top:${g.looseLabel.y}px">${esc(t('ui.loose'))}</div>`)
      if (g.chip) {
        const c = g.chip
        const label = g.expanded ? t('ui.g.hideDone', { n: g.finished }) : t('ui.g.showDone', { n: g.finished })
        parts.push(`<button class="more-btn" data-more="${esc(g.id)}" style="left:${c.x}px;top:${c.y}px;line-height:${c.h}px">${label}</button>`)
      }
    }
    framesEl.innerHTML = parts.join('')
  }

  function nodeHtml(n: SwarmNode): string {
    const label = stateLabel(n)
    const role = n.service ? t('ui.role.service') : n.kind === 'bot' ? t('bot') : n.role === 'orchestrator' && label !== t('st.waitsWorkers') ? t('ui.role.orchestrator') : ''
    const shellName = n.kind === 'bot' && n.shell === 'unknown' ? t('bot') : n.shellLabel
    const ws = n.kind === 'bot' ? '' : n.workspace
    // Токены за сегодня прямо на карточке; у сессий сервера счёта нет — ничего не пишем.
    const tok = n.tokensToday !== null && n.tokensToday > 0 ? fmtTokens(n.tokensToday) : ''
    // Оболочка — значком (название в подсказке и для чтения с экрана), компьютер — словом.
    const icon = n.shell === 'unknown' ? '' : `<span class="shellic" title="${esc(shellName)}">${shellIcon(n.shell, shellName, esc)}</span>`
    const cards = n.session ? shows.countBySession(n.session) : 0
    const cardsHtml = cards ? `<span class="ncards" title="${esc(t('ui.node.cards', { n: cards }))}">${ICON_CARDS}${cards}</span>` : ''
    // A bot: how many chats it has (Home and automation runs) and how many questions wait for the owner.
    const botAsks = n.kind === 'bot' && snap ? snap.asks.filter((a) => a.bot === n.title).length : 0
    const botMeta =
      n.kind === 'bot'
        ? `${n.botChats && n.botChats.length > 1 ? `<span class="bmeta" title="${esc(n.botChats.map((c) => c.title).join('\n'))}">${esc(t('bc.count', { n: n.botChats.length }))}</span>` : ''}${botAsks ? `<span class="bmeta attn" title="${esc(t('bc.questions'))}">${esc(t('ask.count', { n: botAsks }))}</span>` : ''}`
        : ''
    return `<div class="ntop"><span class="mark"></span><span class="state">${esc(label)}</span>${role ? `<span class="role">${role}</span>` : ''}<span class="host">${esc(n.hostLabel || '—')}</span>${icon}</div>
      <div class="ntitle" title="${esc(n.title)}">${esc(n.title)}</div>
      <div class="nmeta">${ws ? `<span class="ws" title="${esc(ws)}">${esc(ws)}</span>` : ''}${botMeta}${cardsHtml}${tok ? `<span class="ntok" title="${esc(t('ui.node.tokToday'))}">${tok}</span>` : ''}<span class="since" data-since="${n.stateSince ?? ''}"></span></div>`
  }

  function renderNodes(s: Snapshot, l: Layout): void {
    const seen = new Set<string>()
    for (const n of s.nodes) {
      const r = l.nodes.get(n.id)
      if (!r) continue
      seen.add(n.id)
      let el = nodeEls.get(n.id)
      const cls = `node s-${n.state}${n.needsYou ? ' needs' : ''}${n.kind === 'bot' ? ' bot' : ''}${n.finished ? ' finished' : ''}${n.service ? ' service' : ''}${pinned === n.id ? ' sel' : ''}`
      const html = nodeHtml(n)
      if (!el) {
        el = document.createElement('div')
        el.dataset.node = n.id
        el.style.transition = 'none'
        el.style.transform = `translate(${r.x}px, ${r.y}px)`
        layer.append(el)
        nodeEls.set(n.id, el)
        requestAnimationFrame(() => el && (el.style.transition = ''))
      }
      if (el.className !== cls) el.className = cls
      if (el.dataset.html !== html) {
        el.innerHTML = html
        el.dataset.html = html
      }
      el.style.transform = `translate(${r.x}px, ${r.y}px)`
    }
    for (const [id, el] of nodeEls) {
      if (!seen.has(id)) {
        el.remove()
        nodeEls.delete(id)
      }
    }
    tickTimes()
  }

  function renderEdges(l: Layout): void {
    const b = l.bounds
    edgesSvg.setAttribute('width', String(b.w + 200))
    edgesSvg.setAttribute('height', String(b.h + 200))
    edgesSvg.innerHTML = l.edges
      .map((e) => {
        const cls = `${e.live ? 'live' : ''} via-${e.via}`
        return `<path class="${cls}" d="${e.d}"/>`
      })
      .join('')
  }

  function tickTimes(): void {
    const now = Date.now()
    for (const el of layer.querySelectorAll<HTMLElement>('[data-since]')) {
      const at = Number(el.dataset.since)
      el.textContent = at ? fmtDuration(now - at) : ''
    }
    for (const el of pop.querySelectorAll<HTMLElement>('[data-dur]')) {
      const at = Number(el.dataset.dur)
      el.textContent = at ? fmtDuration(now - at) : t('unknown')
    }
    if (snap) {
      const ago = Math.max(0, now - snap.at)
      // Время обновления — служебное: только в подсказке кнопки «Обновить».
      const title = t('ui.rereadAgo', { when: ago < 5000 ? t('ui.justNow') : t('ui.ago', { d: fmtDuration(ago) }) })
      for (const b of document.querySelectorAll<HTMLElement>('[data-act="refresh"]')) b.title = title
    }
  }

  // ---------- сжатая карточка ----------

  function popHtml(n: SwarmNode): string {
    // Состояние, оболочка, компьютер, пространство и время в состоянии видны на самом узле — здесь не повторяются.
    const rows: string[] = []
    if (n.task && n.task !== n.title) rows.push(row(t('ui.pop.task'), esc(n.task)))
    if (n.chat && n.chat !== n.task && n.chat !== n.title && n.kind !== 'bot') rows.push(row(t('ui.pop.chat'), esc(n.chat)))
    if (n.lastPrompt) rows.push(row(t('ui.pop.lastPrompt'), esc(n.lastPrompt)))
    if (n.lastReply) rows.push(row(t('ui.pop.lastReply'), esc(n.lastReply)))
    if (n.tool && n.state !== 'done') rows.push(row(t('ui.pop.tool'), `<code>${esc(n.tool)}</code>${n.toolInput ? ` ${esc(n.toolInput)}` : ''}`))
    rows.push(row(t('ui.pop.tokens'), tokensHtml(n)))
    if (n.ownerBot) rows.push(row(t('bc.ownerBot'), esc(n.ownerBot)))
    if (n.kind === 'bot' && n.botChats?.length) rows.push(row(t('bc.chats'), botChatsHtml(n)))
    if (n.kind === 'bot' && snap) {
      const mine = snap.asks.filter((a) => a.bot === n.title)
      if (mine.length > 0) rows.push(row(t('bc.questions'), `<button class="link" data-asks="1">${esc(t('ask.count', { n: mine.length }))}</button>`))
    }
    if (n.kind === 'bot' && snap) {
      const cards = snap.botCards.filter((c) => c.bot === n.title)
      if (cards.length > 0) {
        rows.push(
          row(
            t('ui.pop.openCards'),
            cards
              .slice(0, 5)
              .map((c) => `${esc(statusLabel(c.status))}: ${esc(c.title)}`)
              .join('<br>')
          )
        )
      }
    }
    const link = n.parentId && snap ? snap.nodes.find((x) => x.id === n.parentId) : null
    if (link) rows.push(row(t('ui.pop.parent'), `${esc(link.title)} (${n.parentVia === 'dispatch' ? esc(t('ui.pop.viaDispatch')) : esc(t('ui.pop.viaPane'))})`))
    if (snap) {
      const other = (e: { from: string; to: string }) => snap!.nodes.find((x) => x.id === (e.from === n.id ? e.to : e.from))
      const mail = snap.edges.filter((e) => e.via === 'mail' && (e.from === n.id || e.to === n.id))
      if (mail.length > 0) rows.push(row(t('ui.pop.mail'), mail.map((e) => `${esc(other(e)?.title ?? '?')}: ${esc(t('ui.pop.letters', { n: e.count ?? 0 }))}`).join('<br>')))
      const manual = snap.edges.filter((e) => e.via === 'manual' && (e.from === n.id || e.to === n.id))
      if (manual.length > 0) {
        rows.push(
          row(
            t('ui.pop.pinned'),
            manual.map((e) => `${esc(other(e)?.title ?? '?')} <button class="link" data-unpin="1" data-a="${esc(e.from)}" data-b="${esc(e.to)}">${esc(t('ui.pop.unpin'))}</button>`).join('<br>')
          )
        )
      }
    }
    return `<h4>${esc(n.title)}</h4>
      ${n.needsYou && n.needsReason ? `<div class="reason">${esc(n.needsReason)}</div>` : ''}
      ${n.host !== 'local' && !n.session ? `<div class="srv">${serverHint(n)}</div>` : ''}
      <dl>${rows.join('')}</dl>
      <div class="pbtns">${n.session && shows.countBySession(n.session) ? `<button class="open" data-cards="1"><span>${esc(t('ui.pop.agentCards', { n: shows.countBySession(n.session) }))}</span>${ICON_CARDS}</button>` : ''}${n.session ? `<button class="open" data-read="1"><span>${esc(t('ui.pop.read'))}</span>${ICON_READ}</button>` : ''}${n.host === 'local' || !n.session ? `<button class="open" data-open="1"><span>${esc(t('ui.pop.open'))}</span>${ICON_OPEN}</button>` : ''}</div>
      <div class="pactions"><button class="link" data-link="${esc(n.id)}">${esc(t('ui.pop.pin'))}</button></div>`
  }

  const row = (k: string, v: string) => `<div><dt>${k}</dt><dd>${v}</dd></div>`

  /** A bot's chats: name, state of a running one, when it was last active; a click opens the chat in Orca. */
  function botChatsHtml(n: SwarmNode): string {
    const chats = n.botChats ?? []
    const now = Date.now()
    const shown = chats.slice(0, 8)
    const lines = shown.map((c) => {
      const name = c.home ? `${t('bc.home')}${c.title && c.title !== 'Home' && c.title !== n.title ? ` · ${c.title}` : ''}` : c.title || '—'
      const st = c.state && c.state !== 'done' ? ` · <span class="${c.state === 'waiting' ? 'attn' : ''}">${esc(t(c.state === 'waiting' ? 'bc.st.waiting' : 'bc.st.working'))}</span>` : ''
      const when = c.lastActivityAt ? ` · ${esc(t('bc.active', { ago: fmtDuration(Math.max(0, now - c.lastActivityAt)) }))}` : ''
      return `<button class="link" data-chat="${esc(c.id)}" title="${esc(t('bc.open'))}">${esc(name)}</button>${st}<span class="muted">${when}</span>`
    })
    if (chats.length > shown.length) lines.push(`<span class="muted">${esc(t('bc.more', { n: chats.length - shown.length }))}</span>`)
    return lines.join('<br>')
  }

  function tokensHtml(n: SwarmNode): string {
    if (n.tokens === null) {
      if (n.host !== 'local') return esc(t('ui.tok.server', { host: n.hostLabel }))
      if (n.shell === 'antigravity') return esc(t('ui.tok.agy'))
      return esc(t('ui.tok.noSession'))
    }
    // За сегодня — на самом узле; здесь только всего за сессию.
    return `<b data-tok="total:${esc(n.id)}">${fmtTokens(shownTok(`total:${n.id}`, n.tokens))}</b> ${esc(t('ui.tok.whole'))}`
  }

  /** Что произойдёт по клику на серверную сессию и что делать, если не откроется. */
  function serverHint(n: SwarmNode): string {
    const where = esc(t('ui.where', { project: n.project ?? t('w.project'), workspace: n.workspace, host: n.hostLabel }))
    return n.open.terminal
      ? `${esc(t('ui.remoteTab', { host: n.hostLabel }))} ${where}.`
      : `${esc(t('ui.remoteChat', { host: n.hostLabel }))} ${where}.`
  }

  // ---------- токены: плавный рост без мигания ----------

  const tokShown = new Map<string, number>()
  const tokTarget = new Map<string, number>()
  let tokFrame = 0
  let tokLast = 0

  function shownTok(key: string, value: number): number {
    if (!tokShown.has(key)) tokShown.set(key, value)
    return tokShown.get(key) as number
  }

  function setTok(key: string, value: number): void {
    if (!tokShown.has(key)) tokShown.set(key, value)
    tokTarget.set(key, value)
    if (!tokFrame) {
      tokLast = performance.now()
      tokFrame = requestAnimationFrame(stepTok)
    }
  }

  function stepTok(t: number): void {
    const dt = Math.min(100, t - tokLast)
    tokLast = t
    let moving = false
    for (const [key, target] of tokTarget) {
      const cur = tokShown.get(key) ?? target
      if (cur === target) continue
      // Догоняем цель примерно за секунду, без скачков вниз.
      const next = target < cur ? target : Math.abs(target - cur) < 1 ? target : cur + (target - cur) * Math.min(1, dt / 260)
      tokShown.set(key, next)
      if (next !== target) moving = true
      const text = fmtTokens(next)
      for (const el of document.querySelectorAll<HTMLElement>(`[data-tok="${globalThis.CSS.escape(key)}"]`)) if (el.textContent !== text) el.textContent = text
    }
    tokFrame = moving ? requestAnimationFrame(stepTok) : 0
  }

  function showPop(n: SwarmNode, pin: boolean): void {
    const r = lay?.nodes.get(n.id)
    if (!r) return
    pop.innerHTML = popHtml(n)
    if (n.tokens !== null) setTok(`total:${n.id}`, n.tokens)
    if (n.tokensToday !== null) setTok(`today:${n.id}`, n.tokensToday)
    pop.dataset.node = n.id
    pop.className = `pop show${n.needsYou ? ' needs' : ''}`
    const sx = r.x * view.k + view.x
    const sy = r.y * view.k + view.y
    const W = stage.clientWidth
    const H = stage.clientHeight
    let left = sx + r.w * view.k + 14
    if (left + 380 > W - 8) left = sx - 380 - 14
    if (left < 8) left = Math.min(W - 388, Math.max(8, sx))
    const ph = pop.offsetHeight || 300
    let top = Math.max(8, Math.min(sy - 6, H - ph - 8))
    if (left === Math.min(W - 388, Math.max(8, sx))) top = Math.min(H - ph - 8, sy + r.h * view.k + 12)
    pop.style.left = `${Math.round(left)}px`
    pop.style.top = `${Math.round(Math.max(8, top))}px`
    if (pin) {
      pinned = n.id
      for (const [id, el] of nodeEls) el.classList.toggle('sel', id === n.id)
    }
    tickTimes()
  }

  function hidePop(force = false): void {
    if (pinned && !force) return
    pinned = null
    pop.className = 'pop'
    pop.dataset.node = ''
    for (const el of nodeEls.values()) el.classList.remove('sel')
  }

  layer.addEventListener('pointerover', (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-node]')
    if (!el || pinned || dragging) return
    if (hideTimer) clearTimeout(hideTimer)
    if (hoverTimer) clearTimeout(hoverTimer)
    hoverTimer = setTimeout(() => {
      const n = snap?.nodes.find((x) => x.id === el.dataset.node)
      if (n) showPop(n, false)
    }, 220)
  })
  layer.addEventListener('pointerout', (e) => {
    const to = (e as PointerEvent).relatedTarget as HTMLElement | null
    if (to && (to.closest('[data-node]') || to.closest('#pop'))) return
    if (hoverTimer) clearTimeout(hoverTimer)
    hideTimer = setTimeout(() => hidePop(), 200)
  })
  pop.addEventListener('pointerenter', () => hideTimer && clearTimeout(hideTimer))
  pop.addEventListener('pointerleave', () => {
    if (!pinned) hideTimer = setTimeout(() => hidePop(), 200)
  })
  pop.addEventListener('click', (e) => {
    const el = e.target as HTMLElement
    const linkBtn = el.closest<HTMLElement>('[data-link]')
    if (linkBtn) {
      linkFrom = linkBtn.dataset.link ?? null
      hidePop(true)
      toast(t('ui.pickSecond'), false, 60_000)
      stage.classList.add('linking')
      return
    }
    const unpin = el.closest<HTMLElement>('[data-unpin]')
    if (unpin) {
      void pinLink(unpin.dataset.a ?? '', unpin.dataset.b ?? '', false)
      return
    }
    const id = pop.dataset.node
    if (!id) return
    if (el.closest('[data-asks]')) return setView('asks')
    const chat = el.closest<HTMLElement>('[data-chat]')
    if (chat) {
      const n = snap?.nodes.find((x) => x.id === id)
      if (n) void openBotChat(n.title, chat.dataset.chat ?? null)
      return
    }
    if (el.closest('[data-read]')) return openReader(id)
    if (el.closest('[data-cards]')) {
      const n = snap?.nodes.find((x) => x.id === id)
      if (n?.session) {
        hidePop(true)
        shows.filterBySession(n.session, n.title)
        activeView = 'feed'
        app.classList.add('on-shows')
        renderViews()
      }
      return
    }
    if (el.closest('[data-open]')) void openNode(id)
  })

  async function pinLink(a: string, b: string, on: boolean): Promise<void> {
    try {
      snap = await orca.plugin.request('swarm.pin', { a, b, on })
      render()
      toast(on ? t('ui.pinned') : t('ui.unpinned'), false)
    } catch (err) {
      toast(t('err.failed', { message: (err as Error).message }), true)
    }
  }

  function endLinking(): void {
    linkFrom = null
    stage.classList.remove('linking')
    $('toast').className = 'toast'
  }

  /** Показать узел на холсте с открытой карточкой. */
  function focusNode(id: string): void {
    if (!snap || !lay) return
    const n = snap.nodes.find((x) => x.id === id)
    const r = lay.nodes.get(id)
    if (!n) return
    if (r) {
      userMoved = true
      fitRect(r.x - 340, r.y - 160, r.w + 1100, r.h + 520, 1)
    }
    pinned = id
    showPop(n, true)
  }

  async function openBotChat(bot: string, chatId: string | null): Promise<void> {
    toast(t('ui.opening'), false)
    try {
      const r = await orca.plugin.request('swarm.openBotChat', { bot, chatId })
      toast(r.message, !r.ok, r.ok ? 3000 : 8000)
    } catch (e) {
      toast(t('w.openFailed', { message: (e as Error).message }), true)
    }
  }

  async function openNode(id: string): Promise<void> {
    const n = snap?.nodes.find((x) => x.id === id)
    // A bot opens in its home with its Home chat (a bot without a session in `ps` has no workspace of its own on the node).
    if (n?.kind === 'bot' && n.host === 'local') return openBotChat(n.title, n.botChats?.find((c) => c.home)?.id ?? n.botChats?.[0]?.id ?? null)
    toast(t('ui.opening'), false)
    try {
      const r = await orca.plugin.request('swarm.open', { nodeId: id })
      toast(r.message, !r.ok, r.ok && n?.host === 'local' ? 3000 : 14_000)
    } catch (e) {
      toast(t('w.openFailed', { message: (e as Error).message }), true)
    }
  }

  let toastTimer: ReturnType<typeof setTimeout> | null = null
  function toast(text: string, bad: boolean, ms?: number): void {
    const el = $('toast')
    el.textContent = text
    el.className = `toast show${bad ? ' bad' : ''}`
    if (toastTimer) clearTimeout(toastTimer)
    toastTimer = setTimeout(() => (el.className = 'toast'), ms ?? (bad ? 6000 : 2500))
  }

  // ---------- панорама и зум ----------

  function apply(): void {
    world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.k})`
    // Издалека подписи крупнее, а второстепенное прячется: название читается при любом масштабе.
    // Совсем издалека (far2) узел показывает только отметку, оболочку и название — зато крупно.
    const far2 = view.k < 0.41
    const tz = far2 ? Math.min(2.2, 0.64 / view.k) : Math.min(1.55, Math.max(1, 0.64 / view.k))
    world.style.setProperty('--tz', tz.toFixed(3))
    world.classList.toggle('far', view.k < 0.58)
    world.classList.toggle('far2', far2)
    $('pct').textContent = `${Math.round(view.k * 100)}%`
    if (pinned && snap) {
      const n = snap.nodes.find((x) => x.id === pinned)
      if (n) showPop(n, true)
    }
  }

  function zoomAt(factor: number, cx: number, cy: number): void {
    userMoved = true
    Object.assign(view, zoomView(view, factor, cx, cy, 0.15, 2))
    apply()
  }

  function fitRect(x: number, y: number, w: number, h: number, maxK = 1.1): void {
    const W = stage.clientWidth || 1200
    const H = stage.clientHeight || 800
    const padL = 48
    const padX = 48
    const padTop = 36
    const padBottom = 76 // место под легенду и кнопки масштаба
    const k = Math.min(maxK, Math.max(0.15, Math.min((W - padL - padX) / Math.max(1, w), (H - padTop - padBottom) / Math.max(1, h))))
    view.k = k
    view.x = padL + Math.max(0, (W - padL - padX - w * k) / 2) - x * k
    view.y = padTop + Math.max(0, (H - padTop - padBottom - h * k) / 2) - y * k
    apply()

  }

  function fit(): void {
    if (!lay) return
    const b = lay.bounds
    fitRect(b.x, b.y, b.w, b.h)
  }

  let dragging = false
  let moved = false
  let start = { x: 0, y: 0, vx: 0, vy: 0 }
  stage.addEventListener('pointerdown', (e) => {
    const el = e.target as HTMLElement
    if (el.closest('#pop') || el.closest('.zoom') || el.closest('.more-btn') || el.closest('#reader')) return
    dragging = true
    moved = false
    start = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y }
    stage.setPointerCapture(e.pointerId)
  })
  stage.addEventListener('pointermove', (e) => {
    if (!dragging) return
    const dx = e.clientX - start.x
    const dy = e.clientY - start.y
    if (!moved && Math.hypot(dx, dy) < 4) return
    if (!moved) {
      moved = true
      userMoved = true
      stage.classList.add('drag')
      if (!pinned) hidePop()
    }
    view.x = start.vx + dx
    view.y = start.vy + dy
    apply()
  })
  stage.addEventListener('pointerup', (e) => {
    if (!dragging) return
    dragging = false
    stage.classList.remove('drag')
    if (moved) return
    // Клик без сдвига: по узлу — закрепить сжатую карточку, по пустому месту — закрыть.
    const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null
    const nodeEl = el?.closest<HTMLElement>('[data-node]')
    if (nodeEl && nodeEl.dataset.node && linkFrom) {
      const a = linkFrom
      const b = nodeEl.dataset.node
      endLinking()
      if (a !== b) void pinLink(a, b, true)
      return
    }
    if (nodeEl && nodeEl.dataset.node) {
      const n = snap?.nodes.find((x) => x.id === nodeEl.dataset.node)
      if (n) {
        // Второй клик: локальную — открыть в Orca, серверную — читать здесь (в окне этого компьютера Orca её не покажет).
        if (pinned === n.id) {
          if (n.host !== 'local' && n.session) openReader(n.id)
          else void openNode(n.id)
        } else showPop(n, true)
      }
      return
    }
    hidePop(true)
  })
  // Wheel over the canvas: only zoom, toward the cursor (editor/wheel.ts). Panels inside keep their own scrolling.
  stage.addEventListener(
    'wheel',
    (e) => {
      const rect = stage.getBoundingClientRect()
      stageWheel(e, insideScrollable(e.target as Element, stage), (f) => zoomAt(f, e.clientX - rect.left, e.clientY - rect.top))
    },
    { passive: false }
  )
  // ---------- обрамление: полоса сверху и выдвижная панель ----------
  // Крупные числа и разделы — в полосе; раздел открывается панелью поверх холста слева.

  let activePane: PaneId | null = null

  function badge(id: PaneId, s: Snapshot | null): string {
    if (!s) return ''
    if (id === 'renames') {
      const n = s.renames.pending.length
      return n ? `<i class="nb">${n}</i>` : ''
    }
    return ''
  }

  function renderNav(s: Snapshot | null): void {
    $('navs').innerHTML = PANES.map(
      (p) =>
        `<button class="navb${activePane === p.id ? ' on' : ''}" data-pane-btn="${p.id}" title="${esc(p.title)}" aria-pressed="${activePane === p.id}">${PANE_ICON[p.id]}<span>${esc(p.short)}</span>${badge(p.id, s)}</button>`
    ).join('')
  }

  function placePanes(): void {
    const store = $('panes')
    const body = $('dockBody')
    for (const pane of [...body.querySelectorAll<HTMLElement>('.pane')]) store.append(pane)
    if (activePane) {
      const pane = $(`pane-${activePane}`)
      body.append(pane)
      $('dockTitle').textContent = PANES.find((p) => p.id === activePane)?.title ?? ''
      const tools = pane.querySelector('.pane-tools')
      $('dockTools').innerHTML = ''
      if (tools && tools.childElementCount) $('dockTools').append(...tools.childNodes)
    }
    app.classList.toggle('dock-open', activePane !== null)
    renderNav(snap)
  }

  /** Инструменты заголовка (выключатель «сам») живут в шапке панели, пока она открыта; при закрытии — обратно. */
  function returnTools(): void {
    const tools = $('dockTools')
    if (!tools.childElementCount) return
    const pane = $('dockBody').querySelector('.pane') ?? (activePane ? $(`pane-${activePane}`) : null)
    pane?.querySelector('.pane-tools')?.append(...tools.childNodes)
  }

  function openPane(id: PaneId | null): void {
    returnTools()
    activePane = activePane === id ? null : id
    if (activePane === 'account') sw.show()
    placePanes()
  }

  app.addEventListener('click', (e) => {
    const el = e.target as HTMLElement
    const pb = el.closest<HTMLElement>('[data-pane-btn]')
    if (pb) return openPane(pb.dataset.paneBtn as PaneId)
    const vt = el.closest<HTMLElement>('[data-view]')
    if (vt) return setView(vt.dataset.view as ViewId)
    const act = el.closest<HTMLElement>('[data-act]')
    if (act?.dataset.act === 'fit') {
      userMoved = false
      fit()
      return
    }
    if (act?.dataset.act === 'refresh') {
      toast(t('ui.rereading'), false)
      void load(true)
      void shows.load(true)
      return
    }
    const dm = el.closest<HTMLElement>('[data-demo]')
    if (dm) {
      void orca.plugin
        .request('swarm.demo', { on: dm.dataset.demo === '1' })
        .then(() => {
          fitted = false
          userMoved = false
          void load(true)
          void shows.load(true)
        })
        .catch((err) => toast(t('err.failed', { message: (err as Error).message }), true))
      return
    }
    if (el.closest('[data-summary-now]')) {
      toast(t('ui.sum.starting'), false)
      void orca.plugin
        .request('swarm.summaryNow', {})
        .then((r) => {
          toast(r.message, !r.ok, r.ok ? 3000 : 10_000)
          void load()
        })
        .catch((err) => toast(t('err.failed', { message: (err as Error).message }), true))
      void load()
      return
    }
    const k = el.closest<HTMLElement>('[data-kpi-act]')
    if (k?.dataset.kpiAct === 'usage') return openPane('usage')
    if (k?.dataset.kpiAct === 'needs' && shows.waiting() > 0) return setView('desk')
    if (k?.dataset.kpiAct === 'needs' && snap) {
      if (activeView !== 'canvas') setView('canvas')
      const n = snap.nodes.find((x) => x.needsYou && x.kind !== 'bot') ?? snap.nodes.find((x) => x.needsYou)
      if (n) focusNode(n.id)
    }
  })
  $('dockClose').addEventListener('click', () => openPane(activePane))
  $('legendBtn').addEventListener('click', () => {
    const on = !$('legend').classList.contains('show')
    $('legend').classList.toggle('show', on)
    $('legendBtn').setAttribute('aria-expanded', String(on))
  })
  placePanes()

  $('zin').addEventListener('click', () => zoomAt(1.2, stage.clientWidth / 2, stage.clientHeight / 2))
  $('zout').addEventListener('click', () => zoomAt(1 / 1.2, stage.clientWidth / 2, stage.clientHeight / 2))
  window.addEventListener('keydown', (e) => {
    if (shows.onKey(e)) return
    if (e.key === 'Escape') {
      if (sw.isModalOpen()) return sw.close()
      if (reader.isOpen()) return reader.close()
      if (linkFrom) endLinking()
      else if (!pinned && activePane) openPane(activePane)
      hidePop(true)
    }
    if (activeView === 'canvas' && (e.key === '0' || e.key === 'f') && !(e.target as HTMLElement).closest('input,select,textarea,#reader,.modal')) fit()
  })

  framesEl.addEventListener('pointerdown', (e) => {
    const more = (e.target as HTMLElement).closest<HTMLElement>('[data-more]')
    if (!more) return
    e.stopPropagation()
    const id = more.dataset.more as string
    if (expanded.has(id)) expanded.delete(id)
    else expanded.add(id)
    render()
  })

  // ---------- переименования ----------

  $('renames').addEventListener('click', async (e) => {
    const el = e.target as HTMLElement
    const rev = el.closest<HTMLElement>('[data-revert]')
    const now = el.closest<HTMLElement>('[data-rename]')
    try {
      if (rev) {
        const r = await orca.plugin.request('swarm.revertRename', { id: rev.dataset.revert as string })
        toast(r.message, !r.ok)
      } else if (now) {
        const r = await orca.plugin.request('swarm.renameNow', { key: now.dataset.rename as string })
        toast(r.message, !r.ok)
      } else return
      await load()
    } catch (err) {
      toast(t('err.failed', { message: (err as Error).message }), true)
    }
  })
  $('autoRename').addEventListener('change', async (e) => {
    const on = (e.target as HTMLInputElement).checked
    try {
      snap = await orca.plugin.request('swarm.setAutoRename', { on })
      render()
      toast(on ? t('ui.rn.autoOn') : t('ui.rn.autoOff'), false)
    } catch (err) {
      toast(t('err.failed', { message: (err as Error).message }), true)
    }
  })

  // ---------- настройка групп ----------
  // Состав групп виден рамками на холсте, поэтому панель — только настройка.
  // `editing` — владелец уже что-то поменял: свежий снимок не затирает правку.

  let draft: GroupConfig[] = []
  function drawEditorIntro(): void {
    if (!snap) return
    draft = snap.groups.map((g) => ({ id: g.id, name: g.name, projects: [...g.projects] }))
    drawEditor()
  }
  function closeEditor(): void {
    editing = false
    drawEditorIntro()
  }

  function drawEditor(): void {
    const projects = [...new Set([...(snap?.projects ?? []), ...draft.flatMap((g) => g.projects)])].sort((a, b) => a.localeCompare(b))
    const groupOfProject = (p: string) => draft.find((g) => g.projects.includes(p))?.id ?? 'other'
    const hosts = (p: string) => [...new Set((snap?.nodes ?? []).filter((n) => n.project === p).map((n) => n.hostLabel))].join(', ')
    $('groups').innerHTML = `<div class="gedit">
      <label>${esc(t('ui.gr.names'))}</label>
      ${draft
        .map(
          (g, i) => `<div class="pair"><input data-gname="${i}" value="${esc(g.name)}" ${g.id === 'other' ? `disabled title="${esc(t('ui.gr.otherTip'))}"` : ''} />
          ${g.id === 'other' ? '' : `<button class="btn quiet" data-gdel="${i}">${esc(t('ui.gr.delete'))}</button>`}</div>`
        )
        .join('')}
      <button class="btn quiet" id="gadd">${esc(t('ui.gr.add'))}</button>
      <label>${esc(t('ui.gr.projects'))}</label>
      ${projects
        .map(
          (p) => `<div class="proj"><span title="${esc(hosts(p))}">${esc(p)}</span>
          <select data-proj="${esc(p)}">${draft
            .map((g) => `<option value="${esc(g.id)}" ${groupOfProject(p) === g.id ? 'selected' : ''}>${esc(g.name)}</option>`)
            .join('')}</select></div>`
        )
        .join('')}
      <div class="actions"><button class="btn" id="gsave">${esc(t('save'))}</button><button class="btn quiet" id="gcancel">${esc(t('cancel'))}</button></div>
    </div>`
  }

  $('groups').addEventListener('input', (e) => {
    const el = e.target as HTMLInputElement
    if (el.dataset.gname) {
      editing = true
      draft[Number(el.dataset.gname)].name = el.value
    }
  })
  $('groups').addEventListener('change', (e) => {
    const el = e.target as HTMLSelectElement
    const p = el.dataset.proj
    if (!p) return
    editing = true
    for (const g of draft) g.projects = g.projects.filter((x) => x !== p)
    const target = draft.find((g) => g.id === el.value)
    if (target && target.id !== 'other') target.projects.push(p)
  })
  $('groups').addEventListener('click', async (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('button')
    if (!el) return
    if (el.id === 'gadd') {
      editing = true
      draft.splice(draft.length - 1, 0, { id: `g${Date.now().toString(36)}`, name: t('group.new'), projects: [] })
      drawEditor()
    } else if (el.dataset.gdel) {
      editing = true
      draft.splice(Number(el.dataset.gdel), 1)
      drawEditor()
    } else if (el.id === 'gcancel') {
      closeEditor()
    } else if (el.id === 'gsave') {
      try {
        snap = await orca.plugin.request('swarm.setGroups', { groups: draft })
        closeEditor()
        fitted = false
        render()
        toast(t('ui.gr.saved'), false)
      } catch (err) {
        toast(t('ui.gr.saveFailed', { message: (err as Error).message }), true)
      }
    }
  })

  // Размер вкладки меняется (открытие, боковые панели Orca): пока владелец не двигал холст — вписываем заново.
  new ResizeObserver(() => {
    if (!snap) return
    if (!userMoved) {
      render()
      fit()
    } else apply()
  }).observe(stage)
  apply()

  // Section buttons lose their labels only when the top bar does not fit (measured, not a fixed width).
  const bar = $('bar')
  const fitBar = (): void => {
    bar.classList.remove('tight')
    if (bar.scrollWidth > bar.clientWidth + 1) bar.classList.add('tight')
  }
  new ResizeObserver(fitBar).observe(bar)
  new MutationObserver(fitBar).observe(bar, { childList: true, subtree: true, characterData: true })

  // Limit forecast and the cost of a result (editor/limitcost.ts).
  installLimitCost({
    app,
    pop,
    snap: () => snap,
    openSwitch: () => {
      if (activeView !== 'canvas') setView('canvas')
      if (activePane !== 'account') openPane('account')
    },
    closePane: () => {
      if (activePane) openPane(activePane)
    },
    focus: (id) => {
      if (activeView !== 'canvas') setView('canvas')
      focusNode(id)
    }
  })
}
