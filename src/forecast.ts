// Дополнение А: прогноз лимита подписки. Чистые функции, без ввода-вывода.
// Замеры «сколько занято» запоминаются по аккаунту (отпечаток, одинаковый на всех компьютерах) и окну;
// темп — наклон по замерам за последний час (нужно не меньше получаса замеров).
import type { AccountsView, ShellId } from './protocol'

export type Sample = { at: number; used: number; resetsAt: number | null }
/** Ряд замеров: ключ `<отпечаток аккаунта>|<окно>`. */
export type SampleStore = Record<string, Sample[]>

export const FORECAST = {
  /** По скольким последним минутам считается темп. */
  lookbackMs: 60 * 60_000,
  /** Сколько замеров нужно, чтобы назвать темп. */
  minSpanMs: 30 * 60_000,
  minSamples: 3,
  /** Не чаще одного замера на ряд, если ничего не изменилось. */
  sampleEveryMs: 2 * 60_000,
  /** Сколько хранить замеры. */
  keepMs: 3 * 3600_000,
  /** Время сброса сдвинулось больше чем на это — окно сбросилось, ряд начинается заново. */
  resetJumpMs: 10 * 60_000
}

export type WindowForecast = {
  label: string
  used: number
  resetsAt: number | null
  /** Темп, процентов в час; null — замеров пока мало. */
  ratePerHour: number | null
  /** Сколько ещё минут замеров нужно, чтобы назвать темп. */
  learnMin: number
  /** Когда кончится при таком темпе; null — не кончится (темп ноль) или темп неизвестен. */
  exhaustAt: number | null
  /** Кончится раньше сброса. */
  beforeReset: boolean
  /** Кончится раньше сброса хотя бы на порог из настройки: показать подсказку. */
  hint: boolean
}

export type ForecastRow = {
  key: string
  provider: ShellId
  label: string
  /** Выбран для новых запусков хоть на одном компьютере. */
  active: boolean
  windows: WindowForecast[]
  /** Самое тесное окно (индекс в `windows`). */
  main: number
}

export type ForecastView = { rows: ForecastRow[]; hintMinutes: number; at: number }

function seriesKey(account: string, window: string): string {
  return `${account}|${window}`
}

/** Текущее значение окна по аккаунту: со всех компьютеров берём наибольшее «занято» (самое свежее у сервиса). */
function current(accounts: AccountsView): Map<string, { row: AccountsView['rows'][number]; windows: Map<string, Sample> }> {
  const out = new Map<string, { row: AccountsView['rows'][number]; windows: Map<string, Sample> }>()
  for (const row of accounts.rows) {
    const windows = new Map<string, Sample>()
    for (const cell of Object.values(row.cells)) {
      for (const w of cell.windows) {
        const prev = windows.get(w.label)
        if (!prev || w.used > prev.used) windows.set(w.label, { at: 0, used: w.used, resetsAt: w.resetsAt })
      }
    }
    if (windows.size > 0) out.set(row.key, { row, windows })
  }
  return out
}

/** Дописывает замеры из таблицы аккаунтов. Сброс окна начинает ряд заново; старое отбрасывается. */
export function recordSamples(store: SampleStore, accounts: AccountsView, now: number): { store: SampleStore; changed: boolean } {
  const next: SampleStore = {}
  let changed = false
  for (const [key, list] of Object.entries(store)) {
    const kept = list.filter((s) => now - s.at <= FORECAST.keepMs && s.at <= now)
    if (kept.length !== list.length) changed = true
    if (kept.length) next[key] = kept
  }
  for (const [account, { windows }] of current(accounts)) {
    for (const [label, w] of windows) {
      const key = seriesKey(account, label)
      const list = next[key] ?? []
      const last = list.at(-1)
      const sample: Sample = { at: now, used: w.used, resetsAt: w.resetsAt }
      const reset =
        last &&
        ((last.resetsAt !== null && sample.resetsAt !== null && Math.abs(last.resetsAt - sample.resetsAt) > FORECAST.resetJumpMs) ||
          sample.used < last.used - 1)
      if (reset) {
        next[key] = [sample]
        changed = true
        continue
      }
      if (last && now - last.at < FORECAST.sampleEveryMs && last.used === sample.used) continue
      next[key] = [...list, sample]
      changed = true
    }
  }
  return { store: next, changed }
}

