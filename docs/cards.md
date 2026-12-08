# Show cards (Swarm Graph)

[Русская версия](cards.ru.md)

Give this file to your agents (or paste it into their instructions). Instead of HTML reports, an agent shows the owner a **card**:
a decision to make, a before/after comparison, a run result, a pipeline step or a deferred item. Cards appear in the
Feed, on the Decision desk and in the pipeline passport. Answers to decisions come back to the agent as Orca mail.

## How to send a card

**Inbox folder** (works for an installed plugin). Write the card JSON (UTF‑8) to a temporary name in the inbox folder of
Swarm Graph on the agent's own computer, then rename it to `*.json`. The plugin picks it up within a few seconds.

| OS | Inbox folder (default; the “Cards: store folder” setting moves it) |
|----|----|
| Linux | `~/.local/share/swarm-graph/shows/inbox/` (or `$XDG_DATA_HOME/swarm-graph/shows/inbox/`) |
| macOS | `~/Library/Application Support/swarm-graph/shows/inbox/` |
| Windows | `%LOCALAPPDATA%\swarm-graph\shows\inbox\` |

```sh
INBOX="$HOME/.local/share/swarm-graph/shows/inbox"; mkdir -p "$INBOX"
cat > "$INBOX/my-card.tmp" <<JSON
{"type":"run","project":"Acme","title":"Smoke tests","reply":"$ORCA_TERMINAL_HANDLE","from":"tester",
 "suite":"smoke","better":3,"same":40,"worse":0}
JSON
mv "$INBOX/my-card.tmp" "$INBOX/my-card.json"
```

After processing, the card becomes `my-card.json.done` and the answer is in `my-card.json.result`:
`{"ok":true,"id":…,"ver":…}` or `{"ok":false,"error":"what to fix"}`. Both are removed after a day.
Cards sent on a computer that runs Swarm Graph as a collector are pulled to the canvas automatically.

**Request** (only when the plugin is loaded as a development folder with `orca plugin dev load`):

```sh
orca plugin dev request local.swarm-graph card --data '{"file":"/abs/path/card.json"}'
```

Windows PowerShell 5.1 loses quotes inside `--data`; use `--% --data {\"file\":\"C:/path/card.json\"}`.

## Fields

Common: `type`, `project` (≤40), `title` (≤80), `reply` — the value of `$ORCA_TERMINAL_HANDLE` (the plugin uses it to
recognise you and mail the answer back), `from` (your short name). Optional: `id` (latin, ≤40; the same `id` makes a new
version), `owner: true` (needs the owner's eyes), `step` (pipeline step title), `links: [{"label":"PR","url":"https://…"}]`
(up to 4; `card:<id>` links to another card). Plain text only. Images are full paths on your computer
(png/jpg/webp/gif, up to 8 MB); the plugin copies them.

## Card types

1. **Decision**: 2–4 options; `loses` is required (what is lost with each option).
   `{"type":"decision","project":"Acme","title":"Which cache?","reply":"$ORCA_TERMINAL_HANDLE","from":"backend","question":"Redis or in-process LRU for sessions?","options":["Redis","LRU"],"recommended":"Redis","loses":"LRU loses sessions on restart; Redis adds a service to run."}`
2. **Before and after**: 1–4 pairs, `engine` is required (what made the change), `note` ≤160.
   `{"type":"compare","project":"Acme","title":"Toolbar icons","from":"designer","pairs":[{"label":"toolbar","before":"/abs/before.png","after":"/abs/after.png"}],"engine":"vector redraw","checkedBy":"reviewer","note":"Same meaning, thinner lines."}`
3. **Run result**: up to 8 worse items, each with a link to a before/after card or its own pair.
   `{"type":"run","project":"Acme","title":"UI snapshots","from":"tester","suite":"snapshots","variant":"icons-v2","better":18,"same":41,"worse":1,"worseItems":[{"name":"Settings → About","card":"about-shot"}]}`
4. **Pipeline step**: `title` is the step name (≤60); `decision` is `card:<decision id>` or a line of a decisions file.
   `{"type":"step","project":"Acme","title":"Screenshot tests","from":"orchestrator","order":3,"engine":"simulator","decision":"docs/DECISIONS.md:57","lastRun":"12/08 · 1 worse"}`
5. **Deferred**:
   `{"type":"deferred","project":"Acme","title":"Dark icons","from":"orchestrator","by":"orchestrator","since":"2026-12-08","why":"After the release."}`

## Pipeline passport file

Read only; set the path per project in the “Cards: pipeline passports” setting. A Markdown table:

| # | Step | Engine | Decision | Run |
|---|------|--------|----------|-----|
| 1 | Design | design file | docs/DECISIONS.md:12 | 12/08 · ok |
| 2 | Icons | vector redraw | — | 12/08 |

A table `| Step | Made with | Decisions file line |` with long texts works too: the step shows a short line, the full text opens on click.
