// Дополнение Б в воркере: детектор застрявших и «Задание»/«Отчёт». Подключается одним вызовом из worker.ts.
import type { OrcaWorkerApi } from 'orca/worker'
import type { Snapshot } from './protocol'
import type { RawDispatch } from './model'
import type { CliRunner } from './sources'
import { installStuck } from './stuck'
import { installTaskView } from './taskview'

export type AddonBCtx = {
  orca: OrcaWorkerApi
  run: CliRunner
  snapshot: () => Snapshot | null
  ensureSnapshot: (fresh: boolean) => Promise<Snapshot>
  rebuild: () => void
  watching: () => boolean
  /** Строки `orchestration worker-list` компьютера (`local` или имя сервера). */
  dispatches: (host: string) => RawDispatch[]
}

export function installAddonB(ctx: AddonBCtx) {
  const stuck = installStuck(ctx)
  installTaskView(ctx)
  return {
    /** Разметить застрявших в новом снимке (зовётся из rebuild). */
    apply: (s: Snapshot): Snapshot => stuck.apply(s),
    stuck,
    dispose: () => stuck.dispose()
  }
}
