# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Clemens Kressmann
"""Speech to text over HTTP, for the audio-to-text page's server only.

One request is one piece of speech: POST /transcribe with 16 kHz mono 16-bit
little-endian samples as the body, answered with its words and their times.
POST /transcribe-file is the same for a piece of a finished recording.
POST /voices takes the same body and says which voices speak when (voices.py).
Nothing is kept: the samples live in memory for the length of the request, and
neither audio nor text is ever written to disk or to the log.

The model is Parakeet TDT 0.6B v3 (int8 ONNX). It is loaded once at the start.
Whoever is speaking goes first; files take the workers nobody needs. A piece
waits a moment for its turn, in a short line. When the line is full or the
moment is over the answer is 503: the page keeps its recording and asks again.
"""
import json
import os
import signal
import sys
import threading
import time
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

# ONNX Runtime reports its use to Microsoft unless told otherwise, before it is loaded.
os.environ["ORT_DISABLE_TELEMETRY"] = "1"

import numpy as np
import onnx_asr
import onnxruntime

from voices import Voices

SAMPLE_RATE = 16_000
MAX_SECONDS = 30
MAX_BYTES = MAX_SECONDS * SAMPLE_RATE * 2
# The model needs a little sound to work with; anything shorter holds no word.
MIN_BYTES = SAMPLE_RATE // 10 * 2


class Line:
    """The workers and who gets the next free one: live speech first, then files, each in turn.

    With two workers or more, files leave one free, so live speech never waits for a file.
    """

    LIVE, FILE = 0, 1
    # Live sound is soon out of date: a newer, longer piece is better than a late answer.
    PATIENCE_SECONDS = (2.0, 8.0)
    LONGEST = 8

    def __init__(self, workers: int):
        self.free = workers
        self.kept = 1 if workers > 1 else 0
        self.waiting: tuple[deque, deque] = (deque(), deque())
        self.changed = threading.Condition()

    def may_go(self, lane: int, ticket: object) -> bool:
        if self.waiting[lane][0] is not ticket:
            return False
        if lane == self.LIVE:
            return self.free > 0
        return self.free > self.kept and not self.waiting[self.LIVE]

    def enter(self, lane: int) -> bool:
        ticket = object()
        with self.changed:
            if len(self.waiting[lane]) >= self.LONGEST:
                return False
            self.waiting[lane].append(ticket)
            try:
                went = self.changed.wait_for(lambda: self.may_go(lane, ticket), self.PATIENCE_SECONDS[lane])
                self.free -= went
                return went
            finally:
                self.waiting[lane].remove(ticket)
                self.changed.notify_all()

    def leave(self) -> None:
        with self.changed:
            self.free += 1
            self.changed.notify_all()


def positive(name: str, default: int) -> int:
    value = int(os.environ.get(name, default))
    if value < 1:
        raise SystemExit(f"{name} must be 1 or more")
    return value


def load_model(path: str, threads: int):
    options = onnxruntime.SessionOptions()
    options.intra_op_num_threads = threads
    options.inter_op_num_threads = 1
    # Idle threads sleep instead of spinning: the server has other work to do.
    options.add_session_config_entry("session.intra_op.allow_spinning", "0")
    # Without the arena, memory returns to the system after a long piece.
    options.enable_cpu_mem_arena = False
    options.enable_mem_pattern = False
    return onnx_asr.load_model(
        "nemo-parakeet-tdt-0.6b-v3", path, quantization="int8",
        sess_options=options, providers=["CPUExecutionProvider"],
    ).with_timestamps()


