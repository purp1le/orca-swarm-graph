// Общий договор между воркером, правой панелью и холстом. Только типы и JSON.
export {}

/** Состояние узла так, как его показывает плагин. */
export type NodeState = 'working' | 'waiting' | 'done'

export type NodeRole = 'bot' | 'orchestrator' | 'worker' | 'single'

/** Как открыть сессию по клику. */
export type OpenTarget = {
  /** `local` — этот компьютер; иначе имя подключённого сервера Orca (например, `gpu-box`). */
  host: string
  /** Id пространства, как его знает API плагина (`workspace.list`); только для `local`. */
  workspaceId?: string | null
  /** Селектор пространства для CLI (`identity:…`, `folder:…`). */
  worktreeSelector?: string | null
  /** Ручка терминала `term_…`, если агент живёт в терминале. */
  terminal?: string | null
}

export type BotCard = {
  bot: string
  number: number
  title: string
  status: string
  question: string | null
  updatedAt: number | null
  /** Needs you: what the bot asks, as Orca stores it on the item (only for `needs_you`). */
  ask?: BotAskRaw | null
  /** The bot's chat that owns the item (`orca bot chats open` takes it). */
  chatId?: string | null
}

/** One decision in a Needs-you comment: a question line and its quick replies. */
export type AskOption = { label: string; detail: string | null; recommended: boolean }
export type AskDecision = { question: string; options: AskOption[]; multi: boolean }

/** A Needs-you comment of a bot item as read from `orca bot item list`. */
export type BotAskRaw = {
  /** Orca's event id of the comment (a new comment — a new id). */
  eventId: string | null
  /** The whole comment: context and the questions under it. */
  text: string
  /** The context above the questions (the comment without its question lines). */
  context: string | null
  decisions: AskDecision[]
  /** When the bot asked (the comment's time); null — unknown. */
  at: number | null
}

/** One open question to the owner: a bot item in Needs you, one entry per decision. */
export type OwnerAsk = {
  /** `<bot>#<item>#<decision index>`. */
  id: string
  bot: string
  number: number
  /** The item's title. */
  title: string
  question: string
  context: string | null
  options: AskOption[]
  multi: boolean
  /** Position of this question on its item (1-based) and how many the item has. */
  index: number
  of: number
  /** Since when it waits (the comment's time, else the item's last activity). */
  since: number | null
  chatId: string | null
  /** Orca's event id of the Needs-you comment: a new comment is a new question. */
  eventId: string | null
  /** The owner answered it from the list; it stays until the bot records the answer and Orca closes the question. */
  sent?: AskSent | null
}

/** An answer the owner sent from the list: when, the words, and how it went to the bot. */
export type AskSent = { at: number; answer: string; via: 'chat' | 'mail' }

/** One chat of a bot: its Home chat or an automation run. */
export type BotChat = {
  id: string
  title: string
  home: boolean
  lastActivityAt: number | null
  /** Live state from `worktree ps` when the chat has a session open; null — not running now. */
  state: NodeState | null
}

