# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Clemens Kressmann
import http.client
import threading
import types
import unittest
from http.server import ThreadingHTTPServer

import server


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
        server.Handler.workers = threading.BoundedSemaphore(1)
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

    def test_says_busy_at_once_and_is_free_again_afterwards(self):
        first: list[int] = []
        thread = threading.Thread(target=lambda: first.append(self.post(b"\0" * 32000)))
        thread.start()
        self.assertTrue(self.entered.wait(5))
        self.assertEqual(self.post(b"\0" * 32000), 503)
        self.release.set()
        thread.join()
        self.assertEqual(first, [200])
        self.assertEqual(self.post(b"\0" * 32000), 200)


if __name__ == "__main__":
    unittest.main()
