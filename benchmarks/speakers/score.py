# /// script
# requires-python = ">=3.11"
# dependencies = ["pyannote.metrics==4.0.0", "typing_extensions"]
# ///
# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Clemens Kressmann
"""Diarization error rate as research reports it: whole meetings, overlap counted, no tolerance at turns."""
import pathlib
import sys

from pyannote.core import Annotation, Segment, Timeline
from pyannote.metrics.diarization import DiarizationErrorRate


def read(path: pathlib.Path) -> Annotation:
    found = Annotation()
    for number, line in enumerate(path.read_text().splitlines()):
        parts = line.split()
        if parts and float(parts[4]) > 0:
            found[Segment(float(parts[3]), float(parts[3]) + float(parts[4])), number] = parts[7]
    return found


data, split, labels, *systems = sys.argv[1:]
data = pathlib.Path(data)
# "words" marks whole sentences; "aligned" marks each word, so silence inside a sentence is silence.
references = {"words": data / f"setup/only_words/rttms/{split}", "aligned": data / f"aligned/AMI/{split}"}[labels]
meetings = (data / "setup/lists" / f"{split}.meetings.txt").read_text().split()
print(f"| {split}, {len(meetings)} meetings, {labels} | Error | Missed | False alarm | Wrong person | Worst meeting | Right number of people |")
print("| --- | --- | --- | --- | --- | --- | --- |")
for system in systems:
    metric = DiarizationErrorRate(collar=0.0, skip_overlap=False)
    worst, right, rows = (0.0, ""), 0, []
    for meeting in meetings:
        reference = read(references / f"{meeting}.rttm")
        found = read(pathlib.Path(system) / f"{meeting}.rttm")
        start, end = map(float, (data / f"setup/uems/{split}/{meeting}.uem").read_text().split()[2:4])
        rate = metric(reference, found, uem=Timeline([Segment(start, end)]))
        worst = max(worst, (rate, meeting))
        right += len(found.labels()) == len(reference.labels())
        rows.append(f"{meeting} {rate:.1%} {len(found.labels())}/{len(reference.labels())}")
    total = metric["total"]
    share = [metric[part] / total for part in ("missed detection", "false alarm", "confusion")]
    print(f"| {pathlib.Path(system).name} | {abs(metric):.1%} | " + " | ".join(f"{part:.1%}" for part in share) + f" | {worst[0]:.1%} ({worst[1]}) | {right} of {len(meetings)} |")
    print("  " + ", ".join(rows), file=sys.stderr)
