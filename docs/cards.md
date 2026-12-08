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

## Owner marks on images

![Marks viewer](img/marks.png)

On a “before and after” card the owner opens an image full-size and outlines what to change: a rectangle or a freehand
stroke plus a short text (up to 200 characters). **Send to agent** sends every unsent mark of the card in one Orca letter
to the card's `reply` address (`--from swarm-graph --type handoff`, subject “Owner’s marks: <title>”). Without `reply`
no letter is sent: the marks are only saved by the plugin, so give `reply` if you want them.

The letter has lines for a person and one JSON line after “Data for parsing (JSON):”. The text follows the plugin's
interface language; the JSON keys are always the same.

```text
The owner marked 2 places on the images of the card “Toolbar icons” (id toolbar-icons, version 1, project Acme).
Coordinates are fractions of the image width and height: 0…1 from the top-left corner, independent of zoom.

1. pair 1 “toolbar”, “after”: rectangle x 0.60–0.80, y 0.36–0.78 — “the arrow is too thin”
2. pair 1 “toolbar”, “after”: freehand stroke within x 0.32–0.52, y 0.36–0.56 — “align with the clock”

Data for parsing (JSON):
{"card":"toolbar-icons","ver":1,"marks":[{"n":1,"pair":0,"label":"toolbar","side":"after","image":"<sha-256>","px":[640,480],"shape":"rect","box":[0.6,0.36,0.2,0.42],"text":"the arrow is too thin"},{"n":2,…,"shape":"path","box":[0.32,0.36,0.2,0.2],"points":[[0.52,0.46],[0.5,0.52],…],"text":"align with the clock"}]}
Saved in Swarm Graph.
```

- `pair` — index into your `pairs`, from 0; `label` — its label; `side` — `before` or `after`.
- `image` — sha-256 of the image (it shows that this is that exact file version); `px` — its size in pixels, or `null`.
- `box` — `[x, y, w, h]`: top-left corner, width and height as fractions of the image. Pixels: `x·width`, `y·height`.
- `shape` — `rect` or `path`; a `path` also has `points`, up to 40 `[x, y]` points as fractions (the stroke is simplified).
- `n` — the mark's number as in the owner's list; marks already sent are not sent again.
- A new version of the card with different images starts marks afresh; older marks stay in the store.

Storage: `marks.jsonl` next to `cards.jsonl` in the card store, append-only (deleting and sending are new records).
