# Swarm Graph

**English** · [Русский](README.ru.md)

A plugin for [Orca](https://orca.dev) that puts your whole swarm of coding agents on one canvas: who works on what on
every computer, who is waiting for you, and where the work is heading. Agents can show you **cards** (a decision to make,
before/after pictures, a run result) instead of HTML reports, and you answer them from a decision desk.

For people who run many Claude Code, Codex or Antigravity sessions in Orca at once, often on more than one computer.

![Canvas](docs/img/canvas.png)

| Feed | Decision desk |
|---|---|
| ![Feed](docs/img/feed.png) | ![Decision desk](docs/img/desk.png) |
| **Pipeline passport** | **Accounts and limits** |
| ![Pipeline](docs/img/pipeline.png) | ![Accounts](docs/img/accounts.png) |

All screenshots use the built-in demo data (dark theme). Russian versions: `docs/img/*-ru.png`.

## Install

Tested on Orca 1.4.293 (Linux, the canvas) and 1.4.291 (Windows, a collector). Earlier versions are not tested.

```sh
orca plugin install purp1le/orca-swarm-graph
```

Orca shows what the plugin asks for (see [Security](#security)) and prints the exact command to approve it:
`orca plugin install purp1le/orca-swarm-graph --approve <fingerprint>`. A specific version: `purp1le/orca-swarm-graph@v0.3.3`.
Installed from GitHub, the plugin key is `purp1le.swarm-graph`.

From a folder (a clone, or to hack on it):

```sh
git clone https://github.com/purp1le/orca-swarm-graph && cd orca-swarm-graph
orca plugin dev load .        # development load: reloads on every file change; key local.swarm-graph
# or: orca plugin install .  # a regular install from the folder
```

## How to open

1. **Status bar** at the bottom of Orca: click the **Swarm Graph** button (it turns orange with a bell when someone waits for you; the numbers are in its tooltip).

   <img src="docs/img/open-statusbar.png" alt="Swarm Graph in the status bar" width="111">
2. **Right panel**: pick **Swarm Graph** among the panels and press **Open Swarm Graph**. The panel itself is a short list
   of what is running and who waits for you.

   <img src="docs/img/open-panel.png" alt="The Swarm Graph panel" width="293">
3. **Command palette**: *Swarm Graph: open the canvas*, or **Mod+Shift+G** (Ctrl+Shift+G / ⌘⇧G).
4. **By itself**: once per Orca start (setting *Open the canvas when Orca starts*, on by default).

The canvas is a file, `<focused workspace>/.swarm-graph/Swarm Graph.swarm`, created the first time; the folder carries
its own `.gitignore`, so nothing lands in your repository. After that it always opens in that same place: every way in
switches Orca to the canvas's workspace and brings its tab forward, from a bot chat or Settings too. If it cannot, you
get a short message with the reason, and the plugin log (`orca plugin logs`) has a line for every opening. The
*Canvas file* setting puts it elsewhere. Nothing running yet? The empty canvas offers **Show demo**.

On the canvas the mouse wheel zooms toward the cursor; drag to move.

## Features

- **Canvas.** Every agent session on this computer and on connected Orca servers, grouped by project, with links
  "who started whom" (orchestrators and their workers) and Orca mail between agents. Click a node for its details and
  a read-only view of the conversation; **Open** jumps to the session in Orca.
- **Feed.** Cards from agents in time order, with images, filters by project and type.
- **Waiting for you.** Every question and approval your Orca bots wait for, from all bots in one list (a tab next to
  the canvas; the side panel shows the count and opens it): bot, item, how long it waits, the question, its context
  (folded) and the quick replies with the recommended one marked. Answer right there: pick a reply (a short
  confirmation in the same card) or write your own words and press **Send**. The answer goes into the bot's chat that
  owns the item as a message from you (`orca agent send`: which item, the question and your answer word for word); the
  bot records it on the item and goes on, and the question leaves the list.
  **Open in Orca** stays as a fallback.
- **Bots.** One card per bot. Its chats — the Home chat and automation runs — are listed inside the card with their
  names and last activity; the card shows the most urgent of them. Workspaces a bot made for workers are ordinary
  nodes in their project.
- **Decision desk.** One decision at a time: ← → choose, Enter accept, C your own answer. The answer is recorded word for
  word and mailed back to the agent through Orca.
- **Pipeline passport.** Steps of a project's pipeline from "step" cards and, optionally, from a Markdown file in the
  project: what each step is made with, the owner's decision behind it, the last run. Each step lists its cards.
- **Token counter.** Tokens used today across all computers (from Orca's session history; Antigravity from its own
  local database, numbers only).
- **Readable names.** Suggests names like "Group · task" for workspaces, chats and tabs with random names; renames by
  itself only when you switch it on, with an undo log.
- **Accounts and limits.** Which subscription account each computer uses and how much of its limit window is left.
  Addresses are never shown; accounts are matched across computers by a short hash. A confirmed **Subscription** switch
  moves new launches to another account and resumes the sessions you pick.
- **Direction.** A plan file you point to (goal plus items) and, if you switch it on, a short model summary of where the
  work is heading.
- **Several computers.** On every other computer the same plugin runs as a **collector** and answers the canvas over
  Orca's own connection to that server — see [Several computers](#several-computers).

### Addons

Details, rules and settings: [docs/addons.md](docs/addons.md).

- **Morning digest.** Once a day a card in the feed: finished workers, what waits for you, what broke or got stuck,
  tokens and limits, newly deferred items. Free: built from the plugin's own data. On by default; the model recap is off.
- **Limit forecast and cost.** At the pace of the last hour, when each account runs out; a quiet "switch subscription"
  hint before it happens. The *Cost* panel shows tokens per workspace, PR and task; money only if you set a price.
- **Stuck agents.** A quiet grey mark with one reason: no activity, going in circles, repeated errors, context
  compactions. A permission request stays orange. Reads working sessions' history, read only.
- **Task and Report.** The dispatch text a worker got and its final report, next to its conversation.
- **Marks on images.** Outline places on a before/after image and send them to the agent in one Orca letter
  ([format](docs/cards.md#owner-marks-on-images)).
- **Workspace cleanup.** Finished workspaces on every computer, removed only after your confirmation and never with an
  agent or a terminal still open. Branches stay in git.

| Morning digest | Cost |
|---|---|
| ![Digest](docs/img/digest.png) | ![Cost](docs/img/cost.png) |
| **Stuck agents** | **Task and Report** |
| ![Stuck](docs/img/stuck.png) | ![Report](docs/img/report.png) |
| **Marks on images** | **Workspace cleanup** |
| ![Marks](docs/img/marks.png) | ![Cleanup](docs/img/cleanup.png) |

## Cards

Agents send cards by dropping a JSON file into the plugin's inbox folder (or by a request, for a development-loaded
plugin). Five types: decision, before and after, run result, pipeline step, deferred. The full format, ready to paste into
your agents' instructions: [docs/cards.md](docs/cards.md).

```sh
INBOX="$HOME/.local/share/swarm-graph/shows/inbox"   # Linux; macOS and Windows paths are in docs/cards.md
printf '%s' '{"type":"deferred","project":"Acme","title":"Dark icons","from":"me","by":"me","since":"2026-12-08","why":"After the release."}' > "$INBOX/x.tmp" && mv "$INBOX/x.tmp" "$INBOX/x.json"
```

## Settings

Orca → Settings → Plugins → Swarm Graph.

| Setting | Default | What it does |
|---|---|---|
| Language | auto | `auto` (Russian for a Russian system locale, otherwise English), `en`, `ru` |
| Open the canvas when Orca starts | on | once per Orca start |
| Canvas file | — | a `.swarm` file inside a workspace; empty — `.swarm-graph/` of the focused workspace |
| Direction: plan file or folder | — | Markdown with “Goal:” and a list |
| Direction: model summary | **off** | costs tokens; see [Security](#security) |
| Direction: summary model / period | claude-sonnet-5-5 / 15 min | |
| Readable names: rename automatically | **off** | without it names are only suggested |
| Polling while the canvas is open | 20 s | servers; local changes arrive as events |
| This computer’s name | — | label on the canvas |
| Collector only | off | for a server nobody looks at |
| Path to the orca CLI | — | found automatically |
| Cards: store folder | — | default per OS, see docs/cards.md |
| Cards: pipeline passports | — | JSON `{project: path to a passport file}` |
| Digest: morning card | on | free, from the plugin's own data |
| Digest: time | 09:00 | local time; on the first start that day if Orca was closed |
| Digest: model recap | **off** | costs tokens |
| Forecast: hint ahead of the reset (minutes) | 15 | 0 — on any lead |
| Cost: price per million tokens | — | empty — tokens only; e.g. `3 $` |
| Stuck: no activity / repeats / compactions / permission | 30 min / 4 / 3 / 10 min | thresholds of the stuck mark |
| Stuck: read the history of working sessions | on | read only (`agent read`); off — only "no activity" and permission requests |
| Cleanup: days without activity | 7 | |
| Cleanup: allow removal from another computer | **off** | on a collector: let another computer's canvas remove its workspaces |

**Personal settings file.** Put a `swarm.local.json` next to `orca-plugin.json` (git ignores it) to keep your own values
with your copy of the plugin. Its `settings` are written into Orca's plugin settings when the file changes; its `deploy`
section is the target of `scripts/deploy.sh`.

```json
{
  "settings": { "language": "en", "planPath": "/path/to/plans/", "localName": "laptop" },
  "deploy": { "env": "build-box", "ssh": "me@build-box.local", "key": "~/.ssh/id_ed25519", "remoteDir": "C:/orca-plugins/swarm-graph" }
}
```

## Several computers

Orca lets a canvas reach a plugin on a connected server only through `orca plugin dev request`, and that works only for
a plugin **loaded from a folder** (`orca plugin dev load`, key `local.swarm-graph`). So on each server:

1. Connect the server to your Orca as an environment (Orca's own SSH pairing).
2. Copy this folder there and load it: `orca plugin dev load <absolute path> --environment <server> --approve <fingerprint>`,
   then turn on *Collector only* in its settings. Or run `scripts/deploy.sh`: it copies the files over SSH, marks the copy
   as a collector, loads it with the server's own CLI and checks that it answers. Its target comes from `swarm.local.json`
   or `SG_ENV`, `SG_SSH`, `SG_SSH_KEY`, `SG_REMOTE_DIR`.

A collector returns sessions, token counts and accounts (as hashes, no addresses), and the cards its agents sent. It does
not poll others, rename anything or run the summary.

## Security

Swarm Graph is a `trusted-worker` plugin: its worker runs with your user's rights. Read this before approving.

**Orca access it asks for:** `workspace:read`, `workspace:write` (renaming workspaces, only when automatic renaming is on),
`agent:read`, `history:read` (token counts), `agent:launch` (the summary session and resuming sessions after a subscription
switch), `notifications:show` (only to say why the canvas could not be opened, so a failed click or start is never
silent; nothing else sends notifications), `storage:own`, `settings:own`, and the hook `agent.launch.before` (adds
`--tools "" --strict-mcp-config` to its own summary launch only).

**It also runs the `orca` CLI from its code**, which reaches further than the access list above. Every command goes
through an allow-list in [`src/sources.ts`](src/sources.ts); anything else is refused:

- read only: `worktree ps`, `environment list`, `bot list`, `bot item list`, `bot item show`, `bot chats`, `orchestration worker-list`, `orchestration run-show`,
  `orchestration inbox`, `orchestration task-list` (a worker's task and report), `terminal list`, `account list` (limit
  percentages; addresses are dropped), `agent read`, `agent list`, `search`, `workspace cleanup preview`;
- open a session on click: `worktree activate`, `terminal switch`, `bot chats open <chat> --bot <name> --focus` (a bot's chat);
- rename (display names only): `worktree set --display-name`, `chat rename`, `terminal rename`;
- `agent launch` only as `--agent claude --surface terminal --model …` (the summary session, off by default);
- `terminal close` only by a tab handle (the summary tab, or tabs you confirmed in a subscription switch);
- `account select` only inside a confirmed subscription switch;
- `orchestration send` only as `--from swarm-graph --type handoff`: your answer to an agent's card, or your marks on its
  images, sent when you press the button (to a bot also with `--chat`, when its chat does not take your answer);
- `agent send --id <chat> --text <answer>` only for your answer to a bot's question, sent when you press **Send** in
  *Waiting for you*;
- `worktree rm` only as `--worktree identity:…` with no other flags (no `--force`), only inside a cleanup you confirmed,
  after every rule is checked again;
- `plugin dev request local.swarm-graph` with fixed requests to collectors: `swarm.collect`, `swarm.cardsPull`,
  `swarm.image`, and the cleanup pair `swarm.cleanupScan`, `swarm.cleanupLocal` (a collector removes only when its own
  *Cleanup: allow removal from another computer* is on).

**Files it reads:** Orca's own data through the commands above; Antigravity's conversation databases
(`~/.gemini/antigravity*/conversations/*.db`, token numbers only); your plan and passport files; images named in cards.
**Files it writes:** its card store (`~/.local/share/swarm-graph/shows` or the OS equivalent: cards, digests, marks),
the canvas file. **Files it removes:** only working copies in a confirmed cleanup, through Orca's `worktree rm`.

**Network.** The plugin makes no network requests of its own. Servers are reached through Orca's existing connection.
Two opt-in features send data elsewhere: the model summary and the digest's model recap that uses it (new parts of
session conversations go to a Claude session, so to Anthropic, with no tools).

## Limitations

- A collector must be a development-loaded folder (see above); an installed plugin cannot answer another computer.
- The subscription switch works on this computer only: `account list` and `account select` do not take `--environment`.
  Orca chats (not terminal sessions) cannot be stopped by the plugin and are listed as untouched.
- Antigravity token counts read an undocumented database format; if it changes, those conversations are skipped.
- Tested on Linux with a Windows collector. macOS is untested.
- Code comments are partly in Russian.

## Uninstall

```sh
orca plugin uninstall purp1le.swarm-graph   # installed from GitHub
orca plugin dev unload local.swarm-graph    # loaded from a folder
```

Orca removes the plugin's files and approval. What the plugin made outside its folder stays; remove it by hand:

- **Card store** (cards, digests, marks, image copies, the agents' `inbox/`). If you set *Cards: store folder*
  (`showsDir`), delete that folder instead.
  ```sh
  rm -rf ~/.local/share/swarm-graph                    # Linux (or "$XDG_DATA_HOME/swarm-graph")
  rm -rf ~/Library/Application\ Support/swarm-graph    # macOS
  rmdir /s /q "%LOCALAPPDATA%\swarm-graph"             # Windows (cmd)
  ```
- **Canvas**: the `.swarm-graph/` folder in the workspace where the canvas was created
  (`rm -rf <workspace>/.swarm-graph`), or the `.swarm` file you named in *Canvas file*.
- **A collector set up with `scripts/deploy.sh`**: on that computer run `orca plugin dev unload local.swarm-graph`, then
  delete the folder it was copied to (`deploy.remoteDir` or `SG_REMOTE_DIR`).

## Development

```sh
orca plugin dev load .            # live reload
orca plugin test .                # tests (node test runner, Orca test kit)
orca plugin check .               # renders the panel scenarios, checks the editor
orca plugin validate .
orca plugin types . && bun install && bun run typecheck  # Orca typings into .orca/; TypeScript only for checking
python3 scripts/shots.py en       # README screenshots from demo data (needs bun and Chrome)
```

Interface strings live in one dictionary, [`src/strings.ts`](src/strings.ts) (`{ key: { en, ru } }`, sections merged into
`STRINGS`); code calls `t('key', { name })` from [`src/i18n.ts`](src/i18n.ts). Plurals: `{n|# item|# items}` in English,
`{n|# карточка|# карточки|# карточек}` in Russian. Write screenshots outside the plugin folder: any file written into it
restarts the worker of a development-loaded plugin.

Claude, Codex, Antigravity and Orca are names and marks of their owners. The shell marks in this plugin are simple
drawings of its own, not their logos. This project is not affiliated with any of them.

## License

[MIT](LICENSE) © purp1le. See [CHANGELOG.md](CHANGELOG.md).
