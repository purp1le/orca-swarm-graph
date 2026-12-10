// Right panel: a big button to open the canvas, and only what the canvas does not show at a glance —
// who waits for the owner and who is stuck. Everything else (counters, tokens, limits, shells) is on the canvas.
import { atom, Box, Button, EmptyState, IconButton, plugin, read, Row, set, Skeleton, Stack, Text, type PanelContext } from 'orca'
import type { Snapshot, SwarmNode } from './protocol'
import { setLang, t } from './i18n'
import './protocol'
import { FilterBar, filterLists, panelFilter, whyLine } from './addonb-panel'

const snap = atom<Snapshot | null>(null)
const error = atom<string | null>(null)
const notice = atom<string | null>(null)

let visibleNow = true

async function load(fresh = false): Promise<void> {
  try {
    const s = await plugin.request('swarm.snapshot', { fresh, watching: visibleNow })
    if (s.options) setLang(s.options.lang)
    set(snap, s)
    set(error, null)
  } catch (e) {
    set(error, (e as Error).message || t('err.workerNoAnswer', { message: '' }))
  }
}

async function open(node: SwarmNode): Promise<void> {
  const r = await plugin.request('swarm.open', { nodeId: node.id })
  set(notice, r.ok ? null : r.message)
}

/** A server's session does not open in this computer's Orca window: show its conversation on the canvas. */
async function readOnCanvas(node: SwarmNode): Promise<void> {
  const r = await plugin.request('swarm.showRead', { nodeId: node.id })
  set(notice, r.ok ? null : r.message)
}

async function openCanvas(): Promise<void> {
  const r = await plugin.request('swarm.openCanvas', {})
  set(notice, r.ok ? null : r.message)
}

/** Open the canvas on the list of the bots' questions. */
async function showAsks(): Promise<void> {
  const r = await plugin.request('swarm.showView', { view: 'asks' })
  set(notice, r.ok ? null : r.message)
}

async function setDemo(on: boolean): Promise<void> {
  await plugin.request('swarm.demo', { on })
  await load(true)
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(plugin.on('swarm.changed', () => void load()))
  void load()
  // While the panel is visible, remind the worker every 30 s that someone is watching (it keeps polling often).
  const timer = setInterval(() => {
    visibleNow = read(ctx.visible)
    if (visibleNow) void load()
  }, 30_000)
  ctx.signal.addEventListener('abort', () => clearInterval(timer))
}

/** “12 min”, “2 h 5 min”. The panel redraws with every snapshot (every 20–30 s). */
export function ago(at: number | null, now = Date.now()): string {
  if (!at) return ''
  const m = Math.max(0, Math.floor((now - at) / 60_000))
  if (m < 1) return t('time.underMinute')
  if (m < 60) return t('time.min', { m })
  const h = Math.floor(m / 60)
  return m % 60 ? t('time.hMin', { h, m: m % 60 }) : t('time.h', { h })
}

function row(n: SwarmNode, tone: 'warning' | undefined, why: string) {
  return (
    <Box key={n.id} border={tone ?? true} radius="md" padding="sm">
      <Row justify="between" align="center" gap="sm">
        <Stack gap="none">
          <Text weight="semibold" truncate>
            {n.title}
          </Text>
          <Text size="sm" muted truncate>
            {why}
          </Text>
        </Stack>
        {n.host !== 'local' && n.session ? (
          <IconButton icon="file-text" label={t('panel.readNamed', { title: n.title })} tooltip={t('panel.readTip')} variant="ghost" onPress={() => readOnCanvas(n)} />
        ) : (
          <IconButton icon="open-external" label={t('panel.openNamed', { title: n.title })} tooltip={t('panel.openTip')} variant="ghost" onPress={() => open(n)} />
        )}
      </Row>
    </Box>
  )
}

