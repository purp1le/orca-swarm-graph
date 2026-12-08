// Дополнение Б в панели «Кто над чем»: фильтр «Все · Ждут тебя · Застряли» и причина «застрял» одной строкой.
import { atom, Button, read, Row, set } from 'orca'
import type { SwarmNode } from './protocol'
import { stuckText, tb } from './addonb-strings'

export type PanelFilter = 'all' | 'needs' | 'stuck'
export const panelFilter = atom<PanelFilter>('all')

/** Кого показать в разделах «Ждут тебя» и «Застряли» при выбранном фильтре (без повторов в «Все»). */
export function filterLists(nodes: SwarmNode[], f: PanelFilter): { needs: SwarmNode[]; stuck: SwarmNode[] } {
  const needs = nodes.filter((n) => n.needsYou)
  const stuckAll = nodes.filter((n) => n.stuck)
  if (f === 'needs') return { needs, stuck: [] }
  if (f === 'stuck') return { needs: [], stuck: stuckAll }
  // «Все»: ждущий тебя застрявший уже стоит в «Ждут тебя» со своей причиной.
  return { needs, stuck: stuckAll.filter((n) => !n.needsYou) }
}

/** Причина одной строкой: «застрял» — из детектора, иначе прежний текст. */
export function whyLine(n: SwarmNode, fallback: string): string {
  return n.stuckWhy ? stuckText(n.stuckWhy) : fallback
}

export function FilterBar(props: { needs: number; stuck: number }) {
  const f = read(panelFilter)
  const t = tb()
  const item = (id: PanelFilter, label: string, count: number | null) => (
    <Button key={id} size="xs" variant={f === id ? 'solid' : 'ghost'} onPress={() => set(panelFilter, id)}>
      {count ? `${label} ${count}` : label}
    </Button>
  )
  return (
    <Row gap="xs" align="center">
      {item('all', t.filterAll, null)}
      {props.needs > 0 ? item('needs', t.filterNeeds, props.needs) : null}
      {props.stuck > 0 ? item('stuck', t.filterStuck, props.stuck) : null}
    </Row>
  )
}
