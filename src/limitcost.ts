// Дополнение А в воркере: запоминает замеры лимитов во времени и отдаёт холсту прогноз и цену результата.
// Ничего не меняет в Orca и не вызывает CLI: читает снимок, пространства и историю сессий, которые воркер уже собрал.
// Подписку не переключает — только подсказывает.
import type { OrcaWorkerApi } from 'orca/worker'
import type { RawWorktree } from './model'
import type { Snapshot } from './protocol'
import { costView, type CostSession, type CostView } from './cost'
import { forecastView, recordSamples, type ForecastView, type SampleStore } from './forecast'
import { parsePrice } from './limitcost-strings'

export const SAMPLES_KEY = 'limitSamples'
/** Настройки дополнения (манифест): порог подсказки и цена за миллион токенов. */
export const HINT_SETTING = 'limitHintMinutes'
export const PRICE_SETTING = 'pricePerMillion'
export const HINT_DEFAULT = 15

export type LimitCostView = { forecast: ForecastView; cost: CostView }

declare module 'orca' {
  interface PluginRequests {
    /** Прогноз лимита по аккаунтам и цена результата (токены по пространству, PR и задаче). */
    'swarm.limitCost': { input: Record<string, never> | null; output: LimitCostView }
  }
}

export type LimitCostDeps = {
  orca: OrcaWorkerApi
  snapshot: () => Snapshot | null
  ensureSnapshot: () => Promise<Snapshot>
  /** Пространства по компьютерам, как их отдал `worktree ps` (с привязанным PR). */
  hosts: () => { host: string; label: string; worktrees: RawWorktree[] }[]
  /** История сессий по компьютерам: этот — из Orca, серверы — от сборщика; null — истории нет. */
  history: () => Record<string, CostSession[] | null>
  /** Только сборщик: холста здесь нет, замеры не нужны. */
  collectorOnly: () => boolean
  now?: () => number
}

export function installLimitCost(d: LimitCostDeps): { tick: () => Promise<void>; dispose: () => void } {
  const now = d.now ?? Date.now
  let store: SampleStore = {}
  let loaded: Promise<void> | null = null
  let lastAt = 0

  function load(): Promise<void> {
    loaded ??= d.orca.storage
      .get(SAMPLES_KEY)
      .then((v) => {
        if (v && typeof v === 'object') store = v as SampleStore
      })
      .catch(() => undefined)
    return loaded
  }

  /** Новый снимок — новый замер (не чаще, чем воркер перечитывает аккаунты). */
  async function tick(): Promise<void> {
    if (d.collectorOnly()) return
    await load()
    const s = d.snapshot()
    if (!s || s.at === lastAt || !s.accounts?.rows.length) return
    lastAt = s.at
    const r = recordSamples(store, s.accounts, now())
    store = r.store
    if (r.changed) await d.orca.storage.set(SAMPLES_KEY, store).catch(() => undefined)
  }

  async function settings(): Promise<{ hint: number; price: ReturnType<typeof parsePrice> }> {
    try {
      const s = (await d.orca.settings.get()) as Record<string, unknown>
      const h = s[HINT_SETTING]
      return { hint: typeof h === 'number' && h >= 0 ? Math.min(1440, h) : HINT_DEFAULT, price: parsePrice(s[PRICE_SETTING]) }
    } catch {
      return { hint: HINT_DEFAULT, price: null }
    }
  }

  d.orca.panels.handle('swarm.limitCost', async () => {
    const snap = d.snapshot() ?? (await d.ensureSnapshot())
    await tick()
    const { hint, price } = await settings()
    const at = now()
    return {
      forecast: forecastView(store, snap.accounts, at, hint),
      cost: costView({ nodes: snap.nodes, hosts: d.hosts(), history: d.history(), price })
    }
  })

  // Замеры идут и когда холст закрыт: воркер сам перечитывает аккаунты в фоне.
  const timer = setInterval(() => void tick(), 60_000)
  ;(timer as { unref?: () => void }).unref?.()
  return { tick, dispose: () => clearInterval(timer) }
}
