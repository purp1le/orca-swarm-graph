// Workspace cleanup: the strings live in the shared dictionary (`src/strings.ts`, keys `cl.*`); the language is the
// plugin's one. The worker sends codes; `cleanupText()` turns them into text for the view.
import { locale, t } from './i18n'
import type { CleanupKeep, CleanupResultCode, CleanupHostStatus } from './cleanup'

/** Detail code «the workspace folder is not on disk»: the worker sends the code, the view translates it. */
export const MISSING = 'missing'

function bytes(n: number, units: readonly string[]): string {
  let v = n
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i += 1
  }
  const s = i === 0 || v >= 10 ? String(Math.round(v)) : v.toLocaleString(locale(), { maximumFractionDigits: 1, minimumFractionDigits: 1 })
  return `${s} ${units[i]}`
}

const KEEPS: CleanupKeep[] = ['main', 'folder', 'pinned', 'live', 'terminal', 'recent', 'dirty', 'unknown', 'orca']
const RESULTS: CleanupResultCode[] = ['removed', 'gone', 'kept', 'failed']
const HOSTS: Exclude<CleanupHostStatus, 'ok'>[] = ['offline', 'none', 'old', 'error']
type Key = Parameters<typeof t>[0]

export function cleanupText() {
  return {
    /** Locale for times. */
    locale: locale(),
    title: t('cl.title'),
    short: t('cl.short'),
    lead: (d: number) => t('cl.lead', { d }),
    scanning: t('cl.scanning'),
    empty: (d: number) => t('cl.empty', { d }),
    pick: (name: string) => t('cl.pick', { name }),
    pickAll: t('cl.pickAll'),
    pickNone: t('cl.pickNone'),
    removeBtn: (n: number) => (n ? t('cl.removeBtnN', { n }) : t('cl.removeBtn')),
    keepTitle: (n: number) => t('cl.keepTitle', { n }),
    keep: Object.fromEntries(KEEPS.map((k) => [k, t(`cl.keep.${k}` as Key)])) as Record<CleanupKeep, string>,
    dirtyFiles: (n: number) => t('cl.dirtyFiles', { n }),
    noFolder: t('cl.noFolder'),
    ago: (ms: number) => {
      const d = Math.floor(ms / 86_400_000)
      if (d <= 0) return t('cl.today')
      if (d === 1) return t('cl.yesterday')
      return t('cl.daysAgo', { d })
    },
    never: t('cl.never'),
    size: (n: number, more: boolean) => {
      const s = bytes(n, t('cl.units').split(' '))
      return more ? t('cl.over', { size: s }) : s
    },
    merged: t('cl.merged'),
    prMerged: t('cl.prMerged'),
    prClosed: t('cl.prClosed'),
    ahead: (n: number) => t('cl.ahead', { n }),
    fromCommit: t('cl.fromCommit'),
    noOutcome: t('cl.noOutcome'),
    hostStatus: Object.fromEntries(HOSTS.map((h) => [h, t(`cl.host.${h}` as Key)])) as Record<Exclude<CleanupHostStatus, 'ok'>, string>,
    checkedAt: (clock: string) => t('cl.checkedAt', { clock }),
    recheck: t('cl.recheck'),
    confirmTitle: (n: number) => t('cl.confirmTitle', { n }),
    confirmLead: t('cl.confirmLead'),
    confirmKeep: t('cl.confirmKeep'),
    cancel: t('cancel'),
    confirmBtn: (n: number) => t('cl.confirmBtn', { n }),
    removing: t('cl.removing'),
    resultTitle: t('cl.resultTitle'),
    result: Object.fromEntries(RESULTS.map((r) => [r, t(`cl.result.${r}` as Key)])) as Record<CleanupResultCode, string>,
    close: t('close'),
    failed: (message: string) => t('cl.failed', { message }),
    done: (ok: number, all: number) => t('cl.done', { ok, all })
  }
}

export type CleanupText = ReturnType<typeof cleanupText>