export type SwarmNode = {
  id: string
  kind: 'bot' | 'agent'
  role: NodeRole
  title: string
  shell: string
  shellLabel: string
  state: NodeState
  /** Агент следит за воркерами (оркестратор в режиме ожидания писем). */
  monitoring: boolean
  needsYou: boolean
  needsReason: string | null
  host: string
  hostLabel: string
  project: string | null
  workspace: string
  groupId: string
  parentId: string | null
  /** Откуда взята связь с родителем: прямая запись панели или цепочка поручения. */
  parentVia: 'pane' | 'dispatch' | null
  task: string | null
  /** Имя чата или вкладки агента в Orca. */
  chat: string | null
  lastPrompt: string | null
  lastReply: string | null
  tool: string | null
  toolInput: string | null
  stateSince: number | null
  updatedAt: number | null
  /** Законченная сессия без работающих потомков: по умолчанию свёрнута в счётчик. */
  finished: boolean
  /** Числится работающим, но давно без движения (см. STUCK_MS). */
  stuck: boolean
  /** Дополнение Б: почему застрял (одна причина); текст — `stuckText` из src/addonb-strings.ts. */
  stuckWhy?: import('./stuck').StuckWhy | null
  /** Id сессии Orca (`orca_session_id:` без приставки); по нему читается переписка. */
  session: string | null
  /** Id сессии агента в истории Orca этого компьютера (для продолжения с места); только `local`. */
  historyId: string | null
  /** Чат Orca или агент в терминале. */
  surface: 'chat' | 'terminal' | null
  /** Служебная сессия плагина (сводка направления): не считается «в работе». */
  service: boolean
  /** Поручение Orca, которое ведёт эта сессия (закроется при остановке). */
  dispatchTask: string | null
  open: OpenTarget
  /** A bot: its chats (Home and automation runs), most urgent and newest first. */
  botChats?: BotChat[]
  /** An agent in a workspace a bot made or took over: that bot's name. */
  ownerBot?: string | null
  /** Токены сессии по истории Orca (только этот компьютер); null — данных нет. */
  tokens: number | null
  /** Сколько из них за сегодня; null — неизвестно. */
  tokensToday: number | null
}

/**
 * Откуда связь: `pane` и `dispatch` — записи Orca о том, кто кого запустил;
 * `mail` — бот и сессия переписывались через почту Orca за последние сутки;
 * `manual` — связь закрепил владелец.
 */
export type EdgeVia = 'pane' | 'dispatch' | 'mail' | 'manual'

export type SwarmEdge = { from: string; to: string; via: EdgeVia; /** Писем за сутки (для `mail`). */ count?: number }

export type PinnedLink = { a: string; b: string; at: number }

/** Токены по компьютеру за сегодня. */
export type HostTokens = {
  host: string
  label: string
  /** null — данных нет (а не ноль). */
  today: number | null
  /** С какого момента счёт точный, если плагин начал считать позже начала дня. */
  since: number | null
  note: string | null
}

/** Одно окно лимита подписки: «5 ч», «неделя». */
export type LimitWindow = { label: string; used: number; resetsAt: number | null }

/** Лимит подписки агента на этом компьютере (то же, что «Used …%» внизу окна Orca). */
export type SubLimit = { provider: string; label: string; plan: string | null; windows: LimitWindow[]; at: number | null }

export type RenameKind = 'workspace' | 'chat' | 'terminal'

export type RenameEntry = {
  id: string
  key: string
  kind: RenameKind
  host: string
  hostLabel: string
  before: string
  after: string
  at: number
  /** Когда вернули прежнее имя. */
  revertedAt: number | null
  error: string | null
}

export type RenamePending = {
  key: string
  kind: RenameKind
  host: string
  hostLabel: string
  before: string
  after: string
  /** Почему ещё не переименовано (например, агент работает). */
  wait: string | null
}

export type RenameState = { auto: boolean; log: RenameEntry[]; pending: RenamePending[] }

export type GroupConfig = { id: string; name: string; projects: string[] }

export type SwarmGroup = GroupConfig & {
  working: number
  waiting: number
  finished: number
  /** Проекты, которые реально встретились в данных и попали в эту группу. */
  seenProjects: string[]
}

export type HostInfo = {
  id: string
  label: string
  ok: boolean
  error: string | null
  at: number | null
}

export type PlanInfo = {
  file: string
  title: string
  goal: string | null
  items: string[]
  updatedAt: number | null
}

/** Куда движется рой. Источник подменяемый: файл плана сейчас, сводка модели потом. */
export type Direction = {
  source: 'plan-file' | 'model-summary'
  /** Откуда взято, для подписи под блоком. */
  sourceLabel: string
  /** Связный текст сводки (будет у источника-модели); у файла плана пусто. */
  summary: string | null
  plans: PlanInfo[]
  /** Почему направления нет, если его нет. */
  error: string | null
  at: number | null
}

