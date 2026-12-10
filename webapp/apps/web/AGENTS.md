# clemii web agent guidance

Read `docs/user-journeys/proof-recipient.md` before changing proof APIs, cryptography, storage, or the recipient page. Preserve its journey IDs and fail-closed invariants in code and tests.

## Required verification

Before pushing, run the fast checks and the journeys your change affects. A pull request runs the fast checks again, and the merge queue runs every journey before anything reaches `main`.

- Type checking: `bun run lint`
- Backend unit and integration tests: `bun test server`
- OpenAPI drift check: `bun run api:check`
- Browser journeys you affect: `bunx playwright test <spec>` (the whole suite only for a change that reaches across the site)

Playwright tests must assert user-observable outcomes on desktop and mobile. Keep cryptographic protocol tests deterministic. Compare RFC 3339 timestamps by exact instant and reject any precision loss that changes that instant.

When changing a user-visible journey, update its journey document and test mapping in the same change.

## Localization

- Translations are an inlang project (`project.inlang/`). Edit texts in
  `messages/{locale}.json`; never edit `src/paraglide/`, which Paraglide generates.
- Every key exists in both languages; `bun run check:i18n` and `bun run lint`
  catch gaps. German landing copy uses "du", the German blog the neutral form.
