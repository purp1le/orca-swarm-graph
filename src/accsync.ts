// EXPERIMENTAL, off by default (setting `accountSync`). Account sync: copies this computer's account logins where they are missing.
// It relies on Orca's undocumented internal runtime methods (see scripts/orca-account-rpc.cjs), and a copy stops working once the
// other computer refreshes the shared refresh token. The receiving computer is expected to be Windows with OpenSSH (cmd.exe).
// Синхронизация аккаунтов: копирует вход аккаунтов этого компьютера туда, где их нет.
// Только Claude и Codex: у них вход — обычный файл (`.credentials.json`, `auth.json`) на Linux и Windows.
// Antigravity хранится в зашифрованном хранилище Orca (safeStorage: DPAPI / связка ключей) — копированием не переносится.
// Файлы входа не читаются и не печатаются: tar-поток с диска сразу в SSH. Регистрация — штатными методами Orca
// принимающего компьютера (begin → файлы в выданную папку → finish), прежние файлы сохраняются рядом с пометкой времени.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { AccountsView, ShellId, SyncItem, SyncPlan, SyncRow } from './protocol'
import { t } from './i18n'

/** Как дойти до компьютера по SSH и где на нём папка плагина (с помощником `scripts/orca-account-rpc.cjs`). */
export type SshHost = { ssh: string; key: string; pluginDir: string; orcaExe: string; resources: string }

/** No computers until the owner lists them in the setting `sshHosts`. */
export const DEFAULT_SSH_HOSTS = '{}'

export function parseSshHosts(text: unknown): Record<string, SshHost> {
  try {
    const v = JSON.parse(typeof text === 'string' && text.trim() ? text : DEFAULT_SSH_HOSTS) as Record<string, Partial<SshHost>>
    const out: Record<string, SshHost> = {}
    for (const [name, h] of Object.entries(v)) {
      if (h && typeof h.ssh === 'string' && typeof h.pluginDir === 'string') {
        out[name] = {
          ssh: h.ssh,
          key: (h.key ?? '~/.ssh/id_ed25519').replace(/^~(?=\/)/, homedir()),
          pluginDir: h.pluginDir,
          orcaExe: h.orcaExe ?? '%LOCALAPPDATA%\\Programs\\orca\\Orca.exe',
          resources: h.resources ?? '%LOCALAPPDATA%\\Programs\\orca\\resources'
        }
      }
    }
    return out
  } catch {
    return {}
  }
}

/** Источник на этом компьютере: папка входа аккаунта (не печатается в отчёт). */
export type LocalSource = { key: string; provider: ShellId; label: string; home: string; active: boolean; broken: string | null }

/** Что можно скопировать: аккаунты этого компьютера, которых нет на компьютере с SSH-доступом и данными сборщика. */
export function planSync(view: AccountsView, sources: LocalSource[], ssh: Record<string, SshHost>): SyncPlan {
  const items: SyncItem[] = []
  for (const h of view.hosts) {
    if (h.host === 'local') continue
    const reach = ssh[h.host]
    for (const s of sources) {
      const row = view.rows.find((r) => r.key === s.key)
      if (row?.cells[h.host]) continue
      let blocked: string | null = null
      if (s.provider === 'antigravity') blocked = t('sync.agyEncrypted')
      else if (s.broken) blocked = t('sync.brokenHere', { note: s.broken })
      else if (!reach) blocked = t('sync.noSsh')
      else if (h.status !== 'ok') blocked = t('sync.noCollector')
      items.push({
        id: `${s.key}>${h.host}`,
        key: s.key,
        provider: s.provider,
        label: s.label,
        to: h.host,
        toLabel: h.label,
        activeHere: s.active,
        warn: s.active ? t('sync.activeWarn') : null,
        blocked
      })
    }
  }
  // Обратно: аккаунты других компьютеров, которых нет здесь. Источник — их файлы входа; пока только показываем.
  const here = new Set(view.rows.filter((r) => r.cells.local).map((r) => r.key))
  for (const h of view.hosts) {
    if (h.host === 'local' || h.status !== 'ok') continue
    for (const r of view.rows) {
      const c = r.cells[h.host]
      if (!c || here.has(r.key) || r.provider === 'antigravity') continue
      items.push({
        id: `${r.key}<${h.host}`,
        key: r.key,
        provider: r.provider,
        label: t('sync.fromHost', { label: r.label, host: h.label }),
        to: 'local',
        toLabel: t('host.local'),
        activeHere: false,
        warn: null,
        blocked: c.note && /sign in again/i.test(c.note) ? t('sync.brokenThere', { note: c.note }) : t('sync.reverseTodo')
      })
    }
  }
  return { items, at: Date.now() }
}

