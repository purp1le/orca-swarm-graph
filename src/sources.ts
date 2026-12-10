// Reading data from Orca and the allow-list of CLI commands. The only thing written to agents is the owner's answer to their card;
// everything that changes state is listed here by name.
import { execFile } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { AskDecision, BotAskRaw, BotCard, LimitWindow, PlanInfo, SubLimit } from './protocol'
import type { RawDispatch, RawMail, RawWorktree } from './model'
import type { RawTerminal } from './rename'
import { isPlanCandidate, parsePlan } from './plan'
import { locale, t } from './i18n'
import { cleanupAllowed } from './cleanup-allow'

/** Запускает `orca <args>` и возвращает разобранный JSON (`result`), либо бросает ошибку. */
export type CliRunner = (args: string[], timeoutMs: number) => Promise<unknown>

/** Только эти подкоманды плагин вообще может вызвать: все читают, ничего не меняют. */
const READ_ONLY = new Set([
  'worktree ps',
  'environment list',
  'bot list',
  'bot item',
  'orchestration worker-list',
  'orchestration run-show',
  'orchestration inbox',
  // The worker's task text and its final report (`task-list --run <run> --full`).
  'orchestration task-list',
  'terminal list',
  // Только ради процентов лимитов подписок (`rateLimits`) и списка аккаунтов для смены подписки; почты не берутся.
  'account list',
  // Просмотр переписки сессии и поиск по ней; агенту ничего не отправляется.
  'agent read',
  'agent list',
  'search'
])
/** Открытие сессии на сервере по клику (то же, что клик в боковой панели Orca). */
const OPEN_ONLY = new Set(['worktree activate', 'terminal switch'])
/** `bot chats` lists a bot's chats; `bot chats open <id> --bot <name> --focus` only shows one of them. */
function botChatsAllowed(args: string[]): boolean {
  if (args[0] !== 'bot' || args[1] !== 'chats') return false
  if (args[2] === 'open') {
    flagValues('bot chats open', ['bot', 'chats', ...args.slice(4)], new Set(['--bot']), new Set(['--focus']))
    if (!/^(chat:)?[\w:-]+$/.test(args[3] ?? '')) throw new Error('bot chats open only by a chat id')
    return true
  }
  flagValues('bot chats', args, new Set(['--bot']))
  return true
}
/** Переименование: только отображаемое имя и только эти флаги (ветки, папки и пути не трогаются). */
const RENAME_FLAGS: Record<string, Set<string>> = {
  'worktree set': new Set(['--worktree', '--display-name', '--environment']),
  'chat rename': new Set(['--session', '--name', '--environment']),
  'terminal rename': new Set(['--terminal', '--title', '--environment'])
}
/** Флаги со значением у команд, которые меняют что-то кроме имени. Флаг без значения — только `--tab`. */
const CONTROLLED: Record<string, Set<string>> = {
  // Служебная сессия сводки: только Claude, только в терминале, без выбора аккаунта и без `--focus`.
  'agent launch': new Set(['--agent', '--model', '--surface', '--worktree', '--prompt']),
  // Остановка: закрыть одну вкладку по ручке (служебная сессия или подтверждённая смена подписки).
  'terminal close': new Set(['--terminal', '--environment']),
  // Смена подписки: только после подтверждения владельца (см. `armAccountSelect`).
  'account select': new Set(['--agent', '--account'])
}

let accountSelectArmed = false
/** Выбор аккаунта разрешён только внутри подтверждённой смены подписки. */
export async function withAccountSelect<T>(fn: () => Promise<T>): Promise<T> {
  accountSelectArmed = true
  try {
    return await fn()
  } finally {
    accountSelectArmed = false
  }
}

function flagValues(head: string, args: string[], allowed: Set<string>, bare: Set<string> = new Set()): Map<string, string> {
  const out = new Map<string, string>()
  for (let i = 2; i < args.length; i++) {
    const f = args[i]
    if (bare.has(f)) {
      out.set(f, '')
      continue
    }
    if (!allowed.has(f) || i + 1 >= args.length) throw new Error(`flag not allowed: ${head} ${f}`)
    out.set(f, args[i + 1])
    i += 1
  }
  return out
}

/**
 * Plugin key of the collector on another computer. Orca only lets `plugin dev request` reach a plugin loaded from a folder
 * (`orca plugin dev load`), and a folder plugin is always `local.<id>`. `scripts/deploy.sh` loads it that way.
 */
