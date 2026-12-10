// Demo data: a made-up swarm and made-up cards, shown by the “Show demo” button and used for the README screenshots.
// Nothing here comes from a real computer. The texts follow the interface language.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEMO_PROJECT, foldCards, type StoreRecord, type StoredCard } from './cards'
import { accountsView, buildReport } from './collect'
import { getLang } from './i18n'
import { buildSnapshot, OTHER_GROUP_ID, type RawDispatch, type RawWorktree } from './model'
import type { BotCard, Card, CollectReport, ImgRef, Snapshot } from './protocol'
import { parseLimits } from './sources'
import type { RawSession, TokenDay } from './tokens'

const L = (en: string, ru: string): string => (getLang() === 'ru' ? ru : en)

const MIN = 60_000
const HOUR = 60 * MIN

/** The made-up computers: this one and a build server. */
export const DEMO_SERVER = 'build-server'

function worktrees(now: number): { local: RawWorktree[]; remote: RawWorktree[] } {
  const local: RawWorktree[] = [
    {
      worktreeId: 'demo:bot-planner',
      repo: 'Bots',
      displayName: 'Planner',
      bot: 'Planner',
      botHome: true,
      status: 'inactive',
      address: { worktree: 'demo:bot-planner' },
      agents: [
        {
          paneKey: 'structured-agent-session-demo-planner:p',
          address: 'orca_session_id:demo-planner',
          orcaSessionId: 'demo-planner',
          state: 'done',
          agentType: 'claude',
          conversationName: 'Planner',
          lastAssistantMessage: L('Posted the release checklist as a card.', 'Принёс чек-лист релиза карточкой.'),
          stateStartedAt: now - 40 * MIN
        },
        {
          // A run of the bot's automation: one more chat of the same bot, not one more bot.
          paneKey: 'structured-agent-session-demo-planner-run3:p',
          address: 'orca_session_id:demo-planner-run3',
          orcaSessionId: 'demo-planner-run3',
          state: 'working',
          agentType: 'claude',
          conversationName: L('Nightly triage run 3', 'Ночной разбор run 3'),
          stateStartedAt: now - 6 * MIN,
          updatedAt: now - MIN
        }
      ]
    },
    {
      // A workspace the bot made for a worker: Orca names the bot on it, but it is not the bot's home.
      worktreeId: 'demo:api-changelog',
      repo: 'atlas-api',
      displayName: 'changelog',
      bot: 'Planner',
      status: 'inactive',
      address: { worktree: 'demo:api-changelog' },
      agents: [
        {
          paneKey: 'structured-agent-session-demo-changelog:p',
          address: 'orca_session_id:demo-changelog',
          orcaSessionId: 'demo-changelog',
          state: 'done',
          agentType: 'claude',
          taskTitle: L('Changelog draft for 2.4', 'Черновик изменений 2.4'),
          stateStartedAt: now - 3 * HOUR
        }
      ]
    },
    {
      worktreeId: 'demo:api-main',
      repo: 'atlas-api',
      displayName: 'main',
      isMainWorktree: true,
      status: 'working',
      address: { worktree: 'demo:api-main' },
      agents: [
        {
          paneKey: 'tab-demo-orch:pane-1',
          address: 'term_demo_orch',
          orcaSessionId: 'demo-orch',
          state: 'working',
          workingMode: 'monitoring',
          agentType: 'claude',
          taskTitle: L('Release 2.4: coordinate the workers', 'Релиз 2.4: координация воркеров'),
          prompt: L('Coordinate release 2.4: API limits, onboarding, docs search.', 'Координируй релиз 2.4: лимиты API, онбординг, поиск по документации.'),
          lastAssistantMessage: L('Rate limits are merged; waiting for the load test.', 'Лимиты влиты; жду нагрузочный тест.'),
          toolName: 'Bash',
          toolInput: 'orca orchestration check',
          stateStartedAt: now - 2 * HOUR
        }
      ]
    },
    {
      worktreeId: 'demo:api-limits',
      repo: 'atlas-api',
      displayName: 'rate-limits',
      status: 'working',
      address: { worktree: 'demo:api-limits' },
      agents: [
        {
          paneKey: 'structured-agent-session-demo-limits:x',
          address: 'orca_session_id:demo-limits',
          orcaSessionId: 'demo-limits',
          parentPaneKey: 'tab-demo-orch:pane-1',
          state: 'working',
          agentType: 'codex',
          taskTitle: L('API: rate limits for public endpoints', 'API: лимиты для публичных методов'),
          prompt: L('Add per-key rate limits to the public endpoints.', 'Добавь лимиты по ключу для публичных методов.'),
          lastAssistantMessage: L('Tests pass; writing the migration note.', 'Тесты проходят; пишу заметку о переходе.'),
          toolName: 'apply_patch',
          stateStartedAt: now - 25 * MIN
        }
      ]
    },
    {
      worktreeId: 'demo:app-onboarding',
      repo: 'atlas-app',
      displayName: 'onboarding',
      status: 'permission',
      address: { worktree: 'demo:app-onboarding' },
      agents: [
        {
          paneKey: 'structured-agent-session-demo-onb:x',
          address: 'orca_session_id:demo-onb',
          orcaSessionId: 'demo-onb',
          parentPaneKey: 'tab-demo-orch:pane-1',
          state: 'blocked',
          agentType: 'claude',
          taskTitle: L('App: new onboarding screens', 'Приложение: новые экраны онбординга'),
          prompt: L('Build the three onboarding screens from the design.', 'Сделай три экрана онбординга по макету.'),
          lastAssistantMessage: L('May I run the screenshot tests? They need the simulator.', 'Можно запустить тесты снимков? Им нужен симулятор.'),
          stateStartedAt: now - 6 * MIN
        }
      ]
    },
    {
      worktreeId: 'demo:app-icons',
      repo: 'atlas-app',
      displayName: 'icon-set',
      status: 'done',
      address: { worktree: 'demo:app-icons' },
      agents: [
        {
          paneKey: 'structured-agent-session-demo-icons:x',
          address: 'orca_session_id:demo-icons',
          orcaSessionId: 'demo-icons',
          state: 'done',
          agentType: 'claude',
          taskTitle: L('App: redraw the icon set', 'Приложение: перерисовать набор значков'),
          lastAssistantMessage: L('Done: 24 icons, before and after sent as a card.', 'Готово: 24 значка, до и после — карточкой.'),
          stateStartedAt: now - 70 * MIN
        }
      ]
    }
  ]
  const remote: RawWorktree[] = [
    {
      worktreeId: 'demo:site-search',
      repo: 'atlas-site',
      displayName: 'docs-search',
      status: 'working',
      address: { worktree: 'demo:site-search' },
      agents: [
        {
          paneKey: 'structured-agent-session-demo-search:x',
          address: 'orca_session_id:demo-search',
          orcaSessionId: 'demo-search',
          state: 'working',
          agentType: 'antigravity',
          taskTitle: L('Site: search across the docs', 'Сайт: поиск по документации'),
          lastAssistantMessage: L('Index built, 1 830 pages; tuning ranking.', 'Индекс собран, 1 830 страниц; настраиваю ранжирование.'),
          toolName: 'run_command',
          stateStartedAt: now - 12 * MIN
        }
      ]
    },
    {
      worktreeId: 'demo:api-load',
      repo: 'atlas-api',
      displayName: 'load-test',
      status: 'active',
      address: { worktree: 'demo:api-load' },
      agents: [
        {
          paneKey: 'structured-agent-session-demo-load:x',
          address: 'orca_session_id:demo-load',
          orcaSessionId: 'demo-load',
          state: 'waiting',
          agentType: 'claude',
          taskTitle: L('API: load test before release', 'API: нагрузочный тест перед релизом'),
          lastAssistantMessage: L('p95 is 180 ms at 2k rps. Run the long test overnight?', 'p95 — 180 мс при 2k rps. Запустить длинный тест на ночь?'),
          stateStartedAt: now - 4 * MIN
        }
      ]
    }
  ]
  return { local, remote }
}

