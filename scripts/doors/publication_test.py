"""Disposable worktrees and a file-only origin. No GitHub credentials or network."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import publication as turn


class Fixture(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        seed = tempfile.TemporaryDirectory()
        cls.addClassCleanup(seed.cleanup)
        cls.seed = seed.name
        original = Path.cwd()
        os.chdir(seed.name)
        try:
            cls.seed_repo()
        finally:
            os.chdir(original)

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.addCleanup(os.chdir, Path.cwd())
        os.chdir(temp.name)
        shutil.copytree(self.seed, ".", dirs_exist_ok=True)
        turn.git("remote", "add", "origin", str(Path.cwd() / ".git/remote"))
        self.path = Path(".git/life-publication.json")
        self.cmd = [sys.executable, turn.__file__, "direct"]

    @classmethod
    def seed_repo(cls):
        # Avoid invoking the macOS developer-tool shim for every local fixture operation.
        git_dir = Path(turn.git("--exec-path"))
        if (git_dir / "git").is_file():
            os.environ["PATH"] = str(git_dir) + os.pathsep + os.environ["PATH"]
        os.environ.update(GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1",
                          GIT_AUTHOR_NAME="Test", GIT_COMMITTER_NAME="Test",
                          GIT_AUTHOR_EMAIL="test@example.test", GIT_COMMITTER_EMAIL="test@example.test")
        turn.git("init", "--template=", "-q", "-b", "topic")
        turn.git("init", "--template=", "-q", "--bare", ".git/remote")
        cls.base = cls.commit("base")
        turn.git("push", "-q", ".git/remote", "HEAD:main")
        cls.ready = cls.commit("docs")

    @staticmethod
    def commit(text, name="README.md"):
        Path(name).write_text(text)
        turn.git("add", name)
        turn.git("commit", "-qm", "test")
        return turn.git("rev-parse", "HEAD")


class Contention(Fixture):
    def test_refused_hook_releases_turn(self):
        first = self.ready
        hook = Path(".git/hooks/pre-push")
        hook.parent.mkdir(exist_ok=True)
        hook.write_text("#!/bin/sh\nexit 1\n")
        hook.chmod(0o755)
        with self.assertRaisesRegex(SystemExit, "Push refused"):
            turn.direct(self.path, dict(head=first, base=self.base), 1)
        self.assertFalse(self.path.exists())
        hook.unlink()
        # Both worktrees can now compete for the same turn.
        other = Path.cwd() / ".git/other"
        turn.git("worktree", "add", "-q", "--detach", str(other), self.base)
        turn.git("-C", str(other), "commit", "--allow-empty", "-qm", "second")
        self.path.write_text('{"phase":"preparing"}')
        with subprocess.Popen(self.cmd) as a, subprocess.Popen(self.cmd, cwd=other) as b:
            self.assertEqual(sorted([a.wait(), b.wait()]), [0, 1])
        if self.path.exists():
            self.assertEqual(json.loads(self.path.read_text())["phase"], "preparing")
        winner = turn.fetch_main()
        cwd = "." if winner == first else other
        subprocess.run(self.cmd, cwd=cwd, check=True)
        self.assertEqual(turn.fetch_main(), winner)


class Interruption(Fixture):
    def test_interrupted_confirmation(self):
        head = self.ready
        # Terminate the child after git push returns, before the confirmation fetch.
        code = """import os, publication as p
fetch = p.fetch_main
def confirm():
    p.fetch_main = lambda: os._exit(73)
    return fetch()
