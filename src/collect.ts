// Сборщик: что один компьютер отдаёт холсту на другом. Чистые функции, без ввода-вывода.
// Почты и секреты наружу не выходят: почта нужна только как вход отпечатка (sha-256) и сразу отбрасывается.
import { createHash } from 'node:crypto'
import type { AccountCell, AccountHost, AccountRow, AccountsView, CollectAccount, CollectReport, CollectSession, LimitWindow, ShellId, SubLimit } from './protocol'
import { parseLimits } from './sources'
import { todayOf, todayTotal, type RawSession, type TokenDay } from './tokens'
import { locale, t } from './i18n'

/** Сколько сессий отдаёт сборщик: работающие и свежие за двое суток, не больше. */
export const COLLECT_SESSIONS_MAX = 200
const FRESH_MS = 48 * 3600_000

export function fingerprint(provider: string, identity: string): string {
  return createHash('sha256').update(`swarm-graph|${provider}|${identity.trim().toLowerCase()}`).digest('hex').slice(0, 12)
}

function clean(v: unknown): string | null {
  return typeof v === 'string' && v.trim() && !v.includes('@') ? v.trim() : null
}

type RawAcc = { id?: unknown; email?: unknown; organizationName?: unknown; organizationUuid?: unknown; planType?: unknown; home?: unknown }
type RawProv = { accounts?: RawAcc[]; activeAccountId?: unknown; systemDefault?: { hasAuth?: unknown; providerAccountId?: unknown } | null; systemDefaultEmail?: unknown }
type RawInactive = { accountId?: unknown; rateLimits?: unknown }
type RawList = {
  claude?: RawProv
  codex?: RawProv
  antigravity?: { currentAccount?: { subject?: unknown; identityKnown?: unknown } | null; accounts?: RawAcc[]; activeAccountId?: unknown } | null
  rateLimits?: Record<string, unknown> & { inactiveClaudeAccounts?: RawInactive[]; inactiveCodexAccounts?: RawInactive[] }
  inactiveClaudeAccounts?: RawInactive[]
  inactiveCodexAccounts?: RawInactive[]
}

/** Окна лимита из ответа Orca для одного поставщика (та же разборка, что у «Used …%»). */
function windowsOf(provider: string, rl: unknown): { windows: LimitWindow[]; plan: string | null; note: string | null } {
  if (!rl || typeof rl !== 'object') return { windows: [], plan: null, note: null }
  // У неактивных аккаунтов Orca может не писать `status`: без ошибки считаем ответ годным.
  const v = rl as { status?: unknown; error?: unknown; provider?: unknown }
  const fixed = { ...v, provider: v.provider ?? provider, status: v.status ?? (v.error ? 'error' : 'ok') }
  const lim: SubLimit | undefined = parseLimits({ rateLimits: { [provider]: fixed } })[0]
  const plan = (rl as { planType?: unknown }).planType
  return { windows: lim?.windows ?? [], plan: lim?.plan ?? clean(plan), note: lim ? null : clean(v.error) }
}

/** Отпечаток аккаунта Claude/Codex из записи Orca (тот же, что в таблице). */
function managedKey(provider: ShellId, a: RawAcc): string {
  const identity = typeof a.email === 'string' && a.email ? a.email : typeof a.organizationUuid === 'string' ? `org:${a.organizationUuid}` : `id:${a.id}`
  return fingerprint(provider, identity)
}

/**
 * Папки входа аккаунтов этого компьютера — только для копирования на другой компьютер (в отчёт не идут).
 * Сломанный вход (Orca просит войти заново) помечается: копировать его бессмысленно.
 */
