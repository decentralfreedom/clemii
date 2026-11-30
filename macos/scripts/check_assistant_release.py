#!/usr/bin/env python3
"""Fail if the shipping executable contains the development assistant recorder."""
import argparse
from pathlib import Path


MARKERS = (b"Clemii/Development/AssistantTraces", b"--assistant-diagnostics", b"CoworkerDiagnostics", b"--inspect-mail-editor", b"--test-mail-editor", b"--preview-assistant-sequence", b"--preview-assistant-progress", b"CLEMII_COWORKER_LIVE", b"--inspect-browser", b"--test-browser-controls", b"--test-browser-agent", b"CLEMII_OPERATION_AB", b"CLEMII_BUNDLED_BROWSER_ACTIONS", b"CLEMII_TEST_HOST", b"HUDGlassDebugJourneyController")


# Swift keeps a string literal of up to 15 UTF-8 bytes inside the instructions that build it, not
# as text in the binary, so a byte search cannot see a shorter marker (alpha.10 carried
# HUSH_TEST_HOST unseen). Every marker must be long enough to be stored as text.
SHORTEST_VISIBLE = 16


def main():
    short = [marker.decode() for marker in MARKERS if len(marker) < SHORTEST_VISIBLE]
    if short:
        raise SystemExit("Markers a byte search cannot find (under 16 bytes): " + ", ".join(short))
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("release", type=Path, help="Release app executable")
    parser.add_argument("--debug", type=Path, help="Optional Debug executable/dylib positive control")
    args = parser.parse_args()
    release = args.release.read_bytes()
    found = [marker.decode() for marker in MARKERS if marker in release]
    if found:
        parser.exit(1, "Development diagnostics leaked into Release: " + ", ".join(found) + "\n")
    if args.debug:
        debug = args.debug.read_bytes()
        missing = [marker.decode() for marker in MARKERS if marker not in debug]
        if missing:
            parser.exit(1, "Debug positive control lacks recorder markers: " + ", ".join(missing) + "\n")
    print("PASS: development recorder markers absent from Release" + (" and present in Debug." if args.debug else "."))


if __name__ == "__main__":
    main()
