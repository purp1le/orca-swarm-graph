// Оформление дополнения «Пометки на картинке». Цвета — из переменных темы (styles.ts), светлая и тёмная.
// Пометки рисуются одним цветом с тёмной обводкой, чтобы читаться на любой картинке; оранжевый —
// только у числа пометок в ленте, когда они ждут отправки владельцем.
export const MARKS_CSS = String.raw`
.mk-count { display: inline-flex; align-items: center; gap: 4px; flex: none; border: 0; background: transparent; padding: 0 2px; font: inherit; font-size: 12px; color: var(--sg-muted-fg); cursor: pointer; font-variant-numeric: tabular-nums; }
.mk-count svg { width: 13px; height: 13px; }
.mk-count:hover { color: var(--sg-fg); }
.mk-count.attn { color: var(--sg-attn); }

.mk { --mk-ink: #3cc8ff; position: fixed; inset: 0; z-index: 70; display: flex; background: var(--sg-bg); color: var(--sg-fg); }
.mk-main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.mk-bar { display: flex; align-items: center; gap: 12px; padding: 8px 12px; border-bottom: 1px solid var(--sg-border); min-height: 49px; }
.mk-h { display: flex; align-items: baseline; gap: 8px; min-width: 0; flex: 0 1 auto; }
.mk-h b { font-size: 15px; font-weight: 650; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mk-h span { font-size: 13px; color: var(--sg-muted-fg); white-space: nowrap; }
.mk-pairs { display: flex; gap: 6px; flex-wrap: wrap; min-width: 0; }
.mk-plabel { font-size: 13px; color: var(--sg-muted-fg); }
.mk-tools { display: flex; align-items: center; gap: 2px; margin-left: auto; }
.mk-tools .ibtn.on { background: var(--sg-accent); color: var(--sg-fg); box-shadow: inset 0 0 0 1px var(--sg-muted-fg); }
.mk-sep { width: 1px; height: 18px; background: var(--sg-border); margin: 0 6px; }
.mk-pct { font-size: 12px; color: var(--sg-muted-fg); min-width: 44px; text-align: center; font-variant-numeric: tabular-nums; }
.mk-x { margin-left: 4px; }

.mk-stage { position: relative; flex: 1; overflow: hidden; background: var(--sg-region); touch-action: none; user-select: none; cursor: crosshair; }
.mk-stage[data-tool="hand"] { cursor: grab; }
.mk-world { position: absolute; left: 0; top: 0; transform-origin: 0 0;
  background: repeating-conic-gradient(color-mix(in oklab, var(--sg-fg) 7%, var(--sg-bg)) 0 25%, color-mix(in oklab, var(--sg-fg) 12%, var(--sg-bg)) 0 50%) 0 0 / 16px 16px; }
.mk-world img { position: absolute; display: block; image-rendering: auto; pointer-events: none; }
.mk-world img:not([src]) { display: none; }
.mk-svg { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; overflow: visible; }
.mk-m .halo { fill: none; stroke: rgba(0, 0, 0, .55); stroke-width: 4.5; stroke-linejoin: round; stroke-linecap: round; }
.mk-m .ink { fill: color-mix(in oklab, var(--mk-ink) 10%, transparent); stroke: var(--mk-ink); stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; }
.mk-m polyline.ink { fill: none; }
.mk-m.sel .ink { stroke-width: 3; }
.mk-m.sent .ink { stroke-dasharray: none; opacity: .8; }
.mk-m.draft .ink { stroke-dasharray: 6 4; }
.mk-m.dim, .mk-num.dim { opacity: .35; }
.mk-num circle { fill: var(--mk-ink); stroke: rgba(0, 0, 0, .55); stroke-width: 1.5; }
.mk-num text { fill: #06202c; font-size: 12px; font-weight: 700; text-anchor: middle; font-family: var(--sg-font); }

.mk-cur { position: absolute; top: 0; bottom: 0; width: 0; pointer-events: none; }
.mk-cur i { position: absolute; top: 0; bottom: 0; left: -1px; width: 2px; background: #fff; box-shadow: 0 0 0 1px rgba(0, 0, 0, .45); }
.mk-cur b { position: absolute; top: 50%; left: -14px; width: 28px; height: 28px; margin-top: -14px; border-radius: 50%; background: #fff; box-shadow: 0 1px 4px rgba(0, 0, 0, .5); pointer-events: auto; cursor: ew-resize; }
.mk-cur b::before, .mk-cur b::after { content: ''; position: absolute; top: 9px; border: 5px solid transparent; }
.mk-cur b::before { left: 3px; border-right: 6px solid #333; border-left: 0; }
.mk-cur b::after { right: 3px; border-left: 6px solid #333; border-right: 0; }
.mk-cur span { position: absolute; top: 10px; font-size: 12px; font-weight: 600; color: #fff; background: rgba(0, 0, 0, .6); padding: 2px 8px; border-radius: 999px; white-space: nowrap; }
.mk-lb { right: 10px; }
.mk-la { left: 10px; }
.mk-cur.edge-l .mk-lb, .mk-cur.edge-r .mk-la { display: none; }

.mk-input { position: absolute; display: flex; gap: 6px; padding: 6px; border-radius: 10px; background: var(--sg-card); border: 1px solid var(--sg-border); box-shadow: 0 6px 24px rgba(0, 0, 0, .35); z-index: 2; }
.mk-input[hidden] { display: none; }
.mk-input input { width: min(360px, 50vw); font: inherit; font-size: 14px; color: var(--sg-fg); background: var(--sg-bg); border: 1px solid var(--orca-input, var(--sg-border)); border-radius: 7px; padding: 5px 9px; }
.mk-msg { position: absolute; left: 50%; bottom: 12px; transform: translateX(-50%); margin: 0; font-size: 13px; color: var(--sg-muted-fg); background: var(--sg-card); border: 1px solid var(--sg-border); border-radius: 999px; padding: 4px 12px; white-space: nowrap; }
.mk-msg[hidden] { display: none; }
.mk-toast { position: absolute; left: 50%; top: 12px; transform: translateX(-50%); margin: 0; max-width: calc(100% - 24px); z-index: 3; padding: 7px 14px; border-radius: 9px; background: var(--sg-card); border: 1px solid var(--sg-border); font-size: 14px; box-shadow: 0 6px 24px rgba(0, 0, 0, .3); }
.mk-toast.bad { border-color: var(--sg-bad); }
.mk-toast[hidden] { display: none; }
.mk-keys { margin: 0; padding: 6px 12px; font-size: 12px; color: var(--sg-muted-fg); border-top: 1px solid var(--sg-border); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

.mk-side { width: 320px; flex: none; border-left: 1px solid var(--sg-border); display: flex; flex-direction: column; gap: 12px; padding: 14px 16px; overflow-y: auto; background: var(--sg-side); }
.mk-side h3 { margin: 0; font-size: 15px; font-weight: 650; display: flex; align-items: baseline; gap: 8px; }
.mk-side h3 i { font-style: normal; font-size: 13px; font-weight: 400; color: var(--sg-muted-fg); }
.mk-empty { margin: 0; font-size: 13px; color: var(--sg-muted-fg); line-height: 1.5; }
.mk-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
.mk-item { display: flex; align-items: flex-start; gap: 10px; padding: 8px; border-radius: 8px; cursor: pointer; }
.mk-item:hover { background: var(--sg-accent); }
.mk-item.sel { background: var(--sg-accent); box-shadow: inset 0 0 0 1px var(--sg-muted-fg); }
.mk-n { flex: none; width: 20px; height: 20px; border-radius: 50%; display: grid; place-items: center; font-size: 12px; background: var(--mk-ink); color: #06202c; }
.mk-item.sent .mk-n { opacity: .7; }
.mk-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.mk-where { font-size: 12px; color: var(--sg-muted-fg); }
.mk-text { font-size: 14px; line-height: 1.4; overflow-wrap: anywhere; }
.mk-text.none { color: var(--sg-muted-fg); font-style: italic; }
.mk-sent { flex: none; font-size: 12px; color: var(--sg-muted-fg); padding-top: 2px; }
.mk-del { width: 24px; height: 24px; flex: none; }
.mk-del svg { width: 12px; height: 12px; }
.mk-send { margin-top: auto; display: flex; flex-direction: column; align-items: stretch; gap: 8px; padding-top: 12px; border-top: 1px solid var(--sg-border); }
.mk-send > .btn { justify-content: center; font-size: 14px; padding: 8px 12px; }
.mk-why { margin: 0; font-size: 12px; line-height: 1.45; color: var(--sg-muted-fg); overflow-wrap: anywhere; }
.mk-confirm { display: flex; flex-direction: column; gap: 8px; }
.mk-confirm > p:first-child { margin: 0; font-size: 13px; font-weight: 600; }
.mk-confirm pre { margin: 0; max-height: 40vh; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; font-family: var(--sg-mono); font-size: 11.5px; line-height: 1.45; background: var(--sg-bg); border: 1px solid var(--sg-border); border-radius: 8px; padding: 8px 10px; }
.mk-row { display: flex; gap: 8px; }
@media (max-width: 900px) { .mk { flex-direction: column; } .mk-side { width: auto; max-height: 40vh; border-left: 0; border-top: 1px solid var(--sg-border); } .mk-keys { display: none; } }
`
