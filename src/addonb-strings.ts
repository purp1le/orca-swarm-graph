// Stuck agents, «Task» and «Report»: the strings live in the shared dictionary (`src/strings.ts`, keys `ab.*`);
// the language is the plugin's one. `tb()` keeps the call sites of the views short.
import { t } from './i18n'
import type { StuckWhy } from './stuck'

const OUTCOMES = ['succeeded', 'failed', 'blocked'] as const
const STATUSES = ['completed', 'dispatched', 'blocked', 'failed', 'pending', 'ready'] as const

function table(prefix: 'ab.outcome' | 'ab.status', keys: readonly string[]): Record<string, string> {
  return Object.fromEntries(keys.map((k) => [k, t(`${prefix}.${k}` as Parameters<typeof t>[0])]))
}

/** «47 min», «1 h 15 min», «2 h». */
function minutes(m: number): string {
  if (m < 60) return t('ab.min', { m })
  const h = Math.floor(m / 60)
  return m % 60 ? t('ab.hmin', { h, m: m % 60 }) : t('ab.h', { h })
}

/** The strings of the feature in the current interface language. */
export function tb() {
  return {
    stuck: t('ab.stuck'),
    stuckLegend: t('ab.stuckLegend'),
    minutes,
    tabChat: t('ab.tabChat'),
    tabTask: t('ab.tabTask'),
    tabReport: t('ab.tabReport'),
    tabsLabel: t('ab.tabsLabel'),
    loading: t('ab.loading'),
    noTask: t('ab.noTask'),
    taskMissing: t('ab.taskMissing'),
    noReport: t('ab.noReport'),
    noReportStatus: (status: string) => t('ab.noReportStatus', { status }),
    outcome: { ...table('ab.outcome', OUTCOMES), unknown: '' } as Record<string, string>,
    status: table('ab.status', STATUSES),
    files: (n: number) => t('ab.files', { n }),
    whole: (k: number) => t('ab.whole', { k }),
    less: t('ab.less'),
    readError: (message: string) => t('ab.readError', { message }),
    filterAll: t('ab.filterAll'),
    filterNeeds: t('ab.filterNeeds'),
    filterStuck: t('ab.filterStuck'),
    filterLabel: t('ab.filterLabel'),
    noneStuck: t('ab.noneStuck'),
    noneNeeds: t('ab.noneNeeds')
  }
}

/** The stuck reason in one line. */
export function stuckText(why: StuckWhy): string {
  const what = why.what ?? ''
  switch (why.kind) {
    case 'permission':
      return t('ab.permission', { m: minutes(why.minutes ?? 0) })
    case 'loop':
      return t('ab.loop', { n: why.count ?? 0, what: what ? ` — ${what}` : '' })
    case 'errors':
      return t('ab.errors', { n: why.count ?? 0, what: what ? ` (${what})` : '' })
    case 'compact':
      return t('ab.compact', { n: why.count ?? 0 })
    default:
      return t('ab.idle', { m: minutes(why.minutes ?? 0) })
  }
}
