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
CONTRACT='^(packages/voice-db/(drizzle|src/(schema|migrations))/|apps/server/src/((.*/)?(stores?|migrations?)/|.*(schema|-store|-shape|migration)[^/]*\.ts$|core/sqlite\.ts$|records/|wire/|host/connector/)|apps/voice-server/(openapi\.json$|src/(store/|shared/wire\.ts$))|apps/(push|web)-relay/|fixtures/wire/|docs/SCHEMA\.md$)'
: ${LIFE_TRY_MAC:='LIFE_RELEASE_REPO=$1 zsh $REPO/tools/build-and-swap.sh $2'}
: ${LIFE_TRY_PHONE:='bun run --cwd $REPO install:phone -- $2 $3'}

baseline_rev() {
  if [[ -s $ST/$1.installed ]]; then
    cat $ST/$1.installed
  elif [[ $1 == phone && -s $ST/phone.published ]]; then
    cat $ST/phone.published
  elif [[ -s $ST/$1.released ]]; then
    cat $ST/$1.released
  fi
}

baseline_note() {
  if [[ -s $ST/$1.installed ]]; then
    print -r -- "installed"
  elif [[ $1 == phone ]]; then
    print -r -- "published, unconfirmed"
  else
    print -r -- "installed"
  fi
}

check() { # target, sha
  [[ $1 == mac || $1 == phone ]] || die "targets: mac or phone"
  local from=$(baseline_rev $1) note=$(baseline_note $1)
  [[ -n $from ]] || die "$1: unknown baseline revision; release it once through tools/release-main.sh first"
  local from_sha to_sha
  from_sha=$(git -C $REPO rev-parse --verify -q "${from}^{commit}") || die "$1: baseline revision '$from' could not be resolved; refusing switch"
  to_sha=$(git -C $REPO rev-parse --verify -q "${2}^{commit}") || die "$1: target revision '$2' could not be resolved; refusing switch"
  local diff_out
  diff_out=$(git -C $REPO diff --name-only "$from_sha" "$to_sha") || die "$1: could not diff ${from_sha:0:9}..${to_sha:0:9}; refusing switch"
  local changed="" grep_rc=0
  if [[ -n $diff_out ]]; then
    changed=$(print -r -- "$diff_out" | grep -E "$CONTRACT") || grep_rc=$?
    (( grep_rc <= 1 )) || die "$1: contract check failed (grep exited $grep_rc); refusing switch"
  fi
  local from_label=${from_sha:0:9}
  [[ $note == installed ]] || from_label+=" ($note)"
  [[ -z $changed ]] || die "$1: blocked. $from_label -> ${to_sha:0:9} changes stored data or a contract the other side reads:
$changed
Switching would leave data or a peer the other build may not read. Ask the owner before any data conversion."
  say "$1: $from_label -> ${to_sha:0:9} keeps data and contracts compatible"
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
  print $$ >$ST/lock/pid
  zshexit() { (( ZSH_SUBSHELL == 0 )) && rm -rf $ST/lock; }
  trap 'exit 130' INT
  trap 'exit 143' TERM
}

mac() { # sha -> builds and swaps; rolls back on a failed health check
  local dir; dir=$(checkout $1) || { say "mac: could not prepare a checkout at ${1:0:9}"; return 1 }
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
    local had_pin=0 prev_pin=""
    if [[ $label == dev ]]; then
      if [[ -f $ST/pin/mac ]]; then had_pin=1; prev_pin=$(<$ST/pin/mac); fi
      print -r -- "$sha" >$ST/pin/mac
    fi
    if ! mac $sha; then
      if [[ $label == dev ]]; then
        if (( had_pin )); then print -r -- "$prev_pin" >$ST/pin/mac; else rm -f $ST/pin/mac; fi
      fi
      die "mac: ${sha:0:9} failed; the previous build stays or was restored (see $LOG). Phone untouched."
    fi
    print -r -- "$sha" >$ST/mac.installed
    if [[ $label == stable ]]; then
      rm -f $ST/pin/mac
      print -r -- "$sha" >$ST/mac.released
    fi
    say "mac: installed $label ${sha:0:9}"
  fi
  if (( ${targets[(Ie)phone]} )); then
    local had_pin=0 prev_pin=""
    if [[ $label == dev ]]; then
      if [[ -f $ST/pin/phone ]]; then had_pin=1; prev_pin=$(<$ST/pin/phone); fi
      print -r -- "$sha" >$ST/pin/phone
    fi
    if ! phone $sha; then
      if [[ $label == dev ]]; then
        if (( had_pin )); then print -r -- "$prev_pin" >$ST/pin/phone; else rm -f $ST/pin/phone; fi
      fi
      die "phone: install of ${sha:0:9} failed; the previous app stays on the phone"
    fi
    print -r -- "$sha" >$ST/phone.installed
    if [[ $label == stable ]]; then
      rm -f $ST/pin/phone
      print -r -- "$sha" >$ST/phone.released
    fi
    say "phone: installed $label ${sha:0:9}"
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
  install $T $sha dev ;;
stable)
  sha=$(git -C $REPO rev-parse --verify -q "origin/production^{commit}") || die "unknown revision origin/production"
  T=($(targets_of ${2:-both}))
  install $T $sha stable ;;
check)
  [[ -n $2 && -n $3 ]] || die "usage: try-dev.sh check <mac|phone> <revision>"
  sha=$(git -C $REPO rev-parse --verify -q "$3^{commit}") || die "unknown revision $3"
  check $2 $sha ;;
status)
  for t in mac phone; do
    rev=$(baseline_rev $t)
    note=$(baseline_note $t)
    pin=$(cat $ST/pin/$t 2>/dev/null)
    if [[ -z $rev ]]; then
      print -r -- "$t: unknown${pin:+, pinned to dev ${pin:0:9}}"
    elif [[ $note == installed ]]; then
      print -r -- "$t: installed ${rev:0:9}${pin:+, pinned to dev ${pin:0:9}}"
    else
      print -r -- "$t: published ${rev:0:9} (unconfirmed)${pin:+, pinned to dev ${pin:0:9}}"
    fi
  done
  prod_short=$(git -C $REPO rev-parse --short --verify -q "origin/production^{commit}") || die "unknown revision origin/production"
  main_short=$(git -C $REPO rev-parse --short --verify -q "origin/main^{commit}") || die "unknown revision origin/main"
  print "stable: $prod_short  main: $main_short" ;;
*) print "usage: try-dev.sh <mac|phone|both> <rev> | stable [mac|phone|both] | check <mac|phone> <rev> | status"; exit 1 ;;
esac