export type Snapshot = {
  version: number
  at: number
  hosts: HostInfo[]
  groups: SwarmGroup[]
  nodes: SwarmNode[]
  edges: SwarmEdge[]
  direction: Direction
  botCards: BotCard[]
  /** Open questions of all bots to the owner, oldest first. */
  asks: OwnerAsk[]
  /** Все проекты, что встретились, для настройки групп. */
  projects: string[]
  counts: { working: number; waiting: number; finished: number; total: number }
  /** Сколько узлов пропущено из-за предела размера ответа. */
  dropped: number
  tokens: HostTokens[]
  pins: PinnedLink[]
  renames: RenameState
  summary: SummaryState
  /** Лимиты подписок этого компьютера; пусто, если Orca их не отдала. */
  limits: SubLimit[]
  /** Аккаунты подписок по компьютерам (данные сборщиков). */
  accounts: AccountsView
  /** Switches the views need: optional features and the demo flag. Filled by the worker after building. */
  options?: SnapshotOptions
}

export type SnapshotOptions = {
  /** Interface language decided by the worker (setting `language`). */
  lang: 'en' | 'ru'
  /** The snapshot is made-up demo data, not this computer's swarm. */
  demo: boolean
  /** Model summary of the direction is enabled. */
  summaryOn: boolean
}

export type OpenResult = { ok: boolean; message: string }

// ---------- просмотр сессии ----------

export type SessionEntry =
  | { kind: 'message'; role: 'user' | 'assistant'; text: string }
  | { kind: 'tools'; calls: number; names: Record<string, number>; running: boolean }

export type SessionHit = { snippet: string; role: 'user' | 'assistant'; at: number | null }

export type SessionView = {
  nodeId: string
  title: string
  hostLabel: string
  shell: string
  shellLabel: string
  /** Сессия на этом компьютере: её можно открыть в Orca. */
  local: boolean
  /** `working` — последний ход ещё идёт. */
  state: string | null
  entries: SessionEntry[]
  limit: number
  /** Можно подгрузить более ранние записи. */
  more: boolean
  error: string | null
}

// ---------- сводка направления ----------

export type SummaryGroup = { name: string; done: string[]; stuck: string[]; owner: string[] }

export type SummaryState = {
  enabled: boolean
  model: string
  periodMin: number
  /** Разобранная сводка; null — сводки ещё нет. */
  text: { direction: string[]; groups: SummaryGroup[] } | null
  /** Когда получена эта сводка. */
  at: number | null
  /** Последний обход (удачный или нет). */
  passAt: number | null
  /** Сколько сессий прочитано в последнем удачном обходе и сколько из них с новым. */
  read: number
  changed: number
  /** Токены, ушедшие на последний обход (по истории сессий Orca). */
  tokens: number | null
  running: boolean
  error: string | null
  nextAt: number | null
}

// ---------- смена подписки ----------

export type ShellId = 'claude' | 'codex' | 'antigravity'

export type AccountChoice = { id: string; label: string; active: boolean }

export type SwitchShell = { agent: ShellId; label: string; accounts: AccountChoice[]; available: boolean; why: string | null }

export type SwitchHost = { host: string; hostLabel: string; shells: SwitchShell[] }

export type SwitchSession = {
  nodeId: string
  title: string
  working: boolean
  waitingPermission: boolean
  /** Что потеряет при остановке. */
  loses: string[]
  surface: 'chat' | 'terminal' | null
  /** Можно продолжить с места после остановки. */
  resumable: boolean
  /** The plugin can stop it (a terminal tab with a handle; Orca chats cannot be stopped by a plugin). */
  stoppable: boolean
  why: string | null
}

