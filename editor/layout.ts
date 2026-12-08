// Раскладка холста: боты сверху, группы рамками, внутри деревья «оркестратор → воркеры».
// Чистая функция без DOM, проверяется тестами.
import type { Snapshot, SwarmNode } from '../src/protocol'

export const CARD_W = 312
export const CARD_H = 156
export const GAP_X = 28
export const GAP_Y = 70
const PAD = 28
const HEADER = 66
const CHIP_H = 40
const LOOSE_LABEL = 34
const GROUP_GAP = 72
const BOT_LANE_GAP = 150

export type Rect = { x: number; y: number; w: number; h: number }

export type GroupBox = {
  id: string
  name: string
  rect: Rect
  /** Кнопка «закончили: N» / «скрыть законченные». */
  chip: Rect | null
  finished: number
  expanded: boolean
  /** Подпись над агентами без записанной связи. */
  looseLabel: { x: number; y: number } | null
  live: number
}

/** Обход для воркера во втором и следующих рядах сетки: вниз, вдоль ствола слева, к ряду. */
type Route = { trunkX: number; busY: number; topY: number }

export type EdgePath = { from: string; to: string; d: string; live: boolean; via: string }

export type Layout = {
  nodes: Map<string, Rect>
  groups: GroupBox[]
  botLane: Rect | null
  edges: EdgePath[]
  bounds: Rect
}

export function layout(s: Snapshot, expanded: ReadonlySet<string>, maxRowWidth = 4200, leafCols = Number.POSITIVE_INFINITY): Layout {
  const nodes = new Map<string, Rect>()
  const routes = new Map<string, Route>()
  const byId = new Map(s.nodes.map((n) => [n.id, n]))
  const isVisible = (n: SwarmNode) => n.kind === 'bot' || !n.finished || expanded.has(n.groupId)

  // Группы рядами слева направо.
  const boxes: GroupBox[] = []
  let cursorX = 0
  let cursorY = 0
  let rowH = 0
  const groupsTop: { box: GroupBox; place: (ox: number, oy: number) => void }[] = []

  for (const g of s.groups) {
    const members = s.nodes.filter((n) => n.groupId === g.id && n.kind !== 'bot')
    if (members.length === 0) continue
    const visible = members.filter(isVisible)
    const finished = members.filter((n) => n.finished).length
    const isOpen = expanded.has(g.id)
    const inner = arrangeGroup(visible, byId, leafCols)
    const contentW = Math.max(inner.w, CARD_W * 1.4)
    const w = contentW + PAD * 2
    const chipRoom = finished > 0 ? CHIP_H + 18 : 0
    const h = HEADER + inner.h + (inner.h > 0 ? 24 : 0) + chipRoom + PAD
    if (cursorX > 0 && cursorX + w > maxRowWidth) {
      cursorX = 0
      cursorY += rowH + GROUP_GAP
      rowH = 0
    }
    const box: GroupBox = {
      id: g.id,
      name: g.name,
      rect: { x: cursorX, y: cursorY, w, h },
      chip: null,
      finished,
      expanded: isOpen,
      looseLabel: null,
      live: visible.filter((n) => !n.finished).length
    }
    const ox = cursorX + PAD + (contentW - inner.w) / 2
    const oy = cursorY + HEADER
    groupsTop.push({
      box,
      place: (dx, dy) => {
        for (const [id, r] of inner.pos) nodes.set(id, { x: r.x + ox + dx, y: r.y + oy + dy, w: CARD_W, h: CARD_H })
        for (const [id, rt] of inner.routes) routes.set(id, { trunkX: rt.trunkX + ox + dx, busY: rt.busY + oy + dy, topY: rt.topY + oy + dy })
        if (inner.looseLabelY !== null) box.looseLabel = { x: ox + dx, y: oy + dy + inner.looseLabelY }
        if (finished > 0) {
          box.chip = { x: box.rect.x + dx + PAD, y: box.rect.y + dy + h - PAD - CHIP_H, w: Math.min(260, w - PAD * 2), h: CHIP_H }
        }
        box.rect = { ...box.rect, x: box.rect.x + dx, y: box.rect.y + dy }
      }
    })
    boxes.push(box)
    cursorX += w + GROUP_GAP
    rowH = Math.max(rowH, h)
  }
  const groupsW = Math.max(0, ...boxes.map((b) => b.rect.x + b.rect.w))

  // Боты — одной полосой над группами, по центру.
  const bots = s.nodes.filter((n) => n.kind === 'bot')
  let botLane: Rect | null = null
  let groupsDy = 0
  if (bots.length > 0) {
    const laneInnerW = bots.length * CARD_W + (bots.length - 1) * GAP_X
    const laneW = laneInnerW + PAD * 2
    const laneX = Math.max(0, (groupsW - laneW) / 2)
    botLane = { x: laneX, y: 0, w: laneW, h: HEADER + CARD_H + PAD }
    bots.forEach((b, i) => nodes.set(b.id, { x: laneX + PAD + i * (CARD_W + GAP_X), y: HEADER, w: CARD_W, h: CARD_H }))
    groupsDy = botLane.h + BOT_LANE_GAP
  }
  for (const g of groupsTop) g.place(0, groupsDy)

  // Контейнер узла: полоса ботов или рамка группы.
  const containerOf = (id: string): Rect | null => {
    const n = byId.get(id)
    if (!n) return null
    if (n.kind === 'bot') return botLane
    return boxes.find((b) => b.id === n.groupId)?.rect ?? null
  }
  const frames = [...boxes.map((b) => b.rect), ...(botLane ? [botLane] : [])]
  const edges: EdgePath[] = []
  for (const e of s.edges) {
    const a = nodes.get(e.from)
    const b = nodes.get(e.to)
    if (!a || !b) continue
    const child = byId.get(e.to)
    const ca = containerOf(e.from)
    const cb = containerOf(e.to)
    const others = frames.filter((f) => f !== ca && f !== cb)
    // Гребень — только для дерева «кто кого запустил»; переписка и ручные связи идут кривой.
    const rt = e.via === 'pane' || e.via === 'dispatch' ? routes.get(e.to) : undefined
    const direct = rt ? comb(a, b, rt) : curve(a, b)
    const blocked = ca && cb && ca !== cb && others.some((f) => curveHits(a, b, f))
    const d = blocked ? corridor(a, b, ca as Rect, cb as Rect, frames) : direct
    const tree = e.via === 'pane' || e.via === 'dispatch'
    edges.push({ from: e.from, to: e.to, d, live: tree && (child?.state === 'working' || Boolean(child?.needsYou)), via: e.via })
  }

  const all: Rect[] = [...boxes.map((b) => b.rect), ...(botLane ? [botLane] : [])]
  const minX = Math.min(0, ...all.map((r) => r.x))
  const minY = Math.min(0, ...all.map((r) => r.y))
  const maxX = Math.max(1, ...all.map((r) => r.x + r.w))
  const maxY = Math.max(1, ...all.map((r) => r.y + r.h))
  return { nodes, groups: boxes, botLane, edges, bounds: { x: minX, y: minY, w: maxX - minX, h: maxY - minY } }
}