export const COLLECTOR_KEY = 'local.swarm-graph'
/** The canvas calls the collector of this same plugin on another computer: only this key and these handlers. */
export const COLLECT_REQUEST = ['plugin', 'dev', 'request', COLLECTOR_KEY, 'swarm.collect']
/** Карточки сервера: записи хранилища начиная с номера. */
export const CARDS_PULL = ['plugin', 'dev', 'request', COLLECTOR_KEY, 'swarm.cardsPull']
/** Картинка карточки с сервера по контрольной сумме. */
export const IMAGE_REQUEST = ['plugin', 'dev', 'request', COLLECTOR_KEY, 'swarm.image']
const PLUGIN_REQUESTS: { head: string[]; data: RegExp }[] = [
  { head: COLLECT_REQUEST, data: /^\{\}$/ },
  { head: CARDS_PULL, data: /^\{"since":\d{1,9}\}$/ },
  { head: IMAGE_REQUEST, data: /^\{"hash":"[0-9a-f]{64}"\}$/ }
]

let mailArmed = false
/**
 * Mail to an agent goes only this way, and only on the owner's action: the answer to a decision card (decision desk)
 * and the owner's marks on a card's images ("Send to agent" in the marks viewer). Both go to the card's `reply`.
 */
export async function withMailSend<T>(fn: () => Promise<T>): Promise<T> {
  mailArmed = true
  try {
    return await fn()
  } finally {
    mailArmed = false
  }
}

let agentSendArmed = false
/**
 * A message into a bot's chat goes only this way: the owner's answer to a bot's question, sent from the
 * “Waiting for you” list when they press Send. It lands in the chat that owns the item, as their own message would.
 */
export async function withAgentSend<T>(fn: () => Promise<T>): Promise<T> {
  agentSendArmed = true
  try {
    return await fn()
  } finally {
    agentSendArmed = false
  }
}

export function assertAllowed(args: string[]): void {
  // Workspace cleanup has its own allow-list (src/cleanup-allow.ts).
  if (cleanupAllowed(args)) return
  if (args[0] === 'plugin') {
    const req = PLUGIN_REQUESTS.find((r) => r.head.every((a, i) => args[i] === a))
    if (!req) throw new Error(`command not allowed: ${args.slice(0, 5).join(' ')}`)
    const v = flagValues('plugin dev request', ['plugin', 'dev', ...args.slice(req.head.length)], new Set(['--data', '--environment', '--timeout-ms']))
    if (!req.data.test(v.get('--data') ?? '{}')) throw new Error('only the fixed request is sent to a collector')
    return
  }
  if (args[0] === 'orchestration' && args[1] === 'send') {
    if (!mailArmed) throw new Error('mail to an agent is only the owner\'s answer to a card or their marks on its images')
    const v = flagValues('orchestration send', args, new Set(['--from', '--to', '--type', '--subject', '--body', '--environment', '--chat']))
    if (v.get('--from') !== 'swarm-graph' || v.get('--type') !== 'handoff' || !v.get('--to')) throw new Error('orchestration send only as the owner\'s answer: --from swarm-graph --type handoff --to …')
    if (v.has('--chat') && !v.get('--to')?.startsWith('bot:')) throw new Error('--chat only with --to bot:<name>')
    return
  }
  if (args[0] === 'agent' && args[1] === 'send') {
    if (!agentSendArmed) throw new Error('command not allowed: agent send (only the owner\'s answer to a bot\'s question, from the list)')
    const v = flagValues('agent send', args, new Set(['--id', '--text']))
    if (!/^(orca_session_id:)?[0-9a-f-]{8,64}$/.test(v.get('--id') ?? '') || !v.get('--text')) throw new Error('agent send only as --id <chat session> --text <answer>')
    return
  }
  if (args[0] === 'search') {
    flagValues('search', ['search', '', ...args.slice(1)], new Set(['--query', '--scope', '--limit', '--sort', '--environment']))
    return
  }
  if (botChatsAllowed(args)) return
  const head = `${args[0]} ${args[1]}`
  if (head === 'bot item' && args[2] !== 'list' && args[2] !== 'show') throw new Error(`command not allowed: ${args.slice(0, 3).join(' ')}`)
  const flags = RENAME_FLAGS[head]
  if (flags) {
    for (let i = 2; i < args.length; i += 2) if (!flags.has(args[i])) throw new Error(`flag not allowed: ${head} ${args[i]}`)
    if (head === 'worktree set' && !args.includes('--display-name')) throw new Error('worktree set only with --display-name')
    return
  }
  const controlled = CONTROLLED[head]
  if (controlled) {
    const v = flagValues(head, args, controlled, head === 'terminal close' ? new Set(['--tab']) : new Set())
    if (head === 'agent launch' && (v.get('--agent') !== 'claude' || v.get('--surface') !== 'terminal' || !v.get('--model'))) {
      throw new Error('agent launch only for the summary session: --agent claude --surface terminal --model …')
    }
    if (head === 'terminal close' && !/^term_[\w-]+$/.test(v.get('--terminal') ?? '')) throw new Error('terminal close only by a tab handle')
    if (head === 'account select' && !accountSelectArmed) throw new Error('account select only inside a confirmed subscription switch')
    return
  }
  if (!READ_ONLY.has(head) && !OPEN_ONLY.has(head)) throw new Error(`command not allowed: ${head}`)
}

