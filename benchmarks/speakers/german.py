# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Clemens Kressmann
"""German conversations: python3 german.py <folder>, laid out like the AMI data of fetch.sh.

Forschergeist (https://forschergeist.de, CC BY-SA 4.0) names the speaker of every line. Eight
episodes give twenty minutes each. No open German recording with more people was found, so four
groups are assembled from the guests' turns: four voices each, but no real meeting. Needs ffmpeg.
"""
import pathlib
import random
import re
import subprocess
import sys
import urllib.request
import wave

EPISODES = """fg087-computertomographie fg088-reifen-aus-loewenzahn fg092-innovationen-kreativ-ermoeglichen
fg093-solarstrom-fuer-mieter fg094-vulkanologie fg095-federated-secure-computing fg096-tierstimmenarchiv fg097-hacker-school""".split()
HOST, START, LENGTH, RATE = "Tim Pritlove", 300, 1200, 16_000
data = pathlib.Path(sys.argv[1])
for folder in ("wav", "setup/lists", "setup/only_words/rttms/test", "setup/uems/test"):
    (data / folder).mkdir(parents=True, exist_ok=True)


def get(url: str) -> str:
    return urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=60).read().decode()


def seconds(text: str) -> float:
    return sum(float(part) * 60**place for place, part in enumerate(reversed(text.split(":"))))


def save(name: str, sound: bytes, turns: list) -> None:
    with wave.open(str(data / f"wav/{name}.wav"), "wb") as out:
        out.setnchannels(1), out.setsampwidth(2), out.setframerate(RATE)
        out.writeframes(sound)
    lines = (f"SPEAKER {name} 1 {a:.3f} {b - a:.3f} <NA> <NA> {who.replace(' ', '_')} <NA> <NA>\n" for a, b, who in turns)
    (data / f"setup/only_words/rttms/test/{name}.rttm").write_text("".join(lines))
    (data / f"setup/uems/test/{name}.uem").write_text(f"{name} 1 0.000 {len(sound) / RATE / 2:.3f}\n")


episodes = {}
for name in EPISODES:
    page = f"https://forschergeist.de/podcast/{name}/"
    address = re.search(r'https://forschergeist\.de/podlove/file/\d+/s/[a-z]+/c/episode/[^"]+\.(?:mp3|m4a)', get(page))[0]
    sound = subprocess.run(["ffmpeg", "-v", "error", "-ss", str(START), "-t", str(LENGTH), "-user_agent", "Mozilla/5.0", "-i", address,
                            "-ac", "1", "-ar", str(RATE), "-f", "s16le", "-"], check=True, capture_output=True).stdout
    turns: list = []
    for a, b, who in re.findall(r"(\d+:\d+:[\d.]+) --> (\d+:\d+:[\d.]+)\s*\n<v ([^>]*)>", get(page + "?podlove_transcript=webvtt")):
        start, end = max(0, seconds(a) - START), min(LENGTH, seconds(b) - START)
        if end <= start:
            continue
        if turns and turns[-1][2] == who and start - turns[-1][1] < 0.5:
            turns[-1][1] = end
        else:
            turns.append([start, end, who])
    save(name, sound, turns)
    episodes[name] = sound, turns

random.seed(1)
groups = [EPISODES[:4], EPISODES[4:], EPISODES[::2], EPISODES[1::2]]
for number, four in enumerate(groups, 1):
    pool = {}
    for name in four:
        sound, turns = episodes[name]
        pool[name] = [(sound[int(a * RATE) * 2:int(b * RATE) * 2], who) for a, b, who in turns if who != HOST and 1.5 < b - a < 25]
        random.shuffle(pool[name])
    out, turns, last = b"", [], None
    while choice := [name for name in four if name != last and pool[name]]:
        last = random.choice(choice)
        part, who = pool[last].pop()
        start = len(out) / RATE / 2
        out += part
        turns.append([start, len(out) / RATE / 2, who])
        out += b"\0\0" * int(RATE * random.uniform(0.05, 0.6))
    save(f"group{number}", out, turns)
(data / "setup/lists/test.meetings.txt").write_text("\n".join([*EPISODES, *(f"group{number}" for number in range(1, 5))]) + "\n")
