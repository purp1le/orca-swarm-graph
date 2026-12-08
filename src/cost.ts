// Дополнение А: цена результата — токены по пространству, PR и задаче. Чистые функции, без ввода-вывода.
// Пространство: все сессии истории с его id (и закрытые тоже); PR — пространства, к которым Orca привязала этот PR;
// задача — сессия узла вместе со всеми воркерами, которых она поручила (по связям холста).
import type { SwarmNode } from './protocol'
import { workspaceLabel, type RawWorktree } from './model'
import type { Price } from './limitcost-strings'

export type CostHost = { host: string; label: string; worktrees: RawWorktree[] }
/** Сессия истории: только счёт и пространство. */
export type CostSession = { sessionId: string; workspaceId: string | null; totalTokens: number }

export type CostItem = {
  id: string
  kind: 'workspace' | 'pr' | 'task'
  label: string
  /** Компьютеры через запятую (у PR их может быть несколько). */
  hostLabel: string
  project: string | null
  tokens: number
  sessions: number
  /** Для задачи: сколько воркеров в счёте. */
  workers: number
  /** «PR #42», если известен. */
  pr: string | null
  /** Пространства PR. */
  workspaces: string[]
  /** Узел холста, который показать по клику. */
  nodeId: string | null
}

export type NodeCost = { workspace: number | null; task: number | null; workers: number; pr: { label: string; tokens: number } | null }

export type CostView = { workspaces: CostItem[]; tasks: CostItem[]; byNode: Record<string, NodeCost>; price: Price | null }

export const COST_LIST_MAX = 100

type LinkRaw = number | string | { number?: unknown; url?: unknown; iid?: unknown } | null | undefined

