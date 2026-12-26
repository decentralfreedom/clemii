# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Clemens Kressmann
"""Tells the voices in one piece of sound apart, without knowing whose they are.

pyannote's segmentation model finds up to three voices in each ten seconds, the
length it was trained on, and when each speaks. WeSpeaker describes each voice as 256 numbers, so that the page can
find the same voice in other pieces. Nothing is compared with anything stored,
because nothing is stored.
"""
import math
import os

import numpy as np
import onnxruntime
from onnx_asr.preprocessors.numpy_preprocessor import create_numpy_preprocessor

SAMPLE_RATE = 16_000
# The model answers for no voice, one of three, or two of them at once.
CLASSES = np.array([[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 0], [1, 0, 1], [0, 1, 1]], dtype=bool)
WINDOW_SECONDS = 10
LEAST_TURN_SECONDS = 0.2
# A shorter sound says too little about a voice.
LEAST_VOICE_SECONDS = 0.4


class Voices:
    def __init__(self, path: str, threads: int):
        options = onnxruntime.SessionOptions()
        options.intra_op_num_threads = threads
        options.inter_op_num_threads = 1
        options.add_session_config_entry("session.intra_op.allow_spinning", "0")
        options.enable_cpu_mem_arena = False
        options.enable_mem_pattern = False

        def load(name: str) -> onnxruntime.InferenceSession:
            return onnxruntime.InferenceSession(os.path.join(path, name), options, providers=["CPUExecutionProvider"])

        self.segments, self.voice = load("segmentation-3.0.onnx"), load("wespeaker-resnet34-lm.onnx")
        self.features = create_numpy_preprocessor("wespeaker")

    def describe(self, sound: np.ndarray) -> list[float]:
        features, _ = self.features(sound[None], np.array([len(sound)], dtype=np.int64))
        features = features - features.mean(axis=1, keepdims=True)
        numbers = self.voice.run(None, {self.voice.get_inputs()[0].name: features.astype(np.float32)})[0][0]
        return [round(float(number), 4) for number in numbers / (np.linalg.norm(numbers) or 1)]

    def find(self, sound: np.ndarray) -> list[dict]:
        """The voices of each window, numbered by window: the same voice in two windows is listed twice."""
        size = WINDOW_SECONDS * SAMPLE_RATE
        found = []
        for window, start in enumerate(range(0, len(sound), size)):
            part = sound[start:start + size]
            # A last scrap too short for the model says nothing about a voice.
            if start and len(part) < SAMPLE_RATE // 2:
                break
            for voice in self.find_in_window(part):
                shift = start / SAMPLE_RATE
                found.append({**voice, "window": window, "turns": [[round(a + shift, 2), round(b + shift, 2)] for a, b in voice["turns"]]})
        return found

    def find_in_window(self, sound: np.ndarray) -> list[dict]:
        """Each voice with its turns in seconds, how long it speaks alone, and its description if that is long enough."""
        logits = self.segments.run(None, {self.segments.get_inputs()[0].name: sound[None, None]})[0][0]
        active = CLASSES[logits.argmax(axis=1)]
        step = len(sound) / len(active)
        frame = np.minimum((np.arange(len(sound)) / step).astype(int), len(active) - 1)
        found = []
        for column in range(3):
            speaks = active[:, column]
            if speaks.sum() * step < LEAST_TURN_SECONDS * SAMPLE_RATE:
                continue
            edges = np.flatnonzero(np.diff(np.concatenate(([0], speaks.astype(np.int8), [0]))))
            alone = sound[(speaks & (active.sum(axis=1) == 1))[frame]]
            seconds = len(alone) / SAMPLE_RATE
            found.append({
                "turns": [[round(start * step / SAMPLE_RATE, 2), round(end * step / SAMPLE_RATE, 2)] for start, end in edges.reshape(-1, 2)],
                "alone": math.floor(seconds * 100) / 100,
                "voice": self.describe(alone) if seconds >= LEAST_VOICE_SECONDS else None,
            })
        return found
