#!/bin/sh
# A live demo of grove-herdr: the mockup's Grove in the open Herdr window.
#
#   scripts/demo.sh start [<dir>]   build a demo Grove workspace and project it
#   scripts/demo.sh stop  [<dir>]   close the demo's spaces (grove-herdr close --forget)
#
# <dir> defaults to $TMPDIR/grove-herdr-demo. The workspace has a Grove config, two repos
# and a Grove "checkout-retry" (a feature) whose Trees are real git worktrees (frontend 2 commits ahead of its
# upstream). The agents are stand-ins: shells that report a status the way agents do
# (OSC 7501) and then wait. Needs grove-herdr on PATH (npm link) and the Grove mods
# installed and shown (grove-herdr install; herdr-app do layout.switch --name grove).
set -eu

cmd=${1:-start}
dir=${2:-${TMPDIR:-/tmp}/grove-herdr-demo}
dir=${dir%/}
grove=${DEMO_GROVE:-checkout-retry}
root="$dir/groves/$grove"

agent() { # agent <space-id> <folder> <tab name> <status> <title>
  argv=$(printf '["sh","-c","printf %s; printf %s; exec sleep 86400"]' \
    "'\\\\033]0;$5\\\\007'" "'\\\\033]7501;state=$4:app=claude-code\\\\033\\\\\\\\'")
  herdr-app do tab.new "{\"space\":\"$1\",\"name\":\"$3\",\"folder\":\"$2\",\"argv\":$argv,\"focus\":false}" >/dev/null
}

ledger_id() { # ledger_id <key>  (root, or a Tree name)
  node -e '
    const l = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    const k = process.argv[2];
    process.stdout.write((k === "root" ? l.root_space_id : l.trees[k]) || "");
  ' "$root/.grove-herdr/projection.json" "$1"
}

case "$cmd" in
stop)
  grove-herdr close "$root" --forget
  exit 0
  ;;
start) ;;
*)
  echo "usage: $0 start|stop [<dir>]" >&2
  exit 2
  ;;
esac

if [ -f "$root/.grove-herdr/projection.json" ]; then
  echo "the demo is already projected; run: $0 stop $dir" >&2
  exit 1
fi

mkdir -p "$dir/.grove" "$dir/repos" "$dir/remotes" "$root/trees"
if [ ! -f "$dir/.grove/config.json" ]; then
  cat >"$dir/.grove/config.json" <<'JSON'
{
  "kind": "workspace",
  "schemaVersion": 3,
  "name": "grove-herdr-demo",
  "layout": {
    "repositories": "repos/{repo}",
    "trunks": "trunks/{trunk}",
    "groves": "groves/{grove}",
    "trees": "groves/{grove}/trees/{tree}",
    "archives": "archives/{grove}"
  },
  "conventions": { "branch": "{branchPrefix}{grove}", "tree": "{grove}@{repo}" }
}
JSON
fi
# The repos once per workspace; this Grove's Trees once per Grove.
for repo in frontend backend; do
  if [ ! -d "$dir/repos/$repo" ]; then
    git init -q --bare "$dir/remotes/$repo.git"
    git init -q -b main "$dir/repos/$repo"
    git -C "$dir/repos/$repo" -c user.name=demo -c user.email=demo@example.invalid commit -q --allow-empty -m "start $repo"
    git -C "$dir/repos/$repo" remote add origin "$dir/remotes/$repo.git"
    git -C "$dir/repos/$repo" push -q origin main
  fi
  if [ ! -d "$root/trees/$grove@$repo" ]; then
    git -C "$dir/repos/$repo" push -q origin main:$grove
    git -C "$dir/repos/$repo" fetch -q origin
    git -C "$dir/repos/$repo" worktree add -q -b $grove "$root/trees/$grove@$repo" origin/$grove
    if [ "$repo" = frontend ]; then
      for n in 1 2; do
        git -C "$root/trees/$grove@frontend" -c user.name=demo -c user.email=demo@example.invalid commit -q --allow-empty -m "retry logic, part $n"
      done
    fi
  fi
done

# Grove's record of the Grove: the mods show a Grove only when Grove has an active record.
if [ ! -f "$dir/.grove/groves/$grove.json" ]; then
  mkdir -p "$dir/.grove/groves"
  cat >"$dir/.grove/groves/$grove.json" <<JSON
{
  "kind": "grove",
  "schemaVersion": 3,
  "name": "$grove",
  "state": "active",
  "treeOrder": [
    { "repositoryId": "demo-frontend", "tree": "$grove@frontend" },
    { "repositoryId": "demo-backend", "tree": "$grove@backend" }
  ]
}
JSON
fi

grove-herdr open "$root"

agent "$(ledger_id "$grove@backend")" "$root/trees/$grove@backend" "Approve migration?" blocked "Approve migration?"
agent "$(ledger_id "$grove@frontend")" "$root/trees/$grove@frontend" "Port retry logic to v2" working "Port retry logic to v2"
agent "$(ledger_id root)" "$root" "Lead across repos" idle "Lead across repos"

echo
echo "demo Grove projected from $root"
echo "stop it with: $0 stop $dir"
