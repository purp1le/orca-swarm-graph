// Токены Antigravity из его собственной базы бесед (в историю Orca он их не пишет).
// Читается только `~/.gemini/antigravity{,-cli}/conversations/<id>.db`, только на чтение, только числа:
// у каждого ответа модели в таблице `gen_metadata` есть блок расхода (поле 1.4: 2 — вход, 3 — выход),
// у шагов в `steps.metadata` — время (поле 1.1, секунды). Текст бесед и файлы входа не читаются.
// Формат не документирован: если он изменится, беседа просто пропускается.
import { readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { RawSession } from './tokens'
import { t as tr } from './i18n'

type Field = { f: number; t: number; v: number | Uint8Array }

/** Разбор protobuf без схемы: поля верхнего уровня. Битый буфер — пустой список. */
export function decodeFields(b: Uint8Array): Field[] {
  const out: Field[] = []
  let i = 0
  const varint = (): number => {
    let r = 0
    let mul = 1
    for (let n = 0; n < 10; n++) {
      if (i >= b.length) throw new Error('end of buffer')
      const c = b[i++]
      r += (c & 0x7f) * mul
      if (c < 0x80) return r
      mul *= 128
    }
    throw new Error('varint too long')
  }
  try {
    while (i < b.length) {
      const key = varint()
      const f = Math.floor(key / 8)
      const t = key % 8
      if (t === 0) out.push({ f, t, v: varint() })
      else if (t === 2) {
        const len = varint()
        if (i + len > b.length) throw new Error('length past the end')
        out.push({ f, t, v: b.subarray(i, i + len) })
        i += len
      } else if (t === 1) i += 8
      else if (t === 5) i += 4
      else throw new Error(`wire type ${t}`)
    }
  } catch {
    return []
  }
  return out
}

function sub(b: Uint8Array, f: number): Uint8Array | null {
  const x = decodeFields(b).find((x) => x.f === f && x.t === 2)
  return x ? (x.v as Uint8Array) : null
}

function num(b: Uint8Array, f: number): number | null {
  const x = decodeFields(b).find((x) => x.f === f && x.t === 0)
  return x ? (x.v as number) : null
}

/** Токены одного ответа модели: вход + выход. Нет блока расхода — null. */
export function genTokens(blob: Uint8Array): number | null {
  const resp = sub(blob, 1)
  const usage = resp ? sub(resp, 4) : null
  if (!usage) return null
  const input = num(usage, 2) ?? 0
  const output = num(usage, 3) ?? 0
  return input + output > 0 ? input + output : null
}

/** Время шага, мс. */
export function stepAt(blob: Uint8Array): number | null {
  const meta = sub(blob, 1)
  const sec = meta ? num(meta, 1) : null
  return sec && sec > 1_000_000_000 ? sec * 1000 : null
}

/** Минимум, что нужно от sqlite: подготовить запрос и получить строки. */
export type AgyDb = { all(sql: string): Record<string, unknown>[]; close(): void }
export type OpenAgyDb = (path: string) => AgyDb

const asBytes = (v: unknown): Uint8Array | null => (v instanceof Uint8Array ? v : null)

/** Одна беседа → строка истории (как у Orca), id с приставкой `agy:`. */
export function readConversation(db: AgyDb, id: string, mtime: number, now: number): RawSession | null {
  let total = 0
  for (const row of db.all('select data from gen_metadata')) {
    const b = asBytes(row.data)
    const t = b ? genTokens(b) : null
    if (t) total += t
  }
  if (total === 0) return null
  const first = db.all('select metadata from steps order by idx asc limit 1')[0]
  const last = db.all('select metadata from steps order by idx desc limit 1')[0]
  const createdAt = first ? stepAt(asBytes(first.metadata) ?? new Uint8Array()) : null
  const updatedAt = (last ? stepAt(asBytes(last.metadata) ?? new Uint8Array()) : null) ?? mtime
  return {
    sessionId: `agy:${id}`,
    agent: 'antigravity',
    title: '',
    workspaceId: null,
    createdAt,
    updatedAt,
    totalTokens: total,
    running: now - updatedAt < 120_000
  }
}

export function agyDirs(home = homedir()): string[] {
  return [join(home, '.gemini', 'antigravity', 'conversations'), join(home, '.gemini', 'antigravity-cli', 'conversations')]
}

/** Открытие sqlite на чтение средствами среды воркера (`node:sqlite`). Нет модуля — null. */
export async function nodeSqliteOpener(): Promise<OpenAgyDb | null> {
  try {
    const mod = (await import('node:sqlite')) as unknown as {
      DatabaseSync: new (path: string, opts: { readOnly: boolean }) => { prepare(sql: string): { all(): Record<string, unknown>[] }; close(): void }
    }
    return (path) => {
      const db = new mod.DatabaseSync(path, { readOnly: true })
      return { all: (sql) => db.prepare(sql).all(), close: () => db.close() }
    }
  } catch {
    return null
  }
}

export type AgyCache = Map<string, { mtime: number; session: RawSession | null }>

/** Все беседы Antigravity этого компьютера; перечитываются только изменившиеся файлы. */
export function readAntigravity(dirs: string[], open: OpenAgyDb, cache: AgyCache, now: number): { sessions: RawSession[]; error: string | null } {
  const sessions: RawSession[] = []
  let error: string | null = null
  const seen = new Set<string>()
  for (const dir of dirs) {
    let files: string[]
    try {
      files = readdirSync(dir).filter((f) => /^[\w-]+\.db$/.test(f))
    } catch {
      continue
    }
    for (const f of files) {
      const path = join(dir, f)
      seen.add(path)
      try {
        const mtime = statSync(path).mtimeMs
        const hit = cache.get(path)
        if (hit && hit.mtime === mtime) {
          if (hit.session) sessions.push({ ...hit.session, running: now - hit.session.updatedAt < 120_000 })
          continue
        }
        const db = open(path)
        try {
          const s = readConversation(db, f.replace(/\.db$/, ''), mtime, now)
          cache.set(path, { mtime, session: s })
          if (s) sessions.push(s)
        } finally {
          db.close()
        }
      } catch (e) {
        error = tr('agy.unread', { file: f, message: (e as Error).message.slice(0, 120) })
      }
    }
  }
  for (const k of [...cache.keys()]) if (!seen.has(k)) cache.delete(k)
  return { sessions, error }
}