// ---------- выполнение ----------

export type Exec = (cmd: string, args: string[], opts?: { stdinFrom?: { cmd: string; args: string[] }; timeoutMs?: number }) => Promise<{ code: number; out: string }>

/** Настоящий запуск: при `stdinFrom` вывод первой команды идёт прямо во вторую (секреты не проходят через память плагина как текст). */
export const realExec: Exec = (cmd, args, opts = {}) =>
  new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: [opts.stdinFrom ? 'pipe' : 'ignore', 'pipe', 'pipe'], windowsHide: true })
    let out = ''
    child.stdout?.on('data', (d) => (out += String(d)))
    child.stderr?.on('data', (d) => (out += String(d)))
    if (opts.stdinFrom) {
      const src = spawn(opts.stdinFrom.cmd, opts.stdinFrom.args, { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
      src.stdout.pipe(child.stdin!)
    }
    const timer = setTimeout(() => child.kill(), opts.timeoutMs ?? 120_000)
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code: code ?? 1, out: out.slice(0, 20_000) })
    })
    child.on('error', (e) => {
      clearTimeout(timer)
      resolve({ code: 1, out: e.message })
    })
  })

function sshArgs(h: SshHost, command: string): string[] {
  return ['-i', h.key, '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes', '-o', 'LogLevel=ERROR', '-o', 'ConnectTimeout=10', h.ssh, command]
}