export function resolveCli(configured: string | null | undefined): string {
  const candidates = [
    configured || '',
    process.env.ORCA_CLI || '',
    '/opt/stably-orca/resources/bin/orca-ide',
    join(homedir(), '.config/orca/linux-orca-cli-shim/orca'),
    '/usr/local/bin/orca',
    '/usr/bin/orca',
    // Windows: установка Orca для пользователя.
    process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Programs', 'orca', 'resources', 'bin', 'orca.exe') : ''
  ].filter(Boolean)
  for (const c of candidates) if (existsSync(c)) return c
  return 'orca'
}

export function makeCliRunner(getPath: () => string): CliRunner {
  return (args, timeoutMs) =>
    new Promise((resolve, reject) => {
      assertAllowed(args)
      execFile(
        getPath(),
        [...args, '--json'],
        { timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024, windowsHide: true, env: process.env },
        (err, stdout) => {
          let parsed: { ok?: boolean; result?: unknown; error?: { code?: string; message?: string } } | null = null
          try {
            parsed = JSON.parse(stdout)
          } catch {
            parsed = null
          }
          if (parsed && parsed.ok === true) return resolve(parsed.result)
          const message = parsed?.error?.message || (err ? String(err.message || err) : t('err.noAnswer'))
          const e = new Error(message) as Error & { code?: string }
          e.code = parsed?.error?.code || (err as { code?: string } | null)?.code
          reject(e)
        }
      )
    })
}

export type Environment = { id: string; name: string }

export async function listEnvironments(run: CliRunner): Promise<Environment[]> {
  const r = (await run(['environment', 'list'], 10_000)) as { environments?: { id?: string; name?: string }[] }
  // Берём только id и имя: адреса и ключи сопряжения плагину не нужны.
  return (r.environments ?? [])
    .filter((e) => typeof e.id === 'string' && typeof e.name === 'string')
    .map((e) => ({ id: e.id as string, name: e.name as string }))
}

export async function readWorktrees(run: CliRunner, env: string | null): Promise<RawWorktree[]> {
  const args = ['worktree', 'ps', '--limit', '500']
  if (env) args.push('--environment', env)
  const r = (await run(args, env ? 12_000 : 10_000)) as { worktrees?: RawWorktree[] }
  return r.worktrees ?? []
}

export async function readDispatches(run: CliRunner, env: string | null): Promise<RawDispatch[]> {
  const args = ['orchestration', 'worker-list', '--full', '--limit', '100']
  if (env) args.push('--environment', env)
  const r = (await run(args, 15_000)) as { workers?: RawDispatch[] }
  return (r.workers ?? []).map((w) => ({
    taskId: w.taskId,
    runId: w.runId,
    agentTerminalHandle: w.agentTerminalHandle ?? null,
    coordinatedFrom: w.coordinatedFrom ?? null,
    resource: w.resource
      ? { endpointIncarnation: w.resource.endpointIncarnation ?? null, terminalHandle: w.resource.terminalHandle ?? null }
      : null
  }))
}

export async function readRunCoordinator(run: CliRunner, env: string | null, runId: string): Promise<string | null> {
  const args = ['orchestration', 'run-show', '--id', runId, '--full']
  if (env) args.push('--environment', env)
  const r = (await run(args, 10_000)) as { run?: { coordinator_handle?: string | null } }
  return r.run?.coordinator_handle ?? null
}

