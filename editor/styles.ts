// Оформление холста: спокойный плотный рабочий инструмент.
// Все цвета — из переменных темы Orca (--orca-*), светлая и тёмная темы.
// Единственный акцент — оранжевый «нужен ты»: в теме Orca нет переменной для него,
// поэтому он смешивается с цветом текста темы, чтобы читаться на любом фоне.
// Остальные состояния различаются яркостью и формой точки, а не цветом.
export const CSS = String.raw`
:root {
  --sg-bg: var(--orca-background, #0b0b0c);
  --sg-fg: var(--orca-foreground, #ededed);
  --sg-card: var(--orca-card, #141416);
  --sg-card-fg: var(--orca-card-foreground, var(--sg-fg));
  --sg-muted: var(--orca-muted, #1d1d20);
  --sg-muted-fg: var(--orca-muted-foreground, #9b9ba1);
  --sg-border: var(--orca-border, #2a2a2e);
  --sg-accent: var(--orca-accent, #232327);
  --sg-ring: var(--orca-ring, #6b8afd);
  --sg-radius: var(--orca-radius, 10px);
  --sg-font: var(--orca-font-sans, system-ui, sans-serif);
  --sg-mono: var(--orca-font-mono, ui-monospace, monospace);
  /* Подложки — от цвета текста, а не карточки: в светлой теме Orca карточка и фон одинаково белые. */
  --sg-side: color-mix(in oklab, var(--sg-fg) 3%, var(--sg-bg));
  --sg-region: color-mix(in oklab, var(--sg-fg) 4.5%, var(--sg-bg));
  --sg-attn: color-mix(in oklab, #f08a24 86%, var(--sg-fg));
  --sg-bad: color-mix(in oklab, var(--orca-destructive, #e5484d) 86%, var(--sg-fg));
  --sg-attn-tint: color-mix(in oklab, var(--sg-attn) 12%, transparent);
  --sg-line: color-mix(in oklab, var(--sg-muted-fg) 45%, transparent);
}
* { box-sizing: border-box; }
html { color-scheme: dark; scrollbar-color: var(--sg-border) transparent; }
html.light { color-scheme: light; }
::selection { background: color-mix(in oklab, var(--sg-ring) 35%, transparent); }
*::-webkit-scrollbar { width: 10px; height: 10px; }
*::-webkit-scrollbar-thumb { background: var(--sg-border); border-radius: 10px; border: 2px solid transparent; background-clip: padding-box; }
*::-webkit-scrollbar-track { background: transparent; }
html, body { margin: 0; height: 100%; overflow: hidden; background: var(--sg-bg); color: var(--sg-fg); font-family: var(--sg-font); font-size: 14px; line-height: 1.4; -webkit-font-smoothing: antialiased; }
/* Panels over the canvas keep the wheel at their end; the canvas also ignores wheels over them (editor/wheel.ts). */
.pop, .rd-b, .pop .tb-body, .reader .tb-rbody { overscroll-behavior: contain; }
button { font: inherit; color: inherit; }
:focus-visible { outline: 2px solid var(--sg-ring); outline-offset: 2px; }
/* ---------- Обрамление ----------
   Три размера текста: 13 (подписи), 15 (текст и заголовки), 24 (крупные числа). Отступы кратны 4.
   Оранжевый — только «ждут тебя»; красный — исчерпанный лимит. */
.app { position: relative; display: grid; height: 100vh; overflow: hidden; grid-template-columns: 1fr; grid-template-rows: auto 1fr; }
.dock { display: none; }
.panes { display: none; }

.ibtn { width: 32px; height: 32px; display: grid; place-items: center; border: 0; background: transparent; border-radius: 8px; cursor: pointer; color: var(--sg-muted-fg); }
.ibtn:hover { background: var(--sg-accent); color: var(--sg-fg); }
.ibtn svg { width: 16px; height: 16px; }
.ibtn[hidden] { display: none; }
.btn { display: inline-flex; align-items: center; gap: 6px; border: 1px solid var(--sg-border); background: var(--sg-card); padding: 6px 12px; border-radius: 8px; cursor: pointer; font-size: 13px; white-space: nowrap; }
.btn:hover { background: var(--sg-accent); }
.btn:disabled { opacity: .5; cursor: default; }
.btn.quiet { border-color: transparent; background: transparent; color: var(--sg-muted-fg); }
.btn.quiet:hover { color: var(--sg-fg); background: var(--sg-accent); }

/* Крупные числа. */
.kpi { display: flex; flex-direction: column; align-items: flex-start; gap: 0; border: 0; background: transparent; padding: 0; color: var(--sg-fg); font: inherit; text-align: left; min-width: 0; }
button.kpi { cursor: pointer; border-radius: 8px; }
button.kpi:hover span { color: var(--sg-fg); }
.kpi b { font-size: 24px; line-height: 1.1; font-weight: 650; letter-spacing: -.02em; font-variant-numeric: tabular-nums; white-space: nowrap; }
.kpi span { font-size: 13px; color: var(--sg-muted-fg); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
.kpi.attn b, .kpi.attn span { color: var(--sg-attn); }
.kpi.bad b { color: var(--sg-bad); }
.lost { font-size: 13px; color: var(--sg-muted-fg); white-space: nowrap; }
.lost::before { content: ''; display: inline-block; width: 8px; height: 8px; border-radius: 50%; box-shadow: inset 0 0 0 1.5px var(--sg-muted-fg); margin-right: 6px; vertical-align: 0; }

/* Кнопки разделов. */
.navb { position: relative; display: inline-flex; align-items: center; gap: 8px; border: 0; background: transparent; color: var(--sg-muted-fg); font: inherit; font-size: 13px; padding: 6px 10px; border-radius: 8px; cursor: pointer; white-space: nowrap; }
.navb svg { width: 16px; height: 16px; flex: none; }
.navb:hover { color: var(--sg-fg); background: var(--sg-accent); }
.navb.on { color: var(--sg-fg); background: var(--sg-accent); }
.nb { font-style: normal; font-size: 13px; font-variant-numeric: tabular-nums; color: var(--sg-fg); }

/* Панель раздела. */
.dock-h { display: flex; align-items: center; gap: 8px; padding: 16px 12px 8px 24px; }
.dock-h h2 { margin: 0; font-size: 15px; font-weight: 650; flex: 1; min-width: 0; }
.dock-b { overflow-y: auto; padding: 4px 24px 32px; min-height: 0; flex: 1; }
.pane-tools:empty { display: none; }

/* Полоса сверху и выдвижная панель поверх холста. */
.bar { display: flex; align-items: center; gap: 32px; padding: 12px 16px 12px 24px; border-bottom: 1px solid var(--sg-border); min-width: 0; }
.brand { font-size: 13px; font-weight: 650; letter-spacing: .08em; color: var(--sg-muted-fg); white-space: nowrap; }
.kpis { display: flex; align-items: center; gap: 32px; min-width: 0; }
.bar .kpi { flex-direction: row; align-items: baseline; gap: 8px; }
.kpis { flex: none; }
.bar .kpi span { overflow: visible; max-width: none; }
.hostline { min-width: 0; overflow: hidden; }
.hostline .lost { display: block; overflow: hidden; text-overflow: ellipsis; }
.navs { display: flex; gap: 4px; margin-left: auto; }
.acts { display: flex; gap: 2px; }
.stage, .dock { grid-column: 1 / -1; grid-row: 2; }
.dock-open .dock { display: flex; flex-direction: column; position: relative; z-index: 25; justify-self: start; width: 380px; min-height: 0; background: var(--orca-popover, var(--sg-card)); border-right: 1px solid var(--sg-border); box-shadow: 12px 0 32px -20px color-mix(in oklab, #000 50%, transparent); }

/* Лимиты подписок. */
.lim { margin: 4px 0 16px; }
.lim-h { display: flex; flex-wrap: wrap; gap: 0 8px; align-items: baseline; font-size: 13px; color: var(--sg-muted-fg); }
.lim-h b { color: var(--sg-fg); font-size: 15px; font-weight: 650; }
.lim-h .bad { color: var(--sg-bad); }
.acc-wrap { margin: 2px 0 8px; }
.acc { width: 100%; border-collapse: collapse; font-size: 12px; table-layout: auto; }
.acc th { text-align: left; font-weight: 600; color: var(--sg-muted-fg); padding: 4px 6px; border-bottom: 1px solid var(--sg-line); white-space: nowrap; }
.acc td { padding: 7px 6px; vertical-align: top; border-bottom: 1px solid color-mix(in oklab, var(--sg-line) 50%, transparent); }
.acc tr.acc-first td { border-top: 1px solid var(--sg-line); }
.acc-l { color: var(--sg-fg); }
.acc-l .shellic { display: inline-flex; vertical-align: -3px; margin-right: 6px; }
.acc-c { white-space: nowrap; }
.acc-c > span:first-child { display: block; font-size: 11px; color: var(--sg-muted-fg); }
.acc-c.on > span:first-child { color: var(--sg-fg); font-weight: 600; }
.acc-left { font-size: 14px; font-weight: 650; margin-right: 4px; }
.acc-left.bad { color: var(--sg-bad); }
.acc-w { font-size: 11px; color: var(--sg-muted-fg); }
.acc-no { color: var(--sg-muted-fg); }
.acc td.acc-nd { color: var(--sg-muted-fg); font-style: italic; vertical-align: middle; text-align: center; border-left: 1px dashed var(--sg-line); width: 44px; line-height: 1.3; }
.acc-notes { margin: 6px 0; padding-left: 16px; font-size: 12px; color: var(--sg-muted-fg); }
.acc-foot { font-size: 11px; }
.acc-acts { margin: 10px 0 6px; }
.sy-item label { display: flex; align-items: center; gap: 8px; cursor: pointer; }
.sy-item.off label { cursor: default; opacity: .7; }
.sy-item .shellic { display: inline-flex; }
.sy-off summary { cursor: pointer; color: var(--sg-muted-fg); font-size: 12px; margin: 8px 0; }
.meter { height: 4px; border-radius: 4px; background: color-mix(in oklab, var(--sg-fg) 12%, var(--sg-bg)); margin-top: 8px; overflow: hidden; }
.meter i { display: block; height: 100%; border-radius: 4px; background: var(--sg-fg); opacity: .6; }
.meter.bad i { background: var(--sg-bad); opacity: 1; }

/* Направление. */
.plan + .plan { margin-top: 16px; padding-top: 16px; border-top: 1px solid var(--sg-border); }
.plan h3 { margin: 0 0 4px; font-size: 15px; font-weight: 650; line-height: 1.35; }
.plan .goal { margin: 0 0 8px; font-size: 15px; line-height: 1.45; }
.plan ul { margin: 0; padding-left: 16px; font-size: 13px; line-height: 1.5; color: var(--sg-muted-fg); }
.plan li { margin: 2px 0; }
.plan .more { font-size: 13px; color: var(--sg-muted-fg); margin-top: 4px; }
.source { font-size: 13px; color: var(--sg-muted-fg); margin-top: 16px; overflow-wrap: anywhere; }
.none { font-size: 13px; color: var(--sg-muted-fg); margin: 4px 0; }

/* Настройка групп. */
.gedit label { display: block; font-size: 13px; color: var(--sg-muted-fg); margin: 12px 0 4px; }
.gedit label:first-child { margin-top: 0; }
.gedit input, .gedit select { font: inherit; font-size: 13px; color: var(--sg-fg); background: var(--sg-bg); border: 1px solid var(--orca-input, var(--sg-border)); border-radius: 8px; padding: 6px 8px; min-width: 0; }
.gedit .pair { display: flex; gap: 4px; margin-bottom: 4px; }
.gedit .pair input { flex: 1; }
.gedit .proj { display: grid; grid-template-columns: 1fr 120px; gap: 8px; align-items: center; padding: 4px 0; font-size: 13px; }
.gedit .proj span { overflow-wrap: anywhere; }
.gedit .actions { display: flex; gap: 8px; margin-top: 16px; }

/* Холст */
.stage { position: relative; overflow: hidden; cursor: grab; background: var(--sg-bg); touch-action: none; }
.stage.drag { cursor: grabbing; }
.world { position: absolute; left: 0; top: 0; transform-origin: 0 0; will-change: transform; }
.edges { position: absolute; left: 0; top: 0; overflow: visible; pointer-events: none; }
.edges path { fill: none; stroke: var(--sg-line); stroke-width: 1.5; vector-effect: non-scaling-stroke; }
.edges path.via-dispatch { stroke-dasharray: 6 5; }
.edges path.live { stroke: color-mix(in oklab, var(--sg-fg) 60%, transparent); }
.edges path.via-mail { stroke-dasharray: 0.1 6; stroke-linecap: round; stroke-width: 3; stroke: color-mix(in oklab, var(--sg-fg) 55%, transparent); }
.edges path.via-manual { stroke-dasharray: 9 3 2 3; stroke-width: 1.8; stroke: color-mix(in oklab, var(--sg-fg) 70%, transparent); }

.region { position: absolute; border-radius: 16px; background: var(--sg-region); }
.region .rhead { position: absolute; left: 24px; top: 16px; right: 24px; display: flex; align-items: baseline; gap: 12px; white-space: nowrap; }
.region .rname { font-size: min(calc(24px * var(--tz, 1)), 34px); font-weight: 700; letter-spacing: -.01em; }
.region .rmeta { font-size: min(calc(15px * var(--tz, 1)), 21px); color: var(--sg-muted-fg); }
.region .rmeta .attn { color: var(--sg-attn); font-weight: 600; }
.loose { position: absolute; font-size: min(calc(14px * var(--tz, 1)), 20px); color: var(--sg-muted-fg); white-space: nowrap; }
.more-btn { position: absolute; border: 0; background: transparent; padding: 0; color: var(--sg-muted-fg); font-size: min(calc(15px * var(--tz, 1)), 22px); cursor: pointer; text-decoration: underline; text-decoration-color: var(--sg-border); text-underline-offset: 4px; white-space: nowrap; }
.more-btn:hover { color: var(--sg-fg); text-decoration-color: currentColor; }

.node { position: absolute; left: 0; top: 0; width: 312px; height: 156px; padding: 13px 15px 12px; border-radius: 12px; background: var(--sg-card); color: var(--sg-card-fg); border: 1px solid var(--sg-border); cursor: pointer; display: flex; flex-direction: column; gap: 5px; transition: transform .22s cubic-bezier(.2,.8,.2,1), border-color .15s, opacity .15s; }
.node:hover { border-color: var(--sg-muted-fg); }
.node.sel { border-color: var(--sg-fg); }
.node .ntop { display: flex; align-items: center; gap: 8px; font-size: calc(14px * var(--tz, 1)); min-width: 0; white-space: nowrap; }
.node .state { font-weight: 600; }
.node .role { color: var(--sg-muted-fg); }
.node .host { margin-left: auto; color: var(--sg-muted-fg); font-size: calc(13.5px * var(--tz, 1)); }
.node .ntitle { font-size: calc(19px * var(--tz, 1)); font-weight: 650; line-height: 1.25; letter-spacing: -.01em; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
.node .nmeta { margin-top: auto; display: flex; gap: 6px; align-items: baseline; font-size: 14px; color: var(--sg-muted-fg); min-width: 0; white-space: nowrap; }
.node .ws { overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.node .ntok { margin-left: auto; padding-left: 8px; flex: none; color: var(--sg-fg); font-weight: 600; font-variant-numeric: tabular-nums; }
.node .ntok + .since { margin-left: 0; }
.node .since { margin-left: auto; font-variant-numeric: tabular-nums; padding-left: 8px; }
.node.bot .ntitle { font-size: calc(22px * var(--tz, 1)); }
.far .node { padding: 11px 14px 10px; gap: 4px; }
.far .node.needs { padding: 10px 13px 9px; }
.far .node .ntop { font-size: calc(16px * var(--tz, 1)); line-height: 1.15; gap: 10px; }
.far .node .host { font-size: calc(15px * var(--tz, 1)); }
.far .node .mark { width: 16px; height: 16px; }
.far .node .role { display: none; }
.far .node .ntitle { font-size: calc(18px * var(--tz, 1)); }
/* Издалека в нижней строке остаётся только оболочка — крупно. */
.far .node .nmeta { font-size: calc(15px * var(--tz, 1)); line-height: 1.15; color: var(--sg-muted-fg); }
.far .node .nmeta .ws, .far .node .nmeta .since { display: none; }
/* Оболочка — значком, одного размера с текстом строки. */
.node .shellic { display: inline-flex; flex: none; color: var(--sg-muted-fg); }
.sicon { width: calc(16px * var(--tz, 1)); height: calc(16px * var(--tz, 1)); display: block; }
/* Совсем издалека: отметка состояния + оболочка сверху, название крупно; остальное — в сжатой карточке. */
.far2 .node .ntop { font-size: calc(15px * var(--tz, 1)); }
.far2 .node .ntop .state, .far2 .node .ntop .host, .far2 .node .nmeta { display: none; }
.far2 .node .shellic { margin-left: auto; }
.far2 .node .ntitle { font-size: calc(17px * var(--tz, 1)); line-height: 1.2; }
.far2 .node .mark { width: calc(8px * var(--tz, 1)); height: calc(8px * var(--tz, 1)); }

/* Состояние читается по точке и яркости; оранжевый — только «нужен ты». */
.mark { width: 10px; height: 10px; border-radius: 50%; flex: none; display: inline-block; }
.node .mark { background: transparent; box-shadow: inset 0 0 0 2px var(--sg-muted-fg); }
.node.s-working .mark { background: var(--sg-fg); box-shadow: none; animation: sg-breathe 2.6s ease-in-out infinite; }
.node.s-done .state { color: var(--sg-muted-fg); font-weight: 500; }
.node.needs { border: 2px solid var(--sg-attn); padding: 12px 14px 11px; }
.node.needs .mark { background: var(--sg-attn); box-shadow: none; animation: none; }
.node.needs .state { color: var(--sg-attn); font-weight: 600; }
.node.finished { opacity: .55; }
.node.finished:hover { opacity: 1; }
@keyframes sg-breathe { 0%, 100% { opacity: 1; } 50% { opacity: .35; } }

.legend { position: absolute; z-index: 16; right: 16px; bottom: 60px; padding: 12px 16px; border-radius: 12px; background: var(--orca-popover, var(--sg-card)); border: 1px solid var(--sg-border); display: none; flex-direction: column; gap: 8px; font-size: 13px; color: var(--sg-muted-fg); pointer-events: none; }
.legend.show { display: flex; }
.legend span { display: inline-flex; align-items: center; gap: 6px; }
.legend .m-work { background: var(--sg-fg); }
.legend .m-attn { background: var(--sg-attn); }
.legend .m-done { box-shadow: inset 0 0 0 2px var(--sg-muted-fg); }
.legend svg { width: 24px; height: 8px; }
.legend svg path { stroke: var(--sg-muted-fg); stroke-width: 1.5; fill: none; }
.legend svg path.dots { stroke-dasharray: 0.1 5; stroke-linecap: round; stroke-width: 3; }
.zoom .zsep { width: 1px; height: 18px; background: var(--sg-border); margin: 0 2px; }
.zoom { position: absolute; right: 16px; bottom: 16px; display: flex; align-items: center; gap: 2px; padding: 3px; border-radius: 10px; background: var(--sg-card); border: 1px solid var(--sg-border); }
.zoom button { width: 30px; height: 28px; display: grid; place-items: center; border: 0; background: transparent; border-radius: 7px; cursor: pointer; color: var(--sg-fg); }
.zoom button:hover { background: var(--sg-accent); }
.zoom svg { width: 14px; height: 14px; }
.zoom .pct { font-size: 13px; color: var(--sg-muted-fg); width: 46px; text-align: center; font-variant-numeric: tabular-nums; }

/* Сжатая карточка */
.pop { position: absolute; z-index: 20; width: 380px; max-height: calc(100% - 24px); overflow: auto; padding: 16px 18px; border-radius: 14px; background: var(--orca-popover, var(--sg-card)); color: var(--orca-popover-foreground, var(--sg-fg)); border: 1px solid var(--sg-border); box-shadow: 0 12px 32px -14px color-mix(in oklab, #000 55%, transparent); display: none; cursor: default; }
.pop.show { display: block; animation: sg-in .16s cubic-bezier(.2,.8,.2,1); }
.pop.needs { border-color: var(--sg-attn); }
@keyframes sg-in { from { transform: translateY(3px); } }
.pop h4 { margin: 0 0 4px; font-size: 18px; font-weight: 650; line-height: 1.3; letter-spacing: -.01em; }
.pop .pmeta { font-size: 13.5px; color: var(--sg-muted-fg); margin-bottom: 12px; }
.pop .pmeta .st { color: var(--sg-fg); font-weight: 600; }
.pop.needs .pmeta .st, .pop .reason { color: var(--sg-attn); }
.pop .reason { font-size: 14px; font-weight: 600; margin: -6px 0 12px; }
.pop dl { margin: 0; display: grid; gap: 10px; }
.pop dt { font-size: 13px; color: var(--sg-muted-fg); margin-bottom: 1px; }
.pop dd { margin: 0; font-size: 14px; line-height: 1.45; display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
.pop dd code { font-family: var(--sg-mono); font-size: 13px; }
.pop .pbtns { margin-top: 14px; display: flex; flex-direction: column; gap: 6px; }
.pop .open { width: 100%; display: flex; align-items: center; justify-content: space-between; padding: 8px 12px; border-radius: 9px; border: 1px solid var(--sg-border); background: transparent; font-size: 14px; font-weight: 600; cursor: pointer; text-align: left; }
.pop .open:hover { background: var(--sg-accent); }
.pop .open svg { width: 16px; height: 16px; }
.pop .srv { font-size: 13.5px; line-height: 1.4; margin: -4px 0 12px; padding: 8px 10px; border-radius: 8px; background: var(--sg-region); }
.pop .hint { font-size: 13px; color: var(--sg-muted-fg); margin-top: 8px; }
.pop .pactions { margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--sg-border); }
.link { border: 0; background: transparent; padding: 0; font: inherit; font-size: 13px; color: var(--sg-muted-fg); cursor: pointer; text-decoration: underline; text-decoration-color: var(--sg-border); text-underline-offset: 3px; }
.link:hover { color: var(--sg-fg); text-decoration-color: currentColor; }
.stage.linking, .stage.linking .node { cursor: crosshair; }

/* Журнал переименований */
.switch { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 500; color: var(--sg-muted-fg); cursor: pointer; }
.switch input { accent-color: var(--sg-fg); width: 15px; height: 15px; margin: 0; cursor: pointer; }
.ren { padding: 12px 0; }
.ren + .ren { border-top: 1px solid var(--sg-border); }
.ren .rto { font-size: 15px; font-weight: 600; overflow-wrap: anywhere; }
.ren .rfrom { font-size: 13px; color: var(--sg-muted-fg); overflow-wrap: anywhere; }
.ren .rmeta2 { font-size: 13px; color: var(--sg-muted-fg); margin-top: 2px; }
.ren .rmeta2 .attn { color: var(--sg-bad); }
.ren.muted .rto { color: var(--sg-muted-fg); font-weight: 500; text-decoration: line-through; text-decoration-color: var(--sg-border); }
.ren.pend .rto { font-weight: 500; }

/* Служебная сессия сводки: приглушена и с пунктирной рамкой. */
.node.service { border-style: dashed; opacity: .6; }
.node.service .mark { animation: none; }

/* Переписка сессии: панель справа поверх холста, только чтение. */
.reader { position: absolute; z-index: 22; top: 0; right: 0; bottom: 0; width: min(560px, 100%); display: none; flex-direction: column; background: var(--orca-popover, var(--sg-card)); color: var(--orca-popover-foreground, var(--sg-fg)); border-left: 1px solid var(--sg-border); box-shadow: -16px 0 40px -24px color-mix(in oklab, #000 60%, transparent); cursor: default; }
.reader.show { display: flex; }
.rd-h { display: flex; align-items: flex-start; gap: 4px; padding: 16px 12px 8px 20px; }
.rd-t { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.rd-t b { font-size: 15px; font-weight: 650; line-height: 1.3; overflow-wrap: anywhere; }
.rd-t span { display: flex; align-items: center; gap: 6px; font-size: 13px; color: var(--sg-muted-fg); }
.rd-s { display: flex; flex-direction: column; gap: 4px; padding: 0 20px 12px; border-bottom: 1px solid var(--sg-border); }
.rd-s input { font: inherit; font-size: 13px; color: var(--sg-fg); background: var(--sg-bg); border: 1px solid var(--orca-input, var(--sg-border)); border-radius: 8px; padding: 6px 10px; }
.rd-s span { font-size: 13px; color: var(--sg-muted-fg); min-height: 0; }
.rd-s span:empty { display: none; }
.rd-b { flex: 1; min-height: 0; overflow-y: auto; padding: 12px 20px 24px; display: flex; flex-direction: column; gap: 12px; outline: none; }
.rd-msg { display: flex; flex-direction: column; gap: 2px; }
.rd-who { font-size: 13px; color: var(--sg-muted-fg); }
.rd-msg.user .rd-text { background: var(--sg-region); border-radius: 10px; padding: 8px 12px; }
.rd-text { font-size: 13px; line-height: 1.55; overflow-wrap: anywhere; }
.rd-text p { margin: 0 0 6px; }
.rd-text p:last-child { margin-bottom: 0; }
.rd-text ul { margin: 0 0 6px; padding-left: 18px; }
.rd-text code { font-family: var(--sg-mono); font-size: 13px; background: var(--sg-region); padding: 0 4px; border-radius: 4px; }
.rd-text pre { margin: 4px 0 8px; padding: 8px 10px; background: var(--sg-region); border-radius: 8px; overflow-x: auto; }
.rd-text pre code { background: transparent; padding: 0; white-space: pre; }
.rd-text .link { display: block; margin-top: 4px; }
.rd-tools { font-size: 13px; color: var(--sg-muted-fg); padding-left: 12px; border-left: 2px solid var(--sg-border); }
.rd-tools.run { color: var(--sg-fg); }
.rd-more { align-self: center; }
.rd-note { text-align: center; }
.rd-hit { border: 1px dashed var(--sg-border); border-radius: 10px; padding: 8px 12px; }
.rd-err { font-size: 13px; color: var(--sg-bad); margin: 4px 0 8px; }
.reader mark, .rd-hit mark { background: color-mix(in oklab, var(--sg-ring) 35%, transparent); color: inherit; border-radius: 3px; }
.reader mark.cur { outline: 2px solid var(--sg-ring); }

/* Сводка направления. */
.sum { margin-bottom: 24px; }
.sum-h { margin: 0 0 8px; font-size: 13px; font-weight: 600; color: var(--sg-muted-fg); }
.plan-h { margin-top: 0; }
.sum-dir { margin: 0 0 12px; padding-left: 18px; font-size: 15px; line-height: 1.45; }
.sum-dir li { margin: 2px 0; }
.sum-g { padding: 12px 0; border-top: 1px solid var(--sg-border); }
.sum-g h4 { margin: 0 0 4px; font-size: 15px; font-weight: 650; }
.sum-sec { font-size: 13px; margin-top: 6px; }
.sum-sec > span { color: var(--sg-muted-fg); }
.sum-sec ul { margin: 2px 0 0; padding-left: 18px; line-height: 1.5; }
.sum-sec.attn > span { color: var(--sg-attn); }
.sum-meta { font-size: 13px; color: var(--sg-muted-fg); margin-top: 8px; }
.sum-meta .link:disabled { cursor: default; text-decoration: none; }

/* Смена подписки. */
.sw-lead { font-size: 13px; line-height: 1.5; margin: 0 0 12px; }
.sw-host h3 { margin: 16px 0 4px; font-size: 13px; font-weight: 600; color: var(--sg-muted-fg); }
.sw-row { display: flex; gap: 10px; align-items: flex-start; padding: 8px 0; font-size: 13px; }
.sw-row b { font-size: 15px; font-weight: 600; }
.sw-row.off { color: var(--sg-muted-fg); }
.sw-row.off b { color: var(--sg-muted-fg); }
.sw-row .shellic { padding-top: 2px; color: var(--sg-muted-fg); }
.sw-pick { display: flex; flex-direction: column; gap: 6px; flex: 1; min-width: 0; align-items: flex-start; }
.sw-pick select { font: inherit; font-size: 13px; color: var(--sg-fg); background: var(--sg-bg); border: 1px solid var(--orca-input, var(--sg-border)); border-radius: 8px; padding: 6px 8px; max-width: 100%; }
.sw-why { font-size: 13px; color: var(--sg-muted-fg); }
.sw-foot { margin-top: 12px; }
.modal-bg { position: fixed; inset: 0; z-index: 40; display: none; place-items: center; background: color-mix(in oklab, #000 45%, transparent); padding: 24px; }
.modal-bg.show { display: grid; }
.modal { width: min(640px, 100%); max-height: calc(100vh - 48px); display: flex; flex-direction: column; background: var(--orca-popover, var(--sg-card)); color: var(--orca-popover-foreground, var(--sg-fg)); border: 1px solid var(--sg-border); border-radius: 14px; box-shadow: 0 24px 64px -24px color-mix(in oklab, #000 70%, transparent); }
.modal h2 { margin: 0; padding: 20px 24px 8px; font-size: 15px; font-weight: 650; }
.modal-b { overflow-y: auto; padding: 0 24px 8px; min-height: 0; }
.modal-b h3 { margin: 16px 0 6px; font-size: 13px; font-weight: 600; color: var(--sg-muted-fg); }
.modal-a { display: flex; justify-content: flex-end; gap: 8px; padding: 12px 24px 20px; border-top: 1px solid var(--sg-border); }
.sw-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; font-size: 13px; }
.sw-list b { font-size: 13px; font-weight: 600; }
.sw-tag { font-size: 13px; color: var(--sg-fg); padding: 0 6px; border-radius: 6px; background: var(--sg-region); }
.sw-tag.attn { color: var(--sg-attn); }
.sw-loss { font-size: 13px; }
.sw-steps { margin: 0; padding-left: 20px; font-size: 13px; line-height: 1.5; }
.sw-dry { font-family: var(--sg-mono); font-size: 13px; background: var(--sg-region); border-radius: 8px; padding: 8px 10px; white-space: pre-wrap; overflow-wrap: anywhere; margin: 0 0 6px; }
.btn.danger { border-color: var(--sg-bad); color: var(--sg-bad); }
.btn.danger:hover:not(:disabled) { background: color-mix(in oklab, var(--sg-bad) 12%, transparent); }

.toast { position: absolute; left: 50%; top: 68px; transform: translateX(-50%); z-index: 30; padding: 7px 14px; border-radius: 9px; background: var(--sg-card); border: 1px solid var(--sg-border); font-size: 14px; display: none; }
.toast.show { display: block; }
.toast.bad { border-color: var(--sg-bad); }
.empty { position: absolute; inset: 0; display: grid; place-items: center; color: var(--sg-muted-fg); font-size: 15px; pointer-events: none; text-align: center; padding: 20px; }
.empty-box { max-width: 520px; pointer-events: auto; display: grid; gap: 12px; justify-items: center; }
.empty-box h3 { margin: 0; font-size: 18px; color: var(--sg-fg); }
.empty-box p { margin: 0; line-height: 1.5; }
.demo-bar { position: absolute; left: 50%; top: 12px; transform: translateX(-50%); z-index: 25; display: flex; gap: 12px; align-items: center; padding: 6px 8px 6px 14px; border-radius: 9px; background: var(--sg-card); border: 1px solid var(--sg-attn, #e8a33d); font-size: 13px; }
.demo-bar[hidden] { display: none; }


/* ---------- Среда показов: вкладки рядом с холстом ---------- */
.views { display: flex; gap: 2px; padding: 3px; border-radius: 10px; background: var(--sg-side); border: 1px solid var(--sg-border); flex: none; }
.vtab { display: inline-flex; align-items: center; gap: 6px; border: 0; background: transparent; color: var(--sg-muted-fg); font: inherit; font-size: 13px; font-weight: 500; padding: 4px 12px; border-radius: 7px; cursor: pointer; white-space: nowrap; }
.vtab:hover { color: var(--sg-fg); }
.vtab.on { background: var(--sg-card); color: var(--sg-fg); box-shadow: 0 0 0 1px var(--sg-border); font-weight: 600; }
.vtab.attn::after { content: ''; width: 6px; height: 6px; border-radius: 50%; background: var(--sg-attn); }
.shows { grid-column: 1 / -1; grid-row: 2; overflow-y: auto; min-height: 0; background: var(--sg-bg); }
.shows[hidden] { display: none; }
.on-shows .stage { display: none; }
.on-shows [data-act="fit"] { display: none; }
.node .ncards { display: inline-flex; align-items: center; gap: 3px; flex: none; color: var(--sg-fg); font-weight: 600; font-variant-numeric: tabular-nums; }
.node .ncards svg { width: 13px; height: 13px; }
.node .ws + .ncards { margin-left: auto; padding-left: 8px; }
.node .ncards + .ntok { margin-left: 8px; }

/* Лента. */
.sh-feed, .sh-pipe { max-width: 820px; margin: 0 auto; padding: 20px 24px 64px; }
.sh-pipe { max-width: none; }
.sh-filters { display: flex; flex-direction: column; gap: 8px; margin-bottom: 16px; position: sticky; top: 0; z-index: 2; background: var(--sg-bg); padding: 4px 0 8px; }
.sh-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.sh-chip { display: inline-flex; align-items: center; gap: 6px; border: 1px solid var(--sg-border); background: transparent; color: var(--sg-muted-fg); font: inherit; font-size: 13px; padding: 4px 10px; border-radius: 999px; cursor: pointer; white-space: nowrap; }
.sh-chip:hover { color: var(--sg-fg); border-color: var(--sg-muted-fg); }
.sh-chip.on { color: var(--sg-fg); background: var(--sg-accent); border-color: var(--sg-muted-fg); }
.sh-chip i { font-style: normal; font-variant-numeric: tabular-nums; color: var(--sg-muted-fg); }
.sh-chip.on i { color: var(--sg-fg); }
.sh-chip.attn, .sh-chip.attn i { color: var(--sg-attn); border-color: color-mix(in oklab, var(--sg-attn) 55%, transparent); }
.sh-chip.who span { margin-left: 2px; }
.sh-sep { width: 1px; height: 18px; background: var(--sg-border); margin: 0 4px; }
.sh-list { display: flex; flex-direction: column; gap: 12px; }
.sh-empty { color: var(--sg-muted-fg); font-size: 15px; text-align: center; padding: 48px 16px; margin: 0; }
.sh-empty.big { font-size: 18px; font-weight: 600; color: var(--sg-fg); padding-top: 18vh; }
.sh-empty.big span { display: block; font-size: 13px; font-weight: 400; color: var(--sg-muted-fg); margin-top: 8px; }
.sh-note { font-size: 13px; color: var(--sg-muted-fg); margin: 0 0 12px; overflow-wrap: anywhere; }

/* Карточка: одна разметка для ленты, стола решений и паспорта. */
.card { container-type: inline-size; position: relative; border: 1px solid var(--sg-border); border-radius: 12px; background: var(--sg-card); color: var(--sg-card-fg); padding: 14px 16px 14px; display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.card.needs { border: 2px solid var(--sg-attn); padding: 13px 15px 13px; }
.card.flash { animation: sg-flash 1.6s ease-out; }
@keyframes sg-flash { 0% { box-shadow: 0 0 0 4px color-mix(in oklab, var(--sg-ring) 55%, transparent); } 100% { box-shadow: 0 0 0 0 transparent; } }
.c-top { display: flex; align-items: center; gap: 8px; font-size: 13px; color: var(--sg-muted-fg); min-width: 0; white-space: nowrap; }
.c-type { font-weight: 600; color: var(--sg-fg); }
.c-type.attn { color: var(--sg-attn); }
.c-proj::before { content: '·'; margin-right: 8px; }
.c-from { display: inline-flex; align-items: center; gap: 6px; margin-left: auto; min-width: 0; overflow: hidden; }
.c-shell { display: inline-flex; flex: none; }
.c-shell .sicon { width: 14px; height: 14px; }
.c-name { color: var(--sg-fg); overflow: hidden; text-overflow: ellipsis; }
.c-host { flex: none; }
.c-at { flex: none; font-variant-numeric: tabular-nums; }
/* Узкая карточка (шаг в паспорте): кто прислал — второй строкой. */
@container (max-width: 360px) { .c-top { flex-wrap: wrap; row-gap: 2px; } .c-from { margin-left: 0; order: 5; flex: 1 1 auto; } .c-at { order: 6; } }
.c-title { margin: 0; font-size: 17px; font-weight: 650; line-height: 1.3; letter-spacing: -.01em; overflow-wrap: anywhere; }
.c-q, .c-note, .c-sub { margin: 0; font-size: 14px; line-height: 1.5; overflow-wrap: anywhere; }
.c-sub { color: var(--sg-muted-fg); }
.c-eng { font-family: var(--sg-mono); font-size: 13px; }
.c-k { display: block; font-size: 12px; color: var(--sg-muted-fg); margin-bottom: 2px; }
.c-attn { color: var(--sg-attn); font-weight: 600; }
.c-bad { color: var(--sg-bad); }
.c-meta { font-size: 12px; color: var(--sg-muted-fg); }
.c-opts { display: flex; flex-wrap: wrap; gap: 6px; }
.c-opt { display: inline-flex; align-items: baseline; gap: 8px; border: 1px solid var(--sg-border); background: transparent; color: var(--sg-fg); font: inherit; font-size: 14px; padding: 6px 12px; border-radius: 9px; cursor: default; text-align: left; }
.c-opt.rec { border-color: var(--sg-muted-fg); }
.c-rec { font-size: 12px; color: var(--sg-muted-fg); }
.c-opt.chosen { background: var(--sg-accent); border-color: var(--sg-fg); }
.c-lose { margin: 0; font-size: 14px; line-height: 1.45; border-left: 2px solid var(--sg-attn); padding-left: 10px; overflow-wrap: anywhere; }
.c-facts { margin: 0; display: flex; flex-wrap: wrap; gap: 4px 20px; font-size: 13px; }
.c-facts dt { font-size: 12px; color: var(--sg-muted-fg); }
.c-facts dd { margin: 0; overflow-wrap: anywhere; }
.c-facts.col { flex-direction: column; gap: 6px; }
.c-pair-l { font-size: 13px; color: var(--sg-muted-fg); margin-bottom: 4px; }
.c-imgs { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.c-imgs.sm { max-width: 320px; margin-top: 6px; }
.card:not(.big) .c-imgs { max-width: 480px; }
.sh-step .c-imgs { max-width: 100%; }
.c-img { margin: 0; min-width: 0; }
.c-img figcaption { font-size: 12px; color: var(--sg-muted-fg); margin-top: 4px; }
.c-ph { display: grid; place-items: center; width: 100%; aspect-ratio: 4 / 3; border: 0; border-radius: 8px; padding: 0; overflow: hidden; cursor: zoom-in; color: var(--sg-muted-fg); font: inherit; font-size: 12px;
  background: repeating-conic-gradient(color-mix(in oklab, var(--sg-fg) 6%, var(--sg-bg)) 0 25%, color-mix(in oklab, var(--sg-fg) 10%, var(--sg-bg)) 0 50%) 0 0 / 16px 16px; }
.c-ph img { width: 100%; height: 100%; object-fit: contain; display: block; }
.c-ph.err { cursor: pointer; }
.c-ph-t { padding: 8px; text-align: center; }
.c-score { display: flex; gap: 28px; }
.c-score div { display: flex; align-items: baseline; gap: 6px; }
.c-score b { font-size: 24px; font-weight: 650; line-height: 1.1; letter-spacing: -.02em; font-variant-numeric: tabular-nums; }
.c-score span { font-size: 13px; color: var(--sg-muted-fg); }
.c-score .bad b, .c-score .bad span { color: var(--sg-attn); }
.c-worse { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 6px; font-size: 14px; }
.c-worse li { border-top: 1px solid var(--sg-border); padding-top: 6px; }
.c-worse li > span { margin-right: 10px; }
.c-ans { font-size: 14px; line-height: 1.45; padding: 8px 10px; border-radius: 8px; background: var(--sg-region); display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; }
.c-ans .c-k { width: 100%; margin: 0; }
.c-ans q { quotes: '«' '»'; overflow-wrap: anywhere; }
.c-foot { display: flex; flex-wrap: wrap; gap: 4px 14px; align-items: baseline; }

/* Стол решений: одна карточка на весь экран. */
.sh-desk { max-width: 980px; margin: 0 auto; padding: 24px 32px 48px; display: flex; flex-direction: column; gap: 16px; }
.sh-queue { display: flex; align-items: center; gap: 6px; font-size: 13px; color: var(--sg-muted-fg); }
.sh-queue span { margin-left: 8px; }
.sh-dot { width: 24px; height: 6px; border-radius: 3px; border: 0; padding: 0; background: var(--sg-border); cursor: pointer; }
.sh-dot.on { background: var(--sg-attn); }
.card.big { padding: 23px 27px; gap: 14px; }
.card.big .c-top { font-size: 14px; }
.card.big .c-title { font-size: 24px; }
.card.big .c-q { font-size: 17px; }
.card.big .c-lose, .card.big .c-note { font-size: 15px; }
.card.big .c-opts { gap: 10px; }
.card.big .c-opt { font-size: 16px; padding: 12px 18px; border-radius: 10px; cursor: pointer; flex: 1 1 180px; flex-direction: column; gap: 2px; }
.card.big .c-opt:hover { border-color: var(--sg-muted-fg); }
.card.big .c-opt.pick { border: 2px solid var(--sg-fg); padding: 11px 17px; background: var(--sg-accent); }
.sh-acts { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.sh-where { font-size: 13px; color: var(--sg-muted-fg); margin-left: 8px; }
.btn.primary { background: var(--sg-fg); color: var(--sg-bg); border-color: transparent; font-weight: 600; }
.btn.primary:hover { background: color-mix(in oklab, var(--sg-fg) 86%, var(--sg-bg)); }
.btn kbd { font: inherit; font-size: 11px; opacity: .7; border: 1px solid currentColor; border-radius: 4px; padding: 0 4px; }
.sh-custom { display: flex; flex-direction: column; gap: 8px; }
.sh-custom[hidden] { display: none; }
.sh-custom textarea { font: inherit; font-size: 15px; color: var(--sg-fg); background: var(--sg-card); border: 1px solid var(--orca-input, var(--sg-border)); border-radius: 10px; padding: 10px 12px; resize: vertical; }
.sh-custom div { display: flex; gap: 8px; }
.sh-keys { font-size: 13px; color: var(--sg-muted-fg); margin: 0; }

/* Паспорт пайплайна: шаги слева направо. */
.sh-pipe-h { display: flex; align-items: baseline; gap: 12px; margin: 8px 0 4px; }
.sh-pipe-h h2 { margin: 0; font-size: 24px; font-weight: 700; letter-spacing: -.01em; }
.sh-pipe-h span { font-size: 15px; color: var(--sg-muted-fg); }
.sh-steps { display: flex; align-items: stretch; gap: 0; overflow-x: auto; padding: 12px 2px 16px; }
.sh-step { flex: 0 0 256px; display: flex; cursor: pointer; }
.sh-step .card { flex: 1; }
.sh-step:hover .card { border-color: var(--sg-muted-fg); }
.sh-step .card.sel { border-color: var(--sg-fg); box-shadow: 0 0 0 1px var(--sg-fg); }
.sh-arrow { flex: 0 0 28px; align-self: center; height: 1.5px; background: var(--sg-muted-fg); position: relative; }
.sh-arrow::after { content: ''; position: absolute; right: -1px; top: -4px; border: 4.5px solid transparent; border-left: 7px solid var(--sg-muted-fg); border-right: 0; }
.sh-stepcards { max-width: 820px; margin-top: 8px; }
.sh-stepcards h3 { font-size: 15px; font-weight: 650; margin: 8px 0 12px; }
.sh-passport { max-width: 820px; margin: 8px 0 16px; background: var(--sg-card); border: 1px solid var(--sg-border); border-radius: var(--sg-radius); padding: 14px 16px; }
.sh-passport h3 { font-size: 15px; font-weight: 650; margin: 0 0 10px; display: flex; flex-wrap: wrap; gap: 4px 12px; align-items: baseline; }
.sh-passport h3 span { font-size: 13px; font-weight: 400; color: var(--sg-muted-fg); }
.sh-passport dl { margin: 0; display: grid; grid-template-columns: max-content 1fr; gap: 8px 16px; font-size: 14px; line-height: 1.45; }
.sh-passport dl div { display: contents; }
.sh-passport dt { color: var(--sg-muted-fg); font-size: 13px; padding-top: 1px; }
.sh-passport dd { margin: 0; overflow-wrap: anywhere; }
.sh-passport code { font-family: var(--sg-mono); font-size: 12.5px; background: var(--sg-muted); border-radius: 4px; padding: 0 4px; }
@media (max-width: 560px) { .sh-passport dl { grid-template-columns: 1fr; gap: 2px; } .sh-passport dd { margin-bottom: 8px; } }

/* Крупный просмотр картинок. */
.sh-light { position: fixed; inset: 0; z-index: 60; background: color-mix(in oklab, #000 82%, transparent); display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 24px; cursor: zoom-out; }
.sh-light-in { display: flex; gap: 16px; max-width: 100%; max-height: calc(100% - 40px); }
.sh-light figure { margin: 0; flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: center; color: #ddd; }
.sh-light img { max-width: 100%; max-height: calc(100vh - 120px); object-fit: contain; background: repeating-conic-gradient(#2a2a2a 0 25%, #333 0 50%) 0 0 / 16px 16px; border-radius: 6px; }
.sh-light figcaption { font-size: 13px; margin-top: 6px; }
.sh-light p { color: #aaa; font-size: 13px; margin: 12px 0 0; }

@media (max-width: 1500px) {
  .brand { display: none; }
  .bar, .kpis { gap: 24px; }
}
/* The bar does not fit (language, addon buttons): section buttons keep only their icons. */
.bar.tight .navb span { display: none; }
@media (prefers-reduced-motion: reduce) {
  .node, .node.s-working .mark, .pop.show { animation: none !important; transition: none !important; }
}
`
