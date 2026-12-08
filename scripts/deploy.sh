#!/usr/bin/env bash
# Copy this plugin to another computer over SSH and (re)load it there as a dev plugin in "collector only" mode.
# The remote Orca must be reachable from this one as an SSH environment, so its sessions show up on the canvas.
#
#   scripts/deploy.sh                 deploy to the target below
#   scripts/deploy.sh --approve <fp>  when the remote Orca asks to approve new permissions
#
# Target — from the "deploy" section of swarm.local.json (not tracked by git) or from environment variables:
#   SG_ENV         Orca environment name of that computer (also the collector's display name)
#   SG_SSH         user@host
#   SG_SSH_KEY     private key path (optional; ssh defaults otherwise)
#   SG_REMOTE_DIR  plugin folder on that computer, e.g. C:/orca-plugins/swarm-graph or /srv/orca-plugins/swarm-graph
#   SG_REMOTE_OS   windows | posix (default: windows if SG_REMOTE_DIR looks like C:/…)
#
#   swarm.local.json:  { "deploy": { "env": "build-box", "ssh": "me@build-box.local", "key": "~/.ssh/id_ed25519",
#                                    "remoteDir": "C:/orca-plugins/swarm-graph" } }
set -euo pipefail
cd "$(dirname "$0")/.."

cfg() { # cfg <key> — value from swarm.local.json → deploy.<key>, empty if missing
  [[ -f swarm.local.json ]] || return 0
  python3 -c 'import json,sys; d=json.load(open("swarm.local.json")).get("deploy") or {}; v=d.get(sys.argv[1]); print(v if isinstance(v,str) else "")' "$1"
}
ENV_NAME="${SG_ENV:-$(cfg env)}"
SSH_TARGET="${SG_SSH:-$(cfg ssh)}"
SSH_KEY="${SG_SSH_KEY:-$(cfg key)}"
REMOTE_DIR="${SG_REMOTE_DIR:-$(cfg remoteDir)}"
REMOTE_OS="${SG_REMOTE_OS:-$(cfg os)}"
ORCA="${ORCA_CLI:-orca}"
SSH_KEY="${SSH_KEY/#\~/$HOME}"

if [[ -z "$ENV_NAME" || -z "$SSH_TARGET" || -z "$REMOTE_DIR" ]]; then
  echo "No deploy target. Set SG_ENV, SG_SSH and SG_REMOTE_DIR, or add a \"deploy\" section to swarm.local.json (see the top of this script)." >&2
  exit 2
fi
if [[ -z "$REMOTE_OS" ]]; then
  if [[ "$REMOTE_DIR" =~ ^[A-Za-z]: ]]; then REMOTE_OS=windows; else REMOTE_OS=posix; fi
fi
APPROVE=()
if [[ "${1:-}" == "--approve" && -n "${2:-}" ]]; then APPROVE=(--approve "$2"); fi

SSH_OPTS=(-o BatchMode=yes -o LogLevel=ERROR)
if [[ -n "$SSH_KEY" ]]; then SSH_OPTS+=(-i "$SSH_KEY" -o IdentitiesOnly=yes); fi
ssh_run() { ssh "${SSH_OPTS[@]}" "$SSH_TARGET" "$@"; }

# Plugin files only: tracked plus new non-ignored files. swarm.local.json, canvases and node_modules are ignored by git.
mapfile -d '' FILES < <(git ls-files -z --cached --others --exclude-standard | grep -zv -e '^docs/img/' -e '^node_modules/' -e '^bun.lock$')
echo "→ ${#FILES[@]} files to ${SSH_TARGET}:${REMOTE_DIR}"
if [[ "$REMOTE_OS" == windows ]]; then
  WIN_DIR="${REMOTE_DIR//\//\\}"
  tar -cf - "${FILES[@]}" | ssh_run "cmd /c \"if not exist ${WIN_DIR} mkdir ${WIN_DIR}\" && tar -xf - -C ${REMOTE_DIR} && echo ${ENV_NAME}> ${WIN_DIR}\\collector-only"
  LOAD_DIR="$WIN_DIR"
else
  tar -cf - "${FILES[@]}" | ssh_run "mkdir -p '${REMOTE_DIR}' && tar -xf - -C '${REMOTE_DIR}' && printf '%s\n' '${ENV_NAME}' > '${REMOTE_DIR}/collector-only'"
  LOAD_DIR="$REMOTE_DIR"
fi

echo "→ loading into Orca on ${ENV_NAME}"
# The remote folder is loaded by the remote computer's own CLI (a local CLI does not accept a remote path).
set +e
OUT=$(ssh_run "orca plugin dev load ${LOAD_DIR} ${APPROVE[*]} --json" 2>&1)
RC=$?
set -e
if grep -q '"approval_required"\|"approval_stale"' <<<"$OUT"; then
  FP=$(grep -o 'ap1-[0-9a-f]*' <<<"$OUT" | head -1)
  echo "Orca on ${ENV_NAME} asks for approval (first install or new permissions). What the plugin gets:"
  python3 -c 'import json,sys; print(json.loads(sys.argv[1])["error"]["message"])' "$OUT" 2>/dev/null | sed -n '2,12p'
  echo "Run again: scripts/deploy.sh --approve $FP"
  exit 3
elif [[ $RC -ne 0 ]]; then
  echo "$OUT" | head -c 600; echo
  exit $RC
fi
# A loaded folder reloads by itself when files change; reload explicitly just in case.
ssh_run "orca plugin dev reload ${LOAD_DIR} --json" >/dev/null 2>&1 || true
sleep 3
"$ORCA" plugin dev request local.swarm-graph swarm.collect --data '{}' --environment "$ENV_NAME" --timeout-ms 60000 --json \
  | python3 -c 'import json,sys; d=json.load(sys.stdin); r=d["result"]["result"]; print("✓ collector answers:", r["platform"], "· accounts", len(r["accounts"]), "· sessions", len(r["sessions"]))'
