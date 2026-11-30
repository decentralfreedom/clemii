# Release notes

One file per release, `<version>.md`, written for the people using clemii. It
is the only source for every place that shows the notes:

| Where | How it gets there |
| --- | --- |
| Sparkle's update dialog | `scripts/package-update.sh` renders it next to the update archive |
| clemii.com/releases | `bun run releases:generate` in `webapp/apps/web`, committed |
| GitHub release `v<version>` | `scripts/announce-release.sh <version>` |
| Discord #changelog | `scripts/announce-release.sh <version>` |

## Format

```markdown
---
version: 0.1.0-alpha.11
build: 20
date: 2026-11-30
channel: Private alpha
title: No more password prompts.
summary: One sentence that says what this release means for you.
image: big-cheering
published: false
---

## New

- **Short title.** One or two sentences.

## Improved

- **Short title.** One or two sentences.

## Fixed

- **Short title.** One or two sentences.

## Good to know

- One or two sentences people should know before installing or after updating.
```

- `version`, `build` and `date` match the app (`MARKETING_VERSION`,
  `CLEMII_RELEASE_SLUG`, `CURRENT_PROJECT_VERSION`) and the day it ships. The
  file is named after `version`.
- `title` is a short headline ending with a full stop; `summary` is one sentence.
- `image` is the brothers' picture for the release: `duo` (the default),
  `clemii-cheering`, `clemii-waving`, `clemii-thinking`, `clemii-presenting`,
  `clemii-listening`, `big-cheering`, `big-pointing` or `big-presenting`.
- `published` (default `true`) lists the release on the website. Write `false`
  until the release's immutable download is published and verified.
- `visibility` (default `private`) lets search engines index the release pages
  when set to `public`.
- Sections appear in the order above; leave out any without items. Each item is
  one line. Write in plain text for people: what changed for them, never pull
  request numbers, links, code or em dashes. Every claim must be true of the
  build that ships.

The website's CI job checks every file (`webapp/packages/release-notes`) and
fails on a malformed one, so every release reads the same. Check locally with
`bun run check` in `webapp/packages/release-notes`.

The whole release path is in
[app-updates.md](../docs/operations/app-updates.md#release-notes).
