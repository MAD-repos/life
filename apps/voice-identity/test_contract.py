"""No models, no dependencies: the gate runs it with any python3. Run: python3 -m unittest test_contract"""

import gc
import json
import socket
import threading
import time
import unittest
import weakref
from concurrent.futures import Future
import urllib.error
import urllib.request

import app


class Words(unittest.TestCase):
    def test_tokens_join_into_words_at_a_leading_space(self):
        tokens = [(" To", 2.4, 2.6), ("ut", 2.6, 2.9), (" à", 2.9, 3.2), (" ", 3.2, 3.3), (" fait", 3.5, 3.8)]
        self.assertEqual(
            app.words_of(tokens),
            [
                {"end": 2.9, "start": 2.4, "text": "Tout"},
                {"end": 3.2, "start": 2.9, "text": "à"},
                {"end": 3.8, "start": 3.5, "text": "fait"},
            ],
        )

    def test_a_first_token_without_a_space_still_starts_a_word(self):
        self.assertEqual(app.words_of([("ok", 0.0, 0.2)]), [{"end": 0.2, "start": 0.0, "text": "ok"}])


class Turns(unittest.TestCase):
    def test_the_speaker_keeps_the_floor_until_their_segment_ends(self):
        turns = [
            {"end": 9.0, "speaker": "1", "start": 4.0},
            {"end": 5.0, "speaker": "0", "start": 0.0},
            {"end": 9.0, "speaker": "0", "start": 9.0},
        ]
        self.assertEqual(
            app.exclusive(turns),
            [{"end": 5.0, "speaker": "0", "start": 0.0}, {"end": 9.0, "speaker": "1", "start": 5.0}],
        )

    def test_one_speakers_turns_join_across_a_short_gap(self):
        turns = [
            {"end": 2.0, "speaker": "0", "start": 0.0},
            {"end": 4.0, "speaker": "0", "start": 2.3},
            {"end": 6.0, "speaker": "0", "start": 5.0},
        ]
        self.assertEqual(
            app.exclusive(turns),
            [{"end": 4.0, "speaker": "0", "start": 0.0}, {"end": 6.0, "speaker": "0", "start": 5.0}],
        )

    def test_another_speaker_between_keeps_the_turns_apart(self):
        turns = [
            {"end": 2.0, "speaker": "A", "start": 0.0},
            {"end": 2.3, "speaker": "B", "start": 2.1},
            {"end": 6.0, "speaker": "A", "start": 2.4},
        ]
        self.assertEqual(
            app.exclusive(turns),
            [
                {"end": 2.0, "speaker": "A", "start": 0.0},
                {"end": 2.3, "speaker": "B", "start": 2.1},
                {"end": 6.0, "speaker": "A", "start": 2.4},
            ],
        )

    def test_a_nested_blip_yields_no_turn(self):
        turns = [{"end": 10.0, "speaker": "A", "start": 0.0}, {"end": 5.0, "speaker": "B", "start": 4.0}]
        self.assertEqual(app.exclusive(turns), [{"end": 10.0, "speaker": "A", "start": 0.0}])

    def test_a_crossing_speaker_gets_the_floor_when_the_first_stops(self):
        turns = [{"end": 5.0, "speaker": "A", "start": 0.0}, {"end": 9.0, "speaker": "B", "start": 4.0}]
        self.assertEqual(
            app.exclusive(turns),
            [{"end": 5.0, "speaker": "A", "start": 0.0}, {"end": 9.0, "speaker": "B", "start": 5.0}],
        )

    def test_three_deep_the_earliest_started_keeps_the_floor(self):
        turns = [
            {"end": 6.0, "speaker": "A", "start": 0.0},
            {"end": 8.0, "speaker": "B", "start": 2.0},
            {"end": 5.0, "speaker": "C", "start": 3.0},
        ]
        self.assertEqual(
            [(t["speaker"], t["start"], t["end"]) for t in app.exclusive(turns)],
            [("A", 0.0, 6.0), ("B", 6.0, 8.0)],
        )

    def test_equal_starts_go_to_the_earlier_in_sorted_order(self):
        turns = [{"end": 5.0, "speaker": "A", "start": 0.0}, {"end": 3.0, "speaker": "B", "start": 0.0}]
        self.assertEqual(app.exclusive(turns), [{"end": 5.0, "speaker": "A", "start": 0.0}])

    def test_ranges(self):
        self.assertEqual(app.parse_ranges("[[0, 1.5], [2, 3]]"), [(0, 1.5), (2, 3)])
        for bad in ("[[3, 1]]", "nope", "[]"):
            with self.assertRaises(ValueError):
                app.parse_ranges(bad)


