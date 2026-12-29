# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Clemens Kressmann
import contextlib
import http.client
import io
import os
import sys
import threading
import time
import types
import unittest
from http.server import ThreadingHTTPServer

import numpy as np

import server
import voices


class Words(unittest.TestCase):
    def test_joins_pieces_and_ignores_the_time_of_punctuation(self):
        words = server.words_of(["▁Hal", "lo", ",", "▁Welt", "."], [0.0, 0.16, 0.9, 1.2, 2.4])
        self.assertEqual(words, [{"text": "Hallo,", "start": 0.0, "end": 0.24}, {"text": "Welt.", "start": 1.2, "end": 1.28}])

    def test_no_speech_is_no_words(self):
        self.assertEqual(server.words_of([], []), [])


class Requests(unittest.TestCase):
    def setUp(self):
        self.release, self.entered = threading.Event(), threading.Event()

        def recognize(samples, sample_rate):
            self.entered.set()
            self.release.wait(5)
            return types.SimpleNamespace(tokens=[" ja"], timestamps=[0.1])

        server.Handler.model = types.SimpleNamespace(recognize=recognize)
        server.Handler.line = server.Line(1)
        server.Handler.voices = types.SimpleNamespace(find=lambda samples: [])
        server.Handler.voice_line = server.Line(1)
        self.http = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        threading.Thread(target=self.http.serve_forever, daemon=True).start()

    def tearDown(self):
        self.release.set()
        self.http.shutdown()
        self.http.server_close()

    def post(self, body: bytes, path: str = "/transcribe") -> int:
        connection = http.client.HTTPConnection("127.0.0.1", self.http.server_port, timeout=5)
        connection.request("POST", path, body)
        status = connection.getresponse().status
        connection.close()
        return status

    def test_refuses_what_is_not_a_piece_of_speech(self):
        self.assertEqual(self.post(b"\0" * 3201), 400)
        self.assertEqual(self.post(b"\0" * 10), 400)
        self.assertEqual(self.post(b"\0" * 3200, "/other"), 404)

    def test_never_writes_sound_or_text_to_disk_or_to_the_log(self):
        """The promise on the page. Python tells an audit hook of every file it opens."""
        written, listening = [], True

        def watch(event, arguments):
            if not listening:
                return
            if event == "open":
                path, mode, flags = arguments
                if (isinstance(mode, str) and set(mode) & set("wax+")) or (isinstance(flags, int) and flags & (os.O_WRONLY | os.O_RDWR | os.O_CREAT)):
                    written.append(path)
            elif event in ("sqlite3.connect", "subprocess.Popen", "os.rename"):
                written.append(event)

        sys.addaudithook(watch)
        self.release.set()
        said = io.StringIO()
        with contextlib.redirect_stdout(said), contextlib.redirect_stderr(said):
            for path in ("/transcribe", "/transcribe-file", "/voices"):
                self.assertEqual(self.post(b"\1\2" * 1600, path), 200)
            # A failure names its kind and nothing that was said.
            server.Handler.voices = types.SimpleNamespace(find=lambda samples: (_ for _ in ()).throw(ValueError("secret words")))
            self.assertEqual(self.post(b"\1\2" * 1600, "/voices"), 500)
            seen = list(written)
            with open(os.devnull, "w"):
                pass
        listening = False
        self.assertEqual(seen, [])
        self.assertEqual(len(written), 1, "the hook must notice a file that is opened to write")
        self.assertNotIn("secret", said.getvalue())
        self.assertNotIn("ja", said.getvalue())

    def test_says_busy_after_a_moment_and_is_free_again_afterwards(self):
        patience = server.Line.PATIENCE_SECONDS
        server.Line.PATIENCE_SECONDS = (0.05, 0.05)
        self.addCleanup(setattr, server.Line, "PATIENCE_SECONDS", patience)
        first: list[int] = []
        thread = threading.Thread(target=lambda: first.append(self.post(b"\0" * 32000)))
        thread.start()
        self.assertTrue(self.entered.wait(5))
        self.assertEqual(self.post(b"\0" * 32000), 503)
        self.assertEqual(self.post(b"\0" * 32000, "/transcribe-file"), 503)
        # Finding voices has its own place in line.
        self.assertEqual(self.post(b"\0" * 32000, "/voices"), 200)
        self.release.set()
        thread.join()
        self.assertEqual(first, [200])
        self.assertEqual(self.post(b"\0" * 32000), 200)


class Turns(unittest.TestCase):
    def wait_in(self, line, lane, went, name):
        def go():
            if line.enter(lane):
                went.append(name)
        before = len(line.waiting[lane])
        thread = threading.Thread(target=go)
        thread.start()
        while thread.is_alive() and len(line.waiting[lane]) == before:
            time.sleep(0.001)
        return thread

    def test_live_speech_goes_before_files_that_came_first(self):
        line, went = server.Line(1), []
        self.assertTrue(line.enter(line.FILE))
        threads = [self.wait_in(line, line.FILE, went, "file 1"), self.wait_in(line, line.FILE, went, "file 2"), self.wait_in(line, line.LIVE, went, "live")]
        for count in (1, 2, 3):
            line.leave()
            deadline = time.monotonic() + 2
            while len(went) < count and time.monotonic() < deadline:
                time.sleep(0.001)
        for thread in threads:
            thread.join()
        self.assertEqual(went, ["live", "file 1", "file 2"])

    def test_files_leave_a_worker_for_live_speech(self):
        line = server.Line(2)
        line.PATIENCE_SECONDS = (0.05, 0.05)
        self.assertEqual([line.enter(line.FILE), line.enter(line.FILE), line.enter(line.LIVE)], [True, False, True])

    def test_a_full_line_refuses_at_once(self):
        line = server.Line(1)
        line.LONGEST = 0
        started = time.monotonic()
        self.assertFalse(line.enter(line.FILE))
        self.assertLess(time.monotonic() - started, 0.5)


class Voices(unittest.TestCase):
    def test_reads_turns_and_describes_only_a_voice_heard_alone(self):
        found = voices.Voices.__new__(voices.Voices)
        # Ten frames of a second: voice one for four, both for two, voice two for none alone, then silence.
        logits = np.eye(7, dtype=np.float32)[[1, 1, 1, 1, 4, 4, 0, 0, 0, 0]]
        found.segments = types.SimpleNamespace(run=lambda *_: [logits[None]], get_inputs=lambda: [types.SimpleNamespace(name="x")])
        found.describe = lambda sound: [len(sound) / 16_000]
        self.assertEqual(found.find_in_window(np.zeros(160_000, dtype=np.float32)), [
            {"turns": [[0.0, 6.0]], "alone": 4.0, "voice": [4.0]},
            {"turns": [[4.0, 6.0]], "alone": 0.0, "voice": None},
        ])
        # Two windows and a scrap: timed on the whole piece, the scrap left out.
        whole = found.find(np.zeros(323_000, dtype=np.float32))
        self.assertEqual([(voice["window"], voice["turns"]) for voice in whole], [(0, [[0.0, 6.0]]), (0, [[4.0, 6.0]]), (1, [[10.0, 16.0]]), (1, [[14.0, 16.0]])])


if __name__ == "__main__":
    unittest.main()
