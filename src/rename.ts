// Понятные имена: что переименовать и как назвать. Чистые функции без ввода-вывода.
// Rule: “Group · gist of the task”, short, taken from the task title.
// Трогаем только бессмысленные имена; главные пространства (main, master) — никогда.
import type { GroupConfig, RenameKind, RenamePending } from './protocol'
import { groupOf, type RawWorktree } from './model'
import { t as tr } from './i18n'

/** Вкладка-терминал на хосте (`orca terminal list`). */
export type RawTerminal = { handle: string; title: string; agent: string | null; worktreePath: string | null }

export type RenameTarget = RenamePending & {
  /** Как обратиться к объекту. */
  ref: { selector?: string | null; session?: string | null; terminal?: string | null; path?: string | null }
}

const MAIN_NAMES = new Set(['main', 'master', 'trunk', 'develop', 'head'])

/** Слова, которые сами по себе понятны разработчику и не похожи на случайные. */
const DEV_WORDS = new Set([
  'main', 'master', 'dev', 'develop', 'staging', 'release', 'hotfix', 'fix', 'feature', 'cleanup', 'refactor', 'docs',
  'test', 'tests', 'ci', 'build', 'builds', 'deploy', 'wip', 'temp', 'tmp', 'experiment', 'sandbox', 'playground',
  'prototype', 'demo', 'review', 'merge', 'backup', 'notes', 'scratch', 'home', 'server', 'client', 'frontend', 'backend'
])

/** Типовые заголовки, которые Orca или агент ставят сами. */
const GENERIC_TITLE = [
  /^$/,
  /^(new|untitled) ?(chat|session|conversation)?$/i,
  /^(новый|новая)? ?(чат|сессия|беседа|вкладка)( \d+)?$/i,
  /^без названия$/i,
  /^(chat|session|terminal|shell|tab)( \d+)?$/i,
  /^(терминал|оболочка)( \d+)?$/i,
  /^(claude|claude code|codex|gemini|gemini cli|antigravity|opencode|cursor|copilot|droid|grok)( (chat|ready|session))?$/i,
  /^(bash|zsh|sh|fish|pwsh|powershell|cmd)(\.exe)?$/i,
  // Заголовок окна оболочки Windows: «Администратор: C:\…\powershell.exe».
  /^(администратор|administrator)?:?\s*[a-z]:\\.*\.exe$/i,
  /^[a-z]:\\.*\.exe$/i
]

export function isGenericTitle(title: string | null | undefined): boolean {
  const t = (title ?? '').replace(/\s+/g, ' ').trim()
  return GENERIC_TITLE.some((re) => re.test(t))
}

/**
 * Случайное слово или код: одно слово из латинских букв, которого нет ни в ветке, ни в имени проекта
 * (`galeocerdo`, `coelacanth`), или короткий код из букв разного регистра с цифрами (`Q4mj`).
 */
export function isRandomName(name: string | null | undefined, ctx: { branch?: string | null; repo?: string | null } = {}): boolean {
  const n = (name ?? '').trim()
  if (!n) return true
  if (/^(?=.*\d)(?=.*[a-z])(?=.*[A-Z])[A-Za-z0-9]{3,8}$/.test(n)) return true
  if (!/^[a-z]{5,16}$/.test(n)) return false
  if (DEV_WORDS.has(n)) return false
  const branch = (ctx.branch ?? '').toLowerCase()
  const repo = (ctx.repo ?? '').toLowerCase()
  return !branch.includes(n) && !repo.includes(n)
}

