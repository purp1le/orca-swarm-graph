#!/usr/bin/env python3
"""README screenshots: the real canvas code (editor/main.ts, built with bun) drawn in headless Chrome with
Orca's dark theme variables and the made-up demo data (src/demo.ts, scripts/demo-data.ts), including the addon views.
Nothing is read from a real computer.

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
# Each view: the canvas document, which data the stub serves, and what to click after loading.
VIEWS = {
    'canvas': {'doc': {}},
    'feed': {'doc': {'view': 'feed'}},
    'desk': {'doc': {'view': 'desk'}},
    'pipeline': {'doc': {'view': 'pipe', 'step': 'demo-step-3'}},
    'accounts': {'doc': {'focus': 'usage'}},
    # Addons.
    'digest': {'doc': {'view': 'feed'}, 'cards': 'digest'},
    'cost': {'doc': {'focus': 'usage'}, 'act': "click('[data-lc-nav]')"},
    'stuck': {'doc': {}, 'stuck': True, 'act': "click('#legendBtn'); pin('build-server|demo-search')"},
    'report': {'doc': {}, 'stuck': True, 'read': 'local|demo-icons', 'act': '', 'then': "click('[data-tb-r=\"report\"]')"},
    'marks': {'doc': {'view': 'feed'}, 'cards': 'marks', 'act': "document.querySelectorAll('[data-card=\"demo-icons\"] .c-pair')[0].querySelectorAll('.c-ph')[1].click()"},
    'cleanup': {'doc': {}, 'act': "click('[data-pane-btn=\"cleanup\"]')", 'then': "document.querySelectorAll('[data-cl-pick]')[0]?.click(); document.querySelectorAll('[data-cl-pick]')[1]?.click(); const k=document.querySelector('.cl-keep'); if(k) k.open=true"},
}
# Page helpers for the clicks: a button by selector; pin a node's bubble (the canvas listens to pointer events).
HELPERS = '''
function click(sel){document.querySelector(sel)?.click();}
function pin(id){const el=document.querySelector(`[data-node="${CSS.escape(id)}"]`);if(!el)return;const r=el.getBoundingClientRect();
const st=document.getElementById('stage');const o={clientX:r.x+r.width/2,clientY:r.y+r.height/2,pointerId:1,bubbles:true};
st.dispatchEvent(new PointerEvent('pointerdown',o));st.dispatchEvent(new PointerEvent('pointerup',o));}
'''

os.makedirs(OUT, exist_ok=True)
tmp = tempfile.mkdtemp(prefix='sg-shots-')
subprocess.run(['bun', 'build', os.path.join(ROOT, 'editor/main.ts'), '--target', 'browser', '--format', 'esm', '--outfile', os.path.join(tmp, 'editor.js')], check=True, capture_output=True)
data = subprocess.run(['bun', os.path.join(ROOT, 'scripts/demo-data.ts'), LANG], check=True, capture_output=True, text=True, cwd=ROOT).stdout
open(os.path.join(tmp, 'data.js'), 'w').write(f'window.D={data};')
STUB = '''
const off={dispose(){}};const A=D.addons;const LOCALE=D.snap.options;
const noTask=(id)=>({nodeId:id,taskId:null,title:null,status:null,spec:null,report:null,error:null});
window.orca={plugin:{request:async(n,i)=>{switch(n){
case 'swarm.locale':return LOCALE;
case 'swarm.snapshot':return S.stuck?A.stuck:D.snap;
case 'swarm.cards':return S.cards==='digest'?A.digest:S.cards==='marks'?A.marks.cards:D.cards;
case 'swarm.image':return {mime:'image/png',data:D.images[i.hash]};
case 'swarm.pendingRead':return {nodeId:S.read??null};
case 'swarm.switchOptions':return {hosts:[]};
case 'swarm.task':return A.tasks[i.nodeId]??noTask(i.nodeId);
case 'swarm.read':return A.read[i.nodeId]??null;
case 'swarm.limitCost':return A.limitCost;
case 'swarm.marks':return i&&i.card?A.marks.card:A.marks.all;
case 'swarm.cleanup':return A.cleanup;
default:return null}},on:()=>off},
host:{call:async()=>null},on:()=>off,document:{get:async()=>({content:{kind:'text',text:JSON.stringify(S.doc)}})}};
'''
for name, v in VIEWS.items():
    scene = {'doc': v['doc'], 'stuck': v.get('stuck', False), 'cards': v.get('cards'), 'read': v.get('read')}
    page = f'''<!doctype html><html class="dark"><head><meta charset="utf-8"><style>:root{{{DARK}}} html,body{{background:#0a0a0a}}</style></head><body>
<script src="data.js"></script><script>const S={json.dumps(scene)};{STUB}{HELPERS}
setTimeout(()=>{{ {v.get('act', '')}; setTimeout(()=>{{ {v.get('then', '')} }}, 500) }}, 1500);
</script><script type="module" src="editor.js"></script></body></html>'''
    html = os.path.join(tmp, f'{name}.html')
    open(html, 'w').write(page)
    png = os.path.join(OUT, f'{name}{"" if LANG == "en" else "-" + LANG}.png')
    subprocess.run([CHROME, '--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars', '--allow-file-access-from-files', '--force-device-scale-factor=1',
                    '--window-size=1600,1000', '--virtual-time-budget=6000', f'--screenshot={png}', f'file://{html}'], capture_output=True)
    print(png)
