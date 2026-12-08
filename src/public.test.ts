// Public release: dictionary, safe defaults for a stranger, where the canvas opens, local settings, the inbox and the demo.
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as main from './worker'
import { format, getLang, resolveLang, setLang, t } from './i18n'
import { STRINGS } from './strings'

main.setCliRunnerForTests(async (args) => {
  const key = `${args[0]} ${args[1]}`
  if (key === 'worktree ps') return { worktrees: [] }
  if (key === 'environment list') return { environments: [] }
  if (key === 'account list') return {}
  if (key === 'bot list') return { bots: [] }
  if (key === 'orchestration inbox') return { messages: [] }
  if (key === 'orchestration worker-list') return { workers: [] }
  if (key === 'terminal list') return { terminals: [] }
  return {}
})
main.setAntigravityForTests({ open: null, dirs: [] })
main.setRenameHoldForTests(true)

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(check: () => boolean, ms = 6000): Promise<void> {
  const end = Date.now() + ms
  while (!check() && Date.now() < end) await sleep(100)
}

function host(settings: Record<string, unknown> = {}, extra: Record<string, unknown> = {}, storage: Record<string, unknown> = {}) {
  // Like Orca's window: `workspace.open` changes what `workspace.readContext` answers.
  let shown: string | null = null
  return mockHost({
    storage: storage as never,
    settings: { planPath: '', refreshSeconds: 20, localName: '', canvasFile: '', orcaCli: '', openOnStart: false, ...settings },
    results: {
      'workspace.list': { workspaces: [], truncated: false },
      'workspace.readContext': () => (shown ? { workspaceId: shown, branch: '', displayName: shown, terminals: [] } : null),
      'workspace.open': ({ workspaceId }: { workspaceId: string }) => {
        shown = workspaceId
        return { opened: true }
      },
      'notifications.show': { delivered: true },
      'statusBar.update': { ok: true },
      'editor.open': { opened: true },
      'agent.listSessions': { sessions: [], truncated: false },
      ...extra
    } as never
  })
}

// ---------- dictionary ----------

