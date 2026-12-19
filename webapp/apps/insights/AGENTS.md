# clemii Insights guidance

The owner's executive dashboard at insights.clemii.com (PRD:
`docs/explanation/privacy-first-usage-counts.md`, R5): visits, downloads,
installs, versions and tracked links, from daily totals only. Not part of the
CMS, which stays a content tool.

- Only the owner: every route but `/health/*`, `/auth/*` and `robots.txt`
  needs the signed session (`server/app.ts`). Never add a public route, an
  identity provider or a database; the only test sign-in is in
  `tests/e2e-server.ts`.
- Daily totals only. No identifier, no per-person view (lifecycle, paths,
  retention of individuals, session replay, cohorts) and no free-text value
  from a visitor. Every number from 1 to 4 leaves the server as `"<5"`
  (`server/kpis.ts`); change that rule only with the owner.
- Each KPI rule lives in `server/kpis.ts` with a unit test. A day outside a
  source's coverage is unknown, never 0; every number is on US Pacific days,
  except the update counter's days before its switch (`pacificSince`), which
  are UTC days, never set against a US Pacific day; every block says which.
- The CMS is reached only through `server/cms.ts` with three tokens of one
  scope each (`analytics:read`, `links:write`, `annotations:write`). Never
  give Insights a `posts:*` token. The update counter only through the
  contract in `server/counter.ts`; never import its code.
- Link rules come from `@clemii/links`, never a copy. The release catalog is
  `server/releases.generated.ts` (`bun run releases:generate`); never edit it.
- UI primitives in `src/components/ui` are Shade's, copied from
  `apps/cms-admin` with their attribution; tokens and colours come from
  `@clemii/theme`. Every chart has a data table and its limits in words.
- Required verification: `bun run lint`, `bun run test`, `bun run api:check`,
  and the journeys you affect with `bun run test:e2e` (all three projects in
  the merge queue). When a journey changes, update
  `docs/user-journeys/insights.md` and its test.