/** Суть задачи: без служебных приставок, ссылок и хвостов, не длиннее `max` знаков. */
export function essence(text: string | null | undefined, max = 44): string | null {
  let t = (text ?? '').replace(/\s+/g, ' ').trim()
  if (!t) return null
  t = t.replace(/^#+\s*/, '')
  // “O2:”, “Orchestrator:” at the start are service prefixes.
  t = t.replace(/^(о|o)\d+\s*[:.]\s*/i, '').replace(/^(оркестратор|orchestrator)\s*:\s*/i, '')
  // Первая часть до запятой или точки обычно и есть суть.
  const cut = t.split(/[,.;!?]\s/)[0]
  if (cut.length >= 8) t = cut
  t = t.replace(/\s+—\s+/g, ' ').replace(/\s*\(#?\d+\)$/, '').trim()
  if (t.length <= max) return t
  const words = t.slice(0, max + 1).split(' ')
  words.pop()
  const short = words.join(' ').replace(/[\s,—:-]+$/, '')
  return short.length >= 8 ? short : t.slice(0, max).trimEnd()
}

/** Суть из ветки: `merge/autorig-joints` → `autorig joints`. */
export function branchEssence(branch: string | null | undefined): string | null {
  const b = (branch ?? '').replace(/^refs\/heads\//, '').trim()
  if (!b) return null
  const last = b.split('/').pop() ?? b
  if (MAIN_NAMES.has(last.toLowerCase())) return null
  const words = last.replace(/[-_]+/g, ' ').trim()
  return words.length >= 4 ? words : null
}

export function niceName(group: string, core: string): string {
  const g = group.trim()
  // The gist already starts with the group name (“Acme — …”): do not repeat it.
  const c = core.replace(new RegExp(`^${g.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*[—:·-]?\\s*`, 'i'), '').trim()
  return `${g} · ${c || core}`
}

function groupName(project: string | null | undefined, groups: GroupConfig[]): string {
  const id = groupOf(project ?? null, groups)
  return groups.find((g) => g.id === id)?.name ?? tr('group.other')
}

/** Ключ объекта в журнале и в списке «не трогать». */
export function renameKey(host: string, kind: RenameKind, id: string): string {
  return `${host}|${kind}|${id}`
}

export function isMainWorktree(wt: RawWorktree): boolean {
  return Boolean(wt.isMainWorktree) || MAIN_NAMES.has((wt.displayName ?? '').trim().toLowerCase())
}

/** Кандидаты на переименование на одном хосте. */
export function planRenames(input: {
  host: string
  hostLabel: string
  worktrees: RawWorktree[]
  terminals: RawTerminal[]
  groups: GroupConfig[]
  skip: ReadonlySet<string>
}): RenameTarget[] {
  const out: RenameTarget[] = []
  const { host, hostLabel, groups, skip } = input
  // Суть — только из названия задачи или осмысленного заголовка. Последнее сообщение («продолжай») сути не несёт.
  const agentTask = (a: { taskTitle?: string | null; displayName?: string | null; conversationName?: string | null }) =>
    [a.taskTitle, a.displayName, a.conversationName].find((t) => t && !isGenericTitle(t) && !isRandomName(t)) ?? null

  for (const wt of input.worktrees) {
    if (wt.bot) continue
    const agents = wt.agents ?? []
    const group = groupName(wt.repo, groups)
    const working = agents.some((a) => a.state === 'working')

    // Пространство.
    if (!isMainWorktree(wt) && wt.address?.worktree && isRandomName(wt.displayName, { branch: wt.branch, repo: wt.repo })) {
      const key = renameKey(host, 'workspace', wt.address.worktree)
      const task = agents.map(agentTask).find(Boolean)
      const core = essence(task) ?? branchEssence(wt.branch)
      if (core && !skip.has(key)) {
        out.push({
          key,
          kind: 'workspace',
          host,
          hostLabel,
          before: wt.displayName ?? '',
          after: niceName(group, core),
          // Имя пространства служит адресом `name:<имя>`: пока агент работает, не меняем.
          wait: working ? tr('rename.waitWorking') : null,
          ref: { selector: wt.address.worktree, path: wt.path ?? null }
        })
      }
    }

    // Чаты.
    for (const a of agents) {
      const pk = a.paneKey ?? ''
      if (!pk.startsWith('structured-agent-session-') || !a.orcaSessionId) continue
      // Заголовок вкладки чата. Нет данных о заголовке — не знаем, каков он, и не трогаем.
      const title = (a.displayName || a.conversationName || '').trim()
      if (!title) continue
      if (!isGenericTitle(title) && !isRandomName(title)) continue
      const core = essence(agentTask(a))
      const key = renameKey(host, 'chat', a.orcaSessionId)
      if (skip.has(key)) continue
      // Без названия задачи — «Группа · проект · ветка» (решение владельца).
      const after = core ? niceName(group, core) : placeName(group, wt)
      if (!after) continue
      out.push({ key, kind: 'chat', host, hostLabel, before: title, after, wait: null, ref: { session: a.orcaSessionId } })
    }

    // Вкладки-терминалы с агентом.
    for (const t of input.terminals) {
      if (!t.agent || !t.worktreePath || !samePath(t.worktreePath, wt.path)) continue
      if (!isGenericTitle(t.title)) continue
      const a = agents.find((x) => x.address === t.handle) ?? agents.find((x) => x.agentType === t.agent && !(x.paneKey ?? '').startsWith('structured-'))
      const core = essence(a ? agentTask(a) : null)
      const key = renameKey(host, 'terminal', t.handle)
      if (!core || skip.has(key)) continue
      out.push({ key, kind: 'terminal', host, hostLabel, before: t.title, after: niceName(group, core), wait: null, ref: { terminal: t.handle } })
    }
  }
  return out
}

/** «Группа · проект · ветка» для чата без названия задачи; ветка — без `refs/heads/` и без префиксов вроде `user/`. */
export function placeName(group: string, wt: RawWorktree): string | null {
  const project = (wt.repo ?? '').trim()
  if (!project) return null
  const branch = (wt.branch ?? '').replace(/^refs\/heads\//, '').split('/').pop()?.trim() || (isMainWorktree(wt) ? (wt.displayName ?? '').trim() : '')
  return [group.trim(), project, branch].filter(Boolean).join(' · ')
}

function samePath(a: string | null | undefined, b: string | null | undefined): boolean {
  const n = (p: string | null | undefined) => (p ?? '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  return Boolean(a && b) && n(a) === n(b)
}
