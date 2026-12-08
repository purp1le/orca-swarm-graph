#!/usr/bin/env python3
"""README screenshots: the real canvas code (editor/main.ts, built with bun) drawn in headless Chrome with
Orca's dark theme variables and the made-up demo data (src/demo.ts). Nothing is read from a real computer.

    python3 scripts/shots.py [en|ru] [out-dir]      # default: en docs/img

Needs bun and google-chrome (or chromium) on PATH.
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile

LANG = sys.argv[1] if len(sys.argv) > 1 else 'en'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.abspath(sys.argv[2] if len(sys.argv) > 2 else os.path.join(ROOT, 'docs', 'img'))
CHROME = shutil.which('google-chrome-stable') or shutil.which('google-chrome') or shutil.which('chromium')
# Orca's dark theme (client.css, `.dark`), as plugin frames receive it.
DARK = ('--orca-background:#0a0a0a;--orca-foreground:#f0f0f0;--orca-card:#171717;--orca-card-foreground:#f0f0f0;'
        '--orca-popover:#171717;--orca-popover-foreground:#f0f0f0;--orca-primary:#e5e5e5;--orca-primary-foreground:#171717;'
        '--orca-secondary:#262626;--orca-muted:#262626;--orca-muted-foreground:#acacac;--orca-accent:#404040;'
        '--orca-border:#ffffff12;--orca-input:#ffffff26;--orca-ring:#737373;--orca-radius:.625rem;color-scheme:dark;')
VIEWS = {
    'canvas': {},
    'feed': {'view': 'feed'},
    'desk': {'view': 'desk'},
    'pipeline': {'view': 'pipe', 'step': 'demo-step-3'},
    'accounts': {'focus': 'usage'},
}

os.makedirs(OUT, exist_ok=True)
tmp = tempfile.mkdtemp(prefix='sg-shots-')
subprocess.run(['bun', 'build', os.path.join(ROOT, 'editor/main.ts'), '--target', 'browser', '--format', 'esm', '--outfile', os.path.join(tmp, 'editor.js')], check=True, capture_output=True)
data = json.loads(subprocess.run(['bun', os.path.join(ROOT, 'scripts/demo-data.ts'), LANG], check=True, capture_output=True, text=True, cwd=ROOT).stdout)
snap = json.dumps(data['snap'], ensure_ascii=False)
cards = json.dumps(data['cards'], ensure_ascii=False)
img = json.dumps(data['images'])
locale = json.dumps(data['snap']['options'])
for name, doc in VIEWS.items():
    page = f'''<!doctype html><html class="dark"><head><meta charset="utf-8"><style>:root{{{DARK}}} html,body{{background:#0a0a0a}}</style></head><body><script>
const SNAP={snap};const CARDS={cards};const IMG={img};const LOCALE={locale};const off={{dispose(){{}}}};
window.orca={{plugin:{{request:async(n,i)=>n==='swarm.locale'?LOCALE:n==='swarm.snapshot'?SNAP:n==='swarm.cards'?CARDS:n==='swarm.image'?{{mime:'image/png',data:IMG[i.hash]}}:n==='swarm.pendingRead'?{{nodeId:null}}:n==='swarm.switchOptions'?{{hosts:[]}}:null,on:()=>off}},
host:{{call:async()=>null}},on:()=>off,document:{{get:async()=>({{content:{{kind:'text',text:{json.dumps(json.dumps(doc))}}}}})}}}};
</script><script type="module" src="editor.js"></script></body></html>'''
    html = os.path.join(tmp, f'{name}.html')
    open(html, 'w').write(page)
    png = os.path.join(OUT, f'{name}{"" if LANG == "en" else "-" + LANG}.png')
    subprocess.run([CHROME, '--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars', '--allow-file-access-from-files', '--force-device-scale-factor=1',
                    '--window-size=1600,1000', '--virtual-time-budget=5000', f'--screenshot={png}', f'file://{html}'], capture_output=True)
    print(png)

# "How to open": a schematic Orca window (not Orca's real UI) around the real canvas picture, with the four ways in.
TXT = {
    'en': {'tab': 'Swarm Graph.swarm', 'panel': 'Swarm Graph', 'open': 'Open Swarm Graph', 'waiting': 'Waiting for you', 'status': 'Swarm Graph · 4 waiting',
           'palette': 'Swarm Graph: open the canvas', 'n1': 'Status bar: click “Swarm Graph”', 'n2': 'Right panel: the Open button',
           'n3': 'Command palette or Mod+Shift+G', 'n4': 'Opens by itself once per Orca start', 'ws': 'Workspaces',
           'rows': ['API: load test before release', 'App: new onboarding screens', 'Planner · needs you']},
    'ru': {'tab': 'Swarm Graph.swarm', 'panel': 'Swarm Graph', 'open': 'Открыть Swarm Graph', 'waiting': 'Ждут тебя', 'status': 'Swarm Graph · ждут 4',
           'palette': 'Swarm Graph: open the canvas', 'n1': 'Строка состояния: «Swarm Graph»', 'n2': 'Правая панель: кнопка «Открыть»',
           'n3': 'Палитра команд или Mod+Shift+G', 'n4': 'Открывается сам при запуске Orca', 'ws': 'Пространства',
           'rows': ['API: нагрузочный тест перед выпуском', 'Приложение: новые экраны', 'Planner · нужен ты']},
}[LANG]
canvas_png = os.path.join(OUT, f'canvas{"" if LANG == "en" else "-" + LANG}.png')
rows = ''.join(f'<div class="row"><i></i>{r}</div>' for r in TXT['rows'])
page = f'''<!doctype html><html><head><meta charset="utf-8"><style>
*{{box-sizing:border-box}} body{{margin:0;background:#0a0a0a;font:14px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif;color:#f0f0f0}}
.win{{position:absolute;inset:24px;border:1px solid #ffffff1f;border-radius:12px;overflow:hidden;background:#111;display:grid;grid-template-columns:190px 1fr 330px;grid-template-rows:40px 1fr 30px}}
.top{{grid-column:1/4;border-bottom:1px solid #ffffff14;display:flex;align-items:center;padding:0 14px;gap:8px;color:#acacac}}
.dot{{width:11px;height:11px;border-radius:50%;background:#333}}
.side{{border-right:1px solid #ffffff14;padding:14px;color:#acacac;font-size:13px}} .side b{{display:block;color:#777;font-size:11px;text-transform:uppercase;margin-bottom:10px}}
.side div{{height:12px;border-radius:4px;background:#222;margin:10px 0}}
.main{{display:flex;flex-direction:column;min-width:0}} .tabs{{height:34px;border-bottom:1px solid #ffffff14;display:flex;align-items:flex-end;padding-left:8px}}
.tab{{background:#0a0a0a;border:1px solid #ffffff14;border-bottom:none;border-radius:8px 8px 0 0;padding:6px 14px;font-size:13px}}
.view{{flex:1;background:#0a0a0a url("file://{canvas_png}") top left/100% auto no-repeat}}
.panel{{border-left:1px solid #ffffff14;padding:16px;background:#141414}} .panel h3{{margin:0 0 14px;font-size:14px}}
.btn{{background:#e5e5e5;color:#171717;border-radius:8px;padding:10px;text-align:center;font-weight:600}}
.panel h4{{margin:20px 0 8px;font-size:12px;color:#f59e4b}} .row{{display:flex;gap:8px;align-items:center;padding:8px;border:1px solid #f59e4b55;border-radius:8px;margin:6px 0;font-size:12.5px}}
.row i{{width:7px;height:7px;border-radius:50%;background:#f59e4b;flex:none}}
.status{{grid-column:1/4;border-top:1px solid #ffffff14;display:flex;align-items:center;justify-content:flex-end;padding:0 14px;font-size:12px;color:#acacac}}
.sitem{{border:1px solid #ffffff26;border-radius:6px;padding:2px 8px;color:#f0f0f0}}
.pal{{position:absolute;left:700px;top:78px;width:450px;background:#1c1c1c;border:1px solid #ffffff26;border-radius:10px;box-shadow:0 20px 60px #000a;padding:8px}}
.pal .q{{padding:8px 10px;color:#acacac;border-bottom:1px solid #ffffff14}} .pal .hit{{margin-top:6px;padding:8px 10px;border-radius:6px;background:#2a2a2a;display:flex;justify-content:space-between}}
.pal kbd{{color:#acacac;font:12px ui-monospace,monospace}}
.n{{position:absolute;display:flex;align-items:center;gap:8px;font-weight:600;font-size:15px}}
.n span{{width:28px;height:28px;border-radius:50%;background:#f59e4b;color:#111;display:grid;place-items:center;font-weight:800}}
.n em{{font-style:normal;background:#0a0a0ae6;border:1px solid #f59e4b;border-radius:8px;padding:5px 10px}}
</style></head><body>
<div class="win">
  <div class="top"><span class="dot"></span><span class="dot"></span><span class="dot"></span></div>
  <div class="side"><b>{TXT['ws']}</b><div></div><div style="width:70%"></div><div style="width:85%"></div><div style="width:60%"></div></div>
  <div class="main"><div class="tabs"><div class="tab">{TXT['tab']}</div></div><div class="view"></div></div>
  <div class="panel"><h3>{TXT['panel']}</h3><div class="btn">{TXT['open']}</div><h4>{TXT['waiting']}</h4>{rows}</div>
  <div class="status"><span class="sitem">◉ {TXT['status']}</span></div>
</div>
<div class="pal"><div class="q">&gt; swarm</div><div class="hit"><span>{TXT['palette']}</span><kbd>Mod+Shift+G</kbd></div></div>
<div class="n" style="right:40px;bottom:64px"><em>↓ {TXT['n1']}</em><span>1</span></div>
<div class="n" style="right:40px;top:350px"><em>↑ {TXT['n2']}</em><span>2</span></div>
<div class="n" style="left:700px;top:186px"><span>3</span><em>↑ {TXT['n3']}</em></div>
<div class="n" style="left:240px;top:122px"><span>4</span><em>← {TXT['n4']}</em></div>
</body></html>'''
html = os.path.join(tmp, 'open.html')
open(html, 'w').write(page)
png = os.path.join(OUT, f'open{"" if LANG == "en" else "-" + LANG}.png')
subprocess.run([CHROME, '--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars', '--allow-file-access-from-files', '--force-device-scale-factor=1',
                '--window-size=1600,1000', '--virtual-time-budget=2000', f'--screenshot={png}', f'file://{html}'], capture_output=True)
print(png)
