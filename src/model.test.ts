import { assert, test } from 'orca/testing'
import { buildSnapshot, cleanText, normalizeGroups, type RawHost } from './model'
import { parsePlan } from './plan'
import { FIXTURE_GROUPS, BOT_CARDS, LOCAL_DISPATCHES, LOCAL_WORKTREES, REMOTE_DISPATCHES, REMOTE_WORKTREES, T0 } from './fixtures'
import { layout } from '../editor/layout'
import { assertAllowed } from './sources'
import { setLang } from './i18n'

// The original assertions are in Russian; English is covered in i18n.test.ts.
setLang('ru')

function hosts(): RawHost[] {
  return [
    { id: 'local', label: 'ноутбук', ok: true, error: null, at: T0, worktrees: LOCAL_WORKTREES, dispatches: LOCAL_DISPATCHES, runCoordinators: { run_local: 'term_orch', run_retro: null } },
    { id: 'gpu-box', label: 'gpu-box', ok: true, error: null, at: T0, worktrees: REMOTE_WORKTREES, dispatches: REMOTE_DISPATCHES, runCoordinators: {} }
  ]
}

function snap() {
  return buildSnapshot({ now: T0, hosts: hosts(), botCards: BOT_CARDS, groups: FIXTURE_GROUPS, direction: { source: 'plan-file', sourceLabel: 'файл плана: тест', summary: null, plans: [], error: 'нет плана', at: null }, version: 1 })
}

test('связи только из записей: панель и цепочка поручения', () => {
  const s = snap()
  const by = (title: string) => s.nodes.find((n) => n.title === title)!
  const ci = by('CI: подтвердить запасной путь')
  const orch = by('acme-hq · main')
  const sg = by('Swarm Graph: первая версия')
  const review = by('Reviewer')
  assert.equal(ci.parentId, orch.id, 'воркер на ПК связан с оркестратором через поручение')
  assert.equal(ci.parentVia, 'dispatch')
  assert.equal(sg.parentId, review.id, 'воркер связан с ботом по записи панели')
  assert.equal(sg.parentVia, 'pane')
  assert.equal(orch.parentId, null, 'у оркестратора родитель не записан — связи нет')
  assert.equal(by('side-app · main').parentId, null)
  assert.equal(s.edges.length, 2)
  assert.equal(orch.role, 'orchestrator')
  assert.equal(review.kind, 'bot')
})

test('состояния, оранжевая обводка и свёрнутые законченные', () => {
  const s = snap()
  const by = (title: string) => s.nodes.find((n) => n.title === title)!
  assert.equal(by('Swarm Graph: первая версия').needsYou, true)
  assert.equal(by('side-app · main').needsYou, true)
  assert.equal(by('Planner').needsYou, true, 'у бота карточка «Нужен ты»')
  assert.match(by('Planner').needsReason ?? '', /Нужен ты/)
  assert.equal(by('Reviewer').needsYou, false)
  assert.equal(by('old-branch').finished, true)
  assert.equal(by('acme-hq · main').finished, false)
  assert.equal(by('acme-hq · main').monitoring, true)
  assert.equal(by('Reviewer').finished, false, 'боты не сворачиваются')
  assert.deepEqual(s.counts, { working: 2, waiting: 3, finished: 2, total: 8 })
})

test('группы: Acme по умолчанию, остальное в «Прочее»', () => {
  const s = snap()
  const by = (title: string) => s.nodes.find((n) => n.title === title)!
  assert.equal(by('CI: подтвердить запасной путь').groupId, 'acme')
  assert.equal(by('acme-hq · main').groupId, 'acme')
  assert.equal(by('side-app · main').groupId, 'other')
  assert.equal(by('Reviewer').groupId, 'bots')
  assert.deepEqual(s.groups.map((g) => g.name), ['Acme', 'Прочее'])
  assert.deepEqual(normalizeGroups([{ id: 'x', name: ' Игры ', projects: ['cardgame'] }]).map((g) => g.name), ['Игры', 'Прочее'])
})