class Http(unittest.TestCase):
    def setUp(self):
        app.Handler.secret = b"s" * 16

        class Local(app.Server):
            address_family = socket.AF_INET  # a build sandbox may have no IPv6

        server = Local(("127.0.0.1", 0), app.Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.url = f"http://127.0.0.1:{server.server_port}"

    def status(self, path, secret="s" * 16, **headers):
        request = urllib.request.Request(self.url + path, b"x", {"X-Identity-Secret": secret, **headers})
        try:
            return urllib.request.urlopen(request).status
        except urllib.error.HTTPError as error:
            return error.code

    def test_health_and_refusals(self):
        self.assertEqual(json.load(urllib.request.urlopen(self.url + "/health")), {"ok": True})
        self.assertEqual(self.status("/transcribe", secret="wrong"), 401)
        self.assertEqual(self.status("/embed-ranges", secret="wrong"), 401)
        self.assertEqual(self.status("/nothing"), 404)
        self.assertEqual(self.status("/transcribe", **{"X-Priority": "urgent"}), 400)

    def test_work_past_its_wait_is_a_failure_not_busy(self):
        replies, ran = [], []
        handler = waiting_handler(replies)
        self.addCleanup(handler.caller.close)
        self.addCleanup(handler.connection.close)
        wait, app.WAIT_SECONDS = app.WAIT_SECONDS, 0.05
        self.addCleanup(setattr, app, "WAIT_SECONDS", wait)
        app.Handler.run(handler, lambda models: ran.append(1), lambda result: result)
        self.assertEqual(replies, [504])
        app.run_next(None)  # the worker comes to it only now: its caller is gone, so it never runs
        self.assertEqual(ran, [])

    def test_work_whose_caller_hung_up_before_the_worker_came_never_runs(self):
        ran = []
        handler = waiting_handler([])
        self.addCleanup(handler.connection.close)
        self.assertTrue(app.enqueue("ordinary", lambda models: ran.append(1), Future(), handler.caller_gone))
        handler.caller.close()  # before its handler's next look: the worker sees it first
        app.run_next(None)
        self.assertEqual(ran, [])

    def test_work_whose_handler_closed_its_socket_never_runs_and_the_worker_lives(self):
        ran = []
        handler = waiting_handler([])
        self.addCleanup(handler.caller.close)
        self.assertTrue(app.enqueue("ordinary", lambda models: ran.append(1), Future(), handler.caller_gone))
        handler.connection.close()  # its handler already gave up and closed the socket
        app.run_next(None)  # raises nothing: the one worker keeps going
        self.assertEqual(ran, [])

    def test_work_past_its_wait_when_the_worker_comes_answers_504(self):
        replies, ran = [], []
        handler = waiting_handler(replies)
        self.addCleanup(handler.caller.close)
        self.addCleanup(handler.connection.close)
        wait, app.WAIT_SECONDS = app.WAIT_SECONDS, 0.05
        self.addCleanup(setattr, app, "WAIT_SECONDS", wait)
        waiting = threading.Thread(
            target=app.Handler.run, args=(handler, lambda models: ran.append(1), lambda result: result)
        )
        waiting.start()
        time.sleep(0.1)  # past its wait, before the handler's next look (CALLER_CHECK_SECONDS)
        app.run_next(None)
        waiting.join(5)
        self.assertEqual((replies, ran), ([504], []))

    def test_work_whose_caller_hung_up_while_queued_never_runs(self):
        replies, ran = [], []
        handler = waiting_handler(replies)
        self.addCleanup(handler.connection.close)
        handler.caller.close()
        app.Handler.run(handler, lambda models: ran.append(1), lambda result: result)
        app.run_next(None)
        self.assertEqual((replies, ran), ([], []))


def waiting_handler(replies):
    """A handler with a live connection and no worker: what it queues stays queued."""
    handler = object.__new__(app.Handler)
    handler.connection, handler.caller = socket.socketpair()
    handler.reply = lambda status, body, headers=None: replies.append(status)
    return handler


class Admission(unittest.TestCase):
    """The one worker's order: dictation first, then the rest, each in arrival order; nothing cut."""

    def submit(self, priority, work):
        future = Future()
        self.assertTrue(app.enqueue(priority, work, future))
        return future

    def test_work_under_way_finishes_then_dictation_goes_before_older_work(self):
        order, started, release = [], threading.Event(), threading.Event()

        def long_block(models):
            started.set()
            release.wait(5)
            order.append("block")

        thread = threading.Thread(target=app.worker, args=(None,), daemon=True)
        thread.start()
        self.submit("ordinary", long_block)
        started.wait(5)
        first = self.submit("ordinary", lambda models: order.append("first"))
        second = self.submit("ordinary", lambda models: order.append("second"))
        dictation = self.submit("interactive", lambda models: order.append("dictation"))
        release.set()
        for future in (first, second, dictation):
            future.result(5)
        self.assertEqual(order, ["block", "dictation", "first", "second"])
        self.submit("ordinary", stop)
        thread.join(5)

    def test_dictation_has_one_waiting_place_of_its_own(self):
        self.assertTrue(app.enqueue("interactive", lambda models: None, Future()))
        self.assertFalse(app.enqueue("interactive", lambda models: None, Future()))
        for _ in range(app.QUEUE_SIZE):
            self.assertTrue(app.enqueue("ordinary", lambda models: None, Future()))
        self.assertFalse(app.enqueue("ordinary", lambda models: None, Future()))
        for _ in range(app.QUEUE_SIZE + 1):
            app.run_next(None)

    def test_canceled_or_expired_work_is_dropped_before_it_runs(self):
        ran = []
        canceled = self.submit("interactive", lambda models: ran.append("canceled"))
        canceled.cancel()
        app.run_next(None)
        wait, app.WAIT_SECONDS = app.WAIT_SECONDS, 0
        self.addCleanup(setattr, app, "WAIT_SECONDS", wait)
        self.submit("ordinary", lambda models: ran.append("expired"))
        app.run_next(None)
        self.assertEqual(ran, [])

    def test_the_idle_worker_keeps_no_samples_and_no_answer(self):
        class Samples:
            pass

        class Answer:
            pass

        samples = Samples()
        kept = weakref.ref(samples)
        thread = threading.Thread(target=app.worker, args=(None,), daemon=True)
        thread.start()
        future = self.submit("ordinary", lambda models, samples=samples: Answer())
        del samples
        answered = weakref.ref(future.result(5))
        del future
        gone = time.monotonic() + 5
        while (kept() or answered()) and time.monotonic() < gone:  # the worker is back waiting
            gc.collect()
            time.sleep(0.01)
        self.assertIsNone(kept())
        self.assertIsNone(answered())
        self.submit("ordinary", stop)
        thread.join(5)


class DictatePriorityAndSlicing(unittest.TestCase):
    def test_stitch_tokens_keeps_boundary_continuity_and_monotonic_timestamps(self):
        first = [(" hello", 0.0, 1.0), (" world", 28.5, 29.2), (" edge", 29.4, 29.9)]
        second = [(" world", 28.5, 29.2), (" edge", 29.4, 29.9), (" next", 30.2, 31.0)]
        merged = app.stitch_tokens(first, second, midpoint=29.0)
        self.assertEqual(
            [w["text"] for w in app.words_of(merged)],
            ["hello", "world", "edge", "next"],
        )
        starts = [t[1] for t in merged]
        self.assertEqual(starts, sorted(starts))

    def test_dictate_preempts_multi_slice_background_without_deadlock(self):
        orig_slice = app.PARAKEET_SLICE_SECONDS
        orig_overlap = app.PARAKEET_OVERLAP_SECONDS
        app.PARAKEET_SLICE_SECONDS = 2.0
        app.PARAKEET_OVERLAP_SECONDS = 0.5
        self.addCleanup(setattr, app, "PARAKEET_SLICE_SECONDS", orig_slice)
        self.addCleanup(setattr, app, "PARAKEET_OVERLAP_SECONDS", orig_overlap)

        order = []
        slice0_started = threading.Event()
        release_slice0 = threading.Event()

        class FakeParakeet:
            def tokens(self, samples):
                if len(samples) == int(0.5 * app.SAMPLE_RATE):
                    order.append("interactive")
                    return [(" hi", 0.0, 0.4)]
                idx = len([x for x in order if x.startswith("bg:")])
                order.append(f"bg:{idx}")
                if idx == 0:
                    slice0_started.set()
                    release_slice0.wait(2.0)
                return [(" word", 0.2, 0.8)]

        class FakeModels:
            parakeet = FakeParakeet()

        bg_samples = [0.0] * int(4.0 * app.SAMPLE_RATE)
        interactive_samples = [0.0] * int(0.5 * app.SAMPLE_RATE)
        bg_thread = threading.Thread(
            target=lambda: app.parakeet_tokens_sliced(FakeModels(), bg_samples, yield_to_interactive=True)
        )
        bg_thread.start()
        self.assertTrue(slice0_started.wait(2.0))

        # Launch interactive dictate while slice 0 holds parakeet_lock; release slice 0 so interactive jumps ahead of slice 1.
        interactive_result = {}
        i_thread = threading.Thread(
            target=lambda: interactive_result.update(
                {"out": app.dictate(FakeModels(), interactive_samples, preview=True)}
            )
        )
        i_thread.start()
        time.sleep(0.05)
        release_slice0.set()
        i_thread.join(2.0)
        bg_thread.join(2.0)

        self.assertFalse(i_thread.is_alive())
        self.assertFalse(bg_thread.is_alive())
        self.assertEqual(order[0], "bg:0")
        self.assertEqual(order[1], "interactive")
        self.assertIn("bg:1", order[2:])
        self.assertEqual(interactive_result["out"]["words"], [{"end": 0.4, "start": 0.0, "text": "hi"}])
        self.assertIsNone(interactive_result["out"]["language"])
        self.assertEqual(app.interactive_active, 0)

    def test_dictate_preview_skips_language_and_final_runs_clip_language(self):
        lang_calls = []
        orig_lang = app.language
        app.language = lambda models, samples: (lang_calls.append(len(samples)) or "en", {"en": 0.99, "fr": 0.01, "th": 0.0})
        self.addCleanup(setattr, app, "language", orig_lang)

        class FakeParakeet:
            def tokens(self, samples):
                return [(" test", 0.0, 0.5)]

        class FakeModels:
            parakeet = FakeParakeet()

        samples = [0.0] * int(2.0 * app.SAMPLE_RATE)
        preview = app.dictate(FakeModels(), samples, preview=True)
        self.assertEqual(lang_calls, [])
        self.assertIsNone(preview["language"])
        self.assertEqual(preview["words"], [{"end": 0.5, "start": 0.0, "text": "test"}])

        final = app.dictate(FakeModels(), samples, preview=False)
        self.assertEqual(len(lang_calls), 1)
        self.assertEqual(final["language"], "en")

    def test_dictate_gate_releases_on_exception_and_caller_gone(self):
        class FailingParakeet:
            def tokens(self, samples):
                raise RuntimeError("boom")

        class FakeModels:
            parakeet = FailingParakeet()

        with self.assertRaises(RuntimeError):
            app.dictate(FakeModels(), [0.0] * 100, preview=True)
        self.assertEqual(app.interactive_active, 0)
        self.assertIsNone(app.dictate(FakeModels(), [0.0] * 100, preview=True, gone=lambda: True))
        self.assertEqual(app.interactive_active, 0)


def stop(models):
    """Ends a test's worker thread: not an Exception, so not handed to the future."""
    raise SystemExit


if __name__ == "__main__":
    unittest.main()
