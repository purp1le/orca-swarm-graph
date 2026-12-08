import { afterEach, assert, mockHost, mount, test, type TestPanel } from 'orca/testing'
import * as panel from './panel'
import { buildSnapshot } from './model'
import { parseLimits } from './sources'
import { FIXTURE_GROUPS, ACCOUNTS, BOT_CARDS, LOCAL_DISPATCHES, LOCAL_WORKTREES, REMOTE_DISPATCHES, REMOTE_WORKTREES, T0 } from './fixtures'
import { setLang } from './i18n'

// The original assertions are in Russian; English is covered in i18n.test.ts.
setLang('ru')

export const SNAPSHOT = buildSnapshot({
  now: T0,
  hosts: [
    { id: 'local', label: 'ноутбук', ok: true, error: null, at: T0, worktrees: LOCAL_WORKTREES, dispatches: LOCAL_DISPATCHES, runCoordinators: { run_local: 'term_orch' } },
    { id: 'gpu-box', label: 'gpu-box', ok: true, error: null, at: T0, worktrees: REMOTE_WORKTREES, dispatches: REMOTE_DISPATCHES, runCoordinators: {} },
    { id: 'mini', label: 'mini', ok: false, error: 'host did not answer', at: null, worktrees: [], dispatches: [], runCoordinators: {} }
  ],
  botCards: BOT_CARDS,
  groups: FIXTURE_GROUPS,
  direction: { source: 'plan-file', sourceLabel: 'файл плана: тест', summary: null, plans: [], error: 'нет плана', at: null },
  version: 1,
  limits: parseLimits(ACCOUNTS)
})

let view: TestPanel | undefined
afterEach(() => view?.unmount())

test('панель: только «ждут тебя» и «застряли», без повторов холста; клик открывает сессию', async () => {
  const opened: string[] = []
  const shown: string[] = []
  const host = mockHost({
    requests: {
      'swarm.snapshot': () => SNAPSHOT,
      'swarm.open': ({ nodeId }) => {
        opened.push(nodeId)
        return { ok: true, message: 'ok' }
      },
      'swarm.showRead': ({ nodeId }) => {
        shown.push(nodeId)
        return { ok: true, message: 'ok' }
      },
      'swarm.openCanvas': () => ({ ok: true, message: 'ok' })
    }
  })
  view = await mount(panel, { host })
  assert.ok(view.find({ text: 'Ждут тебя' }))
  assert.ok(view.find({ text: 'Planner' }), 'бот с карточкой «Нужен ты» в списке ждущих')
  assert.equal(SNAPSHOT.nodes.filter((n) => n.needsYou).length, 3)
  // Повторов холста нет: ни счётчиков, ни токенов, ни лимитов, ни работающих списком.
  const all = view.summary().join('\n')
  assert.ok(!/в работе|токен|Лимиты|закончили/i.test(all), all)
  assert.ok(!view.find({ text: 'Swarm Graph: первая версия' }) || SNAPSHOT.nodes.find((n) => n.title === 'Swarm Graph: первая версия')?.needsYou)
  assert.ok(view.find({ text: /Нет связи: mini/ }))
  // Локальная — открыть в Orca; серверная — читать переписку на холсте (в этом окне Orca её не покажет).
  const need = SNAPSHOT.nodes.find((n) => n.needsYou && n.host === 'local' && n.kind === 'agent')!
  await view.press({ label: `Открыть «${need.title}»` })
  assert.deepEqual(opened, [need.id])
  const remote = SNAPSHOT.nodes.find((n) => n.needsYou && n.host !== 'local' && n.session)!
  await view.press({ label: `Читать «${remote.title}»` })
  assert.deepEqual(shown, [remote.id])
  await view.press({ text: 'Открыть Swarm Graph' })
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
})

test('застрявший — работает, но давно без движения', async () => {
  const nodes = SNAPSHOT.nodes.map((n, i) => (i === 0 ? { ...n, needsYou: false, stuck: true, state: 'working' as const, updatedAt: T0 - 45 * 60_000 } : { ...n, needsYou: false, stuck: false }))
  const host = mockHost({ requests: { 'swarm.snapshot': () => ({ ...SNAPSHOT, nodes, hosts: SNAPSHOT.hosts.map((h) => ({ ...h, ok: true })) }) } })
  view = await mount(panel, { host })
  assert.ok(view.find({ text: 'Застряли' }))
  assert.ok(view.find({ text: /нет движения/ }))
  assert.ok(!view.find({ text: 'Ждут тебя' }))
})

test('никто не ждёт и не застрял — одно спокойное сообщение', async () => {
  const nodes = SNAPSHOT.nodes.map((n) => ({ ...n, needsYou: false, stuck: false }))
  const host = mockHost({ requests: { 'swarm.snapshot': () => ({ ...SNAPSHOT, nodes, hosts: SNAPSHOT.hosts.map((h) => ({ ...h, ok: true })) }) } })
  view = await mount(panel, { host })
  assert.match(view.summary().join('\n'), /Всё идёт/)
})

test('воркер не ответил — честное пустое состояние', async () => {
  const host = mockHost({
    requests: {
      'swarm.snapshot': () => {
        throw new Error('нет воркера')
      }
    }
  })
  view = await mount(panel, { host })
  assert.match(view.summary().join('\n'), /Нет данных/)
})