export type SwitchPlan = {
  token: string
  host: string
  hostLabel: string
  agent: ShellId
  accountId: string
  accountLabel: string
  sessions: SwitchSession[]
  /** Сколько из останавливаемых сейчас работают. */
  working: number
  /** Поручения, которые закроются при остановке: передать заново. */
  redispatch: { task: string; title: string }[]
  steps: string[]
  /** Почему выполнить нельзя (план показывается всё равно). */
  blocked: string | null
}

export type SwitchRow = { nodeId: string; title: string; stopped: boolean; resumed: boolean; why: string | null }

export type SwitchResult = {
  ok: boolean
  dryRun: boolean
  accountSet: boolean
  message: string
  rows: SwitchRow[]
  redispatch: { task: string; title: string }[]
  /** Что было бы сделано (для «показать, что будет сделано»). */
  actions: string[]
}

// ---------- сборщик: данные компьютера для холста на другом компьютере ----------

/**
 * Аккаунт подписки на одном компьютере. Без почт и секретов: `key` — отпечаток (sha-256 от почты или id
 * у поставщика, первые 12 знаков), одинаковый на всех компьютерах для одного аккаунта; по нему строится таблица.
 */
export type CollectAccount = {
  key: string
  provider: ShellId
  label: string
  active: boolean
  plan: string | null
  /** Окна лимита этого аккаунта; пусто — Orca не знает. */
  windows: LimitWindow[]
  /** Почему Orca не знает лимит (её собственное объяснение). */
  note: string | null
}

/** Сессия истории компьютера: только счётчики, без переписки. */
export type CollectSession = {
  sessionId: string
  agent: string
  title: string
  workspaceId: string | null
  createdAt: number | null
  updatedAt: number
  totalTokens: number
  running: boolean
  /** Токены за сегодня по отметке сборщика; null — нет данных. */
  today: number | null
}

/** Ответ сборщика `swarm.collect`. Версия формата — `v`. */
export type CollectReport = {
  v: 1
  at: number
  platform: string
  accounts: CollectAccount[]
  /** Ошибка чтения аккаунтов, если была. */
  accountsError: string | null
  limits: SubLimit[]
  sessions: CollectSession[]
  tokens: { today: number | null; since: number | null; note: string | null }
  /** Antigravity: сколько бесед прочитано из его собственной базы и почему нет, если нет. */
  antigravity: { conversations: number; error: string | null }
}

export type AccountCell = { active: boolean; plan: string | null; left: number | null; window: string | null; windows: LimitWindow[]; note: string | null }
export type AccountRow = { key: string; provider: ShellId; label: string; cells: Record<string, AccountCell> }
export type AccountHost = {
  host: string
  label: string
  /** ok — данные сборщика; none — сборщика нет; offline — компьютер не на связи; error — сборщик ответил ошибкой. */
  status: 'ok' | 'none' | 'offline' | 'error'
  note: string | null
  at: number | null
}
export type AccountsView = { hosts: AccountHost[]; rows: AccountRow[] }

// ---------- среда показов: карточки агентов ----------

export type CardType = 'decision' | 'compare' | 'run' | 'step' | 'deferred' | 'digest'
export type CardLink = { label: string; url: string }
/** Кто прислал: имя и оболочка — из сессии Orca, если агент дал её id; компьютер — тот, что принял. */
export type CardFrom = { name: string; shell: string | null; workspace: string | null; host: string; hostLabel: string; session: string | null }
/** Копия картинки у плагина: по контрольной сумме sha-256; `host` — компьютер, где лежит оригинал копии. */
export type ImgRef = { hash: string; mime: string; bytes: number; host: string }
export type CardAnswer = { at: number; choice: string | null; text: string; delivered: boolean | null; deliveryNote: string | null; to: string | null }

