// Снимки дополнения А (прогноз лимита и цена результата) только на демо-данных, без Orca и без живого воркера.
// Код холста (editor/main.ts) собирается bun и рисуется в Chrome; ответы воркера — из тех же чистых функций,
// что в воркере (buildSnapshot, forecastView, costView), на выдуманных данных.
//
//   bun scripts/shot-limitcost.ts [папка]          (по умолчанию docs/img/limit-forecast)
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { buildSnapshot, type RawHost, type RawWorktree } from '../src/model'
import { forecastView, type SampleStore } from '../src/forecast'
import { costView } from '../src/cost'
import { dayKey } from '../src/tokens'
import type { AccountsView, CollectReport, LimitWindow, SwitchHost } from '../src/protocol'

const ROOT = resolve(import.meta.dir, '..')
const OUT = resolve(process.argv[2] ?? join(ROOT, 'docs/img/limit-forecast'))
const MIN = 60_000
const H = 3600_000
const now = Date.now()

const LIGHT =
  '--orca-background:#fff;--orca-foreground:#0a0a0a;--orca-card:#fff;--orca-card-foreground:#0a0a0a;' +
  '--orca-popover:#fff;--orca-popover-foreground:#0a0a0a;--orca-primary:#171717;--orca-primary-foreground:#fafafa;' +
  '--orca-secondary:#f5f5f5;--orca-muted:#f5f5f5;--orca-muted-foreground:#696969;--orca-accent:#f5f5f5;' +
  '--orca-border:#e5e5e5;--orca-input:#e5e5e5;--orca-ring:#a1a1a1;--orca-radius:.625rem;'

// ---------- демо-рой ----------

const agent = (id: string, task: string, extra: Record<string, unknown> = {}) => ({
  paneKey: `pane-${id}`,
  address: `term_${id}`,
  orcaSessionId: `sess-${id}`,
  agentType: 'claude',
  state: 'working',
  taskTitle: task,
  updatedAt: now - 2 * MIN,
  stateStartedAt: now - 25 * MIN,
  ...extra
})

const local: RawWorktree[] = [
  {
    worktreeId: 'w-login',
    repo: 'demo-shop',
    displayName: 'login-form',
    address: { worktree: 'id:login' },
    agents: [agent('orch', 'Login form: email + passkey'), agent('w1', 'Form markup and validation', { parentPaneKey: 'pane-orch' }), agent('w2', 'Passkey flow tests', { parentPaneKey: 'pane-orch', agentType: 'codex' })],
    linkedPR: 42
  } as RawWorktree,
  { worktreeId: 'w-docs', repo: 'demo-shop', displayName: 'docs-refresh', address: { worktree: 'id:docs' }, agents: [agent('docs', 'Refresh API docs', { state: 'done' })] },
  { worktreeId: 'w-cache', repo: 'demo-api', displayName: 'cache-layer', address: { worktree: 'id:cache' }, agents: [agent('cache', 'Response cache', { state: 'waiting' })], linkedPR: 17 } as RawWorktree
]
const remote: RawWorktree[] = [
  { worktreeId: 'w-bench', repo: 'demo-api', displayName: 'load-bench', address: { worktree: 'id:bench' }, agents: [agent('bench', 'Load benchmark')] },
  { worktreeId: 'w-login2', repo: 'demo-shop', displayName: 'login-e2e', address: { worktree: 'id:login2' }, agents: [agent('e2e', 'Login end-to-end run')], linkedPR: 42 } as RawWorktree
]

const sess = (id: string, ws: string, title: string, total: number, running = true) => ({ sessionId: id, agent: 'claude', title, workspaceId: ws, createdAt: now - 6 * H, updatedAt: now - MIN, totalTokens: total, running })
const localSessions = [
  sess('h-orch', 'id:login', 'Login form: email + passkey', 1_350_000),
  sess('h-w1', 'id:login', 'Form markup and validation', 2_480_000),
  { ...sess('h-w2', 'id:login', 'Passkey flow tests', 960_000), agent: 'codex' },
  sess('h-old', 'id:login', 'first attempt', 3_100_000, false),
  sess('h-docs', 'id:docs', 'Refresh API docs', 640_000, false),
  sess('h-cache', 'id:cache', 'Response cache', 5_900_000)
]
const remoteSessions = [sess('r-bench', 'id:bench', 'Load benchmark', 4_200_000), sess('r-e2e', 'id:login2', 'Login end-to-end run', 1_700_000)]

