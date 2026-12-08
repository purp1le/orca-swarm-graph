#!/usr/bin/env python3
"""Снимки дополнения Б (застрявшие; «Задание» и «Отчёт») на демо-данных, без Orca.

Тот же код холста (editor/main.ts, собранный bun) рисуется в Chrome без окна; ответы воркера — демо-снимок
из src/addonb-demo.ts (scripts/addonb-demo.ts). Тёмная тема — значения холста по умолчанию, светлая — переменные
светлой темы Orca, как в scripts/shot-light.py. Ничего не читает у настоящего Orca.

    python3 scripts/shot-addonb.py docs/img/addon-b
"""
import json
import os
import subprocess
import sys
import tempfile

OUT = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else 'docs/img/addon-b')
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LIGHT = ('--orca-background:#fff;--orca-foreground:#0a0a0a;--orca-card:#fff;--orca-card-foreground:#0a0a0a;'
         '--orca-popover:#fff;--orca-popover-foreground:#0a0a0a;--orca-primary:#171717;--orca-primary-foreground:#fafafa;'
         '--orca-secondary:#f5f5f5;--orca-muted:#f5f5f5;--orca-muted-foreground:#696969;--orca-accent:#f5f5f5;'
         '--orca-border:#e5e5e5;--orca-input:#e5e5e5;--orca-ring:#a1a1a1;--orca-radius:.625rem;')

os.makedirs(OUT, exist_ok=True)
tmp = tempfile.mkdtemp(prefix='sg-addonb-')
subprocess.run(['bun', 'build', os.path.join(ROOT, 'editor/main.ts'), '--target', 'browser', '--format', 'esm', '--outfile', os.path.join(tmp, 'editor.js')], check=True, capture_output=True)
demo = json.loads(subprocess.run(['bun', os.path.join(ROOT, 'scripts/addonb-demo.ts')], check=True, capture_output=True, text=True).stdout)
nodes = {n['title']: n['id'] for n in demo['snap']['nodes']}
EXPORT = nodes['Экспорт отчётов в CSV']
NOTES = nodes['Заметки к релизу 2.4']
DEPS = nodes['Обновить зависимости']

# Что сделать на странице после загрузки: закрепить пузырь узла, переключить вкладку, открыть окно переписки.
CLICK = '''
function pin(id){const el=document.querySelector(`[data-node="${CSS.escape(id)}"]`);const r=el.getBoundingClientRect();
const st=document.getElementById('stage');const o={clientX:r.x+r.width/2,clientY:r.y+r.height/2,pointerId:1,bubbles:true};
st.dispatchEvent(new PointerEvent('pointerdown',o));st.dispatchEvent(new PointerEvent('pointerup',o));}
function tab(sel){document.querySelector(sel)?.click();}
'''
VIEWS = {
    'canvas': {'act': "document.getElementById('legendBtn').click()"},
    'pop-task': {'act': f'pin({json.dumps(EXPORT)})', 'then': ''},
    'pop-report': {'act': f'pin({json.dumps(NOTES)})', 'then': "tab('[data-tb-tab=\"report\"]')"},
    'pop-permission': {'act': f'pin({json.dumps(DEPS)})'},
    'reader-task': {'read': EXPORT, 'then': "tab('[data-tb-r=\"task\"]')"},
    'reader-report': {'read': NOTES, 'then': "tab('[data-tb-r=\"report\"]')"},
}

for theme in ('dark', 'light'):
    for name, v in VIEWS.items():
        if theme == 'light' and name not in ('canvas', 'pop-task', 'reader-report'):
            continue
        style = f':root{{{LIGHT}}}' if theme == 'light' else ''
        page = f'''<!doctype html><html class="{theme}"><head><meta charset="utf-8"><style>{style}</style></head><body><script>
const D={json.dumps(demo, ensure_ascii=False)};const off={{dispose(){{}}}};Date.now=()=>D.now+5000;
window.orca={{plugin:{{request:async(n,i)=>n==='swarm.snapshot'?D.snap:n==='swarm.cards'?{{cards:[],passports:{{}},store:'',demo:'Демо',notes:[],at:D.now}}:
n==='swarm.task'?D.tasks[i.nodeId]:n==='swarm.pendingRead'?{{nodeId:{json.dumps(v.get('read'))}}}:
n==='swarm.read'?{{nodeId:i.nodeId,title:D.snap.nodes.find(x=>x.id===i.nodeId).title,hostLabel:'ноутбук',shell:'claude',shellLabel:'Claude Code',local:true,state:'working',entries:[{{kind:'message',role:'assistant',text:'Работаю над заданием.'}}],limit:30,more:false,error:null}}:null,on:()=>off}},
host:{{call:async()=>null}},on:()=>off,document:{{get:async()=>({{content:{{kind:'text',text:'{{}}'}}}})}}}};
{CLICK}
setTimeout(()=>{{ {v.get('act', '')}; setTimeout(()=>{{ {v.get('then', '')} }}, 400) }}, 1200);
</script><script type="module" src="editor.js"></script></body></html>'''
        html = os.path.join(tmp, f'{name}-{theme}.html')
        open(html, 'w').write(page)
        png = os.path.join(OUT, f'{name}-{theme}.png')
        subprocess.run(['google-chrome-stable', '--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars', '--allow-file-access-from-files',
                        '--window-size=1500,900', '--virtual-time-budget=5000', f'--screenshot={png}', f'file://{html}'], capture_output=True)
        print(png)