export function localSources(raw: unknown, codexHome: string): import('./accsync').LocalSource[] {
  const r = (raw ?? {}) as RawList & { claude?: RawProv & { accounts?: (RawAcc & { home?: unknown })[] } }
  const rl = r.rateLimits ?? {}
  const inactive = new Map((r.inactiveClaudeAccounts ?? rl.inactiveClaudeAccounts ?? []).map((a) => [a.accountId, a.rateLimits as { error?: unknown } | null]))
  const out: import('./accsync').LocalSource[] = []
  const active = typeof r.claude?.activeAccountId === 'string' ? r.claude.activeAccountId : null
  ;(r.claude?.accounts ?? []).forEach((a, i) => {
    if (typeof a.id !== 'string' || typeof a.home !== 'string') return
    const err = clean(inactive.get(a.id)?.error)
    out.push({
      key: managedKey('claude', a),
      provider: 'claude',
      label: [clean(a.organizationName) ?? t('acc.numbered', { n: i + 1 }), clean(a.planType)].filter(Boolean).join(' · '),
      home: a.home,
      active: a.id === active,
      broken: err && /sign in again|войдите/i.test(err) ? err : null
    })
  })
  const sys = r.codex?.systemDefault
  if (sys?.hasAuth === true && typeof sys.providerAccountId === 'string' && sys.providerAccountId) {
    out.push({ key: fingerprint('codex', `acct:${sys.providerAccountId}`), provider: 'codex', label: `Codex · ${t('acc.systemLower')}`, home: codexHome, active: !r.codex?.activeAccountId, broken: null })
  }
  return out
}

/** Аккаунты этого компьютера по `orca account list`: подпись без почт, отпечаток, активный, окна лимита. */
export function collectAccounts(raw: unknown): CollectAccount[] {
  const r = (raw ?? {}) as RawList
  const rl = r.rateLimits ?? {}
  const inactive = (list: RawInactive[] | undefined) => new Map((list ?? []).filter((a) => typeof a.accountId === 'string').map((a) => [a.accountId as string, a.rateLimits]))
  const inactiveClaude = inactive(r.inactiveClaudeAccounts ?? rl.inactiveClaudeAccounts)
  const inactiveCodex = inactive(r.inactiveCodexAccounts ?? rl.inactiveCodexAccounts)
  const out: CollectAccount[] = []
  const managed = (provider: ShellId, p: RawProv | undefined, others: Map<string, unknown>) => {
    const active = typeof p?.activeAccountId === 'string' ? p.activeAccountId : null
    ;(p?.accounts ?? []).forEach((a, i) => {
      if (typeof a.id !== 'string' || !a.id) return
      // Отпечаток — от почты (одинаков на всех компьютерах); почты нет — от организации или id.
      const isActive = a.id === active
      const lim = windowsOf(provider, isActive ? rl[provider] : others.get(a.id))
      const plan = clean(a.planType) ?? lim.plan
      const org = clean(a.organizationName)
      out.push({ key: managedKey(provider, a), provider, label: [org ?? t('acc.numbered', { n: i + 1 }), plan].filter(Boolean).join(' · '), active: isActive, plan, windows: lim.windows, note: lim.note })
    })
    const sys = p?.systemDefault
    if (sys?.hasAuth === true) {
      const id = typeof sys.providerAccountId === 'string' && sys.providerAccountId ? sys.providerAccountId : null
      const lim = windowsOf(provider, active ? undefined : rl[provider])
      out.push({
        key: id ? fingerprint(provider, `acct:${id}`) : `${provider}-system`,
        provider,
        label: [t('acc.system'), lim.plan].filter(Boolean).join(' · '),
        active: !active,
        plan: lim.plan,
        windows: lim.windows,
        note: lim.note
      })
    }
  }
  managed('claude', r.claude, inactiveClaude)
  // Системный вход Claude (свой `~/.claude`, вне Orca): Orca не даёт для него флага, но знает его лимит.
  if (!(typeof r.claude?.activeAccountId === 'string' && r.claude.activeAccountId) && rl.claude && typeof rl.claude === 'object') {
    const lim = windowsOf('claude', rl.claude)
    if (lim.plan || lim.windows.length > 0) {
      // Почта системного входа (если Orca её знает) — только как вход отпечатка: тогда строка сводится с тем же аккаунтом на других компьютерах.
      const email = typeof r.claude?.systemDefaultEmail === 'string' && r.claude.systemDefaultEmail ? r.claude.systemDefaultEmail : null
      out.push({ key: email ? fingerprint('claude', email) : 'claude-system', provider: 'claude', label: [t('acc.system'), lim.plan].filter(Boolean).join(' · '), active: true, plan: lim.plan, windows: lim.windows, note: lim.note })
    }
  }
  managed('codex', r.codex, inactiveCodex)
  // Antigravity: Orca хранит только текущий вход `agy`; кто это — Orca может не знать.
  const ag = r.antigravity
  const agLim = windowsOf('antigravity', rl.antigravity)
  if (ag && (agLim.windows.length > 0 || ag.currentAccount)) {
    const subject = typeof ag.currentAccount?.subject === 'string' && ag.currentAccount.subject ? ag.currentAccount.subject : null
    out.push({
      key: subject ? fingerprint('antigravity', subject) : 'antigravity-current',
      provider: 'antigravity',
      label: [t('acc.agy'), agLim.plan].filter(Boolean).join(' · '),
      active: true,
      plan: agLim.plan,
      windows: agLim.windows,
      note: agLim.note
    })
  }
  return out
}