const DISPATCHES: RawDispatch[] = [{ taskId: 'task_demo_load', runId: 'run_demo', agentTerminalHandle: 'sw_demo', coordinatedFrom: 'laptop', resource: { endpointIncarnation: 'structured:demo-load' } }]

function sessions(now: number): { local: RawSession[]; remote: RawSession[] } {
  const s = (sessionId: string, agent: string, title: string, totalTokens: number, running = true): RawSession => ({ sessionId, agent, title, workspaceId: null, createdAt: now - 5 * HOUR, updatedAt: now - MIN, totalTokens, running })
  return {
    local: [s('demo-orch', 'claude', 'Release 2.4', 6_400_000), s('demo-limits', 'codex', 'API limits', 2_100_000), s('demo-onb', 'claude', 'Onboarding', 1_350_000), s('demo-icons', 'claude', 'Icons', 940_000, false), s('demo-planner', 'claude', 'Planner', 310_000)],
    remote: [s('demo-search', 'antigravity', 'Docs search', 0), s('demo-load', 'claude', 'Load test', 820_000)]
  }
}

function day(now: number, list: RawSession[]): TokenDay {
  const d = new Date(now)
  const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  return { day: key, since: now - 9 * HOUR, base: Object.fromEntries(list.map((x) => [x.sessionId, Math.round(x.totalTokens * 0.35)])), partial: [] }
}

