#!/usr/bin/env node
// Проверка и снимки дополнения «Пометки на картинке» в настоящем браузере, без Orca и без сети.
// Холст (editor/main.ts) и заглушка воркера на демо-данных (scripts/marks-stub.ts) собираются bun,
// Chrome без окна управляется по протоколу DevTools: открыть картинку, нарисовать мышью прямоугольник
// и обводку, подписать, шторка, колесо, отправка. Проверки печатаются; при ошибке — код выхода 1.
//
//   node scripts/shot-marks.mjs [папка снимков, по умолчанию docs/img/marks]
import { spawn, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = resolve(process.argv[2] ?? join(ROOT, 'docs/img/marks'))
const CHROME = process.env.CHROME ?? 'google-chrome-stable'
const LIGHT =
  '--orca-background:#fff;--orca-foreground:#0a0a0a;--orca-card:#fff;--orca-card-foreground:#0a0a0a;--orca-popover:#fff;--orca-popover-foreground:#0a0a0a;' +
  '--orca-primary:#171717;--orca-primary-foreground:#fafafa;--orca-secondary:#f5f5f5;--orca-muted:#f5f5f5;--orca-muted-foreground:#696969;--orca-accent:#f5f5f5;' +
  '--orca-border:#e5e5e5;--orca-input:#e5e5e5;--orca-ring:#a1a1a1;--orca-radius:.625rem;'

mkdirSync(OUT, { recursive: true })
const tmp = mkdtempSync(join(tmpdir(), 'sg-marks-shot-'))
for (const [src, out] of [['editor/main.ts', 'editor.js'], ['scripts/marks-stub.ts', 'stub.js']]) {
  execFileSync('bun', ['build', join(ROOT, src), '--target', 'browser', '--format', 'esm', '--outfile', join(tmp, out)], { stdio: 'pipe' })
}
function page(theme, doc) {
  const file = join(tmp, `${theme}.html`)
  writeFileSync(
    file,
    `<!doctype html><html class="${theme === 'light' ? 'light' : ''}"><head><meta charset="utf-8">${theme === 'light' ? `<style>:root{${LIGHT}}</style>` : ''}</head><body>
<script>window.__doc=${JSON.stringify(JSON.stringify(doc))}</script><script type="module" src="stub.js"></script><script type="module" src="editor.js"></script></body></html>`
  )
  return `file://${file}`
}

// ---------- Chrome по протоколу DevTools ----------

const prof = join(tmp, 'profile')
const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars', '--allow-file-access-from-files', '--no-first-run', `--user-data-dir=${prof}`, '--remote-debugging-port=0', 'about:blank'], { stdio: 'ignore' })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let port = 0
for (let i = 0; i < 100 && !port; i++) {
  await sleep(100)
  if (existsSync(join(prof, 'DevToolsActivePort'))) port = Number(readFileSync(join(prof, 'DevToolsActivePort'), 'utf8').split('\n')[0])
}
if (!port) throw new Error('Chrome не открыл порт DevTools')
const target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page')
const ws = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((r) => ws.addEventListener('open', r, { once: true }))
let seq = 0
const pending = new Map()
const waiters = []
const errors = []
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data)
  if (m.id && pending.has(m.id)) {
    const { res, rej } = pending.get(m.id)
    pending.delete(m.id)
    m.error ? rej(new Error(m.error.message)) : res(m.result)
  } else if (m.method) {
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text)
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value ?? a.description).join(' '))
    for (const w of waiters.splice(0)) w(m)
  }
})
const cdp = (method, params = {}) =>
  new Promise((res, rej) => {
    const id = ++seq
    pending.set(id, { res, rej })
    ws.send(JSON.stringify({ id, method, params }))
  })
const js = async (expression) => {
  const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (r.exceptionDetails) throw new Error(`${expression}: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`)
  return r.result.value
}
async function waitFor(expression, ms = 8000) {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    if (await js(`Boolean(${expression})`)) return
    await sleep(60)
  }
  throw new Error(`не дождался: ${expression}`)
}
async function shot(name) {
  const r = await cdp('Page.captureScreenshot', { format: 'png' })
  writeFileSync(join(OUT, name), Buffer.from(r.data, 'base64'))
  console.log(`снимок ${join(OUT, name)}`)
}
const mouse = (type, x, y, extra = {}) => cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra })
async function stroke(points) {
  await mouse('mouseMoved', ...points[0], { buttons: 0 })
  await mouse('mousePressed', ...points[0])
  for (const p of points.slice(1)) await mouse('mouseMoved', ...p)
  await mouse('mouseReleased', ...points[points.length - 1])
}
const key = async (code, keyName, text) => {
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', code, key: keyName, text, windowsVirtualKeyCode: keyName.length === 1 ? keyName.toUpperCase().charCodeAt(0) : keyName === 'Enter' ? 13 : keyName === 'Escape' ? 27 : keyName === ' ' ? 32 : 0 })
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', code, key: keyName })
}
/** Доли картинки «после» → точка экрана (по рамке сцены и сдвигу/масштабу мира). */
async function screenOf(fx, fy) {
  return js(`(() => {
    const st = document.querySelector('.mk-stage').getBoundingClientRect()
    const w = document.querySelector('.mk-world')
    const m = /translate\\(([-\\d.]+)px, ([-\\d.]+)px\\) scale\\(([\\d.]+)\\)/.exec(w.style.transform)
    const [tx, ty, k] = [Number(m[1]), Number(m[2]), Number(m[3])]
    return [st.left + tx + ${fx} * parseFloat(w.style.width) * k, st.top + ty + ${fy} * parseFloat(w.style.height) * k]
  })()`)
}