export async function readTerminals(run: CliRunner, env: string | null): Promise<RawTerminal[]> {
  const args = ['terminal', 'list', '--limit', '500', '--include-visual-layouts']
  if (env) args.push('--environment', env)
  const r = (await run(args, env ? 12_000 : 10_000)) as {
    terminals?: { handle?: string; title?: string; agentIdentity?: string | null; worktreePath?: string | null }[]
    visualLayouts?: unknown
  }
  const tabs = tabTitles(r.visualLayouts)
  return (r.terminals ?? [])
    .filter((t) => typeof t.handle === 'string')
    .map((t) => ({
      handle: t.handle as string,
      // Имя вкладки — заголовок таба; у терминала свой заголовок процесса (его вкладка показывает, пока имя не задано).
      title: tabs.get(t.handle as string) ?? String(t.title ?? ''),
      agent: t.agentIdentity ?? null,
      worktreePath: t.worktreePath ?? null
    }))
}

/** Ручка терминала → заголовок вкладки, в которой он лежит (вкладки могут быть разделены на панели). */
export function tabTitles(layouts: unknown): Map<string, string> {
  const out = new Map<string, string>()
  const handles = (x: unknown, acc: string[]): string[] => {
    if (Array.isArray(x)) for (const y of x) handles(y, acc)
    else if (x && typeof x === 'object') {
      const o = x as Record<string, unknown>
      if (typeof o.handle === 'string') acc.push(o.handle)
      for (const v of Object.values(o)) if (v && typeof v === 'object') handles(v, acc)
    }
    return acc
  }
  const walk = (x: unknown, depth: number): void => {
    if (depth > 30 || !x || typeof x !== 'object') return
    if (Array.isArray(x)) {
      for (const y of x) walk(y, depth + 1)
      return
    }
    const o = x as Record<string, unknown>
    if (Array.isArray(o.tabs)) {
      for (const tab of o.tabs as Record<string, unknown>[]) {
        if (!tab || typeof tab.title !== 'string') continue
        for (const h of handles(tab.panes, [])) if (!out.has(h)) out.set(h, tab.title)
      }
    }
    for (const v of Object.values(o)) if (v && typeof v === 'object') walk(v, depth + 1)
  }
  walk(layouts, 0)
  return out
}

/** Почта Orca этого компьютера: только кто, кому и когда; тела писем не храним. */
export async function readMail(run: CliRunner): Promise<RawMail[]> {
  const r = (await run(['orchestration', 'inbox', '--limit', '500', '--full'], 10_000)) as {
    messages?: { from_handle?: string; to_handle?: string; created_at?: string }[]
  }
  const out: RawMail[] = []
  for (const m of r.messages ?? []) {
    const at = m.created_at ? Date.parse(m.created_at) : NaN
    if (m.from_handle && m.to_handle && Number.isFinite(at)) out.push({ from: m.from_handle, to: m.to_handle, at })
  }
  return out
}

const PROVIDER_LABEL: Record<string, string> = {
  claude: 'Claude',
  codex: 'Codex',
  antigravity: 'Antigravity',
  gemini: 'Gemini',
  opencodeGo: 'OpenCode Go',
  kimi: 'Kimi',
  minimax: 'MiniMax',
  grok: 'Grok',
  cursor: 'Cursor',
  copilot: 'Copilot',
  zcode: 'ZCode',
  muse: 'Muse',
  deepseek: 'DeepSeek'
}

type RawWindow = { usedPercent?: number; windowMinutes?: number; resetsAt?: number } | null | undefined

function windowLabel(key: string, w: NonNullable<RawWindow>): string {
  const m = w.windowMinutes ?? 0
  const base = m === 10080 ? t('limit.week') : m === 43200 || key === 'monthly' ? t('limit.month') : m > 0 && m % 60 === 0 ? t('limit.hours', { n: m / 60 }) : key === 'session' ? t('limit.session') : key
  return key === 'fableWeekly' ? `${base} Fable` : base
}

/**
 * Лимиты подписок этого компьютера из `orca account list` — те же проценты, что «Used …%» внизу окна Orca.
 * Берётся только `rateLimits`: провайдер, проценты, время сброса, тариф. Почты и id аккаунтов не читаются.
 */
