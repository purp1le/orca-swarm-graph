// Снимки сводки (дополнение В) на демо-данных src/digest-demo.ts: тот же код холста, собранный bun, в Chrome без окна Orca.
// Воркер не нужен: ответы на запросы холста — демо-снимок и демо-карточки.
//
//     bun scripts/shot-digest.ts docs/img/digest
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { buildDigest, type DigestBody } from '../src/digest'
import { demoCards, demoNow, demoSnapshot } from '../src/digest-demo'
import type { Card, CardsView } from '../src/protocol'

const OUT = resolve(process.argv[2] ?? 'docs/img/digest')
const ROOT = resolve(dirname(new URL(import.meta.url).pathname), '..')
const LIGHT =
  '--orca-background:#fff;--orca-foreground:#0a0a0a;--orca-card:#fff;--orca-card-foreground:#0a0a0a;--orca-popover:#fff;--orca-popover-foreground:#0a0a0a;' +
  '--orca-muted:#f5f5f5;--orca-muted-foreground:#696969;--orca-accent:#f5f5f5;--orca-border:#e5e5e5;--orca-input:#e5e5e5;--orca-ring:#a1a1a1;--orca-radius:.625rem;'
const H = 3_600_000

const now = demoNow()
const snap = demoSnapshot(now)
const cards = demoCards(now)

function digestCard(id: string, at: number, body: DigestBody, ver = 1): Card {
  return { id, ver, versions: ver, at, firstAt: at, host: 'local', type: 'digest', project: '', title: '', from: { name: 'Swarm Graph', shell: null, workspace: null, host: 'local', hostLabel: 'ноутбук', session: null }, reply: null, links: [], owner: false, step: null, answer: null, waiting: false, digest: body }
}

const today = buildDigest({ now, since: now - 24 * H, first: false, snap, cards, tokens: { spent: 2_460_000, basis: 'ledger', partial: true } })
today.retell = { lines: ['Экспорт в PDF почти готов, ждёт решения по формату.', 'Иконки v2 лучше прежних, две стали хуже.', 'Сборка релиза стоит третий час.'], at: now, error: null }
const yesterday = buildDigest({ now: now - 24 * H, since: now - 48 * H, first: true, snap: demoSnapshot(now - 24 * H), cards: [], tokens: { spent: 1_310_000, basis: 'today', partial: false } })
// После утренней сводки владелец уже посмотрел итог прогона иконок: строка в сводке зачёркнута, оранжевый остаётся только у остального.
const live = cards.map((c) => (c.id === 'icons-look' ? { ...c, waiting: false, answer: { at: now + 600_000, choice: 'Посмотрел', text: '', delivered: true, deliveryNote: null, to: null } } : c))
const view: CardsView = {
  cards: [digestCard('digest:2026-12-08', now, today, 2), ...live, digestCard('digest:2026-12-07', now - 24 * H, yesterday)],
  passports: {},
  store: '/demo/shows',
  demo: 'Демо',
  notes: [],
  at: now
}

const tmp = mkdtempSync(join(tmpdir(), 'sg-digest-shot-'))
execFileSync('bun', ['build', join(ROOT, 'editor/main.ts'), '--target', 'browser', '--format', 'esm', '--outfile', join(tmp, 'editor.js')], { stdio: 'pipe' })
mkdirSync(OUT, { recursive: true })

// click — что нажать в сводке после загрузки (проверка переходов по строкам).
const shots: { name: string; light: boolean; width: number; height: number; click?: string }[] = [
  { name: 'feed-dark', light: false, width: 1300, height: 1000 },
  { name: 'feed-light', light: true, width: 1300, height: 1000 },
  { name: 'feed-narrow-dark', light: false, width: 520, height: 1100 },
  { name: 'click-tokens-dark', light: false, width: 1300, height: 800, click: '.t-digest [data-kpi-act="usage"]' }
]
for (const s of shots) {
  const page = `<!doctype html><html${s.light ? ' class="light"' : ''}><head><meta charset="utf-8">${s.light ? `<style>:root{${LIGHT}}</style>` : ''}</head><body><script>
const SNAP=${JSON.stringify(snap)};const CARDS=${JSON.stringify(view)};const off={dispose(){}};
window.orca={plugin:{request:async(n)=>n==='swarm.snapshot'?SNAP:n==='swarm.cards'?CARDS:n==='swarm.pendingRead'?{nodeId:null}:null,on:()=>off},
host:{call:async()=>null},on:()=>off,document:{get:async()=>({content:{kind:'text',text:'{"view":"feed"}'}})}};
</script><script type="module" src="editor.js"></script>${s.click ? `<script>setTimeout(()=>document.querySelector(${JSON.stringify(s.click)})?.click(),1500)</script>` : ''}</body></html>`
  const html = join(tmp, `${s.name}.html`)
  writeFileSync(html, page)
  const png = join(OUT, `${s.name}.png`)
  execFileSync('google-chrome-stable', ['--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars', '--allow-file-access-from-files', `--window-size=${s.width},${s.height}`, '--virtual-time-budget=4000', `--screenshot=${png}`, `file://${html}`], { stdio: 'pipe' })
  console.log(png)
}
