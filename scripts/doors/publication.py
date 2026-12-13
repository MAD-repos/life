"""Serialize participating main updates across worktrees, including the final check."""
import fcntl
import json
import os
from pathlib import Path
import subprocess
import sys
import uuid

ROOT = Path(__file__).resolve().parents[2]
LAND_CHECK = ("bun", "run", "check", "--unless-passed")
DOOR = ("bun", str(ROOT / "scripts/doors/merge-pr.ts"))


def read(*args):
    return subprocess.check_output(args, text=True).strip()


def git(*args):
    return read("git", *args)


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def record(path, data):
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(data) + "\n")
    temp.replace(path)


def fetch_main():
    git("fetch", "--quiet", "origin", "refs/heads/main:refs/remotes/origin/main")
    return git("rev-parse", "refs/remotes/origin/main")


def contains(base, head):
    return subprocess.run(["git", "merge-base", "--is-ancestor", base, head]).returncode == 0


def direct(path, attempt, fd):
    head, base = attempt["head"], attempt["base"]
    require(contains(base, head), "Refresh this branch on origin/main before pushing.")
    if head == base:
        print("Already on main.")
        return
    subprocess.run(["bun", str(ROOT / "scripts/gates/check-scope.ts"), "--direct"],
                   input=f"HEAD {head} refs/heads/main {base}\n", text=True, check=True)
    record(path, {**attempt, "phase": "publishing"})
    # A disconnected client can still have advanced main. Read the remote even on failure.
    pushed = subprocess.run(["git", "push", "origin", f"{head}:refs/heads/main"], pass_fds=(fd,))
    remote = fetch_main()
    if pushed.returncode == 1 and remote == base:
        path.unlink()
        raise SystemExit("Push refused. Main is unchanged.")
    require(contains(head, remote), f"Unconfirmed push. Reconcile {path} before retrying.")
    print(f"Verified {head} on origin/main")


def prepare(pr, attempt, fd):
    data = json.loads(read("gh", "pr", "view", pr, "--json",
                           "state,isCrossRepository,baseRefName,headRefName,headRefOid"))
    branch = data["headRefName"]
    head, base = attempt["head"], attempt["base"]
    require(data["state"] == "OPEN" and not data["isCrossRepository"]
            and data["baseRefName"] == "main" and branch != "main"
            and git("symbolic-ref", "--short", "HEAD") == branch and head == data["headRefOid"],
            "Expected the clean, current branch of an open same-repository PR targeting main.")
    require(head != base, "No change to land.")
    require(contains(base, head),
            "Branch is behind origin/main. Rebase/refresh, push and obtain a fresh ## Focused review before running tools/merge-pr.sh --land.")
    subprocess.run([*DOOR, pr, "--check-only", "--ignore-base"], check=True)
    # The exact reviewed head is already on the remote. Verify the tree without rewriting the branch.
    subprocess.run(LAND_CHECK,
                   env={**os.environ, "HEAVY_LANE": "land"}, check=True, pass_fds=(fd,))
    attempt.update(head=head, tree=git("rev-parse", f"{head}^{{tree}}"))


def publish(mode, pr, path, fd):
    if path.exists():
        old = json.loads(path.read_text())
        require(old.get("phase") == "preparing", f"Stop publication. Reconcile {path} first.")
    attempt = dict(pid=os.getpid(), start=read("ps", "-p", str(os.getpid()), "-o", "lstart="),
                   attempt=uuid.uuid4().hex, worktree=os.getcwd(), target=pr or "refs/heads/main",
                   phase="preparing", head=None, base=None, tree=None)
    if mode != "merge":
        require(not git("status", "--porcelain"), "Commit or set aside local changes first.")
        attempt.update(head=git("rev-parse", "HEAD"), tree=git("rev-parse", "HEAD^{tree}"),
                       base=fetch_main())
    record(path, attempt)
    if mode == "direct":
        direct(path, attempt, fd)
    else:
        if mode == "land":
            prepare(pr, attempt, fd)
            record(path, attempt)
        subprocess.run([*DOOR, pr], check=True, pass_fds=(fd,),
                       env={**os.environ, "LIFE_PUBLICATION_RECORD": str(path)})
    path.unlink()


def mark(pr, branch, base, head, tree):
    path = Path(os.environ["LIFE_PUBLICATION_RECORD"])
    attempt = json.loads(path.read_text())
    require(attempt["phase"] == "preparing" and attempt["target"] == pr
            and (not attempt.get("head") or (branch == "main" and attempt["head"] == head
                                         and attempt["base"] == base and attempt["tree"] == tree)),
            "Publication target moved during landing.")
    record(path, {**attempt, "base": base, "head": head, "tree": tree, "phase": "publishing"})


def main(mode, *args):
    if mode == "mark":
        return mark(*args)
    if mode == "merge" and "--check-only" in args:
        os.execvp("bun", [*DOOR, *args])
    if mode == "merge" and args[:1] == ("--land",):
        mode, args = "land", args[1:]
    require((mode == "direct" and not args) or
            (mode in ("merge", "land") and len(args) == 1 and args[0].isdecimal()),
            "Usage: tools/merge-pr.sh [--land] NUMBER or tools/push-main.sh")
    common = Path(git("rev-parse", "--path-format=absolute", "--git-common-dir"))
    with (common / "life-publication.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        path = common / "life-publication.json"
        publish(mode, args[0] if args else None, path, lock.fileno())


if __name__ == "__main__":
    try:
        main(*sys.argv[1:])
    except subprocess.CalledProcessError as error:
        sys.exit(error.returncode)