/** `orca account list` shape with made-up accounts (labels only, no real addresses). */
function accountsRaw(now: number, server: boolean) {
  const win = (used: number, minutes: number, resetsIn: number) => ({ usedPercent: used, windowMinutes: minutes, resetsAt: now + resetsIn })
  return {
    claude: {
      activeAccountId: server ? 'demo-acc-2' : 'demo-acc-1',
      accounts: [
        { id: 'demo-acc-1', email: 'work@example.invalid', organizationName: L('Work', 'Работа'), planType: 'max_20x' },
        { id: 'demo-acc-2', email: 'studio@example.invalid', organizationName: L('Studio', 'Студия'), planType: 'max_5x' }
      ]
    },
    codex: { accounts: [], activeAccountId: null, systemDefault: { hasAuth: !server } },
    antigravityAccounts: {},
    inactiveClaudeAccounts: [{ accountId: server ? 'demo-acc-1' : 'demo-acc-2', rateLimits: { planType: server ? 'max_20x' : 'max_5x', session: win(12, 300, 2 * HOUR), weekly: win(41, 10080, 3 * 24 * HOUR) } }],
    rateLimits: {
      claude: { provider: 'claude', session: win(server ? 22 : 64, 300, 2 * HOUR + 10 * MIN), weekly: win(server ? 18 : 47, 10080, 4 * 24 * HOUR), monthly: null, updatedAt: now, error: null, status: 'ok', planType: server ? 'max_5x' : 'max_20x' },
      codex: server ? null : { provider: 'codex', session: win(9, 300, 4 * HOUR), weekly: win(31, 10080, 5 * 24 * HOUR), updatedAt: now, error: null, status: 'ok', planType: 'pro' }
    }
  }
}

/** The raw demo worktrees and sessions (for the addon screenshots in scripts/demo-data.ts). */
export function demoRaw(now: number): { worktrees: { local: RawWorktree[]; remote: RawWorktree[] }; sessions: { local: RawSession[]; remote: RawSession[] } } {
  return { worktrees: worktrees(now), sessions: sessions(now) }
}

/** Made-up bot items: two waiting for the owner (one with two questions), one waiting on something else. */
export function demoBotCards(now: number): BotCard[] {
  return [
    {
      bot: 'Planner',
      number: 7,
      title: L('Release 2.4 checklist', 'Чек-лист релиза 2.4'),
      status: 'needs_you',
      question: L('Ship on Thursday?', 'Выпускаем в четверг?'),
      updatedAt: now - 30 * MIN,
      chatId: 'demo-planner',
      ask: {
        eventId: 'e-demo-7',
        text: '',
        context: L(
          'The load test passed at 2k rps; docs search is still behind a flag.\n<b>Tags in a bot’s text stay text.</b>',
          'Нагрузочный тест прошёл на 2k rps; поиск по документации пока за флагом.\n<b>Теги в тексте бота остаются текстом.</b>'
        ),
        decisions: [
          {
            question: L('Ship 2.4 on Thursday?', 'Выпускаем 2.4 в четверг?'),
            options: [
              { label: L('Ship Thursday', 'Выпускаем в четверг'), detail: null, recommended: true },
              { label: L('Wait a week', 'Ждём неделю'), detail: L('docs search goes in too', 'войдёт и поиск'), recommended: false }
            ],
            multi: false
          },
          {
            question: L('Turn docs search on for everyone?', 'Включить поиск по документации всем?'),
            options: [
              { label: L('Yes', 'Да'), detail: null, recommended: false },
              { label: L('Only for beta', 'Только бета'), detail: null, recommended: true }
            ],
            multi: false
          }
        ],
        at: now - 2 * HOUR
      }
    },
    {
      bot: 'Scout',
      number: 9,
      title: L('Competitor pricing', 'Цены конкурентов'),
      status: 'needs_you',
      question: L('Which markets to compare?', 'Какие рынки сравнить?'),
      updatedAt: now - 20 * MIN,
      chatId: 'demo-scout',
      ask: {
        eventId: 'e-demo-9',
        text: '',
        context: L('Three public price pages found; two more need a sign-in.', 'Нашёл три открытые страницы цен; ещё две — только после входа.'),
        decisions: [
          {
            question: L('Which markets to compare?', 'Какие рынки сравнить?'),
            options: [
              { label: 'EU', detail: null, recommended: true },
              { label: 'US', detail: null, recommended: false },
              { label: L('Asia', 'Азия'), detail: null, recommended: false }
            ],
            multi: true
          }
        ],
        at: now - 20 * MIN
      }
    },
    { bot: 'Planner', number: 6, title: L('Changelog draft', 'Черновик списка изменений'), status: 'waiting', question: null, updatedAt: now - 2 * HOUR }
  ]
}