export function parseLimits(result: unknown): SubLimit[] {
  const rl = (result as { rateLimits?: Record<string, unknown> } | null)?.rateLimits
  if (!rl || typeof rl !== 'object') return []
  const out: SubLimit[] = []
  for (const [key, raw] of Object.entries(rl)) {
    const v = raw as { provider?: unknown; status?: unknown; planType?: unknown; updatedAt?: unknown } & Record<string, RawWindow>
    if (!v || typeof v !== 'object' || v.status !== 'ok' || typeof v.provider !== 'string') continue
    const windows: LimitWindow[] = []
    for (const wk of ['session', 'weekly', 'fableWeekly', 'monthly']) {
      const w = v[wk]
      if (!w || typeof w !== 'object' || typeof w.usedPercent !== 'number') continue
      windows.push({ label: windowLabel(wk, w), used: Math.max(0, Math.min(100, Math.round(w.usedPercent))), resetsAt: w.resetsAt ? Number(w.resetsAt) : null })
    }
    if (windows.length === 0) continue
    out.push({
      provider: key,
      label: PROVIDER_LABEL[key] ?? key,
      plan: typeof v.planType === 'string' ? v.planType : null,
      windows,
      at: typeof v.updatedAt === 'number' && v.updatedAt > 0 ? v.updatedAt : null
    })
  }
  return out
}

export async function readLimits(run: CliRunner): Promise<SubLimit[]> {
  return parseLimits(await run(['account', 'list'], 10_000))
}

type RawReply = { label?: unknown; detail?: unknown; recommended?: unknown }
type RawDecision = { question?: unknown; replies?: RawReply[] | null; options?: RawReply[] | null; multi?: unknown }
type RawQuestion = { eventId?: unknown; text?: unknown; gist?: unknown; decisions?: RawDecision[] | null; at?: unknown }

type RawItem = {
  number?: number
  title?: string
  status?: string
  question?: RawQuestion | null
  chat?: { id?: string | null } | null
  updatedAt?: string | number | null
  lastActivityAt?: string | number | null
}

/** A chat of a bot as `orca bot chats --bot <name>` lists it. */
export type RawBotChat = { id: string; title: string; home: boolean; lastActivityAt: number | null }

const str = (v: unknown): string => (typeof v === 'string' ? v : '')

/**
 * The Needs-you comment of an item: the context above the questions and each decision with its quick replies.
 * The texts are the bot's words, kept as plain text (the views escape them).
 */
export function parseAsk(q: RawQuestion | null | undefined): BotAskRaw | null {
  if (!q || typeof q !== 'object') return null
  const text = str(q.text).trim()
  const decisions: AskDecision[] = (Array.isArray(q.decisions) ? q.decisions : [])
    .map((d) => ({
      question: str(d?.question).trim(),
      options: (Array.isArray(d?.replies) ? d.replies : Array.isArray(d?.options) ? d.options : [])
        .map((r) => ({ label: str(r?.label).trim(), detail: str(r?.detail).trim() || null, recommended: r?.recommended === true }))
        .filter((o) => o.label),
      multi: d?.multi === true
    }))
    .filter((d) => d.question || d.options.length > 0)
  if (!text && decisions.length === 0) return null
  // The comment is the context and then the question lines: cut at the first question.
  let context = text
  const first = decisions.find((d) => d.question)?.question
  const cut = first ? text.indexOf(first) : -1
  if (cut >= 0) context = text.slice(0, cut).replace(/(?:^|\n)\s*1[.)]\s*$/, '').trim()
  else if (decisions.length > 0 && str(q.gist).trim()) context = str(q.gist).trim()
  return {
    eventId: str(q.eventId) || null,
    text,
    context: context || null,
    decisions,
    at: typeof q.at === 'number' ? q.at : null
  }
}

/** When the bot asked: the time of the comment event on the item (`orca bot item show`). */
async function askTime(run: CliRunner, number: number, eventId: string): Promise<number | null> {
  const r = (await run(['bot', 'item', 'show', String(number)], 10_000)) as { events?: { id?: string; at?: number; kind?: string; data?: { to?: string } }[] }
  const events = r.events ?? []
  const hit = events.find((e) => e.id === eventId)
  if (typeof hit?.at === 'number') return hit.at
  // The comment is older than the page of events: the last move to Needs you.
  const moved = [...events].reverse().find((e) => e.kind === 'status' && e.data?.to === 'needs_you')
  return typeof moved?.at === 'number' ? moved.at : null
}

/** Times of questions already read: `<bot>#<item>@<event>` → ms. The same comment is looked up once. */
export type AskTimes = Map<string, number | null>

