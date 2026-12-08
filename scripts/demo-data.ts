// Prints the demo snapshot, demo cards and demo images as JSON (for scripts/shots.py). Run with bun:
//   bun scripts/demo-data.ts en
import { join } from 'node:path'
import { demoCards, demoSnapshot } from '../src/demo'
import { setLang } from '../src/i18n'

const lang = process.argv[2] === 'ru' ? 'ru' : 'en'
setLang(lang)
const root = join(import.meta.dir, '..')
const snap = { ...demoSnapshot(Date.now()), options: { lang, accountSync: false, demo: false, summaryOn: true } }
const cards = demoCards(root)
const images: Record<string, string> = {}
for (const c of cards.cards) {
  for (const p of c.compare?.pairs ?? []) for (const i of [p.before, p.after]) images[i.hash] = cards.image(i.hash)?.toString('base64') ?? ''
  for (const w of c.run?.worseItems ?? []) for (const i of [w.before, w.after]) if (i) images[i.hash] = cards.image(i.hash)?.toString('base64') ?? ''
}
const view = { cards: cards.cards, passports: {}, store: '', inbox: '', demo: 'Demo', notes: [], at: Date.now() }
process.stdout.write(JSON.stringify({ snap, cards: view, images }))
