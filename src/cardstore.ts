// Хранилище карточек на диске: один файл записей, только дополняется, и папка картинок по контрольной сумме.
// Лежит вне папки плагина (запись в неё перезапускала бы воркер).
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { IMAGE_MAX_BYTES, imageMime, isRecord, type StoreRecord } from './cards'
import type { ImgRef } from './protocol'
import { t } from './i18n'

export function defaultStoreDir(): string {
  if (process.platform === 'win32') return join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'swarm-graph', 'shows')
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support', 'swarm-graph', 'shows')
  return join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'swarm-graph', 'shows')
}

export type CardStore = ReturnType<typeof openStore>

export function openStore(dir: string) {
  const file = join(dir, 'cards.jsonl')
  const imgDir = join(dir, 'img')
  let cache: StoreRecord[] = []
  let cacheSize = -1
  const uids = new Set<string>()

  function ensure(): void {
    mkdirSync(imgDir, { recursive: true })
  }

  /** Все записи; файл перечитывается, только если вырос. Испорченная строка пропускается (и не теряет остальные). */
  function all(): StoreRecord[] {
    let size = 0
    try {
      size = statSync(file).size
    } catch {
      return cache
    }
    if (size === cacheSize) return cache
    const out: StoreRecord[] = []
    uids.clear()
    for (const l of readFileSync(file, 'utf8').split('\n')) {
      if (!l.trim()) continue
      try {
        const r = JSON.parse(l)
        if (isRecord(r)) {
          out.push(r)
          uids.add(r.uid)
        }
      } catch {
        // Обрыв записи (например, выключили питание) — строка пропускается.
      }
    }
    cache = out
    cacheSize = size
    return cache
  }

  function append(r: StoreRecord): boolean {
    all()
    if (uids.has(r.uid)) return false
    ensure()
    appendFileSync(file, JSON.stringify(r) + '\n')
    return true
  }

  function imagePath(hash: string): string {
    return join(imgDir, hash)
  }

  /** Забрать картинку агента к себе: проверка размера и вида, копия по sha-256. */
  function importImage(path: string, host: string): ImgRef {
    const p = path.replace(/^~(?=[\\/])/, homedir())
    let st
    try {
      st = statSync(p)
    } catch {
      throw new Error(t('img.missing', { path }))
    }
    if (!st.isFile()) throw new Error(t('img.notFile', { path }))
    if (st.size > IMAGE_MAX_BYTES) throw new Error(t('img.tooBig', { mb: IMAGE_MAX_BYTES / 1024 / 1024, path }))
    const bytes = readFileSync(p)
    const mime = imageMime(bytes)
    if (!mime) throw new Error(t('img.badType', { path }))
    const hash = createHash('sha256').update(bytes).digest('hex')
    save(hash, bytes)
    return { hash, mime, bytes: bytes.length, host }
  }

  function save(hash: string, bytes: Uint8Array): void {
    ensure()
    const target = imagePath(hash)
    if (existsSync(target)) return
    const tmp = `${target}.part`
    writeFileSync(tmp, bytes)
    renameSync(tmp, target)
  }

  function readImage(hash: string): Buffer | null {
    if (!/^[0-9a-f]{64}$/.test(hash)) return null
    try {
      return readFileSync(imagePath(hash))
    } catch {
      return null
    }
  }

  /** Копия картинки с другого компьютера: принимается, только если сумма совпала. */
  function saveVerified(hash: string, bytes: Uint8Array): boolean {
    if (bytes.length > IMAGE_MAX_BYTES || !imageMime(bytes)) return false
    if (createHash('sha256').update(bytes).digest('hex') !== hash) return false
    save(hash, bytes)
    return true
  }

  return { dir, file, all, append, importImage, readImage, saveVerified }
}