let failed = 0
function check(ok, what) {
  console.log(`${ok ? '✓' : '✗'} ${what}`)
  if (!ok) failed += 1
}
const near = (a, b) => Math.abs(a - b) < 0.012

await cdp('Runtime.enable')
await cdp('Page.enable')
await cdp('Emulation.setDeviceMetricsOverride', { width: 1500, height: 1000, deviceScaleFactor: 1, mobile: false })

for (const theme of ['dark', 'light']) {
  await cdp('Page.navigate', { url: page(theme, { view: 'feed' }) })
  await waitFor(`document.querySelectorAll('.c-ph img').length >= 6`)
  await waitFor(`document.querySelector('[data-card="demo-alpha"] .mk-count')`)
  check((await js(`document.querySelector('[data-card="demo-alpha"] .mk-count').textContent`)) === '1', `${theme}: в ленте у карточки видно число пометок`)
  check(await js(`!document.querySelector('[data-card="demo-alpha"] .mk-count').classList.contains('attn')`), `${theme}: отправленные пометки — без оранжевого`)
  await shot(`feed-${theme}.png`)

  // Клик по картинке «после» — крупный просмотр с шторкой на «после».
  await js(`document.querySelectorAll('[data-card="demo-alpha"] .c-pair')[0].querySelectorAll('.c-ph')[1].click()`)
  await waitFor(`document.querySelector('.mk .mk-ia')?.naturalWidth > 0`)
  check(await js(`!document.querySelector('.sh-light')`), `${theme}: вместо простого просмотра — просмотр с пометками`)
  check(await js(`document.querySelector('.mk-cur').classList.contains('edge-l')`), `${theme}: открыта «после» — шторка у левого края`)

  // Прямоугольник мышью и текст.
  const a = await screenOf(0.6, 0.36)
  const b = await screenOf(0.8, 0.78)
  await stroke([a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], b])
  await waitFor(`!document.querySelector('.mk-input').hidden`)
  await cdp('Input.insertText', { text: 'перерисовать руку: пальцы слиплись' })
  await key('Enter', 'Enter', '\r')
  await waitFor(`window.__stub.marks().length === 3`)
  const rect = await js(`window.__stub.marks()[2]`)
  check(rect.shape.kind === 'rect' && rect.side === 'after' && rect.pair === 0 && near(rect.shape.x, 0.6) && near(rect.shape.y, 0.36) && near(rect.shape.w, 0.2) && near(rect.shape.h, 0.42), `${theme}: прямоугольник сохранён в долях картинки (${JSON.stringify(rect.shape)})`)
  check(rect.text === 'перерисовать руку: пальцы слиплись' && rect.size?.[0] === 640, `${theme}: текст и размер картинки сохранены`)

  // Колесо: масштаб у курсора, затем вписать — доли не зависят от масштаба.
  const pct0 = await js(`document.querySelector('.mk-pct').textContent`)
  const mid = await screenOf(0.5, 0.5)
  await cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: mid[0], y: mid[1], deltaX: 0, deltaY: -400 })
  await sleep(50)
  const pct1 = await js(`document.querySelector('.mk-pct').textContent`)
  check(parseInt(pct1) > parseInt(pct0), `${theme}: колесо увеличивает (${pct0} → ${pct1})`)

  // Обводка от руки при увеличении — в тех же долях.
  await key('KeyD', 'd', 'd')
  const pts = []
  for (let i = 0; i <= 12; i++) pts.push(await screenOf(0.42 + 0.1 * Math.cos((i / 12) * Math.PI * 2), 0.46 + 0.1 * Math.sin((i / 12) * Math.PI * 2)))
  await stroke(pts)
  await waitFor(`!document.querySelector('.mk-input').hidden`)
  await cdp('Input.insertText', { text: 'край тела — без ступеньки' })
  await key('Enter', 'Enter', '\r')
  await waitFor(`window.__stub.marks().length === 4`)
  const path = await js(`window.__stub.marks()[3]`)
  const box = await js(`(() => { const p = window.__stub.marks()[3].shape.points; const xs = p.map(q => q[0]), ys = p.map(q => q[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] })()`)
  check(path.shape.kind === 'path' && near(box[0], 0.32) && near(box[2], 0.52) && near(box[1], 0.36) && near(box[3], 0.56), `${theme}: обводка при увеличении — в долях картинки (${box.map((n) => n.toFixed(3)).join(', ')})`)
  await key('Digit0', '0', '0')

  // Шторка: Пробел переключает до/после, стрелки двигают.
  await js(`document.querySelector('[data-tool="path"]').focus()`)
  await key('Space', ' ', ' ')
  check(await js(`document.querySelector('.mk-cur').classList.contains('edge-r')`), `${theme}: Пробел — показать «до»`)
  await key('Space', ' ', ' ')
  for (let i = 0; i < 10; i++) await key('ArrowRight', 'ArrowRight')
  const curLeft = await js(`parseFloat(document.querySelector('.mk-cur').style.left)`)
  const worldMid = await js(`(() => { const w = document.querySelector('.mk-world'); const m = /translate\\(([-\\d.]+)px, [-\\d.]+px\\) scale\\(([\\d.]+)\\)/.exec(w.style.transform); return Number(m[1]) + parseFloat(w.style.width) * Number(m[2]) / 2 })()`)
  check(Math.abs(curLeft - worldMid) < 2, `${theme}: стрелки двигают шторку (на середине)`)
  check((await js(`document.querySelectorAll('.mk-item').length`)) === 3, `${theme}: в списке три пометки карточки (одна прежняя на другой паре)`)
  check((await js(`document.querySelector('[data-send]')?.textContent ?? ''`)).includes('2'), `${theme}: кнопка «Отправить агенту · 2»`)
  await js(`document.activeElement?.blur(); document.querySelector('.mk-toast').hidden = true`)
  await shot(`viewer-${theme}.png`)

  // Отправка — с подтверждением и предпросмотром письма.
  await js(`document.querySelector('[data-send]').click()`)
  await waitFor(`document.querySelector('.mk-confirm pre')`)
  check((await js(`document.querySelector('.mk-confirm pre').textContent`)).includes('"box":[0.6,'), `${theme}: в предпросмотре письма — JSON с долями`)
  check(/^2\. пара 1/m.test(await js(`document.querySelector('.mk-confirm pre').textContent`)), `${theme}: номера в письме — как в списке`)
  check((await js(`window.__stub.sent.length`)) === 0, `${theme}: до подтверждения письмо не уходит`)
  await shot(`confirm-${theme}.png`)
  await js(`document.querySelector('[data-send-ok]').click()`)
  await waitFor(`window.__stub.sent.length === 1`)
  await waitFor(`!document.querySelector('.mk-toast').hidden && /ушли агенту: 2/.test(document.querySelector('.mk-toast').textContent)`)
  check(true, `${theme}: итог отправки виден поверх просмотра`)
  const mail = await js(`window.__stub.sent[0]`)
  check(mail.to === 'term_demo' && mail.body.includes('«перерисовать руку: пальцы слиплись»') && mail.body.includes('«край тела — без ступеньки»'), `${theme}: письмо ушло по адресу ответа, обе пометки`)
  await waitFor(`document.querySelectorAll('.mk-sent').length === 3`)
  check(true, `${theme}: после отправки пометки помечены «ушло»`)

  // Esc закрывает; в ленте счёт обновился.
  await key('Escape', 'Escape')
  await waitFor(`!document.querySelector('.mk')`)
  await waitFor(`document.querySelector('[data-card="demo-alpha"] .mk-count')?.textContent === '3'`)
  check(true, `${theme}: Esc закрывает, в ленте пометок 3`)

  // Карточка без адреса ответа: кнопка объясняет почему; число в ленте — без оранжевого.
  check(await js(`!document.querySelector('[data-card="demo-mage"] .mk-count').classList.contains('attn')`), `${theme}: без адреса ответа — число без оранжевого`)
  await js(`document.querySelectorAll('[data-card="demo-mage"] .c-ph')[1].click()`)
  await waitFor(`document.querySelector('.mk .mk-ia')?.naturalWidth > 0`)
  check(await js(`document.querySelector('.mk-send .btn').disabled && /нет адреса ответа/.test(document.querySelector('.mk-send .mk-why').textContent)`), `${theme}: без адреса ответа кнопка выключена и объясняет почему`)
  if (theme === 'dark') await shot(`noreply-${theme}.png`)
  await key('Escape', 'Escape')
}

check(errors.length === 0, `ошибок в консоли нет${errors.length ? `: ${errors.join(' | ')}` : ''}`)
ws.close()
chrome.kill()
rmSync(tmp, { recursive: true, force: true })
console.log(failed ? `не прошло: ${failed}` : 'всё прошло')
process.exit(failed ? 1 : 0)
