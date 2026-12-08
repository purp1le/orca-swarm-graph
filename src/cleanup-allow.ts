// Дополнение «Уборка»: белый список команд. Без импортов, чтобы sources.ts мог звать его без круга.
// Удаление — только `orca worktree rm --worktree identity:…` на своём компьютере, без --force и без --delete-branch,
// и только внутри подтверждённой владельцем уборки (`withWorktreeRemove`).

/** Холст просит сборщик другого компьютера обойти свои пространства. */
export const CLEANUP_SCAN = ['plugin', 'dev', 'request', 'local.swarm-graph', 'swarm.cleanupScan']
/** Холст просит сборщик другого компьютера убрать подтверждённые владельцем пространства. */
export const CLEANUP_LOCAL = ['plugin', 'dev', 'request', 'local.swarm-graph', 'swarm.cleanupLocal']

/** Адрес пространства, который принимает `worktree rm`: только устойчивая идентичность Orca. */
export const SELECTOR_RE = /^identity:[\w:.-]{1,160}$/
const SEL = 'identity:[\\w:.-]{1,160}'
const SCAN_DATA = /^\{"idleDays":\d{1,3}\}$/
const LOCAL_DATA = new RegExp(`^\\{"ids":\\["${SEL}"(,"${SEL}"){0,19}\\],"idleDays":\\d{1,3}\\}$`)
/** Сколько пространств за одну уборку на одном компьютере. */
export const REMOVE_MAX = 20

let removeArmed = false
/** `worktree rm` разрешён только внутри уборки, которую владелец подтвердил в окне. */
export async function withWorktreeRemove<T>(fn: () => Promise<T>): Promise<T> {
  removeArmed = true
  try {
    return await fn()
  } finally {
    removeArmed = false
  }
}

function same(args: string[], head: string[]): boolean {
  return head.every((a, i) => args[i] === a)
}

function flags(args: string[], from: number, allowed: Set<string>): Map<string, string> {
  const out = new Map<string, string>()
  for (let i = from; i < args.length; i += 2) {
    if (!allowed.has(args[i]) || i + 1 >= args.length || out.has(args[i])) throw new Error(`flag not allowed: ${args.slice(0, 2).join(' ')} ${args[i]}`)
    out.set(args[i], args[i + 1])
  }
  return out
}

/**
 * Команды уборки. `true` — команда уборки и она разрешена; `false` — не команда уборки (решает общий список);
 * бросает — команда уборки не по форме.
 */
export function cleanupAllowed(args: string[]): boolean {
  if (args[0] === 'workspace') {
    // Предпросмотр правил уборки Orca: ничего не меняет.
    if (args.length === 3 && args[1] === 'cleanup' && args[2] === 'preview') return true
    throw new Error(`command not allowed: ${args.slice(0, 3).join(' ')}`)
  }
  if (args[0] === 'worktree' && args[1] === 'rm') {
    if (!removeArmed) throw new Error('worktree rm only inside a cleanup the owner confirmed')
    const v = flags(args, 2, new Set(['--worktree']))
    if (!SELECTOR_RE.test(v.get('--worktree') ?? '')) throw new Error('worktree rm only by an identity:… address')
    return true
  }
  for (const [head, data] of [
    [CLEANUP_SCAN, SCAN_DATA],
    [CLEANUP_LOCAL, LOCAL_DATA]
  ] as const) {
    if (!same(args, head)) continue
    const v = flags(args, head.length, new Set(['--data', '--environment', '--timeout-ms']))
    if (!data.test(v.get('--data') ?? '')) throw new Error('only the fixed cleanup request is sent to a collector')
    if (!v.get('--environment')) throw new Error('cleanup on another computer only with --environment')
    return true
  }
  return false
}