/** Наклон по методу наименьших квадратов, процентов в миллисекунду. */
function slope(samples: Sample[]): number {
  const n = samples.length
  const t0 = samples[0].at
  let sx = 0
  let sy = 0
  let sxx = 0
  let sxy = 0
  for (const s of samples) {
    const x = s.at - t0
    sx += x
    sy += s.used
    sxx += x * x
    sxy += x * s.used
  }
  const den = n * sxx - sx * sx
  return den === 0 ? 0 : (n * sxy - sx * sy) / den
}

export function forecastWindow(samples: Sample[], cur: Sample, now: number, hintMinutes: number): Omit<WindowForecast, 'label'> {
  const recent = samples.filter((s) => now - s.at <= FORECAST.lookbackMs)
  const span = recent.length ? recent.at(-1)!.at - recent[0].at : 0
  const base = { used: cur.used, resetsAt: cur.resetsAt }
  const resetIn = cur.resetsAt !== null ? cur.resetsAt - now : null
  if (cur.used >= 100) {
    return { ...base, ratePerHour: null, learnMin: 0, exhaustAt: now, beforeReset: true, hint: true }
  }
  if (recent.length < FORECAST.minSamples || span < FORECAST.minSpanMs) {
    return { ...base, ratePerHour: null, learnMin: Math.max(1, Math.ceil((FORECAST.minSpanMs - span) / 60_000)), exhaustAt: null, beforeReset: false, hint: false }
  }
  const rate = Math.max(0, slope(recent))
  const ratePerHour = Math.round(rate * 3600_000 * 10) / 10
  if (rate <= 0 || ratePerHour === 0) return { ...base, ratePerHour: 0, learnMin: 0, exhaustAt: null, beforeReset: false, hint: false }
  const exhaustIn = (100 - cur.used) / rate
  const beforeReset = resetIn === null || exhaustIn < resetIn
  const hint = beforeReset && (resetIn === null || resetIn - exhaustIn >= hintMinutes * 60_000)
  return { ...base, ratePerHour, learnMin: 0, exhaustAt: Math.round(now + exhaustIn), beforeReset, hint }
}

/** Прогноз по аккаунтам, которые выбраны хоть где-то или тратятся сейчас. Подсказки — первыми. */
export function forecastView(store: SampleStore, accounts: AccountsView, now: number, hintMinutes: number): ForecastView {
  const rows: ForecastRow[] = []
  for (const [account, { row, windows }] of current(accounts)) {
    const active = Object.values(row.cells).some((c) => c.active)
    const list: WindowForecast[] = []
    for (const [label, cur] of windows) {
      list.push({ label, ...forecastWindow(store[seriesKey(account, label)] ?? [], cur, now, hintMinutes) })
    }
    const spending = list.some((w) => (w.ratePerHour ?? 0) > 0 || w.used >= 100)
    if (!active && !spending) continue
    rows.push({ key: account, provider: row.provider, label: row.label, active, windows: list, main: mainWindow(list) })
  }
  const rank = (r: ForecastRow) => {
    const w = r.windows[r.main]
    return [w.hint ? 0 : 1, w.exhaustAt ?? Number.MAX_SAFE_INTEGER, -w.used] as const
  }
  rows.sort((a, b) => {
    const x = rank(a)
    const y = rank(b)
    return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]
  })
  return { rows, hintMinutes, at: now }
}

/** Окно, о котором говорить: где кончится раньше сброса и быстрее всего, иначе самое занятое. */
function mainWindow(list: WindowForecast[]): number {
  let best = 0
  for (let i = 1; i < list.length; i++) {
    const a = list[i]
    const b = list[best]
    const ka = a.beforeReset ? (a.exhaustAt ?? 0) : Number.MAX_SAFE_INTEGER
    const kb = b.beforeReset ? (b.exhaustAt ?? 0) : Number.MAX_SAFE_INTEGER
    if (ka < kb || (ka === kb && a.used > b.used)) best = i
  }
  return best
}
