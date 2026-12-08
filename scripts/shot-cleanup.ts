// Снимки раздела «Уборка» на демо-данных, без Orca: тот же код холста (editor/main.ts, собранный bun)
// рисуется в Chrome, ответы воркера — демонстрационные (ни одного настоящего пространства).
//
//   bun scripts/shot-cleanup.ts docs/img/cleanup
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { buildSnapshot, fitSnapshot, type RawWorktree } from '../src/model'
import type { CleanupView } from '../src/cleanup'

const OUT = resolve(process.argv[2] ?? 'docs/img/cleanup')
const ROOT = resolve(import.meta.dir, '..')
const DAY = 86_400_000
const now = Date.now()
const LIGHT =
  '--orca-background:#fff;--orca-foreground:#0a0a0a;--orca-card:#fff;--orca-card-foreground:#0a0a0a;--orca-popover:#fff;--orca-popover-foreground:#0a0a0a;' +
  '--orca-primary:#171717;--orca-primary-foreground:#fafafa;--orca-secondary:#f5f5f5;--orca-muted:#f5f5f5;--orca-muted-foreground:#696969;--orca-accent:#f5f5f5;' +
  '--orca-border:#e5e5e5;--orca-input:#e5e5e5;--orca-ring:#a1a1a1;--orca-radius:.625rem;'

function agentWt(name: string, repo: string, state: string, shell: string, task: string): RawWorktree {
  return {
    repo,
    displayName: name,
    branch: `refs/heads/feature/${name.toLowerCase().replace(/\W+/g, '-')}`,
    path: `/demo/${repo}/${name}`,
    address: { worktree: `identity:wt2:local:${name}` },
    agents: [{ orcaSessionId: `s-${name}`, address: `term_${name}`, state, agentType: shell, taskTitle: task, updatedAt: now - 3 * 60_000, stateStartedAt: now - 20 * 60_000 }]
  }
}

const snap = fitSnapshot(
  buildSnapshot({
    now,
    hosts: [
      {
        id: 'local',
        label: 'laptop',
        ok: true,
        error: null,
        at: now,
        worktrees: [agentWt('Atlas · search', 'atlas-web', 'working', 'claude', 'Search filters'), agentWt('Atlas · billing', 'atlas-web', 'waiting', 'codex', 'Billing page')],
        dispatches: [],
        runCoordinators: {}
      },
      { id: 'server-a', label: 'server-a', ok: true, error: null, at: now, worktrees: [agentWt('Orbit · ingest', 'orbit-data', 'working', 'claude', 'Nightly ingest')], dispatches: [], runCoordinators: {} }
    ],
    botCards: [],
    groups: [
      { id: 'atlas', name: 'Atlas', projects: ['atlas-web'] },
      { id: 'other', name: 'Other', projects: [] }
    ],
    direction: { source: 'plan-file', sourceLabel: '', summary: null, plans: [], error: null, at: null },
    version: 1
  })
)

const row = (o: Partial<CleanupView['hosts'][number]['rows'][number]> & { name: string; project: string }) => ({
  id: `identity:wt2:local:${o.name}`,
  branch: `feature/${o.name.toLowerCase().replace(/\W+/g, '-')}`,
  shell: 'claude',
  lastActive: now - 10 * DAY,
  outcome: null,
  outcomeFrom: null,
  merge: null,
  ahead: null,
  size: null,
  sizeMore: false,
  keep: null,
  detail: null,
  ...o
})

