// Этап 5: синхронизация аккаунтов (план, порядок шагов, отмена, «вернуть как было») и системный вход Claude в сборщике.
import { assert, test } from 'orca/testing'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseSshHosts, planSync, runItem, undoItem, type Exec, type LocalSource } from './accsync'
import { accountsView, buildReport, collectAccounts, fingerprint, localSources } from './collect'
import type { AccountsView } from './protocol'
import { setLang } from './i18n'

// The original assertions are in Russian; English is covered in i18n.test.ts.
setLang('ru')

const HOME = mkdtempSync(join(tmpdir(), 'sg-acc-'))
writeFileSync(join(HOME, '.credentials.json'), 'учебный файл')
writeFileSync(join(HOME, '.claude.json'), '{}')

const RAW = {
  claude: {
    activeAccountId: 'a1',
    accounts: [
      { id: 'a1', email: 'one@example.invalid', home: '/h/a1' },
      { id: 'a2', email: 'two@example.invalid', home: HOME },
      { id: 'a3', email: 'three@example.invalid', home: '/h/a3' }
    ]
  },
  codex: { accounts: [], activeAccountId: null, systemDefault: { hasAuth: true, providerAccountId: 'cx-1' } },
  rateLimits: {
    inactiveClaudeAccounts: [
      { accountId: 'a2', rateLimits: { error: 'Claude usage updates the next time Claude runs.', status: 'error' } },
      { accountId: 'a3', rateLimits: { error: 'Sign in again to use this account.', status: 'error' } }
    ]
  }
}

const SSH = parseSshHosts(JSON.stringify({ 'gpu-box': { ssh: 'user@host', key: '~/.ssh/k', pluginDir: 'C:/p/sg' } }))

function view(serverAccounts: unknown): AccountsView {
  const rep = (raw: unknown) => buildReport({ now: 1, platform: 'x', accountsRaw: raw, accountsError: null, sessions: null, day: null, agyCount: 0, agyError: null })
  return accountsView([
    { host: 'local', label: 'ноутбук', report: rep(RAW), status: 'ok', note: null },
    { host: 'gpu-box', label: 'gpu-box', report: rep(serverAccounts), status: 'ok', note: null },
    { host: 'mini', label: 'mini', report: null, status: 'offline', note: 'не на связи' }
  ])
}

test('источники входа: без почт, сломанный вход помечен, отпечатки совпадают с таблицей', () => {
  const src = localSources(RAW, '/h/.codex')
  assert.equal(JSON.stringify(src.map(({ home: _h, ...s }) => s)).includes('@'), false)
  assert.deepEqual(src.map((s) => [s.provider, s.active, Boolean(s.broken)]), [
    ['claude', true, false],
    ['claude', false, false],
    ['claude', false, true],
    ['codex', true, false]
  ])
  const keys = collectAccounts(RAW).map((a) => a.key)
  for (const s of src) assert.ok(keys.includes(s.key), s.label)
  assert.equal(src[1].key, fingerprint('claude', 'two@example.invalid'))
})

test('системный вход Claude на сервере — своя строка (Orca не знает, чей он)', () => {
  const server = collectAccounts({ claude: { accounts: [], activeAccountId: null }, rateLimits: { claude: { provider: 'claude', status: 'error', planType: 'max_20x', error: 'Claude usage updates the next time Claude runs.' } } })
  assert.deepEqual(server.map((a) => [a.key, a.label, a.active]), [['claude-system', 'Системный вход · max_20x', true]])
})

test('системный вход с известной почтой сводится с тем же аккаунтом; обратное направление в плане', () => {
  const server = { claude: { accounts: [], activeAccountId: null, systemDefaultEmail: 'two@example.invalid' }, rateLimits: { claude: { provider: 'claude', status: 'ok', planType: 'max_20x', session: { usedPercent: 10, windowMinutes: 300 } } } }
  assert.equal(collectAccounts(server)[0].key, fingerprint('claude', 'two@example.invalid'))
  const v = view(server)
  const two = v.rows.find((r) => r.key === fingerprint('claude', 'two@example.invalid'))!
  assert.deepEqual(Object.keys(two.cells), ['local', 'gpu-box'])
  const only = view({ codex: { systemDefault: { hasAuth: true, providerAccountId: 'cx-9' } } })
  const back = planSync(only, localSources(RAW, '/h/.codex'), SSH).items.filter((i) => i.to === 'local')
  assert.deepEqual(back.map((i) => [i.provider, Boolean(i.blocked)]), [['codex', true]])
})

