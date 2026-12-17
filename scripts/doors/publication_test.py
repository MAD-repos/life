"""Disposable worktrees and a file-only origin. No GitHub credentials or network."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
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
        env_patch = patch.dict(os.environ, {"LIFE_DOOR_MEASURE": "0", "LIFE_DOOR_CHECK": "0"})
        env_patch.start()
        self.addCleanup(env_patch.stop)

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
        os.environ["LIFE_OWNER_DATA_DIR"]=str(Path.cwd() / ".git/empty-data")
        Path("scripts/gates").mkdir(parents=True)
        Path("scripts/gates/scrub-check.ts").write_text(f'import {{scrub}} from "{turn.ROOT}/scripts/gates/scrub-check.ts"; await scrub(Bun.argv.slice(2));')
        Path(".claude/skills").mkdir(parents=True)
        Path(".claude/skills/.keep").touch()
        Path(".gitignore").write_text("derived/\n.build/\n")
        Path("package.json").write_text(json.dumps({"scripts": {"check": f"bun {turn.ROOT}/scripts/gates/check.ts"}}))
        turn.git("add", ".")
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
            turn.direct(self.path, dict(head=first, base=self.base, attempt="test"), 1)
        self.assertFalse(self.path.exists())
        hook.unlink()
        # Both worktrees can now compete for the same turn.
        other = Path.cwd() / ".git/other"
        turn.git("worktree", "add", "-q", "--detach", str(other), self.base)
        (other / "README.md").write_text("other")
        turn.git("-C", str(other), "commit", "-qam", "second")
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
direct = p.direct
def interrupted(*args):
    p.fetch = lambda branch: os._exit(73)
    direct(*args)
p.direct = interrupted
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
        def advance(branch="main"):
            other = self.commit("outside")
            turn.git("push", "-q", "origin", "HEAD:main")
            return other
        attempt = dict(head=head, base=self.base, attempt="test")
        with patch.object(turn, "fetch", advance):
            turn.direct(self.path, attempt, 1)
        self.assertNotEqual(turn.fetch_main(), head)


class Admission(Fixture):
    def test_outgoing_ref_and_history(self):
        script = ["bun", str(turn.ROOT / "scripts/gates/outgoing.ts")]
        zero = "0" * 40
        def check(lines, ok=False, mode=()):
            result = subprocess.run([*script, *mode], input="\n".join(lines)+"\n",
                                    text=True, capture_output=True)
            self.assertEqual(result.returncode == 0, ok, result.stderr)
        turn.fetch_main()
        leak = self.commit("sk-" + "z" * 30)
        clean = self.commit("reverted")
        turn.git("checkout", "-q", "--detach", self.ready)
        Path("README.md").write_text("unrelated dirty checkout")
        topic = f"topic {self.ready} refs/heads/topic {zero}"
        check([topic, f"second {leak} refs/heads/b {self.ready}"])
        check([f"second {clean} refs/heads/c {zero}"])
        check([f"tag {leak} refs/tags/v1 {zero}"])
        check([topic, f"(delete) {zero} refs/heads/old {self.base}"], True)
        check([f"(delete) {zero} refs/heads/main {self.base}"])
        check([f"HEAD {self.ready} refs/heads/main {self.base}"])
        check([f"HEAD {self.ready} refs/heads/main {self.base}"], True, ["--direct"])

    def test_no_hook_and_no_proof_cannot_publish(self):
        with patch.object(turn, "LAND_CHECK", ("true",)):
            with self.assertRaises(subprocess.CalledProcessError):
                turn.main("direct")
        self.assertEqual(turn.fetch_main(), self.base)

    def test_refuse_forks_drafts_and_holds(self):
        for change in [{"isCrossRepository": True}, {"isDraft": True},
                       {"reviewDecision": "CHANGES_REQUESTED"}, {"labels": [{"name": "hold"}]}]:
            original = turn.read
            data = dict(state="OPEN", isCrossRepository=False, baseRefName="main", headRefName="topic", headRefOid=self.ready)
            data.update(change)
            def fake(*args):
                return json.dumps(data) if args[0] == "gh" else original(*args)
            with patch.object(turn, "read", fake), self.assertRaises(SystemExit):
                turn.main("merge", "7")
            self.assertFalse(self.path.exists())

    def test_guard(self):
        Path("dirty").touch()
        with self.assertRaisesRegex(SystemExit, "local changes"):
            turn.main("direct")
        Path("dirty").unlink()
        head = self.commit("production", "package.json")
        with self.assertRaises(subprocess.CalledProcessError):
            turn.direct(self.path, dict(head=head, base=self.base), 1)
        self.assertEqual(turn.fetch_main(), self.base)

    def test_main_admits_on_review_without_landing_check(self):
        head = self.ready
        attempt = dict(head=head, base=self.base, tree=turn.git("rev-parse", "HEAD^{tree}"), phase="preparing", target="7", branch="main")
        data = dict(state="OPEN", isCrossRepository=False, baseRefName="main",
                    headRefName="topic", headRefOid=head)
        original = turn.read
        def fake(*args):
            return json.dumps(data) if args[0] == "gh" else original(*args)
        door = ("sh", "-c", 'printf "%s " "$@" > .git/door-args', "door")
        with patch.object(turn, "read", fake), patch.object(turn, "DOOR", door):
            with patch.object(turn, "LAND_CHECK", ("false",)):
                turn.prepare("7", attempt, "main")
        self.assertEqual(Path(".git/door-args").read_text(), "7 --check-only ")
        # A main PR never lands on production, and a production PR never on main.
        data["baseRefName"] = "production"
        with patch.object(turn, "read", fake), self.assertRaisesRegex(SystemExit, "targeting main"):
            turn.prepare("7", attempt, "main")
        Path(turn.common_dir() / "life-admissions-paused").touch()
        data["baseRefName"] = "main"
        with patch.object(turn, "read", fake), self.assertRaisesRegex(SystemExit, "paused"):
            turn.main("merge", "7")
        Path(turn.common_dir() / "life-admissions-paused").unlink()

    def test_landing(self):
        head = self.ready
        attempt = dict(head=head, base=self.base, tree=turn.git("rev-parse", "HEAD^{tree}"), phase="preparing", target="7", branch="main")
        turn.git("push", "-q", "origin", "HEAD:topic")
        data = dict(state="OPEN", isCrossRepository=False, baseRefName="production",
                    headRefName="topic", headRefOid=head)
        original = turn.read
        def fake(*args):
            return json.dumps(data) if args[0] == "gh" else original(*args)
        with patch.object(turn, "read", fake), patch.object(turn, "DOOR", ("true",)):
            with patch.object(turn, "LAND_CHECK", ("false",)):
                with self.assertRaises(subprocess.CalledProcessError):
                    turn.prepare("7", attempt, "production")
            with patch.object(turn, "LAND_CHECK", ("sh", "-c", 'test "$HEAVY_LANE" = land')):
                turn.prepare("7", attempt, "production")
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

    def test_same_file_candidate_is_checked_and_pinned(self):
        shared = self.commit("first\nunchanged\nlast\n")
        head = self.commit("topic\nunchanged\nlast\n")
        turn.git("checkout", "-q", "--detach", shared)
        base = self.commit("first\nunchanged\nmain\n")
        turn.git("push", "-q", "origin", "HEAD:main")
        turn.git("checkout", "-q", "topic")
        attempt = dict(**turn.snapshot(), base=base, phase="preparing", target="7", branch="main")
        expected = turn.git("merge-tree", "--write-tree", base, head)
        self.assertNotEqual(attempt["tree"], expected)
        data = dict(state="OPEN", isCrossRepository=False, baseRefName="production",
                    headRefName="topic", headRefOid=head, mergeable="MERGEABLE")
        original = turn.read
        def fake(*args):
            return json.dumps(data) if args[0] == "gh" else original(*args)
        before = turn.git("worktree", "list", "--porcelain")
        with patch.object(turn, "read", fake), patch.object(turn, "DOOR", ("true",)):
            with patch.object(turn, "LAND_CHECK", ("false",)):
                with self.assertRaises(subprocess.CalledProcessError):
                    turn.prepare("7", attempt, "production")
            self.assertEqual(turn.git("worktree", "list", "--porcelain"), before)
            turn.prepare("7", attempt, "production")
        proof = Path(".git/life-check-passed").read_text()
        self.assertIn(expected + " v2=", proof)
        self.assertNotIn(attempt["tree"] + " v2=", proof)
        self.assertEqual(turn.git("worktree", "list", "--porcelain"), before)
        self.assertEqual(turn.git("rev-parse", "HEAD"), head)
        turn.record(self.path, attempt)
        with patch.dict(os.environ, LIFE_PUBLICATION_RECORD=str(self.path)):
            with self.assertRaisesRegex(SystemExit, "moved"):
                turn.mark("7", "main", base, head, attempt["tree"])
            turn.mark("7", "main", base, head, expected)
        self.assertEqual(json.loads(self.path.read_text())["tree"], expected)

    def test_landing_refuses_stale_target_changed_head_and_failed_precheck(self):
        head = self.ready
        turn.git("push", "-q", "origin", "HEAD:topic")
        data = dict(state="OPEN", isCrossRepository=False, baseRefName="main",
                    headRefName="topic", headRefOid=head)
        original = turn.read
        def fake(*args):
            return json.dumps(data) if args[0] == "gh" else original(*args)

        # Stale review evidence rejected by DOOR --check-only --ignore-base stops prepare before push.
        stale_attempt = dict(head=head, base=self.base, tree=turn.git("rev-parse", "HEAD^{tree}"), phase="preparing", target="7", branch="main")
        with patch.object(turn, "read", fake), patch.object(turn, "DOOR", ("false",)):
            with self.assertRaises(subprocess.CalledProcessError):
                turn.prepare("7", stale_attempt)

        # Advance origin/main on an unrelated file: prepare allows mergeable PRs, refuses conflicting/unknown.
        other = Path.cwd() / ".git/other-main"
        turn.git("worktree", "add", "-q", "--detach", str(other), self.base)
        (other / "CHANGELOG.md").write_text("moved main\n")
        turn.git("-C", str(other), "add", "CHANGELOG.md")
        turn.git("-C", str(other), "commit", "-qm", "move main")
        moved_base = turn.git("-C", str(other), "rev-parse", "HEAD")
        turn.git("-C", str(other), "push", "-q", "origin", "HEAD:refs/heads/main")
        stale_target = dict(head=head, base=moved_base, phase="preparing", target="7", branch="main")
        with patch.object(turn, "read", fake), patch.object(turn, "DOOR", ("true",)):
            with self.assertRaisesRegex(SystemExit, "behind origin/main"):
                turn.prepare("7", stale_target)
        data["mergeable"] = "CONFLICTING"
        with patch.object(turn, "read", fake), patch.object(turn, "DOOR", ("true",)):
            with self.assertRaisesRegex(SystemExit, "behind origin/main"):
                turn.prepare("7", stale_target)
        data["mergeable"] = "MERGEABLE"
        with patch.object(turn, "read", fake), patch.object(turn, "DOOR", ("true",)), patch.object(turn, "LAND_CHECK", ("true",)):
            turn.prepare("7", stale_target)
        # Conflicting edit on main is still refused even when GitHub says MERGEABLE.
        (other / "README.md").write_text("main edit\n")
        turn.git("-C", str(other), "add", "README.md")
        turn.git("-C", str(other), "commit", "-qm", "overlap main")
        overlap_base = turn.git("-C", str(other), "rev-parse", "HEAD")
        turn.git("-C", str(other), "push", "-q", "origin", "HEAD:refs/heads/main")
        with patch.object(turn, "read", fake), patch.object(turn, "DOOR", ("true",)):
            with self.assertRaisesRegex(SystemExit, "behind origin/main"):
                turn.prepare("7", dict(head=head, base=overlap_base, phase="preparing", target="7", branch="main"))
        self.assertEqual(turn.git("rev-parse", "HEAD"), head)
        self.assertEqual(turn.git("rev-parse", "origin/topic"), head)

        # Changed local head (unpushed commit) is also refused before publication.
        newer = self.commit("local-only")
        changed_head = dict(head=newer, base=self.base, tree=turn.git("rev-parse", "HEAD^{tree}"), phase="preparing", target="7", branch="main")
        with patch.object(turn, "read", fake), patch.object(turn, "DOOR", ("true",)):
            with self.assertRaisesRegex(SystemExit, "open same-repository PR"):
                turn.prepare("7", changed_head)
        self.assertEqual(turn.git("rev-parse", "origin/topic"), head)

    def test_door_measure_trigger_runs_detached_after_lock_release(self):
        # Parses verified squash SHA from merge-pr.ts's stable verification line only.
        squash_a = "a" * 40
        squash_b = "b" * 40
        self.assertEqual(
            turn.parse_landed_sha(
                json.dumps({"sha": squash_a, "merged": True})
                + f"\nVerified remote squash {squash_a} on origin/main for #7\n"
            ),
            squash_a,
        )
        self.assertEqual(
            turn.parse_landed_sha(f"Verified remote squash {squash_b} on origin/main for #7\n"),
            squash_b,
        )
        self.assertIsNone(turn.parse_landed_sha(json.dumps({"sha": squash_a, "merged": True})))
        self.assertIsNone(turn.parse_landed_sha("unrelated output"))

        head = self.ready
        marker = Path.cwd() / ".git/measure-probe.json"
        lock_path, _ = turn.files_of("main")
        probe = Path.cwd() / ".git/measure-probe.py"
        probe.write_text(
            "import fcntl, json, os, pathlib, sys\n"
            "lock_file = pathlib.Path(sys.argv[1])\n"
            "marker = pathlib.Path(sys.argv[2])\n"
            "with lock_file.open('a') as f:\n"
            "    try:\n"
            "        fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)\n"
            "        lock_free = True\n"
            "        fcntl.flock(f, fcntl.LOCK_UN)\n"
            "    except BlockingIOError:\n"
            "        lock_free = False\n"
            "marker.write_text(json.dumps({\n"
            "    'args': sys.argv[3:],\n"
            "    'cwd': os.getcwd(),\n"
            "    'lock_free': lock_free,\n"
            "    'has_pub_record': 'LIFE_PUBLICATION_RECORD' in os.environ,\n"
            "    'has_heavy_lane': 'HEAVY_LANE' in os.environ,\n"
            "}))\n"
            "sys.exit(42)\n"
        )
        measure_cmd = (sys.executable, str(probe), str(lock_path), str(marker))

        def wait_marker():
            for _ in range(100):
                if marker.exists() and marker.read_text().strip():
                    return json.loads(marker.read_text())
                time.sleep(0.05)
            self.fail("detached measure probe did not write marker")

        # 1. PR squash landing on main: captures exact squash SHA, runs detached from common dir after lock release, ignores exit code 42.
        data = dict(state="OPEN", isCrossRepository=False, baseRefName="main", headRefName="topic", headRefOid=head)
        original_read = turn.read
        def fake_read(*args):
            return json.dumps(data) if args[0] == "gh" else original_read(*args)
        door_script = Path.cwd() / ".git/fake-door.py"
        door_script.write_text(
            "import sys\n"
            "if '--check-only' in sys.argv:\n"
            "    sys.exit(0)\n"
            f"print('Verified remote squash {squash_a} on origin/main for #7')\n"
        )
        env_clean = {k: v for k, v in os.environ.items() if k != "LIFE_DOOR_MEASURE"}
        with (
            patch.dict(os.environ, env_clean, clear=True),
            patch.object(turn, "read", fake_read),
            patch.object(turn, "DOOR", (sys.executable, str(door_script))),
            patch.object(turn, "DOOR_MEASURE", measure_cmd),
        ):
            turn.main("merge", "7")
        got = wait_marker()
        self.assertTrue(got["lock_free"])
        self.assertFalse(got["has_pub_record"])
        self.assertFalse(got["has_heavy_lane"])
        self.assertEqual(Path(got["cwd"]).resolve(), turn.common_dir().resolve())
        self.assertEqual(got["args"][:4], ["--target", "7", "--sha", squash_a])
        self.assertNotIn("--base", got["args"])
        marker.unlink()

        # 2. PR targeting production does not trigger post-land measurement.
        turn.git("push", "-q", "origin", f"{self.base}:refs/heads/production")
        prod_data = {**data, "baseRefName": "production"}
        def fake_prod_read(*args):
            return json.dumps(prod_data) if args[0] == "gh" else original_read(*args)
        with (
            patch.dict(os.environ, env_clean, clear=True),
            patch.object(turn, "read", fake_prod_read),
            patch.object(turn, "DOOR", (sys.executable, str(door_script))),
            patch.object(turn, "LAND_CHECK", ("true",)),
            patch.object(turn, "DOOR_MEASURE", measure_cmd),
        ):
            turn.main("merge", "7")
        time.sleep(0.1)
        self.assertFalse(marker.exists())

        # 3. Off switch file suppresses trigger.
        off_file = turn.common_dir() / "life-door" / "off"
        off_file.parent.mkdir(parents=True, exist_ok=True)
        off_file.touch()
        with (
            patch.dict(os.environ, env_clean, clear=True),
            patch.object(turn, "read", fake_read),
            patch.object(turn, "DOOR", (sys.executable, str(door_script))),
            patch.object(turn, "DOOR_MEASURE", measure_cmd),
        ):
            turn.main("merge", "7")
        time.sleep(0.1)
        self.assertFalse(marker.exists())
        off_file.unlink()

        # 4. Direct push landing triggers with --target direct, exact pushed HEAD, and --base old main tip.
        with (
            patch.dict(os.environ, env_clean, clear=True),
            patch.object(turn, "DOOR_MEASURE", measure_cmd),
        ):
            turn.main("direct")
        got_direct = wait_marker()
        self.assertTrue(got_direct["lock_free"])
        self.assertEqual(got_direct["args"][:4], ["--target", "direct", "--sha", head])
        self.assertIn("--base", got_direct["args"])
        self.assertEqual(got_direct["args"][got_direct["args"].index("--base") + 1], self.base)

    def test_main_prepare_door_gate_refusal_infra_timeout_and_override(self):
        # Advance origin/main on an unrelated file so merged candidateTree differs from branch tree.
        shared = self.commit("topic-line\n", "TOPIC.md")
        other = Path.cwd() / ".git/other-gate-main"
        turn.git("worktree", "add", "-q", "--detach", str(other), self.base)
        (other / "MAIN.md").write_text("main-line\n")
        turn.git("-C", str(other), "add", "MAIN.md")
        turn.git("-C", str(other), "commit", "-qm", "advance main")
        moved_base = turn.git("-C", str(other), "rev-parse", "HEAD")
        turn.git("-C", str(other), "push", "-q", "origin", "HEAD:refs/heads/main")
        merged_tree = turn.git("merge-tree", "--write-tree", moved_base, shared)
        self.assertNotEqual(turn.git("rev-parse", f"{shared}^{{tree}}"), merged_tree)

        data = dict(
            state="OPEN",
            isCrossRepository=False,
            baseRefName="main",
            headRefName="topic",
            headRefOid=shared,
            mergeable="MERGEABLE",
        )
        original_read = turn.read
        def fake_read(*args):
            return json.dumps(data) if args[0] == "gh" else original_read(*args)

        probe = Path.cwd() / ".git/gate-probe.py"
        probe_out = Path.cwd() / ".git/gate-probe.json"
        probe.write_text(
            "import json, os, pathlib, sys, time\n"
            "out = pathlib.Path(sys.argv[1])\n"
            "mode = sys.argv[2]\n"
            "out.write_text(json.dumps({'args': sys.argv[3:]}))\n"
            "if mode == 'refuse': sys.exit(2)\n"
            "if mode == 'infra': sys.exit(1)\n"
            "if mode == 'hang': time.sleep(5)\n"
            "sys.exit(0)\n"
        )
        env_clean = {k: v for k, v in os.environ.items() if k != "LIFE_DOOR_CHECK"}
        attempt = dict(head=shared, base=moved_base, tree=turn.git("rev-parse", "HEAD^{tree}"),
                       phase="preparing", target="7", branch="main")

        # 1. Runs against the merged tree and refuses on exit 2.
        with (
            patch.dict(os.environ, env_clean, clear=True),
            patch.object(turn, "read", fake_read),
            patch.object(turn, "DOOR", ("true",)),
            patch.object(turn, "DOOR_GATE", (sys.executable, str(probe), str(probe_out), "refuse")),
        ):
            with self.assertRaises(subprocess.CalledProcessError) as ctx:
                turn.prepare("7", dict(attempt), "main")
            self.assertEqual(ctx.exception.returncode, turn.DOOR_GATE_REFUSE_EXIT)
        args = json.loads(probe_out.read_text())["args"]
        self.assertEqual(args[args.index("--base") + 1], moved_base)
        self.assertEqual(args[args.index("--tree") + 1], merged_tree)
        self.assertEqual(args[args.index("--pr") + 1], "7")

        # 2. Infra error (exit 1) and timeout never refuse.
        for mode in ("infra", "hang"):
            probe_out.unlink()
            with (
                patch.dict(os.environ, env_clean, clear=True),
                patch.object(turn, "read", fake_read),
                patch.object(turn, "DOOR", ("true",)),
                patch.object(turn, "DOOR_GATE_TIMEOUT_SECONDS", 0.2),
                patch.object(turn, "DOOR_GATE", (sys.executable, str(probe), str(probe_out), mode)),
            ):
                turn.prepare("7", dict(attempt), "main")
            self.assertTrue(probe_out.exists())

        # 3. Override via LIFE_DOOR_CHECK=0 or life-door/off skips DOOR_GATE.
        probe_out.unlink()
        with (
            patch.dict(os.environ, {**env_clean, "LIFE_DOOR_CHECK": "0"}, clear=True),
            patch.object(turn, "read", fake_read),
            patch.object(turn, "DOOR", ("true",)),
            patch.object(turn, "DOOR_GATE", (sys.executable, str(probe), str(probe_out), "refuse")),
        ):
            turn.prepare("7", dict(attempt), "main")
        self.assertFalse(probe_out.exists())

        off_file = turn.common_dir() / "life-door" / "off"
        off_file.parent.mkdir(parents=True, exist_ok=True)
        off_file.touch()
        try:
            with (
                patch.dict(os.environ, env_clean, clear=True),
                patch.object(turn, "read", fake_read),
                patch.object(turn, "DOOR", ("true",)),
                patch.object(turn, "DOOR_GATE", (sys.executable, str(probe), str(probe_out), "refuse")),
            ):
                turn.prepare("7", dict(attempt), "main")
            self.assertFalse(probe_out.exists())
        finally:
            off_file.unlink()

        # 4. Production PRs keep their full landing check and do not run DOOR_GATE.
        prod_data = {**data, "baseRefName": "production"}
        def fake_prod_read(*args):
            return json.dumps(prod_data) if args[0] == "gh" else original_read(*args)
        with (
            patch.dict(os.environ, env_clean, clear=True),
            patch.object(turn, "read", fake_prod_read),
            patch.object(turn, "DOOR", ("true",)),
            patch.object(turn, "LAND_CHECK", ("true",)),
            patch.object(turn, "DOOR_GATE", (sys.executable, str(probe), str(probe_out), "refuse")),
        ):
            turn.prepare("7", dict(head=shared, base=self.base, tree=turn.git("rev-parse", "HEAD^{tree}"),
                                   phase="preparing", target="7", branch="production"), "production")
        self.assertFalse(probe_out.exists())


if __name__ == "__main__":
    unittest.main()
