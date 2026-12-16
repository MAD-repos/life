#!/bin/zsh
# try-dev.sh <mac|phone|both> <main revision> | stable [mac|phone|both] | check <mac|phone> <revision> | status
# The owner's on-demand personal build: a revision of main, before production verifies it, on his Mac, his iPhone or
# both, and back to stable (production) later. Builds come from a clean separate checkout, never the running one, with
# the same signing, symbols, drain, health probes and rollback as a release. A pinned target is skipped by
# tools/release-main.sh until `stable`. A change to stored data, its schema or the app, connector or relay contracts
# between the installed and the chosen revision blocks the install either way: a binary rollback cannot undo a write.
# Nothing here tags, publishes, writes the stable OTA feed, uploads to TestFlight or deploys a relay.
source ~/.zshrc >/dev/null 2>&1; set -o pipefail; unset GITHUB_TOKEN GH_TOKEN
REPO=${LIFE_RELEASE_REPO:-$HOME/Work/life}
ST=${LIFE_RELEASE_STATE:-$HOME/.local/state/life-release}; mkdir -p $ST/pin $ST/try
export REPO
LOG=$ST/release.log
say() { print -r -- "$(date '+%F %T') try-dev: $*" | tee -a $LOG; }
die() { say "$*"; exit 1 }
# Paths whose change makes a revision unsafe to swap to or back from without a separate, approved data conversion.
CONTRACT='^(packages/voice-db/(drizzle|src/schema)/|apps/server/src/[^ ]*/(store|stores|migrations?)/|apps/server/src/core/sqlite\.ts$|apps/server/src/wire/|apps/voice-server/openapi\.json$|apps/(push|web)-relay/|fixtures/wire/|docs/SCHEMA\.md$)'
: ${LIFE_TRY_MAC:='LIFE_RELEASE_REPO=$1 zsh $REPO/tools/build-and-swap.sh $2'}
: ${LIFE_TRY_PHONE:='bun run --cwd $REPO install:phone -- $2 $3'}

installed() { cat $ST/$1.installed 2>/dev/null || cat $ST/$1.released 2>/dev/null }

# Prints the contract paths that differ between two revisions; empty means compatible both ways.
risky() { git -C $REPO diff --name-only $1 $2 | grep -E $CONTRACT }

check() { # target, sha
  local from=$(installed $1)
  [[ -n $from ]] || die "$1: unknown installed revision; release it once through tools/release-main.sh first"
  local changed=$(risky $from $2)
  [[ -z $changed ]] || die "$1: blocked. ${from:0:9} -> ${2:0:9} changes stored data or a contract the other side reads:
$changed
Switching would leave data or a peer the other build may not read. Ask the owner before any data conversion."
  say "$1: ${from:0:9} -> ${2:0:9} keeps data and contracts compatible"
}

checkout() { # sha -> a clean separate checkout at it
  local dir=$ST/try/$1
  [[ -d $dir ]] || git -C $REPO worktree add -q --detach $dir $1 || return 1
  git -C $dir checkout -q --detach --force $1 && git -C $dir clean -qfdx -e node_modules -e .env || return 1
  cp $REPO/.env $dir/.env 2>/dev/null
  print $dir
}

lock() {
  mkdir $ST/lock 2>/dev/null || { kill -0 $(cat $ST/lock/pid 2>/dev/null) 2>/dev/null && die "a release is running; try again shortly"; rm -rf $ST/lock; mkdir $ST/lock || exit 1 }
  print $$ >$ST/lock/pid; trap 'rm -rf $ST/lock' EXIT
}

mac() { # sha -> builds and swaps; rolls back on a failed health check
  local dir; dir=$(checkout $1) || die "mac: could not prepare a checkout at ${1:0:9}"
  local out; out=$(zsh -c "$LIFE_TRY_MAC" try-dev $dir $1 2>&1); local rc=$?
  print -r -- $out | tail -3 >>$LOG
  (( rc == 0 )) && [[ $out == *SWAP_OK* ]]
}
phone() { zsh -c "$LIFE_TRY_PHONE" try-dev _ $1 ${2:-} >>$LOG 2>&1 }

install() { # targets..., sha, label
  local sha=$argv[-2] label=$argv[-1]; local targets=(${argv[1,-3]})
  for t in $targets; do check $t $sha; done
  lock
  # Both builds succeed before either device changes: the phone builds first, the Mac builds and only then swaps.
  if (( ${targets[(Ie)phone]} )); then phone $sha --no-install || die "phone: build of ${sha:0:9} failed; nothing installed"; fi
  if (( ${targets[(Ie)mac]} )); then
    mac $sha || die "mac: ${sha:0:9} failed; the previous build stays or was restored (see $LOG). Phone untouched."
    print $sha >$ST/mac.installed; say "mac: installed $label ${sha:0:9}"
  fi
  if (( ${targets[(Ie)phone]} )); then
    phone $sha || die "phone: install of ${sha:0:9} failed; the previous app stays on the phone"
    print $sha >$ST/phone.installed; say "phone: installed $label ${sha:0:9}"
  fi
}

targets_of() { case $1 in both|"") print mac phone ;; mac|phone) print $1 ;; *) die "targets: mac, phone or both" ;; esac }

git -C $REPO fetch -q origin +refs/heads/main:refs/remotes/origin/main +refs/heads/production:refs/remotes/origin/production || die "fetch failed"
case $1 in
mac|phone|both)
  [[ -n $2 ]] || die "usage: try-dev.sh $1 <main revision>"
  sha=$(git -C $REPO rev-parse --verify -q "$2^{commit}") || die "unknown revision $2"
  git -C $REPO merge-base --is-ancestor $sha origin/main || die "${sha:0:9} is not on main"
  T=($(targets_of $1))
  install $T $sha dev
  for t in $T; do print $sha >$ST/pin/$t; done ;;
stable)
  sha=$(git -C $REPO rev-parse origin/production)
  T=($(targets_of ${2:-both}))
  install $T $sha stable
  for t in $T; do rm -f $ST/pin/$t; print $sha >$ST/$t.released; done ;;
check)
  sha=$(git -C $REPO rev-parse --verify -q "$3^{commit}") || die "unknown revision $3"
  check $2 $sha ;;
status)
  for t in mac phone; do
    print -r -- "$t: installed $(installed $t | cut -c1-9)${$(cat $ST/pin/$t 2>/dev/null):+, pinned to dev $(cut -c1-9 $ST/pin/$t)}"
  done
  print "stable: $(git -C $REPO rev-parse --short origin/production)  main: $(git -C $REPO rev-parse --short origin/main)" ;;
*) print "usage: try-dev.sh <mac|phone|both> <rev> | stable [mac|phone|both] | check <mac|phone> <rev> | status"; exit 1 ;;
esac