def words_of(tokens: list[str], times: list[float]) -> list[dict]:
    """Joins the model's word pieces: a piece that begins with a space begins a word."""
    words: list[dict] = []
    for token, at in zip(tokens, times):
        piece = token.replace("\u2581", " ")
        if piece.startswith(" ") or not words:
            words.append({"text": piece.strip(), "start": at, "end": at})
        else:
            words[-1]["text"] += piece
        # Punctuation is timed at the next pause; it does not make a word longer.
        if any(character.isalnum() for character in piece):
            words[-1]["end"] = at + 0.08
    return [
        {"text": word["text"], "start": round(word["start"], 2), "end": round(max(word["end"], word["start"]), 2)}
        for word in words if word["text"]
    ]


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "clemii-speech"
    sys_version = ""
    # A sender that stops halfway does not hold a thread for long.
    timeout = 15
    model = None
    line: Line
    voices = None
    # Its own place in line: finding voices never takes the turn of somebody who is speaking.
    voice_line: Line

    def answer(self, status: int, body: dict) -> None:
        data = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("content-type", "application/json; charset=utf-8")
        self.send_header("content-length", str(len(data)))
        self.send_header("cache-control", "no-store")
        if status >= 400:
            # The body may be unread; a kept connection would read it as the next request.
            self.send_header("connection", "close")
            self.close_connection = True
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self) -> None:
        if self.path == "/health":
            return self.answer(200, {"status": "ok"})
        self.answer(404, {"error": "not_found"})

    def do_POST(self) -> None:
        if self.path == "/transcribe":
            work, line, lane = self.transcribe, self.line, Line.LIVE
        elif self.path == "/transcribe-file":
            work, line, lane = self.transcribe, self.line, Line.FILE
        elif self.path == "/voices":
            work, line, lane = self.find_voices, self.voice_line, Line.FILE
        else:
            return self.answer(404, {"error": "not_found"})
        try:
            length = int(self.headers.get("content-length", ""))
        except ValueError:
            return self.answer(411, {"error": "length_required"})
        if length > MAX_BYTES:
            return self.answer(413, {"error": "too_long"})
        if length < MIN_BYTES or length % 2:
            return self.answer(400, {"error": "invalid_audio"})
        body = self.rfile.read(length)
        if len(body) != length:
            self.close_connection = True
            return
        if not line.enter(lane):
            return self.answer(503, {"error": "busy"})
        try:
            started = time.monotonic()
            samples = np.frombuffer(body, dtype="<i2").astype(np.float32) / 32768
            result = work(samples)
            took = time.monotonic() - started
        except Exception as error:  # noqa: BLE001 - one bad piece must not end the service
            print(json.dumps({"level": "error", "message": "speech request failed", "path": self.path, "kind": type(error).__name__}), file=sys.stderr, flush=True)
            return self.answer(500, {"error": "failed"})
        finally:
            line.leave()
        self.answer(200, {**result, "ms": round(took * 1000)})

    def transcribe(self, samples: np.ndarray) -> dict:
        result = self.model.recognize(samples, sample_rate=SAMPLE_RATE)
        return {"words": words_of(result.tokens or [], result.timestamps or [])}

    def find_voices(self, samples: np.ndarray) -> dict:
        return {"voices": self.voices.find(samples)}

    def log_message(self, *_: object) -> None:
        """No access log: when somebody spoke is nobody's business."""


def main() -> None:
    path = os.environ.get("CLEMII_SPEECH_MODEL_DIR")
    if not path:
        raise SystemExit("CLEMII_SPEECH_MODEL_DIR must name the folder with the model's files")
    host, port = os.environ.get("HOST", "127.0.0.1"), positive("PORT", 4175)
    threads, workers = positive("CLEMII_SPEECH_THREADS", 2), positive("CLEMII_SPEECH_WORKERS", 1)
    Handler.model = load_model(path, threads)
    Handler.line = Line(workers)
    # One thread is enough: a minute of sound takes about half a second.
    Handler.voices = Voices(path, 1)
    Handler.voice_line = Line(1)
    # The first run is slow; the first visitor should not be the one to wait for it.
    Handler.model.recognize(np.zeros(SAMPLE_RATE, dtype=np.float32), sample_rate=SAMPLE_RATE)
    server = ThreadingHTTPServer((host, port), Handler)
    server.daemon_threads = True
    signal.signal(signal.SIGTERM, lambda *_: threading.Thread(target=server.shutdown).start())
    print(json.dumps({"level": "info", "message": "clemii speech service listening", "port": port, "threads": threads, "workers": workers}), flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
