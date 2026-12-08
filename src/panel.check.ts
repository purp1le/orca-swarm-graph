// Сценарии `orca plugin check`: панель на учебных данных (без обращения к настоящему Orca).
import { defineCheck } from 'orca/testing'
import { buildSnapshot } from './model'
import { parseLimits } from './sources'
import { demoSnapshot } from './demo'
import { setLang } from './i18n'
import { FIXTURE_GROUPS, ACCOUNTS, BOT_CARDS, LOCAL_DISPATCHES, LOCAL_WORKTREES, REMOTE_DISPATCHES, REMOTE_WORKTREES, T0 } from './fixtures'
import { demoSnapshot as stuckDemo } from './addonb-demo'

const swarm = buildSnapshot({
  now: T0,
  hosts: [
    { id: 'local', label: 'ноутбук', ok: true, error: null, at: T0, worktrees: LOCAL_WORKTREES, dispatches: LOCAL_DISPATCHES, runCoordinators: { run_local: 'term_orch' } },
    { id: 'gpu-box', label: 'gpu-box', ok: true, error: null, at: T0, worktrees: REMOTE_WORKTREES, dispatches: REMOTE_DISPATCHES, runCoordinators: {} }
  ],
  botCards: BOT_CARDS,
  groups: FIXTURE_GROUPS,
  direction: { source: 'plan-file', sourceLabel: 'файл плана: тест', summary: null, plans: [], error: 'нет плана', at: null },
  version: 1,
  limits: parseLimits(ACCOUNTS)
})

const empty = { ...swarm, nodes: [], edges: [], counts: { working: 0, waiting: 0, finished: 0, total: 0 } }

const en = { lang: 'en' as const, accountSync: false, summaryOn: false }
/** English demo and first run: the pictures in README → How to open. */
function demoEn() {
  setLang('en')
  return { ...demoSnapshot(Date.now()), options: { ...en, demo: true } }
}
function firstRun() {
  setLang('en')
  return { ...empty, options: { ...en, demo: false } }
}

export default defineCheck({
  swarm: { requests: { 'swarm.snapshot': () => swarm } },
  quiet: { requests: { 'swarm.snapshot': () => empty } },
  demo: { requests: { 'swarm.snapshot': demoEn } },
  'first-run': { requests: { 'swarm.snapshot': firstRun } },
  // Stuck agents on demo data: the filter and the reasons in one line.
  stuck: { requests: { 'swarm.snapshot': () => stuckDemo() } }
})