test('план: копировать можно только с SSH-доступом и данными сборщика; Antigravity и сломанный вход — нельзя', () => {
  const plan = planSync(view({ codex: { systemDefault: { hasAuth: true, providerAccountId: 'cx-1' } } }), localSources(RAW, '/h/.codex'), SSH)
  assert.deepEqual(
    plan.items.map((i) => [i.to, i.label, i.blocked === null, Boolean(i.warn)]),
    [
      ['gpu-box', 'Аккаунт 1', true, true],
      ['gpu-box', 'Аккаунт 2', true, false],
      ['gpu-box', 'Аккаунт 3', false, false],
      ['mini', 'Аккаунт 1', false, true],
      ['mini', 'Аккаунт 2', false, false],
      ['mini', 'Аккаунт 3', false, false],
      ['mini', 'Codex · системный вход', false, true]
    ],
    'Codex уже есть на сервере (тот же вход) — его в плане нет'
  )
  assert.match(plan.items[2].blocked ?? '', /вход не действует/)
  assert.match(plan.items[4].blocked ?? '', /нет SSH-доступа/)
  const agy: LocalSource = { key: 'k', provider: 'antigravity', label: 'agy', home: '/x', active: true, broken: null }
  assert.match(planSync(view({}), [agy], SSH).items[0].blocked ?? '', /зашифрованным/)
})

function fakeExec(fail: 'none' | 'finish' = 'none') {
  const calls: { cmd: string; args: string[]; stdin?: string[] }[] = []
  const exec: Exec = async (cmd, args, opts) => {
    calls.push({ cmd, args, stdin: opts?.stdinFrom ? [opts.stdinFrom.cmd, ...opts.stdinFrom.args] : undefined })
    const remote = args.at(-1) ?? ''
    if (remote.includes('accounts.beginClaudeSignIn')) return { code: 0, out: '{"ok":true,"result":{"accountId":"new-acc-77","configDir":"D:\\\\profiles\\\\u\\\\AppData\\\\Roaming\\\\orca\\\\claude-profiles\\\\new-acc-77\\\\home"}}' }
    if (remote.includes('accounts.finishClaudeSignIn')) return fail === 'finish' ? { code: 1, out: '{"ok":false,"message":"This Claude account is already added."}' } : { code: 0, out: '{"ok":true,"result":{}}' }
    if (remote.includes('accounts.cancelClaudeSignIn')) return { code: 0, out: '{"ok":true,"result":{}}' }
    if (remote.includes('account rm')) return { code: 0, out: '{"ok":true}' }
    return { code: 0, out: '' }
  }
  return { calls, exec }
}

test('копирование Claude: begin → прежние файлы в .bak → tar-поток в выданную папку → finish; секрет не в тексте команд', async () => {
  const plan = planSync(view({}), localSources(RAW, '/h/.codex'), SSH)
  const item = plan.items.find((i) => i.label === 'Аккаунт 2' && i.to === 'gpu-box')!
  const src = localSources(RAW, '/h/.codex')[1]
  const { calls, exec } = fakeExec()
  const r = await runItem(exec, item, src, SSH['gpu-box'])
  assert.equal(r.ok, true)
  assert.equal(r.remoteAccountId, 'new-acc-77')
  const steps = calls.map((c) => c.args.at(-1) ?? '')
  assert.match(steps[0], /orca-account-rpc\.cjs.*accounts\.beginClaudeSignIn/)
  assert.match(steps[1], /ren .*\.credentials\.json\.bak-\d{8}T\d{6}/, 'прежние файлы сохраняются с пометкой времени')
  assert.match(steps[2], /^tar -xf - -C "D:\/profiles\/u\/AppData\/Roaming\/orca\/claude-profiles\/new-acc-77\/home"$/)
  assert.deepEqual(calls[2].stdin, ['tar', '-cf', '-', '-C', HOME, '.credentials.json', '.claude.json'], 'файлы идут потоком с диска')
  assert.match(steps[3], /accounts\.finishClaudeSignIn/)
  assert.equal(calls.some((c) => c.args.join(' ').includes('учебный файл')), false, 'содержимого файла входа в командах нет')
  assert.equal(calls.every((c) => c.cmd === 'ssh' && c.args.includes('BatchMode=yes')), true)
})

test('сбой регистрации — папка отменяется; «вернуть как было» убирает аккаунт', async () => {
  const plan = planSync(view({}), localSources(RAW, '/h/.codex'), SSH)
  const item = plan.items.find((i) => i.label === 'Аккаунт 2' && i.to === 'gpu-box')!
  const { calls, exec } = fakeExec('finish')
  await assert.rejects(() => runItem(exec, item, localSources(RAW, '/h/.codex')[1], SSH['gpu-box']), /already added/)
  assert.match(calls.at(-1)!.args.at(-1)!, /accounts\.cancelClaudeSignIn/)
  const blocked = plan.items.find((i) => i.blocked)!
  assert.equal((await runItem(exec, blocked, localSources(RAW, '/h/.codex')[2], SSH['gpu-box'])).ok, false)
  const u = fakeExec()
  const r = await undoItem(u.exec, { id: 'j', at: 1, key: 'k', provider: 'claude', to: 'gpu-box', remoteAccountId: 'new-acc-77', ok: true, message: '', undoneAt: null }, SSH['gpu-box'])
  assert.equal(r.ok, true)
  assert.equal(u.calls[0].args.at(-1), 'orca account rm --agent claude --account new-acc-77 --json')
})
