# Changelog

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