export default function Panel() {
  const s = read(snap)
  const err = read(error)
  const note = read(notice)
  const openButton = (
    <Button variant="solid" tone="accent" icon="layers" tooltip={t('panel.openCanvasTip')} onPress={openCanvas}>
      {t('panel.openCanvas')}
    </Button>
  )
  if (!s) {
    return (
      <Stack gap="md">
        {openButton}
        {err ? <EmptyState title={t('panel.noData')} description={err} icon="warning" /> : <Skeleton lines={3} label={t('panel.reading')} />}
      </Stack>
    )
  }
  const demo = s.options?.demo === true
  // Filter «All · Waiting for you · Stuck» and the stuck reason in one line (src/addonb-panel.tsx).
  const filter = read(panelFilter)
  const { needs, stuck } = filterLists(s.nodes, filter)
  const needsAll = s.nodes.filter((n) => n.needsYou).length
  const stuckAll = s.nodes.filter((n) => n.stuck).length
  const lost = s.hosts.filter((h) => !h.ok)
  const open = (s.asks ?? []).filter((a) => !a.sent)
  const asks = open.length
  return (
    <Stack gap="md">
      <Row justify="between" align="center" gap="xs">
        {openButton}
        <IconButton icon="refresh" label={t('refresh')} tooltip={t('panel.refreshTip')} variant="ghost" onPress={() => load(true)} />
      </Row>
      {demo ? (
        <Box border="warning" radius="md" padding="sm">
          <Row justify="between" align="center" gap="sm">
            <Text size="sm">{t('demo.banner')}</Text>
            <Button variant="outline" size="sm" onPress={() => setDemo(false)}>
              {t('demo.hide')}
            </Button>
          </Row>
        </Box>
      ) : null}
      {asks > 0 ? (
        <Box border="warning" radius="md" padding="sm">
          <Row justify="between" align="center" gap="sm">
            <Stack gap="none">
              <Text weight="semibold" tone="warning">
                {t('ask.panel')} · {asks}
              </Text>
              <Text size="sm" muted truncate>
                {open[0].bot} · {open[0].question}
              </Text>
            </Stack>
            <Button variant="outline" size="sm" tooltip={t('ask.panelTip')} onPress={showAsks}>
              {t('ask.panelOpen')}
            </Button>
          </Row>
        </Box>
      ) : null}
      {note ? (
        <Text tone="danger" size="sm">
          {note}
        </Text>
      ) : null}
      {stuckAll > 0 ? <FilterBar needs={needsAll} stuck={stuckAll} /> : null}
      {needs.length > 0 ? (
        <Stack gap="sm">
          <Text weight="semibold" tone="warning">
            {t('panel.needsYou')}
          </Text>
          {needs.map((n) => row(n, 'warning', whyLine(n, [n.needsReason ?? t('panel.waitsAnswer'), ago(n.stateSince)].filter(Boolean).join(' · '))))}
        </Stack>
      ) : null}
      {stuck.length > 0 ? (
        <Stack gap="sm">
          <Text weight="semibold">{t('panel.stuck')}</Text>
          {stuck.map((n) => row(n, undefined, whyLine(n, t('panel.noMovement', { ago: ago(n.updatedAt) }))))}
        </Stack>
      ) : null}
      {s.nodes.length === 0 && !demo ? (
        <Stack gap="sm">
          <EmptyState title={t('empty.title')} description={t('empty.text')} icon="layers" />
          <Button variant="outline" onPress={() => setDemo(true)}>
            {t('demo.show')}
          </Button>
        </Stack>
      ) : needs.length === 0 && stuck.length === 0 ? (
        filter === 'all' ? (
          <EmptyState title={t('panel.allGood')} description={t('panel.allGoodText')} icon="check" />
        ) : (
          <EmptyState title={filter === 'stuck' ? t('ab.noneStuck') : t('ab.noneNeeds')} icon="check" />
        )
      ) : null}
      {lost.length > 0 ? <Text size="sm" muted>{t('panel.offline', { hosts: lost.map((h) => h.label).join(', ') })}</Text> : null}
    </Stack>
  )
}