const cleanup: CleanupView = {
  idleDays: 7,
  at: now,
  hosts: [
    {
      host: 'local',
      hostLabel: 'laptop',
      status: 'ok',
      note: null,
      rows: [
        row({ name: 'Atlas · CSV export', project: 'atlas-web', lastActive: now - 23 * DAY, outcome: 'Export to CSV is done: 14 tests green, PR merged.', outcomeFrom: 'agent', merge: 'pr-merged', size: 412 * 1024 ** 2 }),
        row({ name: 'Atlas · dark theme', project: 'atlas-web', shell: 'codex', lastActive: now - 15 * DAY, outcome: 'Dark theme tokens moved to one file; screenshots attached.', outcomeFrom: 'agent', merge: 'merged', size: 1.6 * 1024 ** 3, sizeMore: true }),
        row({ name: 'Orbit · retry queue', project: 'orbit-data', lastActive: now - 9 * DAY, outcome: 'Add retry with backoff to the queue worker', outcomeFrom: 'commit', merge: 'ahead', ahead: 2, size: 88 * 1024 ** 2 }),
        row({ name: 'main', project: 'atlas-web', keep: 'main', lastActive: now - DAY }),
        row({ name: 'main', project: 'orbit-data', keep: 'main', lastActive: now - DAY }),
        row({ name: 'Atlas · search', project: 'atlas-web', keep: 'live', lastActive: now }),
        row({ name: 'Atlas · billing', project: 'atlas-web', shell: 'codex', keep: 'live', lastActive: now }),
        row({ name: 'Orbit · schema', project: 'orbit-data', keep: 'dirty', detail: '3', lastActive: now - 30 * DAY }),
        row({ name: 'Atlas · old spike', project: 'atlas-web', keep: 'unknown', detail: 'missing', lastActive: now - 60 * DAY }),
        row({ name: 'Atlas · onboarding', project: 'atlas-web', keep: 'recent', lastActive: now - 2 * DAY }),
        row({ name: 'Notes', project: 'notes', keep: 'folder', shell: null })
      ]
    },
    {
      host: 'server-a',
      hostLabel: 'server-a',
      status: 'ok',
      note: null,
      rows: [
        row({ name: 'Orbit · backfill 2025', project: 'orbit-data', lastActive: now - 31 * DAY, outcome: 'Backfill finished, 1.2M rows checked, no gaps.', outcomeFrom: 'agent', merge: 'merged', size: 2.3 * 1024 ** 3 }),
        row({ name: 'Orbit · ingest', project: 'orbit-data', keep: 'live', lastActive: now })
      ]
    },
    { host: 'server-b', hostLabel: 'server-b', status: 'old', note: null, rows: [] }
  ]
}

mkdirSync(OUT, { recursive: true })
const tmp = mkdtempSync(join(tmpdir(), 'sg-cleanup-shot-'))
const built = spawnSync('bun', ['build', join(ROOT, 'editor/main.ts'), '--target', 'browser', '--format', 'esm', '--outfile', join(tmp, 'editor.js')], { encoding: 'utf8' })
if (built.status !== 0) throw new Error(built.stderr)

// Что сделать на странице после загрузки: открыть раздел, отметить, открыть окно подтверждения.
const VIEWS: Record<string, string> = {
  pane: `click('[data-pane-btn="cleanup"]')`,
  keep: `click('[data-pane-btn="cleanup"]'); later(() => { document.querySelector('.cl-keep').open = true; document.querySelector('#dockBody').scrollTop = 9999 })`,
  confirm: `click('[data-pane-btn="cleanup"]'); later(() => { document.querySelectorAll('[data-cl-pick]')[0].click(); document.querySelectorAll('[data-cl-pick]')[3].click(); click('[data-cl-act="ask"]') })`
}
for (const theme of ['dark', 'light'] as const) {
  for (const [name, act] of Object.entries(VIEWS)) {
    if (theme === 'light' && name === 'keep') continue
    const page = `<!doctype html><html class="${theme === 'light' ? 'light' : ''}"><head><meta charset="utf-8"><style>:root{${theme === 'light' ? LIGHT : ''}}</style></head><body><script>
const SNAP=${JSON.stringify(snap)};const CLEAN=${JSON.stringify(cleanup)};const off={dispose(){}};
window.orca={plugin:{request:async(n)=>n==='swarm.snapshot'?SNAP:n==='swarm.cleanup'?CLEAN:n==='swarm.cards'?{cards:[],passports:{},store:'',demo:'Demo',notes:[],at:Date.now()}:n==='swarm.pendingRead'?{nodeId:null}:null,on:()=>off},
host:{call:async()=>null},on:()=>off,document:{get:async()=>({content:{kind:'text',text:'{}'}})}};
const click=(s)=>document.querySelector(s)?.click();const later=(f)=>setTimeout(f,400);
setTimeout(()=>{${act}},800);
</script><script type="module" src="editor.js"></script></body></html>`
    const html = join(tmp, `${name}-${theme}.html`)
    writeFileSync(html, page)
    const png = join(OUT, `${name}-${theme}.png`)
    spawnSync('google-chrome-stable', ['--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars', '--allow-file-access-from-files', '--window-size=1400,900', '--virtual-time-budget=5000', `--screenshot=${png}`, `file://${html}`])
    console.log(png)
  }
}