function curve(a: Rect, b: Rect): string {
  const x1 = a.x + a.w / 2
  const y1 = a.y + a.h
  const x2 = b.x + b.w / 2
  const y2 = b.y
  const dy = Math.max(46, Math.abs(y2 - y1) * 0.5)
  return `M ${r(x1)} ${r(y1)} C ${r(x1)} ${r(y1 + dy)}, ${r(x2)} ${r(y2 - dy)}, ${r(x2)} ${r(y2)}`
}
const r = (n: number) => Math.round(n * 10) / 10

function comb(a: Rect, b: Rect, rt: Route): string {
  const x1 = a.x + a.w / 2
  const y1 = a.y + a.h
  const x2 = b.x + b.w / 2
  return roundedPath(
    [
      [x1, y1],
      [x1, rt.busY],
      [rt.trunkX, rt.busY],
      [rt.trunkX, rt.topY],
      [x2, rt.topY],
      [x2, b.y]
    ],
    14
  )
}

function curvePoint(a: Rect, b: Rect, t: number): { x: number; y: number } {
  const x1 = a.x + a.w / 2
  const y1 = a.y + a.h
  const x2 = b.x + b.w / 2
  const y2 = b.y
  const dy = Math.max(46, Math.abs(y2 - y1) * 0.5)
  const u = 1 - t
  return {
    x: u * u * u * x1 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x2,
    y: u * u * u * y1 + 3 * u * u * t * (y1 + dy) + 3 * u * t * t * (y2 - dy) + t * t * t * y2
  }
}

function curveHits(a: Rect, b: Rect, f: Rect): boolean {
  for (let i = 1; i < 24; i++) {
    const p = curvePoint(a, b, i / 24)
    if (p.x > f.x && p.x < f.x + f.w && p.y > f.y && p.y < f.y + f.h) return true
  }
  return false
}

