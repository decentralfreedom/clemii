---
title: "Fixture: dictation on a Mac without the cloud, a test"
description: "Test fixture for the clemii blog pipeline. It checks rendering, the table of contents, internal links and the download card on mobile and desktop."
slug: fixture-dictation-without-cloud
lang: en
keyword: fixture dictation without cloud
secondaryKeywords: ["fixture local dictation"]
type: how-to
cluster: local-dictation
author: clemens-kressmann
published: "2026-11-01"
updated: "2026-11-10"
imageAlt: A fixture illustration of a Mac with a waveform.
schema: ["BlogPosting"]
draft: false
---

# Fixture article body heading

This fixture paragraph answers the question first. It links to [the second fixture](/blog/fixture-dictation-commands) and to [clemii](/).

## How does the fixture render?

A paragraph with **strong text** and an external [source](https://example.com/).

Run this in Terminal:

```bash
killall corespeechd
```

An app can check the microphone permission first:

```swift
import AVFoundation

// Ask once; macOS remembers the answer.
let granted = await AVCaptureDevice.requestAccess(for: .audio)
print("Microphone access: \(granted)")
```

![A synthetic image for testing responsive article figures](media/fixture-dictation-without-cloud/responsive-image.png "A generated test image, not a product screenshot.")

### A nested heading

| Column A | Column B | Column C |
| --- | --- | --- |
| one | two | three |

## Frequently asked questions

### Is this a fixture?

Yes. It only exists for automated tests.