test('dictionary: every entry has English and Russian with the same placeholders', () => {
  const names = (s: string) => [...s.matchAll(/\{(\w+)/g)].map((m) => m[1]).sort().join(',')
  for (const [key, e] of Object.entries(STRINGS)) {
    assert.ok(e.en.trim() && e.ru.trim(), `${key}: empty`)
    assert.equal(names(e.en), names(e.ru), `${key}: placeholders differ`)
  }
})

test('language: explicit setting wins, auto follows a Russian locale, English otherwise', () => {
  assert.equal(resolveLang('ru', 'en_US.UTF-8'), 'ru')
  assert.equal(resolveLang('en', 'ru_RU.UTF-8'), 'en')
  assert.equal(resolveLang('auto', 'ru_RU.UTF-8'), 'ru')
  assert.equal(resolveLang('auto', 'ru-RU'), 'ru')
  assert.equal(resolveLang(undefined, 'de_DE.UTF-8'), 'en')
  assert.equal(resolveLang('auto', ''), 'en')
})

test('plurals and placeholders in both languages', () => {
  setLang('en')
  assert.equal(format('{n|# step|# steps}', { n: 1 }), '1 step')
  assert.equal(format('{n|# step|# steps}', { n: 5 }), '5 steps')
  assert.equal(t('sh.stepsN', { n: 2 }), '2 steps')
  setLang('ru')
  assert.equal(t('sh.stepsN', { n: 1 }), '1 шаг')
  assert.equal(t('sh.stepsN', { n: 3 }), '3 шага')
  assert.equal(t('sh.stepsN', { n: 11 }), '11 шагов')
  assert.equal(t('sh.stepsN', { n: 22 }), '22 шага')
  setLang('en')
  assert.equal(getLang(), 'en')
})

// ---------- defaults for a stranger ----------

test('manifest: risky features are off by default, nothing personal in defaults', () => {
  const m = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8')) as { contributes: { settings: { key: string; default: unknown }[] } }
  const d = Object.fromEntries(m.contributes.settings.map((s) => [s.key, s.default]))
  assert.equal(d.autoRename, false)
  assert.equal(d.summaryOn, false)
  assert.equal(d.accountSync, false)
  assert.equal(d.openOnStart, true)
  assert.equal(d.language, 'auto')
  for (const k of ['planPath', 'passports', 'sshHosts', 'localName', 'canvasFile', 'showsDir']) assert.equal(d[k], '', k)
})

test('worker in English with no settings: neutral names, “Other” group, account copying refused', async () => {
  main.setPluginRootForTests(mkdtempSync(join(tmpdir(), 'sg-root-')))
  const w = await mountWorker(main, { host: host({ language: 'en' }) })
  try {
    const s = await w.request('swarm.snapshot', { fresh: true })
    assert.deepEqual(s.groups.map((g) => g.name), ['Other'])
    assert.equal(s.hosts[0].label, 'this computer')
    assert.deepEqual(s.options, { lang: 'en', accountSync: false, demo: false, summaryOn: false })
    assert.equal(s.renames.auto, false)
    assert.equal(s.summary.enabled, false)
    await assert.rejects(() => w.request('swarm.syncPlan', {}), /Copying accounts is off/)
    await assert.rejects(() => w.request('swarm.syncRun', { ids: ['x'] }), /Copying accounts is off/)
  } finally {
    await w.deactivate()
  }
})

// ---------- where the canvas opens ----------

test('canvas: without a setting it lands in <focused workspace>/.swarm-graph/, ignored by git, and the place is remembered', async () => {
  main.setPluginRootForTests(mkdtempSync(join(tmpdir(), 'sg-root-')))
  const ws = mkdtempSync(join(tmpdir(), 'sg-ws-'))
  const other = mkdtempSync(join(tmpdir(), 'sg-ws2-'))
  const h = host(
    { language: 'en' },
    {
      'workspace.list': { workspaces: [{ id: 'w0', kind: 'folder', name: 'first', path: other, branch: null, hostId: 'local' }, { id: 'w1', kind: 'folder', name: 'focused', path: ws, branch: 'main', hostId: 'local' }], truncated: false },
      'workspace.readContext': { workspaceId: 'w1', branch: 'main', displayName: 'focused', terminals: [] },
      'workspace.open': { opened: true }
    }
  )
  const w = await mountWorker(main, { host: h })
  try {
    const r = await w.request('swarm.openCanvas', {})
    assert.equal(r.ok, true, r.message)
    assert.deepEqual(w.host.callsOf('editor.open'), [{ workspaceId: 'w1', path: '.swarm-graph/Swarm Graph.swarm' }])
    assert.ok(existsSync(join(ws, '.swarm-graph', 'Swarm Graph.swarm')))
    assert.match(readFileSync(join(ws, '.swarm-graph', '.gitignore'), 'utf8'), /^\*$/m)
    assert.equal(h.data().storage.canvasPath, join(ws, '.swarm-graph', 'Swarm Graph.swarm'))
  } finally {
    await w.deactivate()
  }
})

test('canvas opens by itself once per Orca start when “Open the canvas when Orca starts” is on', async () => {
  main.setPluginRootForTests(mkdtempSync(join(tmpdir(), 'sg-root-')))
  const ws = mkdtempSync(join(tmpdir(), 'sg-ws-'))
  const list = { workspaces: [{ id: 'w1', kind: 'folder', name: 'w', path: ws, branch: null, hostId: 'local' }], truncated: false }
  const first = await mountWorker(main, { host: host({ language: 'en', openOnStart: true }, { 'workspace.list': list }) })
  try {
    await until(() => first.host.callsOf('editor.open').length > 0)
    assert.equal(first.host.callsOf('editor.open').length, 1)
  } finally {
    await first.deactivate()
  }
  // The same Orca process already got its tab: a restarted worker does not open it again.
  const again = await mountWorker(main, { host: host({ language: 'en', openOnStart: true }, { 'workspace.list': list }, { openedFor: String(process.ppid) }) })
  try {
    await sleep(3200)
    assert.equal(again.host.callsOf('editor.open').length, 0)
  } finally {
    await again.deactivate()
  }
})

// ---------- owner's local settings ----------

test('swarm.local.json next to the plugin is written into the settings once per file version', async () => {
  const root = mkdtempSync(join(tmpdir(), 'sg-root-'))
  writeFileSync(join(root, 'swarm.local.json'), JSON.stringify({ settings: { language: 'ru', localName: 'Studio', autoRename: true }, deploy: { ssh: 'user@host' } }))
  main.setPluginRootForTests(root)
  const h = host({ language: 'en' })
  const w = await mountWorker(main, { host: h })
  try {
    await until(() => typeof h.data().storage.localSeed === 'string')
    const s = h.data().settings as Record<string, unknown>
    assert.equal(s.language, 'ru')
    assert.equal(s.localName, 'Studio')
    assert.equal(s.autoRename, true)
    assert.equal('deploy' in s, false, 'only the settings section is written')
    const snap = await w.request('swarm.snapshot', { fresh: true })
    assert.equal(snap.hosts[0].label, 'Studio')
    assert.equal(snap.options?.lang, 'ru')
  } finally {
    await w.deactivate()
  }
})

// ---------- inbox and demo ----------

test('inbox: a card file becomes a card; the answer is written next to it; a broken one gets the reasons', async () => {
  main.setPluginRootForTests(mkdtempSync(join(tmpdir(), 'sg-root-')))
  const store = mkdtempSync(join(tmpdir(), 'sg-store-'))
  const inbox = join(store, 'inbox')
  mkdirSync(inbox, { recursive: true })
  const past = new Date(Date.now() - 5000)
  const good = join(inbox, '01-good.json')
  writeFileSync(good, JSON.stringify({ type: 'deferred', project: 'P', title: 'Later', from: 'tester', by: 'owner', since: '2026-12-08', why: 'after the release' }))
  const bad = join(inbox, '02-bad.json')
  writeFileSync(bad, JSON.stringify({ type: 'decision', project: 'P', title: 'Q', from: 'tester' }))
  for (const f of [good, bad]) utimesSync(f, past, past)
  const w = await mountWorker(main, { host: host({ language: 'en', showsDir: store }) })
  try {
    await until(() => existsSync(`${good}.result`) && existsSync(`${bad}.result`))
    assert.equal(JSON.parse(readFileSync(`${good}.result`, 'utf8')).ok, true)
    const no = JSON.parse(readFileSync(`${bad}.result`, 'utf8')) as { ok: boolean; error: string }
    assert.equal(no.ok, false)
    assert.match(no.error, /card not accepted/)
    assert.match(no.error, /loses: required/)
    assert.ok(existsSync(`${good}.done`) && !existsSync(good))
    const view = await w.request('swarm.cards', {})
    assert.deepEqual(view.cards.map((c) => c.title), ['Later'])
    assert.equal(view.inbox, inbox)
  } finally {
    await w.deactivate()
  }
})

test('demo: made-up swarm and cards of every type, nothing opens or is sent', async () => {
  main.setPluginRootForTests(join(new URL('..', import.meta.url).pathname))
  const w = await mountWorker(main, { host: host({ language: 'en' }) })
  try {
    const on = await w.request('swarm.demo', { on: true })
    assert.equal(on.demo, true)
    const s = await w.request('swarm.snapshot', {})
    assert.equal(s.options?.demo, true)
    assert.ok(s.nodes.length >= 6)
    assert.ok(s.nodes.some((n) => n.needsYou))
    assert.ok(s.hosts.some((h) => h.id === 'build-server'))
    assert.ok(s.accounts.rows.length > 0)
    const cards = await w.request('swarm.cards', {})
    assert.deepEqual([...new Set(cards.cards.map((c) => c.type))].sort(), ['compare', 'decision', 'deferred', 'run', 'step'])
    assert.equal((await w.request('swarm.open', { nodeId: s.nodes[0].id })).ok, false)
    assert.equal((await w.request('swarm.answer', { id: 'demo-ship-day', choice: 'Thursday' })).ok, false)
    const off = await w.request('swarm.demo', { on: false })
    assert.equal(off.demo, false)
  } finally {
    await w.deactivate()
  }
})