const hosts: RawHost[] = [
  { id: 'local', label: 'Demo laptop', ok: true, error: null, at: now, worktrees: local, dispatches: [], runCoordinators: {} },
  { id: 'demo-server', label: 'Demo server', ok: true, error: null, at: now, worktrees: remote, dispatches: [], runCoordinators: {} }
]

const win = (label: string, used: number, resetsAt: number): LimitWindow => ({ label, used, resetsAt })
const reset5h = now + 3 * H + 10 * MIN
const claudeWins = [win('5 ч', 70, reset5h), win('неделя', 41, now + 4 * 24 * H)]
const codexWins = [win('5 ч', 22, now + 2 * H), win('неделя', 9, now + 6 * 24 * H)]
const accounts: AccountsView = {
  hosts: [
    { host: 'local', label: 'Demo laptop', status: 'ok', note: null, at: now },
    { host: 'demo-server', label: 'Demo server', status: 'ok', note: null, at: now }
  ],
  rows: [
    { key: 'demo-claude-1', provider: 'claude', label: 'Demo team · max', cells: { local: { active: true, plan: 'max', left: 30, window: '5 ч', windows: claudeWins, note: null }, 'demo-server': { active: true, plan: 'max', left: 30, window: '5 ч', windows: claudeWins, note: null } } },
    { key: 'demo-claude-2', provider: 'claude', label: 'Second seat · pro', cells: { local: { active: false, plan: 'pro', left: 88, window: '5 ч', windows: [win('5 ч', 12, now + H)], note: null } } },
    { key: 'demo-codex-1', provider: 'codex', label: 'Codex · plus', cells: { local: { active: true, plan: 'plus', left: 78, window: '5 ч', windows: codexWins, note: null } } }
  ]
}

const report: CollectReport = {
  v: 1,
  at: now,
  platform: 'linux',
  accounts: [],
  accountsError: null,
  limits: [],
  sessions: remoteSessions.map((s) => ({ ...s, today: Math.round(s.totalTokens * 0.4) })),
  tokens: { today: 2_360_000, since: null, note: null },
  antigravity: { conversations: 0, error: null }
}

const snap = buildSnapshot({
  now,
  hosts,
  botCards: [],
  groups: [
    { id: 'shop', name: 'Demo shop', projects: ['demo-shop'] },
    { id: 'api', name: 'Demo API', projects: ['demo-api'] },
    { id: 'other', name: 'Other', projects: [] }
  ],
  direction: { source: 'plan-file', sourceLabel: 'demo', summary: null, plans: [], error: null, at: now },
  version: 1,
  history: { sessions: localSessions, day: { day: dayKey(now), since: now - 10 * H, base: Object.fromEntries(localSessions.map((s) => [s.sessionId, Math.round(s.totalTokens * 0.5)])), partial: [] } },
  limits: [{ provider: 'claude', label: 'Claude', plan: 'max', windows: claudeWins, at: now }],
  collected: { 'demo-server': report },
  accounts
})

// Замеры за час: Claude 55 % → 70 % (15 %/ч), Codex 20 % → 22 %.
const ramp = (from: number, to: number, resetsAt: number) => Array.from({ length: 13 }, (_, i) => ({ at: now - (60 - i * 5) * MIN, used: Math.round(from + ((to - from) * i) / 12), resetsAt }))
const store: SampleStore = {
  'demo-claude-1|5 ч': ramp(55, 70, reset5h),
  'demo-claude-1|неделя': ramp(39, 41, now + 4 * 24 * H),
  'demo-codex-1|5 ч': ramp(20, 22, now + 2 * H)
}
const forecast = forecastView(store, accounts, now, 15)
const costHosts = hosts.map((h) => ({ host: h.id, label: h.label, worktrees: h.worktrees }))
const history = { local: localSessions, 'demo-server': report.sessions }
const lcPlain = { forecast, cost: costView({ nodes: snap.nodes, hosts: costHosts, history, price: null }) }
const lcMoney = { forecast, cost: costView({ nodes: snap.nodes, hosts: costHosts, history, price: { perMillion: 3, unit: '$' } }) }
const switchOptions: { hosts: SwitchHost[] } = { hosts: [] }
const cards = { cards: [], passports: {}, store: '', demo: 'Demo', notes: [], at: now }