p.fetch_main = confirm
p.main('direct')"""
        result = subprocess.run([sys.executable, "-c", code],
                                env={**os.environ, "PYTHONPATH": str(Path(turn.__file__).parent)})
        self.assertEqual(result.returncode, 73)
        self.assertEqual(turn.fetch_main(), head)
        self.assertEqual(json.loads(self.path.read_text())["phase"], "publishing")
        with self.assertRaisesRegex(SystemExit, "Reconcile"):
            turn.main("direct")

    def test_outside_advance(self):
        head = self.ready
        def advance():
            other = self.commit("outside")
            turn.git("push", "-q", "origin", "HEAD:main")
            return other
        attempt = dict(head=head, base=self.base)
        with patch.object(turn, "fetch_main", advance):
            turn.direct(self.path, attempt, 1)
        self.assertNotEqual(turn.fetch_main(), head)


class Admission(Fixture):
    def test_guard(self):
        Path("dirty").touch()
        with self.assertRaisesRegex(SystemExit, "local changes"):
            turn.main("direct")
        Path("dirty").unlink()
        head = self.commit("production", "package.json")
        with self.assertRaises(subprocess.CalledProcessError):
            turn.direct(self.path, dict(head=head, base=self.base), 1)
        self.assertEqual(turn.fetch_main(), self.base)

    def test_landing(self):
        head = self.ready
        attempt = dict(head=head, base=self.base, phase="preparing", target="7")
        turn.git("push", "-q", "origin", "HEAD:topic")
        data = dict(state="OPEN", isCrossRepository=False, baseRefName="main",
                    headRefName="topic", headRefOid=head)
        original = turn.read
        def fake(*args):
            return json.dumps(data) if args[0] == "gh" else original(*args)
        with patch.object(turn, "read", fake), patch.object(turn, "DOOR", ("true",)):
            with patch.object(turn, "LAND_CHECK", ("false",)):
                with self.assertRaises(subprocess.CalledProcessError):
                    turn.prepare("7", attempt, 1)
            with patch.object(turn, "LAND_CHECK", ("sh", "-c", 'test "$HEAVY_LANE" = land')):
                turn.prepare("7", attempt, 1)
        self.assertEqual(turn.git("rev-parse", "origin/topic"), head)
        turn.record(self.path, attempt)
        with patch.dict(os.environ, LIFE_PUBLICATION_RECORD=str(self.path)):
            with self.assertRaisesRegex(SystemExit, "moved"):
                turn.mark("7", "main", head, head, attempt["tree"])
            turn.mark("7", "main", self.base, head, attempt["tree"])
            with self.assertRaisesRegex(SystemExit, "moved"):
                turn.mark("7", "main", self.base, head, attempt["tree"])
        with patch.object(os, "execvp", side_effect=RuntimeError("check-only")):
            with self.assertRaisesRegex(RuntimeError, "check-only"):
                turn.main("merge", "7", "--check-only")

    def test_landing_refuses_stale_target_changed_head_and_failed_precheck(self):
        head = self.ready
        turn.git("push", "-q", "origin", "HEAD:topic")
        data = dict(state="OPEN", isCrossRepository=False, baseRefName="main",
                    headRefName="topic", headRefOid=head)
        original = turn.read
        def fake(*args):
            return json.dumps(data) if args[0] == "gh" else original(*args)

        # Stale review evidence rejected by DOOR --check-only --ignore-base stops prepare before push.
        stale_attempt = dict(head=head, base=self.base, phase="preparing", target="7")
        with patch.object(turn, "read", fake), patch.object(turn, "DOOR", ("false",)):
            with self.assertRaises(subprocess.CalledProcessError):
                turn.prepare("7", stale_attempt, 1)

        # Advance origin/main ahead of topic: prepare must refuse without rebasing or pushing.
        other = Path.cwd() / ".git/other-main"
        turn.git("worktree", "add", "-q", "--detach", str(other), self.base)
        (other / "CHANGELOG.md").write_text("moved main\n")
        turn.git("-C", str(other), "add", "CHANGELOG.md")
        turn.git("-C", str(other), "commit", "-qm", "move main")
        moved_base = turn.git("-C", str(other), "rev-parse", "HEAD")
        turn.git("-C", str(other), "push", "-q", "origin", "HEAD:refs/heads/main")
        stale_target = dict(head=head, base=moved_base, phase="preparing", target="7")
        with patch.object(turn, "read", fake), patch.object(turn, "DOOR", ("true",)):
            with self.assertRaisesRegex(SystemExit, "behind origin/main"):
                turn.prepare("7", stale_target, 1)
        self.assertEqual(turn.git("rev-parse", "HEAD"), head)
        self.assertEqual(turn.git("rev-parse", "origin/topic"), head)

        # Changed local head (unpushed commit) is also refused before --land.
        newer = self.commit("local-only")
        changed_head = dict(head=newer, base=self.base, phase="preparing", target="7")
        with patch.object(turn, "read", fake), patch.object(turn, "DOOR", ("true",)):
            with self.assertRaisesRegex(SystemExit, "open same-repository PR"):
                turn.prepare("7", changed_head, 1)
        self.assertEqual(turn.git("rev-parse", "origin/topic"), head)


if __name__ == "__main__":
    unittest.main()