/** Связь между рамками, которой мешают другие рамки: вниз в коридор, вдоль края, вниз к цели. */
function corridor(a: Rect, b: Rect, ca: Rect, cb: Rect, frames: Rect[]): string {
  const x1 = a.x + a.w / 2
  const y1 = a.y + a.h
  const x2 = b.x + b.w / 2
  const y2 = b.y
  const yA = ca.y + ca.h + 36
  const yB = cb.y - 32
  const left = Math.min(...frames.map((f) => f.x)) - 40
  const right = Math.max(...frames.map((f) => f.x + f.w)) + 40
  const xG = Math.abs(x1 - left) + Math.abs(x2 - left) <= Math.abs(x1 - right) + Math.abs(x2 - right) ? left : right
  const pts = [
    [x1, y1],
    [x1, yA],
    [xG, yA],
    [xG, yB],
    [x2, yB],
    [x2, y2]
  ]
  return roundedPath(pts, 18)
}

function roundedPath(pts: number[][], radius: number): string {
  let d = `M ${r(pts[0][0])} ${r(pts[0][1])}`
  for (let i = 1; i < pts.length - 1; i++) {
    const [px, py] = pts[i - 1]
    const [cx, cy] = pts[i]
    const [nx, ny] = pts[i + 1]
    const inLen = Math.hypot(cx - px, cy - py)
    const outLen = Math.hypot(nx - cx, ny - cy)
    const rr = Math.min(radius, inLen / 2, outLen / 2)
    if (rr < 0.5) {
      d += ` L ${r(cx)} ${r(cy)}`
      continue
    }
    const ax = cx - ((cx - px) / inLen) * rr
    const ay = cy - ((cy - py) / inLen) * rr
    const bx = cx + ((nx - cx) / outLen) * rr
    const by = cy + ((ny - cy) / outLen) * rr
    d += ` L ${r(ax)} ${r(ay)} Q ${r(cx)} ${r(cy)} ${r(bx)} ${r(by)}`
  }
  const last = pts[pts.length - 1]
  return `${d} L ${r(last[0])} ${r(last[1])}`
}

type Inner = {
  pos: Map<string, { x: number; y: number }>
  routes: Map<string, Route>
  w: number
  h: number
  looseLabelY: number | null
}

const GRID_ROW_GAP = 56

