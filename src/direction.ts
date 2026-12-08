// Источник блока «Направление». Сейчас — файлы плана; позже его заменит сводка модели,
// не трогая холст и панель: им важен только тип `Direction`.
import type { Direction } from './protocol'
import { readPlans } from './sources'
import { t } from './i18n'

export interface DirectionSource {
  readonly id: Direction['source']
  read(): Promise<Direction>
}

export function planFileSource(path: string): DirectionSource {
  return {
    id: 'plan-file',
    async read() {
      const r = readPlans(path)
      return {
        source: 'plan-file',
        sourceLabel: t('plan.source', { path: path || t('plan.sourceUnset') }),
        summary: null,
        plans: r.plans,
        error: r.error,
        at: Date.now()
      }
    }
  }
}
