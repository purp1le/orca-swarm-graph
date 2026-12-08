// Дополнение Б: демо-снимок и ответы «Задание»/«Отчёт» в JSON для снимков (scripts/shot-addonb.py).
import { DEMO_T, demoSnapshot, demoTaskViews } from '../src/addonb-demo'

const snap = demoSnapshot()
console.log(JSON.stringify({ now: DEMO_T, snap, tasks: demoTaskViews(snap) }))