/** Деревья по записанным связям, затем агенты без связи сеткой. Много воркеров у одного родителя — сеткой. */
function arrangeGroup(visible: SwarmNode[], byId: Map<string, SwarmNode>, leafCols: number): Inner {
  const ids = new Set(visible.map((n) => n.id))
  const kids = new Map<string, SwarmNode[]>()
  for (const n of visible) {
    if (n.parentId && ids.has(n.parentId)) kids.set(n.parentId, [...(kids.get(n.parentId) ?? []), n])
  }
  const roots = visible.filter((n) => !(n.parentId && ids.has(n.parentId)))
  const treeRoots = roots.filter((n) => kids.has(n.id))
  const loose = roots.filter((n) => !kids.has(n.id))
  void byId

  const pos = new Map<string, { x: number; y: number }>()
  const routes = new Map<string, Route>()
  const widthOf = new Map<string, number>()
  const childrenOf = (n: SwarmNode, depth: number) => (depth < 12 ? (kids.get(n.id) ?? []) : [])
  const isGrid = (ch: SwarmNode[]) => ch.length > leafCols && ch.every((c) => !kids.has(c.id))
  const gridW = (count: number) => {
    const cols = Math.min(count, leafCols)
    return cols * CARD_W + (cols - 1) * GAP_X
  }
  const measure = (n: SwarmNode, depth: number): number => {
    const ch = childrenOf(n, depth)
    let w = CARD_W
    if (ch.length > 0 && isGrid(ch)) w = Math.max(CARD_W, gridW(ch.length) + 36)
    else if (ch.length > 0) w = Math.max(CARD_W, ch.reduce((s, c) => s + measure(c, depth + 1), 0) + GAP_X * (ch.length - 1))
    widthOf.set(n.id, w)
    return w
  }
  /** Ставит поддерево и возвращает его нижний край. */
  const place = (n: SwarmNode, x: number, y: number, depth: number): number => {
    const w = widthOf.get(n.id) ?? CARD_W
    const px = x + (w - CARD_W) / 2
    pos.set(n.id, { x: px, y })
    const ch = childrenOf(n, depth)
    if (ch.length === 0) return y + CARD_H
    const top = y + CARD_H + GAP_Y
    if (isGrid(ch)) {
      const cols = Math.min(ch.length, leafCols)
      const gw = gridW(ch.length)
      const gx = x + (w - gw) / 2 + 18
      let bottom = top
      ch.forEach((c, i) => {
        const col = i % cols
        const row = Math.floor(i / cols)
        const cy = top + row * (CARD_H + GRID_ROW_GAP)
        pos.set(c.id, { x: gx + col * (CARD_W + GAP_X), y: cy })
        if (row > 0) routes.set(c.id, { trunkX: gx - 18, busY: y + CARD_H + GAP_Y / 2, topY: cy - GRID_ROW_GAP / 2 })
        bottom = Math.max(bottom, cy + CARD_H)
      })
      return bottom
    }
    const total = ch.reduce((s, c) => s + (widthOf.get(c.id) ?? CARD_W), 0) + GAP_X * Math.max(0, ch.length - 1)
    let cx = x + (w - total) / 2
    let bottom = top
    for (const c of ch) {
      bottom = Math.max(bottom, place(c, cx, top, depth + 1))
      cx += (widthOf.get(c.id) ?? CARD_W) + GAP_X
    }
    return bottom
  }
  let x = 0
  let treesH = 0
  for (const t of treeRoots) {
    const w = measure(t, 0)
    treesH = Math.max(treesH, place(t, x, 0, 0))
    x += w + GAP_X * 2
  }
  const treesW = Math.max(0, x - GAP_X * 2)

  let looseLabelY: number | null = null
  let h = treesH
  let w = treesW
  if (loose.length > 0) {
    const maxCols = Math.max(3, Math.floor((Math.max(treesW, CARD_W * 3) + GAP_X) / (CARD_W + GAP_X)))
    const cols = Math.min(loose.length, Math.max(1, Math.min(maxCols, Math.ceil(Math.sqrt(loose.length * 2.2)))))
    const gridW = cols * CARD_W + (cols - 1) * GAP_X
    const top = treesH > 0 ? treesH + 44 : 0
    if (treesH > 0) looseLabelY = top
    const gridTop = top + (treesH > 0 ? LOOSE_LABEL : 0)
    const offset = treesW > gridW ? (treesW - gridW) / 2 : 0
    loose.forEach((n, i) => {
      const c = i % cols
      const rr = Math.floor(i / cols)
      pos.set(n.id, { x: offset + c * (CARD_W + GAP_X), y: gridTop + rr * (CARD_H + 22) })
    })
    const rows = Math.ceil(loose.length / cols)
    h = gridTop + rows * CARD_H + (rows - 1) * 22
    w = Math.max(treesW, gridW)
    if (treesW < gridW) {
      // Деревья по центру над сеткой.
      const shift = (gridW - treesW) / 2
      for (const t of visible) {
        if (loose.includes(t)) continue
        const p = pos.get(t.id)
        if (p) p.x += shift
        const rt = routes.get(t.id)
        if (rt) rt.trunkX += shift
      }
    }
  }
  return { pos, routes, w, h, looseLabelY: looseLabelY !== null && loose.length > 0 ? looseLabelY : null }
}

/** Раскладка, при которой весь рой влезает в окно крупнее всего: подбираем ширину ряда групп. */
export function bestLayout(s: Snapshot, expanded: ReadonlySet<string>, viewW: number, viewH: number): Layout {
  let best: Layout | null = null
  let bestK = 0
  for (const cols of [Number.POSITIVE_INFINITY, 4, 3, 2]) {
    const wide = layout(s, expanded, Number.POSITIVE_INFINITY, cols)
    const widths = wide.groups.map((g) => g.rect.w)
    const candidates = new Set<number>([Number.POSITIVE_INFINITY, Math.max(0, ...widths)])
    let acc = 0
    for (const w of widths) {
      acc += w + GROUP_GAP
      candidates.add(acc - GROUP_GAP)
    }
    for (const c of candidates) {
      const l = c === Number.POSITIVE_INFINITY ? wide : layout(s, expanded, c, cols)
      const k = scaleFor(l, viewW, viewH)
      // Предпочитаем более простую раскладку, если выигрыш в масштабе мал.
      if (!best || k > bestK * 1.04) {
        best = l
        bestK = k
      }
    }
  }
  return best as Layout
}

export function scaleFor(l: Layout, viewW: number, viewH: number): number {
  return Math.min((viewW - 96) / Math.max(1, l.bounds.w), (viewH - 112) / Math.max(1, l.bounds.h))
}
