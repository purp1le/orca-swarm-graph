# Addons: digest, forecast and cost, stuck agents, cleanup

**English** · [Русский](addons.ru.md)

Four parts of Swarm Graph that grew as separate addons. Each one is on by default where it costs nothing and only
reads; anything that costs tokens, money or removes files waits for your setting or your click. The fifth addon,
marks on card images, is described with the cards: [cards.md → Owner marks on images](cards.md#owner-marks-on-images).

Interface strings of all addons are in the shared dictionary [`src/strings.ts`](../src/strings.ts) (sections `dg.`,
`lc.`, `ab.`, `cl.`, `mk.`); the language is the plugin's *Language* setting. Screenshots: `python3 scripts/shots.py en|ru`.

## Morning digest

![Digest](img/digest.png)

Once a day the feed gets one **digest** card: what happened since the previous one.

| Row | From | Click |
|---|---|---|
| Workers: finished · working | canvas nodes; finished since the last digest | number — canvas, name — the node |
| Waiting for you | decision and "needs a look" cards without an answer, nodes with the orange mark | number — decision desk, row — card or node |
| Broken or stuck | computers without a connection, a collector with an error, stuck nodes, worse results in runs, answers that did not arrive | row — card or node |
| Tokens and limits | since the previous digest (the first one: today); limit windows from 70 % | the *Accounts* panel |
| Newly deferred | "deferred" cards that came in the period | number — feed filter, row — card |

Orange only in the latest digest and only while you are still needed: answered rows are struck through from live data.
Older digests stay in the feed as they were.

- Built by the plugin from its own data (swarm snapshot, cards, token history): no model, no cost, no notifications.
- *Digest: time* (09:00 local by default). If Orca was closed then — on its first start that day. At most once a day:
  the card id is `digest:YYYY-MM-DD`.
- *Digest: model recap* (**off** by default, costs tokens): adds the "course" lines of the Direction model summary; if
  the course is older than the previous digest, one extra summary pass runs and the card gets a new version.
- Stored in the same card store (`cards.jsonl`), append only. Agents cannot send a `digest` card: the type is not
  accepted from the inbox and an id with a colon is not allowed. Digests from other computers are not shown.
- A *Collector only* computer does not build a digest. *Digest: morning card* turns it off.

## Limit forecast and cost

![Cost](img/cost.png)

**Forecast.** The worker keeps samples of "how much is used" for each account and limit window (5 h, week), from this
computer and from collectors; rows are merged by the account's hash and the largest "used" wins. Samples live in the
plugin's storage (`limitSamples`, three hours), at most one every 2 minutes per series when nothing changed; a window
reset starts the series again.

The pace is the slope over the last hour and needs at least half an hour of samples. The *Accounts* panel starts with a
*Forecast* block: one line per account that is selected or spending now, about its tightest window — "at this pace
Claude runs out in ~2 h, resets in 3 h 10 min" (see the [Accounts screenshot](img/accounts.png)).

If a limit runs out before its reset by at least *Forecast: hint ahead of the reset (minutes)* (15 by default), a quiet
hint with the same sentence appears at the bottom of the canvas, with a "switch subscription" link. The link only opens
the *Subscription* panel with its confirmation window; the plugin switches nothing by itself.

**Cost of a result.**

- Workspace — all history sessions with its id, closed ones included (this computer: Orca's history; servers: two days
  of sessions from the collector). Without history — the sum over the canvas nodes.
- PR — when Orca knows the PR linked to the workspace (`linkedPR`, `linkedGitLabMR` on GitLab), workspaces of one PR
  are one row.
- Task — a node's session together with every worker it dispatched (by the canvas links).

The node bubble gets a *Cost* line (with workers · workspace · PR), skipping numbers already shown. The *Cost* panel
(button in the top bar) lists *Workspaces | Tasks* by size; a click shows the node. Money only when
*Cost: price per million tokens* is set (for example `3 $`); by default — tokens only.

No new CLI commands: everything comes from what the worker already reads (`account list`, `worktree ps`, session
history, collectors).

## Stuck agents, Task and Report

| Stuck | Report |
|---|---|
| ![Stuck](img/stuck.png) | ![Report](img/report.png) |

Read only. Nothing is written to agents and they are not woken up.

**Stuck.** A node gets a quiet "stuck" mark (grey, dashed, not orange) and its reason in one line: in the mark's
tooltip, the node bubble and the right panel.

| Sign | From | Reason |
|---|---|---|
| Working, but no activity for longer than N minutes | `updatedAt` from `worktree ps` | no activity 47 min |
| Going in circles: one or two actions alternate N times | `toolName` + `toolInput` trail from `worktree ps` between polls | the same thing 4 times — Bash: … |
| Going in circles: the same agent answer | `agent read` (last 60 entries) | the same thing 4 times — … |
| Tool errors in a row | `agent read` | 6 errors in a row (Bash) |
| Compacted its context many times | `agent read`: `/compact`, "continued from a previous conversation", "conversation compacted" | compacted its context 3 times |
| Waiting on a permission request | waiting with a tool call for longer than N minutes | waiting on a permission request for 26 min |

A permission request waits for a person, so that node stays **orange**; the reason is added to it. A coordinator that
watches its workers (`monitoring`) checks mail in a loop — that is not counted as a loop or as "no activity".

History is read for working sessions only when the session moved, at most once every 3 minutes per session and 6 per
pass (a pass every 2 minutes while the canvas or panel is open, otherwise every 10 minutes); on a server through
`agent read --environment`. *Stuck: read the history of working sessions* is on by default; off — only "no activity"
and permission requests.

The right panel has a filter *All · Waiting for you · Stuck*. Settings: *Stuck: no activity (minutes)* (30),
*Stuck: repeats before “going in circles”* (4), *Stuck: context compactions* (3),
*Stuck: waiting on a permission request (minutes)* (10).

**Task and Report.** A worker started by an Orca dispatch gets *Task* and *Report* tabs in its bubble and in the
conversation view.

- *Task* — the dispatch `spec` the worker was started with; *Report* — its final message (`worker_done`: subject, body,
  outcome, time, number of files) as Orca recorded it in the dispatch result.
- Read with one command: `orca orchestration task-list --run <run> --full [--environment <server>]`; `run` comes from the
  dispatch's `worker-list` row. The list is kept for 30 seconds. A task dispatched from here to a server is looked up on
  the server, then here.
- Long texts are folded: after 700 characters in the bubble, after 2400 in the conversation view.
- A session not started by a dispatch has no tabs.

## Workspace cleanup

![Cleanup](img/cleanup.png)

The *Cleanup* panel (broom button in the top bar) lists workspaces that look finished, on every computer.

**Finished means** a git workspace (not a folder) that, all at once:

- is not the main branch (`isMainWorktree`, the default branch, `main`, `master`) and is not pinned in Orca;
- has no live agent: every agent is `done` (or `idle`) and the workspace is not `working`; any unknown state counts as live;
- has **no open terminal**, even without an agent (Orca's terminal counts and `terminal list`);
- had no activity for longer than *Cleanup: days without activity* (7 by default): the latest of workspace activity,
  terminal output and agent movement;
- has an empty `git status` (untracked files included);
- is not protected by Orca's own cleanup rules (`orca workspace cleanup preview`, read only).

Everything else is in the folded *Leaving alone* list with its reason: live agent, open terminal, uncommitted changes
(number of files), unknown state (no folder, git did not answer, no stable address), Orca keeps it, pinned, main branch,
folder, active recently.

For each candidate: project, name, when it was last active, how it ended (first line of the agent's last answer, or the
last commit subject), folder size (a walk with a budget, otherwise "over …"), whether the branch is merged or the PR is
merged or closed when Orca knows it.

**How it removes.** Nothing is selected by default. *Remove selected…* opens a window with the list; without *Remove* in
that window nothing happens. Then for each selected workspace: a fresh scan and every rule again (the open terminals
are read again right before removal), and only if it still qualifies — `orca worktree rm --worktree identity:…` (no
`--force`, no `--delete-branch`): Orca closes its tabs and removes the working copy folder; the branch and commits stay in
git. The result per workspace: removed, already gone, left alone (why), not removed (Orca's error).

Allow-list: [`src/cleanup-allow.ts`](../src/cleanup-allow.ts) — `worktree rm` only by an `identity:…` address, no other
flags, and only inside a confirmed cleanup; `workspace cleanup` only as `preview`.

**Other computers.** The collector on that computer scans and removes, with the same rules, checked again there:
the canvas calls `orca plugin dev request local.swarm-graph swarm.cleanupScan … --environment <computer>` and
`… swarm.cleanupLocal --data '{"ids":["identity:…"],"idleDays":N}' --environment <computer>`.

Scanning is always allowed. **Removal requested from another computer is off by default**: the collector refuses with
*removal requested from another computer is off on “…”: turn on “Cleanup: allow removal from another computer” in the
Swarm Graph settings on that computer*. Turn on *Cleanup: allow removal from another computer* on a collector only if
you want to clean it from your main canvas. Like `card`, the collector's handlers can be called by any process of that
computer with access to `orca`; even then they remove only what passes every rule at that moment.