export async function readBotCards(
  run: CliRunner,
  askTimes: AskTimes = new Map()
): Promise<{ bots: string[]; cards: BotCard[]; chats: Record<string, RawBotChat[]> }> {
  const list = (await run(['bot', 'list'], 10_000)) as { bots?: { name?: string; paused?: boolean }[] }
  const bots = (list.bots ?? []).map((b) => b.name).filter((n): n is string => typeof n === 'string')
  const cards: BotCard[] = []
  const chats: Record<string, RawBotChat[]> = {}
  const seen = new Set<string>()
  await Promise.all(
    bots.map(async (bot) => {
      try {
        const r = (await run(['bot', 'item', 'list', '--bot', bot], 10_000)) as { items?: RawItem[] }
        for (const it of r.items ?? []) {
          const status = String(it.status ?? '')
          const number = Number(it.number ?? 0)
          const ask = status === 'needs_you' ? parseAsk(it.question) : null
          if (ask && ask.at === null && ask.eventId) {
            const key = `${bot}#${number}@${ask.eventId}`
            seen.add(key)
            if (!askTimes.has(key)) askTimes.set(key, await askTime(run, number, ask.eventId).catch(() => null))
            ask.at = askTimes.get(key) ?? null
          }
          cards.push({
            bot,
            number,
            title: String(it.title ?? ''),
            status,
            question: typeof it.question?.text === 'string' && it.question.text ? it.question.text.replace(/\s+/g, ' ').slice(0, 400) : null,
            updatedAt: toMs(it.lastActivityAt ?? it.updatedAt),
            ask,
            chatId: typeof it.chat?.id === 'string' ? it.chat.id : null
          })
        }
      } catch {
        // Бот недоступен: просто без карточек.
      }
      try {
        chats[bot] = parseBotChats(await run(['bot', 'chats', '--bot', bot], 10_000))
      } catch {
        // An older Orca without `bot chats`: the card shows the sessions `worktree ps` gives.
      }
    })
  )
  for (const k of [...askTimes.keys()]) if (!seen.has(k)) askTimes.delete(k)
  cards.sort((a, b) => statusRank(a.status) - statusRank(b.status) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
  return { bots, cards, chats }
}

/** `orca bot chats --bot <name>`: open chats only (closed Home chats take no mail and are hidden by Orca too). */
export function parseBotChats(result: unknown): RawBotChat[] {
  const list = (result as { chats?: unknown } | null)?.chats
  if (!Array.isArray(list)) return []
  return list
    .filter((c): c is Record<string, unknown> => Boolean(c) && typeof c === 'object' && typeof (c as { id?: unknown }).id === 'string' && (c as { closed?: unknown }).closed !== true)
    .map((c) => ({
      id: c.id as string,
      title: str(c.title).trim(),
      home: c.home === true,
      lastActivityAt: toMs(c.lastActivityAt as string | number | null | undefined)
    }))
}

function statusRank(s: string): number {
  return ({ needs_you: 0, in_progress: 1, waiting: 2, planned: 3 } as Record<string, number>)[s] ?? 4
}

function toMs(v: string | number | null | undefined): number | null {
  if (typeof v === 'number') return v
  if (typeof v === 'string') {
    if (/^\d{10,}$/.test(v)) return Number(v)
    const t = Date.parse(v)
    return Number.isFinite(t) ? t : null
  }
  return null
}

/** Читает план: файл, или все планы обновлений в папке. */
export function readPlans(path: string): { plans: PlanInfo[]; error: string | null } {
  if (!path) return { plans: [], error: t('plan.notSet') }
  try {
    if (!existsSync(path)) return { plans: [], error: t('plan.missing', { path }) }
    const st = statSync(path)
    const files = st.isDirectory()
      ? readdirSync(path)
          .filter(isPlanCandidate)
          .sort((a, b) => a.localeCompare(b, locale(), { numeric: true }))
          .map((f) => join(path, f))
      : [path]
    const plans: PlanInfo[] = []
    for (const f of files.slice(0, 20)) {
      const text = readFileSync(f, 'utf8').slice(0, 200_000)
      const plan = parsePlan(f.split('/').pop() ?? f, text, statSync(f).mtimeMs)
      if (plan && (plan.goal || plan.items.length > 0)) plans.push(plan)
    }
    return { plans, error: plans.length === 0 ? t('plan.empty') : null }
  } catch (e) {
    return { plans: [], error: t('plan.readFailed', { message: (e as Error).message }) }
  }
}