function linkNumber(v: LinkRaw): string | null {
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return String(Math.trunc(v))
  if (typeof v === 'string') {
    const m = v.match(/(?:^|\/|#|!)(\d+)\/?$/)
    return m ? m[1] : null
  }
  if (v && typeof v === 'object') {
    const n = typeof v.number === 'number' ? v.number : typeof v.iid === 'number' ? v.iid : null
    if (n) return String(n)
    if (typeof v.url === 'string') return linkNumber(v.url)
  }
  return null
}

/** PR пространства по записи Orca (`linkedPR`, у GitLab — `linkedGitLabMR`). */
export function prOf(wt: RawWorktree): { key: string; label: string } | null {
  const raw = wt as RawWorktree & { linkedPR?: LinkRaw; linkedGitLabMR?: LinkRaw }
  const repo = wt.repo ?? ''
  const pr = linkNumber(raw.linkedPR)
  if (pr) return { key: `${repo}|pr|${pr}`, label: `PR #${pr}` }
  const mr = linkNumber(raw.linkedGitLabMR)
  if (mr) return { key: `${repo}|mr|${mr}`, label: `MR !${mr}` }
  return null
}

export function costView(input: { nodes: SwarmNode[]; hosts: CostHost[]; history: Record<string, CostSession[] | null | undefined>; price: Price | null }): CostView {
  const { nodes } = input
  const agents = nodes.filter((n) => n.kind === 'agent' && !n.service)

  // ---------- пространства ----------
  type Ws = { id: string; host: string; hostLabel: string; label: string; project: string | null; tokens: number; sessions: number; pr: { key: string; label: string } | null; nodeId: string | null }
  const wsByKey = new Map<string, Ws>()
  for (const h of input.hosts) {
    const hist = input.history[h.host]
    for (const wt of h.worktrees) {
      const sel = wt.address?.worktree
      if (!sel || wt.bot) continue
      const live = agents.filter((n) => n.host === h.host && n.open.worktreeSelector === sel)
      let tokens = 0
      let sessions = 0
      if (hist) {
        for (const s of hist) {
          if (s.workspaceId !== sel) continue
          tokens += Math.max(0, s.totalTokens)
          sessions += 1
        }
      } else {
        // Истории этого компьютера нет: что знают узлы.
        for (const n of live) {
          if (n.tokens === null) continue
          tokens += n.tokens
          sessions += 1
        }
      }
      if (tokens <= 0) continue
      wsByKey.set(`${h.host}|${sel}`, {
        id: `ws:${h.host}|${sel}`,
        host: h.host,
        hostLabel: h.label,
        label: workspaceLabel(wt),
        project: wt.repo ?? null,
        tokens,
        sessions,
        pr: prOf(wt),
        nodeId: live.sort((a, b) => (b.tokens ?? 0) - (a.tokens ?? 0))[0]?.id ?? null
      })
    }
  }

  // PR: пространства с одним PR сводятся в одну строку.
  const prs = new Map<string, CostItem>()
  const workspaces: CostItem[] = []
  for (const w of wsByKey.values()) {
    if (!w.pr) {
      workspaces.push({ id: w.id, kind: 'workspace', label: w.label, hostLabel: w.hostLabel, project: w.project, tokens: w.tokens, sessions: w.sessions, workers: 0, pr: null, workspaces: [w.label], nodeId: w.nodeId })
      continue
    }
    const cur = prs.get(w.pr.key)
    if (!cur) {
      prs.set(w.pr.key, { id: `pr:${w.pr.key}`, kind: 'pr', label: w.pr.label, hostLabel: w.hostLabel, project: w.project, tokens: w.tokens, sessions: w.sessions, workers: 0, pr: w.pr.label, workspaces: [w.label], nodeId: w.nodeId })
    } else {
      cur.tokens += w.tokens
      cur.sessions += w.sessions
      if (!cur.workspaces.includes(w.label)) cur.workspaces.push(w.label)
      if (!cur.hostLabel.split(', ').includes(w.hostLabel)) cur.hostLabel += `, ${w.hostLabel}`
      cur.nodeId = cur.nodeId ?? w.nodeId
    }
  }
  workspaces.push(...prs.values())

  // ---------- задачи: узел и все, кого он поручил ----------
  const children = new Map<string, SwarmNode[]>()
  for (const n of agents) if (n.parentId) children.set(n.parentId, [...(children.get(n.parentId) ?? []), n])
  const subtree = new Map<string, { tokens: number; known: boolean; workers: number }>()
  const sum = (n: SwarmNode, depth = 0): { tokens: number; known: boolean; workers: number } => {
    const hit = subtree.get(n.id)
    if (hit) return hit
    let tokens = n.tokens ?? 0
    let known = n.tokens !== null
    let workers = 0
    if (depth < 20) {
      for (const c of children.get(n.id) ?? []) {
        const s = sum(c, depth + 1)
        if (!s.known) continue
        tokens += s.tokens
        known = true
        workers += 1 + s.workers
      }
    }
    const r = { tokens, known, workers }
    subtree.set(n.id, r)
    return r
  }
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const tasks: CostItem[] = []
  for (const n of agents) {
    const parent = n.parentId ? byId.get(n.parentId) : undefined
    if (parent && parent.kind === 'agent' && !parent.service) continue
    const s = sum(n)
    if (!s.known || s.tokens <= 0) continue
    tasks.push({ id: `task:${n.id}`, kind: 'task', label: n.task ?? n.title, hostLabel: n.hostLabel, project: n.project, tokens: s.tokens, sessions: 1 + s.workers, workers: s.workers, pr: null, workspaces: [n.workspace], nodeId: n.id })
  }

  // ---------- на узле ----------
  const byNode: Record<string, NodeCost> = {}
  for (const n of agents) {
    const w = wsByKey.get(`${n.host}|${n.open.worktreeSelector ?? ''}`)
    const s = sum(n)
    const pr = w?.pr ? prs.get(w.pr.key) : undefined
    const cost: NodeCost = {
      workspace: w ? w.tokens : null,
      task: s.known && s.workers > 0 ? s.tokens : null,
      workers: s.workers,
      pr: pr ? { label: pr.label, tokens: pr.tokens } : null
    }
    if (cost.workspace !== null || cost.task !== null || cost.pr) byNode[n.id] = cost
  }

  const desc = (a: CostItem, b: CostItem) => b.tokens - a.tokens || a.label.localeCompare(b.label)
  return {
    workspaces: workspaces.sort(desc).slice(0, COST_LIST_MAX),
    tasks: tasks.sort(desc).slice(0, COST_LIST_MAX),
    byNode,
    price: input.price
  }
}