/** A demo snapshot built by the same code as the real one. */
export function demoSnapshot(now: number): Snapshot {
  const wt = worktrees(now)
  const ss = sessions(now)
  const localDay = day(now, ss.local)
  const serverReport: CollectReport = buildReport({ now, platform: 'linux', accountsRaw: accountsRaw(now, true), accountsError: null, sessions: ss.remote, day: day(now, ss.remote), agyCount: 1, agyError: null })
  const localReport: CollectReport = buildReport({ now, platform: process.platform, accountsRaw: accountsRaw(now, false), accountsError: null, sessions: ss.local, day: localDay, agyCount: 0, agyError: null })
  const here = L('laptop', 'ноутбук')
  return buildSnapshot({
    now,
    version: 1,
    hosts: [
      { id: 'local', label: here, ok: true, error: null, at: now, worktrees: wt.local, dispatches: [], runCoordinators: {} },
      { id: DEMO_SERVER, label: DEMO_SERVER, ok: true, error: null, at: now, worktrees: wt.remote, dispatches: DISPATCHES, runCoordinators: { run_demo: 'term_demo_orch' } }
    ],
    botCards: demoBotCards(now),
    botChats: {
      Planner: [
        { id: 'demo-planner', title: 'Home', home: true, lastActivityAt: now - 40 * MIN },
        { id: 'demo-planner-run3', title: L('Nightly triage run 3', 'Ночной разбор run 3'), home: false, lastActivityAt: now - MIN },
        { id: 'demo-planner-run2', title: L('Nightly triage run 2', 'Ночной разбор run 2'), home: false, lastActivityAt: now - 25 * HOUR }
      ],
      Scout: [{ id: 'demo-scout', title: 'Home', home: true, lastActivityAt: now - 3 * HOUR }]
    },
    groups: [
      { id: 'g-app', name: L('App', 'Приложение'), projects: ['atlas-app'] },
      { id: 'g-api', name: 'API', projects: ['atlas-api'] },
      { id: 'g-site', name: L('Website', 'Сайт'), projects: ['atlas-site'] },
      { id: OTHER_GROUP_ID, name: L('Other', 'Прочее'), projects: [] }
    ],
    direction: {
      source: 'plan-file',
      sourceLabel: L('plan file: docs/ROADMAP.md', 'файл плана: docs/ROADMAP.md'),
      summary: null,
      plans: [
        {
          file: 'docs/ROADMAP.md',
          title: L('Release 2.4', 'Релиз 2.4'),
          goal: L('Public API with limits, new onboarding, search in the docs.', 'Публичный API с лимитами, новый онбординг, поиск по документации.'),
          items: [L('Rate limits per key', 'Лимиты по ключу'), L('Three onboarding screens', 'Три экрана онбординга'), L('Docs search', 'Поиск по документации'), L('Load test 2k rps', 'Нагрузочный тест 2k rps')],
          updatedAt: now - 3 * HOUR
        }
      ],
      error: null,
      at: now - 3 * HOUR
    },
    history: { sessions: ss.local, day: localDay },
    mail: [
      { from: 'orca_session_id:demo-planner', to: 'term_demo_orch', at: now - 50 * MIN },
      { from: 'term_demo_orch', to: 'orca_session_id:demo-planner', at: now - 45 * MIN }
    ],
    pins: [],
    renames: { auto: false, log: [], pending: [] },
    limits: parseLimits(accountsRaw(now, false)),
    collected: { [DEMO_SERVER]: serverReport },
    accounts: accountsView([
      { host: 'local', label: here, report: localReport, status: 'ok', note: null },
      { host: DEMO_SERVER, label: DEMO_SERVER, report: serverReport, status: 'ok', note: null }
    ]),
    summary: {
      enabled: true,
      model: 'claude-sonnet-5-5',
      periodMin: 30,
      text: {
        direction: [
          L('Release 2.4 is on track for Thursday', 'Релиз 2.4 успевает к четвергу'),
          L('API limits are done, the load test decides the date', 'Лимиты API готовы, дату решит нагрузочный тест'),
          L('Onboarding waits for your permission', 'Онбординг ждёт твоего разрешения')
        ],
        groups: [
          { name: 'API', done: [L('rate limits merged', 'лимиты влиты')], stuck: [], owner: [L('approve the overnight load test', 'разрешить ночной нагрузочный тест')] },
          { name: L('App', 'Приложение'), done: [L('icon set redrawn', 'значки перерисованы')], stuck: [], owner: [L('allow screenshot tests', 'разрешить тесты снимков')] }
        ]
      },
      at: now - 12 * MIN,
      passAt: now - 12 * MIN,
      read: 7,
      changed: 4,
      tokens: 18_400,
      running: false,
      error: null,
      nextAt: now + 18 * MIN
    }
  })
}