test('карточка: задача из поручения без преамбулы, откуда открывать', () => {
  const s = snap()
  const ci = s.nodes.find((n) => n.title === 'CI: подтвердить запасной путь')!
  assert.equal(ci.lastPrompt, 'Проверь запасной путь CI.')
  assert.equal(ci.tool, 'schedule')
  assert.equal(ci.hostLabel, 'gpu-box')
  assert.deepEqual(ci.open, { host: 'gpu-box', workspaceId: null, worktreeSelector: 'identity:wt2:local:ci', terminal: null })
  const orch = s.nodes.find((n) => n.title === 'acme-hq · main')!
  assert.equal(orch.open.terminal, 'term_orch')
  assert.equal(orch.open.workspaceId, 'identity:wt2:local:hq')
  assert.equal(cleanText('  a \n  b  '), 'a b')
  assert.equal(cleanText('──── From: X (x) (handoff) ────\nSubject: Решения владельца\nтекст'), 'Решения владельца текст')
})

test('раскладка: боты сверху, законченные скрыты, связи рисуются', () => {
  const s = snap()
  const l = layout(s, new Set())
  const bot = l.nodes.get(s.nodes.find((n) => n.title === 'Planner')!.id)!
  const orch = l.nodes.get(s.nodes.find((n) => n.title === 'acme-hq · main')!.id)!
  const ci = l.nodes.get(s.nodes.find((n) => n.title === 'CI: подтвердить запасной путь')!.id)!
  assert.ok(bot.y < orch.y && orch.y < ci.y)
  assert.equal(l.nodes.has(s.nodes.find((n) => n.title === 'old-branch')!.id), false)
  assert.equal(l.edges.length, 2)
  const acme = l.groups.find((g) => g.id === 'acme')!
  assert.equal(acme.finished, 2)
  assert.ok(acme.chip)
  const open = layout(s, new Set(['acme']))
  assert.equal(open.nodes.has(s.nodes.find((n) => n.title === 'old-branch')!.id), true)
  for (const [, r] of l.nodes) {
    for (const g of l.groups) {
      const inside = r.x >= g.rect.x && r.x + r.w <= g.rect.x + g.rect.w && r.y >= g.rect.y && r.y + r.h <= g.rect.y + g.rect.h
      const overlaps = r.x < g.rect.x + g.rect.w && r.x + r.w > g.rect.x && r.y < g.rect.y + g.rect.h && r.y + r.h > g.rect.y
      assert.ok(inside || !overlaps, 'карточка либо внутри рамки, либо вне её')
    }
  }
})

test('план: цель и состав', () => {
  const p = parsePlan(
    '2-plan.md',
    '<!-- x -->\n# Обновление 2 — критик\n\nЦель: пользователь видит замечания.\n\nСостав (всё новое):\n- бэкенд отдаёт вердикт;\n- Studio показывает замечания;\n\nСтартует параллельно.\n- не пункт\n',
    1
  )!
  assert.equal(p.title, 'Обновление 2 — критик')
  assert.equal(p.goal, 'пользователь видит замечания.')
  assert.deepEqual(p.items, ['бэкенд отдаёт вердикт', 'Studio показывает замечания'])
  assert.equal(parsePlan('x.md', 'просто текст', 1), null)
})

test('плагин вызывает только команды чтения и открытия', () => {
  assertAllowed(['worktree', 'ps'])
  assertAllowed(['bot', 'item', 'list'])
  assertAllowed(['terminal', 'switch'])
  for (const bad of [['terminal', 'send'], ['account', 'select'], ['bot', 'item', 'done'], ['orchestration', 'send'], ['worktree', 'rm'], ['agent', 'send']]) {
    assert.throws(() => assertAllowed(bad))
  }
})
