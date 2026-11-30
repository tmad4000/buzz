#!/bin/zsh
set -eu
umask 077
# Values are single-quoted by the native launcher. Remove only this launch file.
/bin/rm -f -- "$0"
mkdir -p "$workspace"
cd "$workspace"
zmodload zsh/system
: >> "$workspace/.checkout.lock"
zsystem flock -t 180 -f lock "$workspace/.checkout.lock"
if [[ ! -d source/.git ]]; then
  stage=$(mktemp -d "$workspace/checkout.XXXXXXXX")
  trap '/bin/rm -rf -- "$stage"' EXIT
  /usr/bin/git clone --depth=1 --branch mutable-buzz --single-branch https://github.com/tmad4000/buzz.git "$stage/source"
  /usr/bin/git -C "$stage/source" branch personal-base HEAD
  /usr/bin/git -C "$stage/source" switch -c personal
  /bin/mv -n "$stage/source" source
  rmdir "$stage"
  trap - EXIT
fi
zsystem flock -u "$lock"
cd source
if [[ "$action" == preview ]]; then
  exec /bin/bash desktop/mutable/preview.sh "$app"
fi
if [[ "$action" == patch ]]; then
  /usr/bin/git rev-parse --verify personal-base >/dev/null
  stage=$(mktemp -d "$workspace/export.XXXXXXXX")
  trap '/bin/rm -rf -- "$stage"' EXIT
  export GIT_INDEX_FILE="$stage/index"
  /usr/bin/git read-tree HEAD
  /usr/bin/git add -A -- .
  /usr/bin/git diff --cached --binary personal-base > "$stage/changes.patch"
  if [[ ! -s "$stage/changes.patch" ]]; then
    echo "There are no source changes to export."
    exit 0
  fi
  dest="$workspace/Buzz-changes-$(uuidgen).patch"
  /bin/mv "$stage/changes.patch" "$dest"
  /usr/bin/open -R "$dest"
  echo "Exported $dest"
  exit 0
fi
exec "$cli" --sandbox workspace-write -- "$request"