/** Карточка в последней версии, как её рисуют все три вида. */
export type Card = {
  id: string
  ver: number
  versions: number
  at: number
  firstAt: number
  /** Компьютер, где карточку приняли (`local` или имя сервера). */
  host: string
  type: CardType
  project: string
  title: string
  from: CardFrom
  /** Куда вернуть ответ владельца письмом Orca (ручка терминала агента). */
  reply: string | null
  links: CardLink[]
  /** Нужны глаза или ответ владельца. */
  owner: boolean
  /** К какому шагу пайплайна относится (id или название шага). */
  step: string | null
  decision?: { question: string; options: string[]; recommended: string; loses: string }
  compare?: { pairs: { label: string | null; before: ImgRef; after: ImgRef }[]; engine: string; checkedBy: string | null; note: string }
  run?: { suite: string; variant: string; better: number; same: number; worse: number; worseItems: { name: string; card: string | null; before: ImgRef | null; after: ImgRef | null }[] }
  stepInfo?: { order: number; engine: string; decision: string | null; lastRun: string | null; aliases?: string[]; full?: PassportFull | null }
  deferred?: { by: string; since: string; why: string }
  /** Сводка (дополнение В): только плагин пишет такую карточку сам, агентам тип недоступен. */
  digest?: import('./digest').DigestBody
  answer: CardAnswer | null
  /** Ждёт владельца: нужен ответ или глаза, а ответа на эту версию нет. */
  waiting: boolean
}

/** Шаг паспорта из файла проекта (только чтение). */
/** Полные тексты строки паспорта (длинный формат файла); на шаге — короткие. */
export type PassportFull = { name: string; engine: string; decision: string | null }
export type PassportStep = { order: number; name: string; engine: string; decision: string | null; lastRun: string | null; aliases: string[]; full: PassportFull | null }

export type CardsView = {
  cards: Card[]
  /** Паспорта пайплайна из файлов проектов: проект → шаги. */
  passports: Record<string, { file: string; steps: PassportStep[]; error: string | null; at?: number }>
  /** Где лежит хранилище на этом компьютере. */
  store: string
  /** Inbox folder: agents drop card files here. */
  inbox: string
  /** Проект демонстрации: скрыт по умолчанию, когда есть настоящие карточки. */
  demo: string
  /** Компьютеры, откуда карточки не пришли, и почему. */
  notes: string[]
  at: number
}

