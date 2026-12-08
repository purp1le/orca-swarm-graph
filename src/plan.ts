// Plan file parsing: the title, the “Goal:” line and the items of the “Scope” section (Russian: «Цель:», «Состав»). Pure function.
import type { PlanInfo } from './protocol'

const strip = (s: string) =>
  s
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/~~(.+?)~~/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()

export function parsePlan(file: string, text: string, updatedAt: number | null): PlanInfo | null {
  const body = text.replace(/<!--[\s\S]*?-->/g, '')
  const lines = body.split(/\r?\n/)
  let title: string | null = null
  let goal: string | null = null
  const items: string[] = []
  let inItems = false
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]
    const line = raw.trim()
    if (!title && /^#\s+/.test(line)) {
      title = strip(line.replace(/^#\s+/, ''))
      continue
    }
    const goalMatch = /^(?:[-*]\s*)?(?:\*\*)?(?:Цель|Goal)(?:\*\*)?\s*[:—-]\s*(.+)$/i.exec(line)
    if (!goal && goalMatch) {
      goal = strip(goalMatch[1])
      continue
    }
    if (/^(?:#+\s*)?(?:\*\*)?(?:Состав|Scope|Items)(?=[\s:(*]|$)/i.test(line)) {
      inItems = true
      continue
    }
    if (inItems) {
      if (/^[-*]\s+/.test(line) && !/^\s{2,}/.test(raw)) {
        items.push(strip(line.replace(/^[-*]\s+/, '')).replace(/[;.]$/, ''))
        continue
      }
      // Пустые строки до первого пункта и вложенные строки пропускаем; иначе список кончился.
      if ((line === '' && items.length === 0) || /^\s{2,}/.test(raw)) continue
      inItems = false
    }
  }
  if (!title && !goal) return null
  return { file, title: title ?? file, goal, items: items.slice(0, 12), updatedAt }
}

/** Файлы, которые не являются планами обновлений. */
export function isPlanCandidate(name: string): boolean {
  if (!/\.md$/i.test(name)) return false
  return !/^(INBOX|TEMPLATE|README)/i.test(name)
}
