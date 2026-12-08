// Смена подписки: какие аккаунты можно выбрать и что случится с сессиями. Чистые функции, без ввода-вывода.
// Почты аккаунтов не читаются и не показываются: подпись — номер, тариф и хвост id.
import type { AccountChoice, ShellId, SwarmNode, SwitchHost, SwitchPlan, SwitchSession, SwitchShell } from './protocol'
import { locale, t } from './i18n'

export const SHELLS: { agent: ShellId; label: string }[] = [
  { agent: 'claude', label: 'Claude' },
  { agent: 'codex', label: 'Codex' },
  { agent: 'antigravity', label: 'Antigravity' }
]

type RawAccount = { id?: unknown; organizationName?: unknown; planType?: unknown; label?: unknown }
type RawProvider = { accounts?: RawAccount[]; activeAccountId?: unknown; systemDefault?: { hasAuth?: unknown } | null }
type RawAccounts = {
  claude?: RawProvider
  codex?: RawProvider
  antigravityAccounts?: Record<string, unknown> | RawAccount[] | null
  rateLimits?: Record<string, { planType?: unknown } | undefined>
  inactiveClaudeAccounts?: { accountId?: unknown; rateLimits?: { planType?: unknown } | null }[]
}

function tail(id: string): string {
  return id.length > 6 ? `…${id.slice(-4)}` : id
}

function clean(v: unknown): string | null {
  // Всё, что похоже на почту, не показываем.
  return typeof v === 'string' && v.trim() && !v.includes('@') ? v.trim() : null
}

/** Аккаунты одной оболочки на этом компьютере (+ «системный вход», если он есть). */
export function accountsOf(raw: unknown, agent: ShellId): AccountChoice[] {
  const r = (raw ?? {}) as RawAccounts
  const plans = new Map<string, string>()
  for (const a of r.inactiveClaudeAccounts ?? []) {
    const plan = clean(a.rateLimits?.planType)
    if (typeof a.accountId === 'string' && plan) plans.set(a.accountId, plan)
  }
  let p: RawProvider | undefined
  if (agent === 'claude') p = r.claude
  else if (agent === 'codex') p = r.codex
  else {
    const ag = r.antigravityAccounts
    p = { accounts: Array.isArray(ag) ? ag : ag && typeof ag === 'object' ? (Object.values(ag) as RawAccount[]) : [] }
  }
  const active = typeof p?.activeAccountId === 'string' ? p.activeAccountId : null
  const activePlan = clean(r.rateLimits?.[agent]?.planType)
  const out: AccountChoice[] = []
  ;(p?.accounts ?? []).forEach((a, i) => {
    if (typeof a.id !== 'string' || !a.id) return
    const isActive = a.id === active
    const plan = clean(a.planType) ?? plans.get(a.id) ?? (isActive ? activePlan : null)
    const org = clean(a.organizationName)
    const parts = [t('acc.numbered', { n: i + 1 }), plan, org, tail(a.id)].filter(Boolean)
    out.push({ id: a.id, label: parts.join(' · '), active: isActive })
  })
  if (p?.systemDefault?.hasAuth === true) {
    out.push({ id: 'system', label: `${t('acc.system')}${!active && activePlan ? ` · ${activePlan}` : ''}`, active: !active })
  }
  return out
}

/** Что можно выбрать на каждом компьютере. Сервер — недоступно с объяснением. */
export function switchOptions(raw: unknown, remotes: { host: string; hostLabel: string }[], localLabel: string): SwitchHost[] {
  const local: SwitchHost = {
    host: 'local',
    hostLabel: localLabel,
    shells: SHELLS.map(({ agent, label }): SwitchShell => {
      const accounts = accountsOf(raw, agent)
      const available = accounts.length >= 2
      return {
        agent,
        label,
        accounts,
        available,
        why: available ? null : accounts.length === 0 ? t('sw.noAccounts', { shell: label }) : t('sw.oneAccount', { shell: label })
      }
    })
  }
  const remote = remotes.map(
    (r): SwitchHost => ({
      host: r.host,
      hostLabel: r.hostLabel,
      shells: SHELLS.map(({ agent, label }) => ({
        agent,
        label,
        accounts: [],
        available: false,
        why: t('sw.remote')
      }))
    })
  )
  return [local, ...remote]
}

function sessionOf(n: SwarmNode): SwitchSession {
  const working = n.state === 'working'
  const waitingPermission = n.needsYou && n.state === 'waiting'
  const loses: string[] = []
  if (working) loses.push(t('sw.loseWorking'))
  if (waitingPermission) loses.push(t('sw.loseQuestion'))
  if (n.dispatchTask) loses.push(t('sw.loseTask', { task: n.dispatchTask }))
  let resumable = true
  let stoppable = true
  let why: string | null = null
  if (n.surface === 'chat') {
    resumable = false
    stoppable = false
    why = t('sw.chat')
  } else if (!n.open.terminal) {
    resumable = false
    stoppable = false
    why = t('sw.noHandle')
  } else if (!n.historyId) {
    resumable = false
    why = t('sw.noHistory')
  } else if (!n.open.workspaceId) {
    resumable = false
    why = t('sw.noWorkspace')
  }
  return { nodeId: n.id, title: n.title, working, waitingPermission, loses, surface: n.surface, resumable, stoppable, why }
}

/** Будет ли сессия остановлена (чаты — нет: плагин их не останавливает). */
export function willStop(s: SwitchSession): boolean {
  return s.stoppable
}

export function planSwitch(args: {
  token: string
  nodes: SwarmNode[]
  host: string
  hostLabel: string
  agent: ShellId
  account: AccountChoice | null
  shell: SwitchShell | null
}): SwitchPlan {
  const { nodes, host, agent, account, shell } = args
  const seen = new Set<string>()
  // Бот и его чат — одна сессия: берём один раз.
  const mine = nodes.filter((n) => {
    if (!(n.kind === 'agent' || n.session) || n.host !== host || n.shell !== agent || n.service) return false
    const key = n.session ?? n.id
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  const sessions = mine.map(sessionOf).sort((a, b) => Number(b.working) - Number(a.working) || a.title.localeCompare(b.title, locale()))
  const redispatch = mine.filter((n) => n.dispatchTask && willStop(sessionOf(n))).map((n) => ({ task: n.dispatchTask as string, title: n.title }))
  const stop = sessions.filter(willStop)
  const resume = stop.filter((s) => s.resumable)
  let blocked: string | null = null
  if (!shell || !shell.available) blocked = shell?.why ?? t('sw.shellUnavailable')
  else if (!account) blocked = t('sw.noAccount')
  else if (account.active) blocked = t('sw.alreadyActive')
  const label = account?.label ?? '—'
  return {
    token: args.token,
    host,
    hostLabel: args.hostLabel,
    agent,
    accountId: account?.id ?? '',
    accountLabel: label,
    sessions,
    working: stop.filter((s) => s.working).length,
    redispatch,
    steps: [
      t('sw.step1', { account: label, shell: shell?.label ?? agent }),
      t('sw.step2', { n: stop.length, shell: shell?.label ?? agent }),
      t('sw.step3', { n: resume.length }),
      t('sw.step4')
    ],
    blocked
  }
}