declare module 'orca' {
  interface PluginRequests {
    /** Последний снимок роя. `fresh` просит обновить источники, если они устарели. */
    'swarm.snapshot': { input: { fresh?: boolean; watching?: boolean }; output: Snapshot }
    /** Открыть сессию узла в Orca. */
    'swarm.open': { input: { nodeId: string }; output: OpenResult }
    /** Open a bot's chat in Orca (its home folder, then the chat's tab). */
    'swarm.openBotChat': { input: { bot: string; chatId: string | null }; output: OpenResult }
    /** Open in Orca the bot chat that owns the item of a question, so the owner answers it there. */
    'swarm.openAsk': { input: { askId: string }; output: OpenResult }
    /** The owner's answer to a bot's question, sent from the list into the bot's chat that owns the item. */
    'swarm.answerAsk': { input: { askId: string; eventId: string | null; answer: string }; output: OpenResult & { sent: AskSent | null } }
    /** From the panel: open the canvas on one of its views. */
    'swarm.showView': { input: { view: 'asks' }; output: OpenResult }
    /** The canvas, when it opens, takes the view it was asked to show. */
    'swarm.pendingView': { input: Record<string, never>; output: { view: 'asks' | null } }
    /** Открыть холст на всю ширину (вкладка редактора). */
    'swarm.openCanvas': { input: Record<string, never>; output: OpenResult }
    /** Сохранить группы владельца. */
    'swarm.setGroups': { input: { groups: GroupConfig[] }; output: Snapshot }
    /** Закрепить или снять ручную связь между двумя узлами. */
    'swarm.pin': { input: { a: string; b: string; on: boolean }; output: Snapshot }
    /** Вернуть прежнее имя по записи журнала. */
    'swarm.revertRename': { input: { id: string }; output: OpenResult }
    /** Переименовать сейчас: кандидата из очереди или (для проверки) свою вкладку под заданным именем. */
    'swarm.renameNow': { input: { key: string; name?: string }; output: OpenResult }
    /** Включить или выключить автоматические переименования. */
    'swarm.setAutoRename': { input: { on: boolean }; output: Snapshot }
    /** Переписка сессии (последние `limit` записей). */
    'swarm.read': { input: { nodeId: string; limit?: number }; output: SessionView }
    /** Поиск по всей сессии через поиск Orca: лучший отрывок. */
    'swarm.readSearch': { input: { nodeId: string; query: string }; output: { hit: SessionHit | null; message: string } }
    /** Из панели: открыть холст и показать в нём переписку сессии. */
    'swarm.showRead': { input: { nodeId: string }; output: OpenResult }
    /** Холст при открытии забирает сессию, которую просили показать. */
    'swarm.pendingRead': { input: Record<string, never>; output: { nodeId: string | null } }
    /** Обойти сессии и обновить сводку сейчас. */
    'swarm.summaryNow': { input: Record<string, never>; output: OpenResult }
    /** Смена подписки: что можно выбрать на каждом компьютере. */
    'swarm.switchOptions': { input: Record<string, never>; output: { hosts: SwitchHost[] } }
    /** Смена подписки: план (кого остановит и что потеряется). */
    'swarm.switchPlan': { input: { host: string; agent: ShellId; accountId: string }; output: SwitchPlan }
    /** Смена подписки: выполнить подтверждённый план или показать, что будет сделано. */
    'swarm.switchRun': { input: { token: string; dryRun?: boolean }; output: SwitchResult }
    /** Проверка «продолжить с места» без смены аккаунта — только на своей тестовой вкладке «Проверка Swarm Graph…». */
    'swarm.resumeSelfTest': { input: { nodeId: string }; output: { ok: boolean; message: string; rows: SwitchRow[] } }
    /** Сборщик: сессии, токены и аккаунты этого компьютера (без почт и секретов) для холста на другом компьютере. */
    'swarm.collect': { input: Record<string, never> | null; output: CollectReport }
    /** Interface language and switches (views ask once before drawing). */
    'swarm.locale': { input: Record<string, never> | null; output: SnapshotOptions }
    /** Show or hide made-up demo data instead of the real swarm. */
    'swarm.demo': { input: { on: boolean }; output: SnapshotOptions }
    /** A card from an agent: dropped into the inbox folder (see docs/cards.md) or, for a dev-loaded plugin, `orca plugin dev request local.swarm-graph card --data '<json>'`. */
    card: { input: Record<string, unknown> | null; output: { ok: true; id: string; ver: number; host: string } }
    /** Все карточки для трёх видов. */
    'swarm.cards': { input: { fresh?: boolean } | null; output: CardsView }
    /** Холст другого компьютера забирает записи хранилища начиная с `since` (номер записи). */
    'swarm.cardsPull': { input: { since: number }; output: { records: unknown[]; total: number } }
    /** Картинка по контрольной сумме; с другого компьютера тянется по требованию и остаётся копией здесь. */
    'swarm.image': { input: { hash: string; host?: string }; output: { mime: string; data: string } }
    /** Ответ владельца на карточку: записывается дословно и уходит агенту письмом Orca. */
    'swarm.answer': { input: { id: string; choice?: string | null; text?: string }; output: OpenResult & { delivered: boolean | null } }
  }
  interface PluginPanelEvents {
    /** Показать переписку сессии в открытом холсте. */
    'swarm.read': { nodeId: string }
    /** Show a view of the open canvas (the owner's questions). */
    'swarm.view': { view: 'asks' }
    /** Снимок обновился; открытые виды перечитывают его. */
    'swarm.changed': { version: number; at: number }
    /** Пришли новые карточки или ответ. */
    'swarm.cardsChanged': { at: number }
  }
}
