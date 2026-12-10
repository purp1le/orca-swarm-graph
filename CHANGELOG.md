# Changelog

## 0.3.5 — 2026-12-10

- *Waiting for you*: answer a bot's question right in the list. Pick a quick reply (a short confirmation appears in the
  same card: Send or Cancel) or write your own words and press **Send** (Ctrl+Enter). An item with several questions
  is answered question by question, and the answer names which one.
- How it reaches the bot: the plugin cannot write on a bot's item as you, so it puts your answer into the bot's chat
  that owns the item as your own message (`orca agent send`, the same as typing it there): which item, the question
  word for word, your answer word for word. The bot records it on the item as your answer and goes on. If that chat
  does not take messages, an Orca letter to the same chat of the bot says plainly that it is your answer sent from
  Swarm Graph.
- After sending, the question says “Answer sent… the bot is recording it” until Orca closes it; after three minutes
  still open — “The bot has not recorded the answer yet” and **Open in Orca**. A failed send keeps your text and says
  why. A question that changed meanwhile is not answered with the old reply.
- New CLI command, only on your Send: `agent send --id <chat> --text <answer>`; `orchestration send` to a bot may name
  its `--chat`. No new permissions.

## 0.3.4 — 2026-12-10

- Fix: a bot showed up as several identical cards in the *Bots* row. Orca puts the bot's name (`bot`) on every
  workspace the bot made or took over for its workers, and the plugin took each of them for the bot's home. Only the
  workspace Orca marks as the home (`botHome`) is the bot now; the others are ordinary nodes in their project, with the
  bot named in their details. Sessions inside the home (automation runs) no longer become separate nodes either.
- Bots: one card per bot with its chats inside — the Home chat and automation runs, from `orca bot chats`, with names
  and last activity; a click opens the chat in Orca. The card shows the most urgent of its chats.
- New: **Waiting for you** — every open question of every bot in one list, a tab next to the canvas. Oldest first; bot,
  item, how long it waits, the question, the context (folded), the quick replies with the recommended one marked. An
  item with several questions shows each one separately. The list follows Orca by itself (every 20 s while a view is
  open) and the status bar tooltip and the side panel show the count. Orca lets only the owner answer a bot's item, in
  Orca itself (the CLI refuses: “Only a bot writes items”), so the plugin does not answer for you: **Answer in Orca**
  opens the bot's chat with that item.
- New CLI commands, read and show only: `bot item show` (when a question was asked), `bot chats`, `bot chats open
  <chat> --bot <name> --focus`. No new permissions.

## 0.3.3 — 2026-12-08

- Removed: copying sign-ins between computers (*Copy accounts…* in the Accounts panel, settings *Accounts: copy
  sign-ins between computers* and *Accounts: SSH to computers*). A copied sign-in shared its refresh key with the
  original, so one computer was signed out when the other refreshed it, and registering the copy needed undocumented
  internal Orca methods loaded from the installed app. The subscription switch (`account select` after your
  confirmation) and the account table stay. Values of the removed settings are ignored.
- README: an *Uninstall* section — what stays after removing the plugin (card store, canvas, a collector set up with
  `scripts/deploy.sh`) and how to remove it.

## 0.3.2 — 2026-12-08

- Fix: the notification that says why the canvas could not be opened never showed in 0.3.1. The plugin did not ask for
  `notifications:show`, Orca refused the call, and the refusal was dropped. The plugin now asks for `notifications:show`
  (you approve it once when updating) and uses it only for that message; a refusal, if any, is a line in the plugin log.
- Listing in Orca's plugin catalog: a cover and six screenshots in the manifest (canvas, feed, decision desk, pipeline,
  morning digest, workspace cleanup), from the demo shots in `docs/img/`.

## 0.3.1 — 2026-12-08

- Opening the canvas always ends with it on screen. Every way in (status bar, right panel, palette, Mod+Shift+G, on
  start) first shows the canvas's workspace, then brings its tab forward; before, from a bot chat or another workspace
  the tab opened out of sight and nothing seemed to happen. If Orca still shows something else, or the canvas cannot be
  opened, a notification says why. Every opening and every failure is a line in the plugin log.
- The status bar item reads as a button: icon and "Swarm Graph"; orange with a bell when someone waits for you, the
  numbers in its tooltip.
- Mouse wheel over the canvas and over the marks viewer only zooms, toward the cursor (before, small wheel steps also
  moved the canvas). Moving is by dragging. Lists keep scrolling, and a list at its end does not zoom the canvas.

## 0.3.0 — 2026-12-08

Five addons, on the shared strings and the *Language* setting. Details: [docs/addons.md](docs/addons.md).

- **Morning digest** — once a day a card in the feed: finished workers, what waits for you, what broke or got stuck,
  tokens and limits, newly deferred items. On by default (built from the plugin's own data, no cost); the model recap is
  off by default.
- **Limit forecast and cost** — a forecast per account in *Accounts*, a quiet "switch subscription" hint before a limit
  runs out, and a *Cost* panel by workspace, PR and task. Tokens only; money only when *Cost: price per million tokens*
  is set.
- **Stuck agents** — a quiet grey mark with one reason (no activity, going in circles, repeated errors, context
  compactions); a permission request stays orange. Reads working sessions' history (read only, on by default). The right
  panel gets the filter *All · Waiting for you · Stuck*.
- **Task and Report tabs** — the dispatch text a worker got and its final report, read with
  `orchestration task-list` (read only).
- **Owner marks on images** — outline places on a before/after image and send them to the agent in one Orca letter
  (the same way as the answer to a decision card).
- **Workspace cleanup** — finished workspaces on every computer, removed only after your confirmation, by
  `worktree rm --worktree identity:…` without `--force`. A workspace with an open terminal is never a candidate.
  Removal on another computer works only when that computer turns on
  *Cleanup: allow removal from another computer* (off by default).
- "Where to open" pictures are real plugin rendering on demo data; addon screenshots in the README.
- Fixes: dates in the conversation view and the report follow the interface language; top bar buttons drop their labels
  only when the bar does not fit.

## 0.2.0 — 2026-12-08

First public release.

- Canvas of agent sessions across computers, feed of agent cards, decision desk, pipeline passport, token counter,
  readable names, accounts and limits, direction plan and summary.
- Interface in English and Russian (setting *Language*).
- Easy to find: status bar item, an **Open Swarm Graph** button in the right panel, *Open the canvas when Orca starts*;
  the canvas lives in `.swarm-graph/` of the focused workspace.
- Built-in demo data (**Show demo**).
- Cards from an installed plugin through an inbox folder.
- Safe defaults: automatic renaming, model summary and copying sign-ins are off; the subscription switch only acts after
  confirmation.
- Personal values in an untracked `swarm.local.json`; `scripts/deploy.sh` takes its target from there or from environment variables.
