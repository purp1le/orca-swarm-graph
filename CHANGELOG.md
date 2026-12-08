# Changelog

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
