---
title: "Fixture: speech model benchmarks shown as article charts"
description: "Test fixture for the chart block. It holds a bar chart with two panels and a scatter plot, so the exhibit, its data table and phone layout can be tested."
slug: fixture-speech-model-charts
lang: en
keyword: fixture speech model charts
secondaryKeywords: []
type: comparison
cluster: speech-models
author: clemens-kressmann
published: "2026-10-20"
updated: "2026-10-20"
imageAlt: A fixture illustration of speech model benchmark charts.
schema: ["BlogPosting"]
draft: false
---

# Fixture charts heading

The fixture charts answer the question first: the highlighted model makes the fewest errors for its speed. The numbers below are made up for tests.

## How accurate is each model?

```chart
{
  "kind": "bar",
  "title": "Parakeet Ultra made 11% fewer errors than Parakeet v3 in English and 17% fewer in German.",
  "metric": "Word error rate",
  "unit": "%",
  "subtitle": "100 FLEURS clips per language, MacBook Pro M5",
  "lowerIsBetter": true,
  "decimals": 2,
  "highlight": ["Parakeet Ultra"],
  "panels": [
    {
      "title": "English",
      "rows": [
        {"label": "Whisper large-v3-turbo", "value": 4.4},
        {"label": "Parakeet Ultra", "value": 4.63},
        {"label": "Parakeet v3", "value": 5.21},
        {"label": "Parakeet v2", "value": 5.94}
      ]
    },
    {
      "title": "German",
      "rows": [
        {"label": "Whisper large-v3-turbo", "value": 3.88},
        {"label": "Parakeet Ultra", "value": 3.96},
        {"label": "Parakeet v3", "value": 4.77}
      ]
    }
  ],
  "notes": ["Parakeet v2 transcribes English only."],
  "source": "clemii benchmark, Apple MLX, measured Nov 29 and Dec 16, 2026"
}
```

Each bar is one model on the same clips.

## How fast is each model?

```chart
{
  "kind": "scatter",
  "title": "Parakeet Ultra transcribes almost three times faster than Whisper at nearly the same accuracy.",
  "subtitle": "100 FLEURS clips in English, MacBook Pro M5",
  "x": {"metric": "Speed", "unit": "times real time", "decimals": 0},
  "y": {"metric": "Word error rate", "unit": "%", "lowerIsBetter": true, "decimals": 2},
  "highlight": ["Parakeet Ultra"],
  "points": [
    {"label": "Parakeet Ultra", "x": 118, "y": 4.63},
    {"label": "Parakeet v3", "x": 104, "y": 5.21},
    {"label": "Parakeet v2", "x": 109, "y": 5.94},
    {"label": "Whisper large-v3-turbo", "x": 41, "y": 4.4},
    {"label": "Whisper small", "x": 77, "y": 8.9},
    {"label": "Whisper base", "x": 96, "y": 11.2},
    {"label": "Apple Speech", "x": 64, "y": 7.35}
  ],
  "notes": ["Speed is audio length divided by processing time."],
  "source": "clemii benchmark, Apple MLX, measured Dec 16, 2026"
}
```

## Which clips are hardest?

```chart
{
  "kind": "bar",
  "title": "Noisy clips cost every model accuracy, the cloud service most.",
  "metric": "Word error rate",
  "unit": "%",
  "lowerIsBetter": true,
  "decimals": 1,
  "highlight": ["Parakeet Ultra"],
  "panels": [
    {
      "title": "Short clips",
      "rows": [
        {"label": "Parakeet Ultra", "value": 4.1},
        {"label": "Apple Speech with on-device recognition", "value": 6.8}
      ]
    },
    {
      "title": "Long clips",
      "rows": [
        {"label": "Parakeet Ultra", "value": 5.2},
        {"label": "Apple Speech with on-device recognition", "value": 8.4}
      ]
    },
    {
      "title": "Noisy clips",
      "rows": [
        {"label": "Parakeet Ultra", "value": 9.7},
        {"label": "Apple Speech with on-device recognition", "value": 17.3}
      ]
    }
  ],
  "source": "clemii benchmark, Apple MLX, measured Dec 16, 2026"
}
```

## How does speed trade against accuracy?

```chart
{
  "kind": "scatter",
  "title": "Parakeet Ultra transcribed English 2.4 times faster than Whisper large-v3-turbo at nearly the same error rate.",
  "subtitle": "100 FLEURS clips in English, MacBook Pro M5",
  "x": {"metric": "Speed", "unit": "times real time", "decimals": 1},
  "y": {"metric": "Word error rate", "unit": "%", "lowerIsBetter": true, "decimals": 2},
  "highlight": ["Parakeet Ultra"],
  "points": [
    {"label": "Whisper large-v3-turbo", "x": 22.7, "y": 4.4},
    {"label": "Whisper small", "x": 47.5, "y": 6.09},
    {"label": "Parakeet v3", "x": 53.7, "y": 5.2},
    {"label": "Parakeet Ultra", "x": 55, "y": 4.63},
    {"label": "Parakeet v2", "x": 60.6, "y": 4.4},
    {"label": "Whisper base", "x": 99.1, "y": 10.67}
  ],
  "notes": ["Speed is seconds of audio per second of processing; higher is faster."],
  "source": "clemii benchmark with Apple MLX, measured Nov 29 and Dec 16, 2026"
}
```

## Frequently asked questions

### Are these numbers real?

No. They only test how charts render.
