# @clemii/release-notes guidance

The release notes format (`macos/release-notes/<version>.md`) and everything
that reads it: the validator, the renderers for Sparkle, GitHub and Discord,
`src/cli.ts` (used by `macos/scripts/package-update.sh`) and `src/announce.ts`
(`macos/scripts/announce-release.sh`).

- Keep `src/release-notes.ts` and `src/render.ts` free of file system and
  network access; `src/files.ts` reads the folder.
- A format change updates `macos/release-notes/README.md`, every existing file,
  and both catalogues (`bun run releases:generate` in `apps/web` and `apps/insights`).
- `releaseImages` must match the pictures in
  `apps/web/public/media/releases` (`bun scripts/releases/generate-cards.ts`).
- Never run `announce.ts` without `--dry-run` outside a real release: it creates
  a public GitHub release and posts to Discord.
- Check with `bun run lint` and `bun test` here and `bun test scripts/releases`
  in `apps/web`.
