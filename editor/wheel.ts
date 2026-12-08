// The mouse wheel over the canvas and over the marks viewer: one movement, one action — zoom toward the cursor.
// Moving the view is done by dragging. Lists inside (bubble, conversation view, panels) keep scrolling as usual.
// Pure functions: the tests drive them without a browser (src/wheel.test.ts).

export type WheelLike = {
  deltaY: number
  /** 0 pixels, 1 lines, 2 pages (`WheelEvent.deltaMode`). */
  deltaMode: number
  preventDefault(): void
}

export type View = { x: number; y: number; k: number }

/** Pixels per line and per page, to treat every device alike (Firefox and some mice report lines). */
const LINE = 40
const PAGE = 800
/** One ordinary wheel notch (about 100 px) zooms by about 12 %; a single event never more than 2×. */
const PER_PX = Math.log(1.12) / 100

/** The zoom factor for one wheel event: >1 zooms in (wheel up), <1 out, 1 for none. */
export function wheelZoomFactor(e: Pick<WheelLike, 'deltaY' | 'deltaMode'>): number {
  const px = e.deltaY * (e.deltaMode === 1 ? LINE : e.deltaMode === 2 ? PAGE : 1)
  const f = Math.exp(-px * PER_PX)
  return Math.min(2, Math.max(0.5, f))
}

/** Zoom `view` by `factor` keeping the point (cx, cy) of the stage where it is; k stays within [min, max]. */
export function zoomView(view: View, factor: number, cx: number, cy: number, min: number, max: number): View {
  const k = Math.min(max, Math.max(min, view.k * factor))
  const f = k / view.k
  return { x: cx - (cx - view.x) * f, y: cy - (cy - view.y) * f, k }
}

/**
 * One wheel event over the stage. `overList` — the cursor is over a panel that scrolls itself (it keeps the event,
 * nothing happens to the canvas, even when that list has reached its end). Otherwise the page never scrolls and the
 * canvas only zooms. Returns the factor applied, or null when the event was left to the list.
 */
export function stageWheel(e: WheelLike, overList: boolean, zoom: (factor: number) => void): number | null {
  if (overList) return null
  e.preventDefault()
  const f = wheelZoomFactor(e)
  if (f !== 1) zoom(f)
  return f
}

/** Is there, between `target` and `stage`, an element that scrolls by itself (a list, the bubble, the reader)? */
export function insideScrollable(target: Element | null, stage: Element, extra = '#pop, #reader'): boolean {
  if (!target) return false
  if (target.closest(extra)) return true
  for (let el: Element | null = target; el && el !== stage; el = el.parentElement) {
    const st = getComputedStyle(el)
    if (/(auto|scroll)/.test(st.overflowY + st.overflowX) && (el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth)) return true
  }
  return false
}