// ---------- demo cards ----------

type DemoImage = { ref: ImgRef; file: string }

let imageCache: { root: string; byName: Map<string, DemoImage>; byHash: Map<string, DemoImage> } | null = null

/** Demo pictures shipped in `demo/img/` (drawn for the demo, no real project). */
function demoImages(root: string): { byName: Map<string, DemoImage>; byHash: Map<string, DemoImage> } {
  if (imageCache && imageCache.root === root) return imageCache
  const byName = new Map<string, DemoImage>()
  const byHash = new Map<string, DemoImage>()
  const dir = join(root, 'demo', 'img')
  let names: string[] = []
  try {
    names = readdirSync(dir).filter((n) => n.endsWith('.png'))
  } catch {
    // No pictures: the cards show placeholders.
  }
  for (const n of names) {
    const file = join(dir, n)
    const bytes = readFileSync(file)
    const hash = createHash('sha256').update(bytes).digest('hex')
    const img = { ref: { hash, mime: 'image/png', bytes: bytes.length, host: 'local' }, file }
    byName.set(n.replace(/\.png$/, ''), img)
    byHash.set(hash, img)
  }
  imageCache = { root, byName, byHash }
  return imageCache
}

/** Made-up cards of every type, in the interface language. */
export function demoCards(root: string): { cards: Card[]; image: (hash: string) => Buffer | null } {
  const now = Date.now()
  const imgs = demoImages(root)
  const img = (name: string): ImgRef => imgs.byName.get(name)?.ref ?? { hash: '0'.repeat(64), mime: 'image/png', bytes: 0, host: 'local' }
  const from = (name: string, shell: string, host = 'local', hostLabel = L('laptop', 'ноутбук')) => ({ name, shell, workspace: null, host, hostLabel, session: null })
  const base = { project: DEMO_PROJECT, links: [], owner: false, step: null, reply: null }
  const cards: { at: number; card: StoredCard; answer?: { choice: string | null; text: string } }[] = [
    {
      at: now - 35 * MIN,
      card: {
        ...base,
        type: 'decision',
        id: 'demo-ship-day',
        title: L('Release day for 2.4', 'День выпуска 2.4'),
        from: from('Planner', 'claude'),
        reply: 'term_demo',
        decision: {
          question: L('Ship 2.4 on Thursday or wait for the overnight load test?', 'Выпускаем 2.4 в четверг или ждём ночной нагрузочный тест?'),
          options: [L('Thursday', 'В четверг'), L('After the load test', 'После нагрузочного теста')],
          recommended: L('After the load test', 'После нагрузочного теста'),
          loses: L('One day: the release moves to Friday.', 'Один день: выпуск сдвигается на пятницу.')
        }
      }
    },
    {
      at: now - 70 * MIN,
      card: {
        ...base,
        type: 'compare',
        id: 'demo-icons',
        step: L('Icons', 'Значки'),
        title: L('Icon set: before and after', 'Значки: до и после'),
        from: from(L('App: redraw the icon set', 'Приложение: перерисовать значки'), 'claude'),
        owner: true,
        compare: {
          pairs: [
            { label: L('Toolbar', 'Панель'), before: img('icons-before'), after: img('icons-after') },
            { label: L('Empty state', 'Пустой экран'), before: img('empty-before'), after: img('empty-after') }
          ],
          engine: L('vector redraw, 2 px grid', 'векторная перерисовка, сетка 2 px'),
          checkedBy: 'Reviewer',
          note: L('Same meaning, thinner lines, one stroke width.', 'Смысл тот же, линии тоньше, одна толщина.')
        }
      }
    },
    {
      at: now - 20 * MIN,
      card: {
        ...base,
        type: 'run',
        id: 'demo-snapshots',
        step: L('Screenshot tests', 'Тесты снимков'),
        title: L('Screenshot tests after the redesign', 'Тесты снимков после перерисовки'),
        from: from(L('App: new onboarding screens', 'Приложение: экраны онбординга'), 'claude'),
        run: { suite: L('UI snapshots', 'Снимки интерфейса'), variant: 'icons-v2', better: 18, same: 41, worse: 1, worseItems: [{ name: L('Settings → About', 'Настройки → О программе'), card: null, before: img('about-before'), after: img('about-after') }] }
      }
    },
    {
      at: now - 6 * HOUR,
      answer: { choice: L('Three screens', 'Три экрана'), text: L('Keep the skip button on every screen.', 'Кнопку «Пропустить» оставить на каждом экране.') },
      card: {
        ...base,
        type: 'decision',
        id: 'demo-onboarding-scope',
        step: L('Design', 'Макет'),
        title: L('Onboarding: how many screens', 'Онбординг: сколько экранов'),
        from: from('Planner', 'claude'),
        reply: 'term_demo',
        decision: {
          question: L('Three short screens or one long page?', 'Три коротких экрана или одна длинная страница?'),
          options: [L('Three screens', 'Три экрана'), L('One page', 'Одна страница')],
          recommended: L('Three screens', 'Три экрана'),
          loses: L('A bit more work for the screenshot tests.', 'Немного больше работы для тестов снимков.')
        }
      }
    },
    {
      at: now - 3 * HOUR,
      card: {
        ...base,
        type: 'deferred',
        id: 'demo-dark-icons',
        title: L('Dark-theme icon variants', 'Значки для тёмной темы'),
        from: from('Planner', 'claude'),
        deferred: { by: L('owner', 'владелец'), since: new Date(now - 2 * 86_400_000).toISOString().slice(0, 10), why: L('After 2.4: the current set works on dark too.', 'После 2.4: текущий набор читается и на тёмном.') }
      }
    },
    ...[
      [L('Design', 'Макет'), L('design file, approved', 'файл макета, утверждён'), 'card:demo-onboarding-scope', L('done', 'готово')],
      [L('Icons', 'Значки'), L('vector redraw · laptop', 'векторная перерисовка · ноутбук'), 'docs/DECISIONS.md:42', L('done', 'готово')],
      [L('Screenshot tests', 'Тесты снимков'), L('simulator · build-server', 'симулятор · build-server'), 'docs/DECISIONS.md:57', L('1 worse', '1 хуже')],
      [L('Release', 'Выпуск'), L('store upload', 'загрузка в магазин'), 'card:demo-ship-day', null]
    ].map(([title, engine, decision, lastRun], i) => ({
      at: now - (5 - i) * HOUR,
      card: {
        ...base,
        type: 'step' as const,
        id: `demo-step-${i + 1}`,
        title: title as string,
        from: from('Planner', 'claude', DEMO_SERVER, DEMO_SERVER),
        step_: { order: i + 1, engine: engine as string, decision, lastRun }
      }
    }))
  ]
  const records: StoreRecord[] = cards.flatMap((c, i): StoreRecord[] => {
    const id = c.card.id as string
    const card: StoreRecord = { v: 1, rec: 'card', uid: `demo-${i}`, at: c.at, host: 'local', id, ver: 1, card: c.card }
    if (!c.answer) return [card]
    const answer: StoreRecord = { v: 1, rec: 'answer', uid: `demo-${i}-a`, at: c.at + 20 * MIN, host: 'local', id, ver: 1, choice: c.answer.choice, text: c.answer.text, by: 'owner' }
    const delivery: StoreRecord = { v: 1, rec: 'delivery', uid: `demo-${i}-d`, at: c.at + 20 * MIN, host: 'local', id, answer: answer.uid, ok: true, to: c.card.reply, note: '' }
    return [card, answer, delivery]
  })
  return { cards: foldCards(records), image: (hash) => (imgs.byHash.get(hash) ? readFileSync(imgs.byHash.get(hash)!.file) : null) }
}