/** Вызов помощника на принимающем компьютере: методы рантайма Orca, ответ без почт. */
async function rpc(exec: Exec, h: SshHost, method: string, params?: unknown): Promise<Record<string, unknown>> {
  const helper = `${h.pluginDir}/scripts/orca-account-rpc.cjs`.replace(/\//g, '\\')
  // Параметры — только id и пути папок; кавычки JSON для cmd удваиваются.
  const json = params === undefined ? '' : ` "${JSON.stringify(params).replace(/"/g, '\\"')}"`
  const r = await exec('ssh', sshArgs(h, `set ELECTRON_RUN_AS_NODE=1&& "${h.orcaExe}" "${helper}" "${h.resources}" ${method}${json}`), { timeoutMs: 150_000 })
  const line = r.out.trim().split('\n').reverse().find((l) => l.startsWith('{'))
  if (!line) throw new Error(t('sync.helperSilent', { code: r.code, out: r.out.replace(/\S+@\S+/g, '<hidden>').slice(0, 200) }))
  const v = JSON.parse(line) as { ok: boolean; result?: Record<string, unknown>; message?: string }
  if (!v.ok) throw new Error(v.message ?? t('sync.helperError'))
  return v.result ?? {}
}

/** Файлы входа оболочки (копируются как непрозрачные). У Claude `.claude.json` — по нему Orca узнаёт, чей это вход. */
export const LOGIN_FILES: Record<'claude' | 'codex', string[]> = { claude: ['.credentials.json', '.claude.json'], codex: ['auth.json'] }

export type SyncJournalEntry = { id: string; at: number; key: string; provider: ShellId; to: string; remoteAccountId: string | null; ok: boolean; message: string; undoneAt: number | null }

export async function runItem(exec: Exec, item: SyncItem, src: LocalSource, h: SshHost): Promise<SyncRow & { remoteAccountId: string | null }> {
  if (item.blocked) return { id: item.id, ok: false, message: item.blocked, remoteAccountId: null }
  if (src.provider !== 'claude' && src.provider !== 'codex') return { id: item.id, ok: false, message: t('sync.unsupported'), remoteAccountId: null }
  const files = LOGIN_FILES[src.provider].filter((f) => existsSync(join(src.home, f)))
  if (!files.includes(LOGIN_FILES[src.provider][0])) return { id: item.id, ok: false, message: t('sync.noLoginFile'), remoteAccountId: null }
  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)
  if (src.provider === 'claude') {
    const begin = await rpc(exec, h, 'accounts.beginClaudeSignIn', {})
    const accountId = String(begin.accountId ?? '')
    const dir = String(begin.configDir ?? '')
    if (!accountId || !dir) throw new Error(t('sync.noSignInDir'))
    try {
      // Прежние файлы входа в выданной папке (обычно их нет) — сохранить рядом с пометкой времени.
      const winDir = dir.replace(/\//g, '\\')
      const keep = files.map((f) => `if exist "${winDir}\\${f}" ren "${winDir}\\${f}" "${f}.bak-${stamp}"`).join(' & ')
      await exec('ssh', sshArgs(h, `cmd /c "${keep}"`))
      const put = await exec('ssh', sshArgs(h, `tar -xf - -C "${dir.replace(/\\/g, '/')}"`), { stdinFrom: { cmd: 'tar', args: ['-cf', '-', '-C', src.home, ...files] } })
      if (put.code !== 0) throw new Error(t('sync.putFailed', { out: put.out.slice(0, 160) }))
      await rpc(exec, h, 'accounts.finishClaudeSignIn', { accountId, runtime: 'host' })
    } catch (e) {
      await rpc(exec, h, 'accounts.cancelClaudeSignIn', { accountId, runtime: 'host' }).catch(() => undefined)
      throw e
    }
    return { id: item.id, ok: true, message: t('sync.addedId', { host: item.toLabel, id: accountId.slice(-4) }), remoteAccountId: accountId }
  }
  // Codex: the file goes to a temporary folder in the receiving computer's public folder (%PUBLIC%, expanded by cmd there);
  // Orca moves it into its own account folder. The helper resolves `public:<name>` to the same folder.
  const name = `sg-codex-${stamp}`
  try {
    const put = await exec('ssh', sshArgs(h, `mkdir "%PUBLIC%\\${name}" && tar -xf - -C "%PUBLIC%/${name}"`), { stdinFrom: { cmd: 'tar', args: ['-cf', '-', '-C', src.home, ...files] } })
    if (put.code !== 0) throw new Error(t('sync.putFailed', { out: put.out.slice(0, 160) }))
    const r = await rpc(exec, h, 'accounts.addCodexFromHome', { sourceHome: `public:${name}` })
    const ids = (r.codex as { id: string }[] | undefined) ?? []
    return { id: item.id, ok: true, message: t('sync.added', { host: item.toLabel }), remoteAccountId: ids.at(-1)?.id ?? null }
  } finally {
    await exec('ssh', sshArgs(h, `cmd /c "rmdir /s /q %PUBLIC%\\${name}"`)).catch(() => undefined)
  }
}

/** «Вернуть как было»: убрать добавленный аккаунт с принимающего компьютера (Orca удаляет и его файлы входа). */
export async function undoItem(exec: Exec, entry: SyncJournalEntry, h: SshHost): Promise<{ ok: boolean; message: string }> {
  if (!entry.remoteAccountId) return { ok: false, message: t('sync.noRemoteId') }
  const r = await exec('ssh', sshArgs(h, `orca account rm --agent ${entry.provider} --account ${entry.remoteAccountId} --json`))
  const ok = r.code === 0 && r.out.includes('"ok":true')
  return { ok, message: ok ? t('sync.undone') : t('sync.undoFailed', { out: r.out.replace(/\S+@\S+/g, '<hidden>').slice(0, 200) }) }
}
