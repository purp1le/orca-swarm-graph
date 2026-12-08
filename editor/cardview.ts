// A show card: one markup for the feed, the decision desk and the pipeline passport. Pure functions.
// The agent gives only data; look, order and style are decided here. Everything from the agent goes through esc().
import type { Card, ImgRef } from '../src/protocol'
import { esc, fmtClock } from './format'
import { locale, t, type StringKey } from '../src/i18n'
import { shellIcon } from './icons'
import { digestHtml } from './digest'

/** Card type name in the interface language. */
export function typeLabel(type: Card['type']): string {
  return t(`ctype.${type}` as StringKey)
}

const SHELL_NAME: Record<string, string> = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity', gemini: 'Gemini', opencode: 'OpenCode' }

export function fmtWhen(at: number, now = Date.now()): string {
  const d = new Date(at)
  if (new Date(now).toDateString() === d.toDateString()) return fmtClock(at)
  return `${d.toLocaleDateString(locale(), { day: '2-digit', month: '2-digit' })} ${fmtClock(at)}`
}

export function imgHtml(i: ImgRef, cap: string): string {
  const kb = i.bytes >= 1024 * 1024 ? t('cv.mb', { n: (i.bytes / 1024 / 1024).toLocaleString(locale(), { maximumFractionDigits: 1 }) }) : t('cv.kb', { n: Math.max(1, Math.round(i.bytes / 1024)) })
  return `<figure class="c-img"><button class="c-ph" data-img="${esc(i.hash)}" data-host="${esc(i.host)}" title="${esc(t('cv.imgTip', { cap, size: kb }))}"><span class="c-ph-t">${esc(i.host === 'local' ? t('cv.loading') : t('cv.imgOn', { host: i.host }))}</span></button><figcaption>${esc(cap)}</figcaption></figure>`
}

export type CardOpts = {
  /** Крупно, на весь экран (стол решений). */
  big?: boolean
  /** Выбранный вариант (стол решений). */
  pick?: number
  /** Шаг пайплайна: подпись ссылки на решение и есть ли она. */
  stepDecision?: { ok: boolean; label: string }
  /** Выбран в паспорте. */
  selected?: boolean
  /** Сколько карточек у шага (паспорт). */
  stepCount?: number
  /** A step taken from the passport file: no sender and time (the pipeline header names the file once). */
  bare?: boolean
  /** Все карточки ленты: сводке — для живого состояния (дополнение В). */
  all?: Card[]
}

function fromHtml(c: Card): string {
  const shell = c.from.shell ? `<span class="c-shell" title="${esc(SHELL_NAME[c.from.shell] ?? c.from.shell)}">${shellIcon(c.from.shell, SHELL_NAME[c.from.shell] ?? c.from.shell, esc)}</span>` : ''
  const where = [c.from.workspace, c.from.hostLabel].filter(Boolean).join(' · ')
  return `<span class="c-from" title="${esc(where)}">${shell}<span class="c-name">${esc(c.from.name)}</span><span class="c-host">${esc(c.from.hostLabel)}</span></span>`
}

function linksHtml(c: Card): string {
  if (!c.links.length) return ''
  return c.links
    .map((l) => {
      if (l.url.startsWith('card:')) return `<button class="link" data-goto-card="${esc(l.url.slice(5))}">${esc(l.label)}</button>`
      if (l.url.startsWith('orca_session_id:')) return `<button class="link" data-goto-session="${esc(l.url.slice(16))}">${esc(l.label)}</button>`
      return `<button class="link" data-href="${esc(l.url)}" title="${esc(l.url)}">${esc(l.label)}</button>`
    })
    .join('')
}

function answerHtml(c: Card): string {
  const a = c.answer
  if (!a) return ''
  const sent = a.delivered === true ? esc(t('cv.sent')) : a.delivered === false ? `<span class="c-bad" title="${esc(a.deliveryNote ?? '')}">${esc(t('cv.notSent'))}</span>` : esc(c.reply ? t('cv.sending') : t('cv.recordedOnly'))
  const what = a.choice ? `<b>${esc(a.choice)}</b>` : ''
  const words = a.text ? `<q>${esc(a.text)}</q>` : ''
  return `<div class="c-ans"><span class="c-k">${esc(t('cv.answer', { when: fmtWhen(a.at) }))}</span>${what}${words}<span class="c-meta">${sent}</span></div>`
}

