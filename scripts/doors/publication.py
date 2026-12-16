"""Serialize participating main updates across worktrees, after preparing candidate checks."""
import fcntl
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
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


def inspect_range(attempt, mode):
    subprocess.run(["bun", str(ROOT / "scripts/gates/outgoing.ts"), mode],
                   input=f"HEAD {attempt['head']} refs/heads/main {attempt['base']}\n", text=True, check=True)


def snapshot():
    require(not git("status", "--porcelain", "--untracked-files=normal"), "Commit or set aside local changes first.")
    return dict(head=git("rev-parse", "HEAD"), tree=git("rev-parse", "HEAD^{tree}"))


def direct(path, attempt, fd):
    head, base = attempt["head"], attempt["base"]
    require(contains(base, head), "Refresh this branch on origin/main before pushing.")
    if head == base:
        print("Already on main.")
        return
    inspect_range(attempt, "--direct")
    record(path, {**attempt, "phase": "publishing"})
    # A disconnected client can still have advanced main. Read the remote even on failure.
    pushed = subprocess.run(["git", "push", "origin", f"{head}:refs/heads/main"], pass_fds=(fd,),
                            env={**os.environ, "LIFE_PUSH_ATTEMPT": attempt["attempt"]})
    remote = fetch_main()
    if pushed.returncode == 1 and remote == base:
        path.unlink()
        raise SystemExit("Push refused. Main is unchanged.")
    require(contains(head, remote), f"Unconfirmed push. Reconcile {path} before retrying.")
    print(f"Verified {head} on origin/main")


def admit(pr, attempt):
    data = json.loads(read("gh", "pr", "view", pr, "--json",
                           "state,isCrossRepository,baseRefName,headRefName,headRefOid,isDraft,reviewDecision,labels,mergeable"))
    branch = data["headRefName"]
    head, base = attempt["head"], attempt["base"]
    require(data["state"] == "OPEN" and not data["isCrossRepository"]
            and data["baseRefName"] == "main" and branch != "main"
            and git("symbolic-ref", "--short", "HEAD") == branch and head == data["headRefOid"],
            "Expected the clean, current branch of an open same-repository PR targeting main.")
    require(not data.get("isDraft") and data.get("reviewDecision") not in ("CHANGES_REQUESTED", "REVIEW_REQUIRED")
            and not any(label["name"].lower() in ("hold", "do not merge", "do-not-merge") for label in data.get("labels", [])),
            "PR is on hold, draft or awaiting approval.")
    require(head != base, "No change to land.")
    if contains(base, head):
        return git("rev-parse", head + "^{tree}")
    merge = subprocess.run(["git", "merge-tree", "--write-tree", base, head], capture_output=True, text=True)
    require(data.get("mergeable") == "MERGEABLE" and merge.returncode == 0,
            "Branch is behind origin/main with conflicts or unconfirmed mergeability. Resolve or refresh and retry.")
    return merge.stdout.splitlines()[0]


def check_candidate(attempt, env):
    # A squash has one parent. The detached checkout writes proof to the shared Git directory.
    print("Main advanced. Checking the proposed squash in a detached checkout.", flush=True)
    candidate = git("commit-tree", attempt["candidateTree"], "-p", attempt["base"], "-m", "Check proposed squash")
    with tempfile.TemporaryDirectory(prefix="life-merge-") as directory:
        checkout = str(Path(directory) / "candidate")
        git("worktree", "add", "--quiet", "--detach", checkout, candidate)
        try:
            env = {**env, "LIFE_CODE_DIR": checkout, "LIFE_NO_HOSTED_PROOF": "1"}
            subprocess.run(["bun", "install", "--frozen-lockfile", "--ignore-scripts"], cwd=checkout, env=env, check=True)
            subprocess.run(LAND_CHECK, cwd=checkout, env=env, check=True)
        finally:
            git("worktree", "remove", "--force", checkout)


def prepare(pr, attempt):
    if pr:
        attempt["candidateTree"] = admit(pr, attempt)
        subprocess.run([*DOOR, pr, "--check-only", "--ignore-base"], check=True)
    else:
        require(contains(attempt["base"], attempt["head"]), "Refresh this branch on origin/main before pushing.")
        inspect_range(attempt, "--direct")
    env = {k: v for k, v in os.environ.items() if not k.startswith("LIFE_CHECK_") and k != "HEAVY_HELD"}
    env["HEAVY_LANE"] = "land"
    if pr and not contains(attempt["base"], attempt["head"]):
        check_candidate(attempt, env)
    else:
        subprocess.run(LAND_CHECK, env=env, check=True)


def reconcile_first(path):
    if path.exists():
        old = json.loads(path.read_text())
        require(old.get("phase") == "preparing", f"Stop publication. Reconcile {path} first.")


def publish(pr, path, lock):
    attempt = dict(pid=os.getpid(), start=read("ps", "-p", str(os.getpid()), "-o", "lstart="),
                   attempt=uuid.uuid4().hex, worktree=os.getcwd(), target=pr or "refs/heads/main",
                   phase="preparing", **snapshot(), base=fetch_main())
    fcntl.flock(lock, fcntl.LOCK_EX)
    reconcile_first(path)
    fcntl.flock(lock, fcntl.LOCK_UN)
    if not pr and attempt["base"] == attempt["head"]:
        print("Already on main.")
        return
    prepare(pr, attempt)
    fcntl.flock(lock, fcntl.LOCK_EX)
    reconcile_first(path)
    require(fetch_main() == attempt["base"] and snapshot() == {k: attempt[k] for k in ("head", "tree")},
            "Publication target moved during checks. Refresh and reassess.")
    if pr:
        require(admit(pr, attempt) == attempt["candidateTree"], "Merged tree changed during checks.")
        # The merge command verifies candidate proof. Scrub every original commit here.
        inspect_range(attempt, "--pr")
    else:
        inspect_range(attempt, "--proof")
    record(path, attempt)
    if pr:
        subprocess.run([*DOOR, pr], check=True, pass_fds=(lock.fileno(),),
                       env={**os.environ, "LIFE_PUBLICATION_RECORD": str(path)})
    else:
        direct(path, attempt, lock.fileno())
    path.unlink()


def mark(pr, branch, base, head, tree):
    path = Path(os.environ["LIFE_PUBLICATION_RECORD"])
    attempt = json.loads(path.read_text())
    require(attempt["phase"] == "preparing" and attempt["target"] == pr
            and branch == "main" and attempt["head"] == head
            and attempt["base"] == base and attempt["candidateTree"] == tree,
            "Publication target moved during landing.")
    record(path, {**attempt, "base": base, "head": head, "tree": tree, "phase": "publishing"})


def main(mode, *args):
    if mode == "mark":
        return mark(*args)
    if mode == "merge" and "--check-only" in args:
        os.execvp("bun", [*DOOR, *args])
    require((mode == "direct" and not args) or
            (mode == "merge" and len(args) == 1 and args[0].isdecimal()),
            "Usage: tools/merge-pr.sh NUMBER or tools/push-main.sh")
    common = Path(git("rev-parse", "--path-format=absolute", "--git-common-dir"))
    with (common / "life-publication.lock").open("a") as lock:
        path = common / "life-publication.json"
        publish(args[0] if args else None, path, lock)


if __name__ == "__main__":
    try:
        main(*sys.argv[1:])
    except subprocess.CalledProcessError as error:
        sys.exit(error.returncode)
