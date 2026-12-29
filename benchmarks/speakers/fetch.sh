#!/bin/sh
# The AMI meetings (CC BY 4.0), headset mix, and the "only words" reference in the usual split.
set -eu
data=${1:?folder for the recordings, outside Git}
setup=2509d8933721023fab4def2618aabd5c28eb82e9
mkdir -p "$data/wav"
if [ ! -d "$data/setup" ]; then
  git clone -q https://github.com/BUTSpeechFIT/AMI-diarization-setup.git "$data/setup"
fi
git -C "$data/setup" checkout -q "$setup"
# The same meetings marked word by word, as NVIDIA scores its models.
aligned=9527b7c64846fb38316a610f32e9d3466bd6d8b7
if [ ! -d "$data/aligned" ]; then
  git clone -q https://github.com/nttcslab-sp/diar-forced-alignment.git "$data/aligned"
fi
git -C "$data/aligned" checkout -q "$aligned"
cat "$data/setup/lists/dev.meetings.txt" "$data/setup/lists/test.meetings.txt" | xargs -I{} sh -c '
  [ -f "$1/wav/$2.wav" ] || { curl -sfL --retry 8 --retry-delay 30 --retry-all-errors -o "$1/wav/$2.part" "https://groups.inf.ed.ac.uk/ami/AMICorpusMirror/amicorpus/$2/audio/$2.Mix-Headset.wav" && mv "$1/wav/$2.part" "$1/wav/$2.wav"; }
' sh "$data" {}
(cd "$data/wav" && shasum -a 256 ./*.wav) > "$data/wav.sha256"