// ---------- страницы ----------

const tmp = mkdtempSync(join(tmpdir(), 'sg-lc-shot-'))
const build = spawnSync('bun', ['build', join(ROOT, 'editor/main.ts'), '--target', 'browser', '--format', 'esm', '--outfile', join(tmp, 'editor.js')], { encoding: 'utf8' })
if (build.status !== 0) throw new Error(build.stderr)
mkdirSync(OUT, { recursive: true })

type Shot = { name: string; theme: 'light' | 'dark'; lang?: 'en' | 'ru'; money?: boolean; doc?: object; act?: string }
const shots: Shot[] = [
  { name: 'hint-and-bubble', theme: 'dark', doc: { focus: 'working' } },
  { name: 'hint-and-bubble', theme: 'light', doc: { focus: 'working' } },
  { name: 'forecast', theme: 'dark', act: `document.querySelector('[data-pane-btn="usage"]').click()` },
  { name: 'forecast', theme: 'light', act: `document.querySelector('[data-pane-btn="usage"]').click()` },
  { name: 'cost', theme: 'dark', act: `document.querySelector('[data-lc-nav]').click()` },
  { name: 'cost', theme: 'light', act: `document.querySelector('[data-lc-nav]').click()` },
  { name: 'cost-tasks-money', theme: 'light', money: true, act: `document.querySelector('[data-lc-nav]').click(); setTimeout(() => document.querySelector('[data-lc-tab="tasks"]').click(), 100)` },
  { name: 'forecast-en', theme: 'light', lang: 'en', act: `document.querySelector('[data-pane-btn="usage"]').click()` },
  { name: 'hint-opens-subscription', theme: 'light', act: `document.querySelector('[data-lc-switch]').click()` }
]

for (const s of shots) {
  const lc = s.money ? lcMoney : lcPlain
  const page = `<!doctype html><html lang="${s.lang ?? 'ru'}"${s.theme === 'light' ? ' class="light"' : ''}><head><meta charset="utf-8">${s.theme === 'light' ? `<style>:root{${LIGHT}}</style>` : ''}</head><body><script>
const SNAP=${JSON.stringify(snap)};const LC=${JSON.stringify(lc)};const CARDS=${JSON.stringify(cards)};const SW=${JSON.stringify(switchOptions)};const off={dispose(){}};
window.orca={plugin:{request:async(n)=>n==='swarm.snapshot'?SNAP:n==='swarm.limitCost'?LC:n==='swarm.cards'?CARDS:n==='swarm.switchOptions'?SW:n==='swarm.pendingRead'?{nodeId:null}:null,on:()=>off},
host:{call:async()=>null},on:()=>off,document:{get:async()=>({content:{kind:'text',text:${JSON.stringify(JSON.stringify(s.doc ?? {}))}}})}};
${s.act ? `setTimeout(()=>{${s.act}},1200);` : ''}
</script><script type="module" src="editor.js"></script></body></html>`
  const html = join(tmp, `${s.name}-${s.theme}.html`)
  writeFileSync(html, page)
  const png = join(OUT, `${s.name}-${s.theme}.png`)
  spawnSync('google-chrome-stable', ['--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars', '--allow-file-access-from-files', `--user-data-dir=${join(tmp, 'chrome')}`, '--window-size=1500,900', '--virtual-time-budget=4000', `--screenshot=${png}`, `file://${html}`])
  console.log(png)
}