/** Отчёт сборщика из того, что воркер этого компьютера уже знает. */
export function buildReport(args: {
  now: number
  platform: string
  accountsRaw: unknown
  accountsError: string | null
  sessions: RawSession[] | null
  day: TokenDay | null
  agyCount: number
  agyError: string | null
}): CollectReport {
  const { now, sessions, day } = args
  const fresh = (sessions ?? [])
    .filter((s) => s.running || now - s.updatedAt < FRESH_MS)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, COLLECT_SESSIONS_MAX)
  const rows: CollectSession[] = fresh.map((s) => ({
    sessionId: s.sessionId,
    agent: s.agent,
    title: s.title.slice(0, 160),
    workspaceId: s.workspaceId,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
    totalTokens: s.totalTokens,
    running: s.running,
    today: day ? todayOf(day, s) : null
  }))
  const tt = sessions && day ? todayTotal(day, sessions) : { total: null, since: null }
  return {
    v: 1,
    at: now,
    platform: args.platform,
    accounts: args.accountsRaw ? collectAccounts(args.accountsRaw) : [],
    accountsError: args.accountsError,
    limits: args.accountsRaw ? parseLimits(args.accountsRaw) : [],
    sessions: rows,
    tokens: { today: tt.total, since: tt.since, note: sessions ? null : t('model.noHistory') },
    antigravity: { conversations: args.agyCount, error: args.agyError }
  }
}

/** Похоже ли на ответ сборщика (сервер мог отдать чужую или старую версию). */
export function isReport(v: unknown): v is CollectReport {
  const r = v as CollectReport | null
  return Boolean(r && r.v === 1 && Array.isArray(r.accounts) && Array.isArray(r.sessions) && r.tokens && typeof r.at === 'number')
}

/** Самое тесное окно: сколько осталось и какое окно. */
function cellOf(a: CollectAccount): AccountCell {
  const worst = [...a.windows].sort((x, y) => y.used - x.used)[0]
  return { active: a.active, plan: a.plan, left: worst ? 100 - worst.used : null, window: worst?.label ?? null, windows: a.windows, note: a.note }
}

export type HostCollect = { host: string; label: string; report: CollectReport | null; status: AccountHost['status']; note: string | null }

/** Таблица «аккаунт × компьютер». Строки — по отпечатку, столбцы — компьютеры в порядке холста. */
export function accountsView(hosts: HostCollect[]): AccountsView {
  const rows = new Map<string, AccountRow>()
  for (const h of hosts) {
    for (const a of h.report?.accounts ?? []) {
      // Текущий вход agy без известного владельца — отдельная строка на каждом компьютере.
      const key = a.key === 'antigravity-current' || a.key.endsWith('-system') ? `${a.key}:${h.host}` : a.key
      const row = rows.get(key) ?? { key, provider: a.provider, label: a.key === 'antigravity-current' ? `${a.label} (${h.label})` : a.label, cells: {} }
      row.cells[h.host] = cellOf(a)
      rows.set(key, row)
    }
  }
  const order: Record<ShellId, number> = { claude: 0, codex: 1, antigravity: 2 }
  return {
    hosts: hosts.map((h) => ({ host: h.host, label: h.label, status: h.status, note: h.note, at: h.report?.at ?? null })),
    rows: [...rows.values()].sort((a, b) => order[a.provider] - order[b.provider] || a.label.localeCompare(b.label, locale()))
  }
}

export const EMPTY_ACCOUNTS: AccountsView = { hosts: [], rows: [] }
