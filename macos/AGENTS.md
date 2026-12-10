# clemii macOS agent guidance

Read `docs/user-journeys/verified-messages.md` before changing Verified Messages, transcription insertion, or the HUD. Preserve its journey IDs and trust invariants in code and tests.

## Required verification

Pull request CI does not build or test the native app. The merge queue builds it in Debug and runs the package tests, the Swift-to-service integration and all app unit tests (`ClemiiTests`) before anything reaches `main`. The macOS UI journeys (`ClemiiUITests`) need a signed app with macOS permissions, so CI cannot run them: run the journeys your change affects. Before pushing, run only the tests that cover your change:

- The suites of the code you changed, headless: `CLEMII_TEST_HOST=1 xcodebuild test -project Clemii/Clemii.xcodeproj -scheme Clemii -onlyUsePackageVersionsFromResolvedFile -only-testing:ClemiiTests/<Suite>`
- A changed user journey: its UI test class, `-only-testing:ClemiiUITests/<JourneyTests>`
- A change to `Packages/ClemiiProvenance`: `swift test --package-path Packages/ClemiiProvenance`
- A change to the service contract: start the sibling `webapp` server, then run `CLEMII_PROVENANCE_E2E_BASE_URL=http://127.0.0.1:3000 swift test --package-path Packages/ClemiiProvenance --filter enrollsAndPublishesWithHonoService`

Leave the other unit tests to the merge queue and the Release build to the release. Run them locally only for a change that reaches across the app (project settings, `Package.resolved`, shared app infrastructure) or to diagnose a queue failure.

Use Swift Testing for domain and integration tests. Use XCTest UI automation for complete macOS user journeys. Never commit Swift OpenAPI generated sources from build directories.

When changing a user-visible journey, update its journey document and test mapping in the same change.
