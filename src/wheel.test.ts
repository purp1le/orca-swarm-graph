// The wheel over the canvas and the marks viewer (editor/wheel.ts): one movement — one action, zoom toward the cursor.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { stageWheel, wheelZoomFactor, zoomView } from '../editor/wheel'

function wheel(deltaY: number, deltaMode = 0) {
  let prevented = false
  return { e: { deltaY, deltaMode, preventDefault: () => void (prevented = true) }, prevented: () => prevented }
}

test('wheel over the canvas: the page does not scroll, the canvas only zooms', () => {
  // Small pixel steps (a Linux mouse notch, a touchpad) and large ones alike: never a shift, always a zoom.
  for (const dy of [-120, -53, -4, 4, 53, 120]) {
    const w = wheel(dy)
    const zooms: number[] = []
    const f = stageWheel(w.e, false, (k) => zooms.push(k))
    assert.equal(w.prevented(), true, `deltaY ${dy}: default scrolling cancelled`)
    assert.equal(zooms.length, 1, `deltaY ${dy}: one zoom`)
    assert.equal(f, zooms[0])
    assert.ok(dy < 0 ? f! > 1 : f! < 1, `deltaY ${dy}: wheel up zooms in, down zooms out`)
  }
})

test('wheel over a list inside the canvas: left to the list, the canvas does not zoom', () => {
  const w = wheel(120)
  let zoomed = false
  assert.equal(stageWheel(w.e, true, () => (zoomed = true)), null)
  assert.equal(w.prevented(), false)
  assert.equal(zoomed, false)
})

test('zoom factor: one notch ≈ 12 %, lines and pages like pixels, never more than 2× per event', () => {
  assert.ok(Math.abs(wheelZoomFactor({ deltaY: -100, deltaMode: 0 }) - 1.12) < 1e-9)
  assert.ok(Math.abs(wheelZoomFactor({ deltaY: 100, deltaMode: 0 }) - 1 / 1.12) < 1e-9)
  assert.equal(wheelZoomFactor({ deltaY: -3, deltaMode: 1 }), wheelZoomFactor({ deltaY: -120, deltaMode: 0 }))
  assert.equal(wheelZoomFactor({ deltaY: -10, deltaMode: 2 }), 2)
  assert.equal(wheelZoomFactor({ deltaY: 5000, deltaMode: 0 }), 0.5)
  assert.equal(wheelZoomFactor({ deltaY: 0, deltaMode: 0 }), 1)
})

test('zoom keeps the point under the cursor in place and stays within the limits', () => {
  const v = { x: 40, y: -30, k: 0.8 }
  const cx = 500
  const cy = 300
  // The world point under the cursor before and after.
  const before = [(cx - v.x) / v.k, (cy - v.y) / v.k]
  const z = zoomView(v, 1.5, cx, cy, 0.15, 2)
  assert.ok(Math.abs(z.k - 1.2) < 1e-9)
  const after = [(cx - z.x) / z.k, (cy - z.y) / z.k]
  assert.ok(Math.abs(before[0] - after[0]) < 1e-9 && Math.abs(before[1] - after[1]) < 1e-9)
  assert.equal(zoomView(v, 10, cx, cy, 0.15, 2).k, 2)
  assert.equal(zoomView(v, 0.01, cx, cy, 0.15, 2).k, 0.15)
})
