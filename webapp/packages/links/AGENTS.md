# @clemii/links guidance

The tracked link rules shared by the CMS (which stores links and checks every
write) and the Insights app (whose form mirrors those checks before it sends
anything): where a link can be shared and the tags that follow, the tag and
short code patterns, and the new link's fields.

- The CMS is the authority: its API answers 400 for a field this schema
  refuses and 422 for a rule in `linkRuleProblems`. Change a rule here, never
  in a copy, and keep `apps/cms/tests/links.test.ts` passing.
- Browser code imports this package, so keep it free of Node-only and network code.
- Check with `bun run lint` and `bun test` here, and `bun test tests/links.test.ts`
  and `bun run api:check` in `apps/cms` (the OpenAPI document must not change
  when only the code moves).