function bodyHtml(c: Card, o: CardOpts): string {
  if (c.type === 'decision' && c.decision) {
    const d = c.decision
    const opts = d.options
      .map((x, i) => {
        const rec = x === d.recommended
        const chosen = c.answer?.choice === x
        const cls = `c-opt${rec ? ' rec' : ''}${o.pick === i ? ' pick' : ''}${chosen ? ' chosen' : ''}`
        return `<button class="${cls}" data-opt="${i}" ${o.big && !c.answer ? '' : 'tabindex="-1"'}><span class="c-opt-t">${esc(x)}</span>${rec ? `<span class="c-rec">${esc(t('cv.recommends'))}</span>` : ''}${chosen ? `<span class="c-rec">${esc(t('cv.chosen'))}</span>` : ''}</button>`
      })
      .join('')
    return `<p class="c-q">${esc(d.question)}</p><div class="c-opts">${opts}</div><p class="c-lose"><span class="c-k">${esc(t('cv.loses'))}</span>${esc(d.loses)}</p>`
  }
  if (c.type === 'compare' && c.compare) {
    const x = c.compare
    const pairs = x.pairs
      .map((p) => `<div class="c-pair">${p.label ? `<div class="c-pair-l">${esc(p.label)}</div>` : ''}<div class="c-imgs">${imgHtml(p.before, t('cv.before'))}${imgHtml(p.after, t('cv.after'))}</div></div>`)
      .join('')
    return `${pairs}<p class="c-note">${esc(x.note)}</p><dl class="c-facts"><div><dt>${esc(t('cv.madeWith'))}</dt><dd class="c-eng">${esc(x.engine)}</dd></div>${x.checkedBy ? `<div><dt>${esc(t('cv.checkedBy'))}</dt><dd>${esc(x.checkedBy)}</dd></div>` : ''}</dl>`
  }
  if (c.type === 'run' && c.run) {
    const r = c.run
    const worse = r.worseItems.length
      ? `<ul class="c-worse">${r.worseItems
          .map((w) => {
            const go = w.card ? `<button class="link" data-goto-card="${esc(w.card)}">${esc(t('cv.pair'))}</button>` : ''
            const imgs = w.before && w.after ? `<div class="c-imgs sm">${imgHtml(w.before, t('cv.before'))}${imgHtml(w.after, t('cv.after'))}</div>` : ''
            return `<li><span>${esc(w.name)}</span>${go}${imgs}</li>`
          })
          .join('')}</ul>`
      : ''
    return `<p class="c-sub">${esc(r.suite)} · <span class="c-eng">${esc(r.variant)}</span></p>
      <div class="c-score"><div><b>${r.better}</b><span>${esc(t('cv.better'))}</span></div><div><b>${r.same}</b><span>${esc(t('cv.same'))}</span></div><div class="${r.worse ? 'bad' : ''}"><b>${r.worse}</b><span>${esc(t('cv.worse'))}</span></div></div>${worse}`
  }
  if (c.type === 'step' && c.stepInfo) {
    const s = c.stepInfo
    const dec = o.stepDecision ?? { ok: Boolean(s.decision), label: s.decision ?? t('step.noDecision') }
    const full = (x: string | null | undefined) => (x ? ` title="${esc(x.replace(/`/g, ''))}"` : '')
    return `<dl class="c-facts col"><div><dt>${esc(t('cv.engine'))}</dt><dd class="c-eng"${full(s.full?.engine)}>${esc(s.engine)}</dd></div>
      <div><dt>${esc(t('cv.ownerDecision'))}</dt><dd class="${dec.ok ? '' : 'c-attn'}"${full(s.full?.decision)}>${esc(dec.label)}</dd></div>
      <div><dt>${esc(t('cv.lastRun'))}</dt><dd>${esc(s.lastRun ?? t('cv.never'))}</dd></div></dl>`
  }
  if (c.type === 'deferred' && c.deferred) {
    const d = c.deferred
    const since = /^\d{4}-\d{2}-\d{2}$/.test(d.since) ? new Date(`${d.since}T12:00:00`).toLocaleDateString(locale(), { day: '2-digit', month: '2-digit', year: 'numeric' }) : d.since
    return `<p class="c-note">${esc(d.why)}</p><dl class="c-facts"><div><dt>${esc(t('cv.deferredBy'))}</dt><dd>${esc(d.by)}</dd></div><div><dt>${esc(t('cv.since'))}</dt><dd>${esc(since)}</dd></div></dl>`
  }
  return ''
}

export function cardHtml(c: Card, o: CardOpts = {}): string {
  if (c.type === 'digest') return digestHtml(c, o.all)
  const cls = `card t-${c.type}${c.waiting ? ' needs' : ''}${o.big ? ' big' : ''}${o.selected ? ' sel' : ''}${c.answer ? ' answered' : ''}`
  const kind = c.type === 'step' && c.stepInfo ? t('cv.stepN', { n: c.stepInfo.order }) : typeLabel(c.type)
  const tag = c.waiting ? `<span class="c-type attn">${esc(c.type === 'decision' ? t('panel.waitsAnswer') : t('cv.needsEyes'))} · ${esc(kind)}</span>` : `<span class="c-type">${esc(kind)}</span>`
  const ver = c.versions > 1 ? `<span class="c-meta" title="${esc(t('cv.versionsTip', { n: c.versions }))}">${esc(t('cv.version', { n: c.ver }))}</span>` : ''
  const count = o.stepCount ? `<span class="c-meta">${esc(t('cv.cardsN', { n: o.stepCount }))}</span>` : ''
  const links = linksHtml(c)
  return `<article class="${cls}" data-card="${esc(c.id)}">
    <header class="c-top">${tag}<span class="c-proj">${esc(c.project)}</span>${o.bare ? '' : `${fromHtml(c)}<time class="c-at" title="${esc(new Date(c.at).toLocaleString(locale()))}">${fmtWhen(c.at)}</time>`}</header>
    <h3 class="c-title">${esc(c.title)}</h3>
    ${bodyHtml(c, o)}
    ${answerHtml(c)}
    ${links || ver || count ? `<footer class="c-foot">${links}${ver}${count}</footer>` : ''}
  </article>`
}
