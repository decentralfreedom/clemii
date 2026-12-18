<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Copyright (c) 2026 Clemens Kressmann -->

# CI checks the components a change can affect

Ready pull requests, merge-queue runs and pushes to `main` run checks selected
from the complete Git diff; pull requests run only the fast ones (see below). Draft pull requests do not allocate product build runners. Marking a
draft ready starts its checks; converting it back to a draft cancels older work.
Manual workflow runs always check both components.

| Change | Web journeys | CMS service | Insights | Swift package and service integration | App build and unit tests |
| --- | --- | --- | --- | --- | --- |
| Website UI, assets, legal contact or browser tests (`webapp/apps/web`) | Yes | No | No | No | No |
| Proof service, shared proof contracts or OpenAPI | Yes | No | No | Yes | No |
| The CMS (`webapp/apps/cms`), its admin or the `hush-cms` CLI | No | Yes | No | No | No |
| The owner's dashboard (`webapp/apps/insights`) | No | No | Yes | No | No |
| A shared package (`webapp/packages/*`) | Apps that depend on it | Apps that depend on it | Apps that depend on it | No | No |
| The lockfile (`webapp/bun.lock`) | Apps whose dependencies it changes | Apps whose dependencies it changes | Apps whose dependencies it changes | If the website's own dependencies change | No |
| Workspace root: manifest, Docker or Compose files, or a lockfile change that cannot be scoped | Yes | Yes | Yes | Yes | No |
| Native source, resources, packages or build scripts | No | No | No | Yes | Yes |
| A release bump: only `CURRENT_PROJECT_VERSION` and `CLEMII_RELEASE_SLUG` in the Xcode project, with its release notes | Yes (release notes) | No | Yes (release catalog) | No | No |
| Documentation, licenses or issue forms only | No | No | No | No | No |
| CI configuration, an unknown app, package or root component, or an unavailable comparison | Yes | Yes | Yes | Yes | Yes |

The update counter (`webapp/apps/updates-counter`, the Worker in front of
`updates.clemii.com`) has its own job, **Update counter**: type checks, unit tests
and the built Worker in workerd (`ci-updates-counter.yml`). It runs for a change to
that app or its workflow, and like the other web apps for a workspace root change
or a lockfile change that reaches its dependencies. It needs no Mac and no browser.

A release bump skips the Mac checks because the release build compiles that exact
commit from `main` and verifies the embedded version and build number before anything
is published; a native CI run would repeat it and keep the release waiting about 25
minutes. Any other line changed in the Xcode project runs them.

The two right-hand columns run on macOS runners, which GitHub has few of, and
the app build and its unit tests take about 15 minutes. Native changes run the tests that cover
them on a Mac before they are pushed, so pull requests skip these checks: the merge
queue runs them before anything reaches `main`, and the push to `main` runs them
once more so the build caches the queue restores stay warm. Nobody waits for
that last run. "CI result" expects them only outside pull requests.

CodeQL's Swift analysis builds the Xcode project on a macOS runner as well. It
runs on every push to `main`, weekly and by hand, not on pull requests; CodeQL is
not a required check.

Each component's checks live in its own reusable workflow
(`ci-web.yml`, `ci-cms.yml`, `ci-insights.yml`, `ci-updates-counter.yml`, `ci-macos.yml`), which `ci.yml` calls when the
selection finds the component affected; "CI result" in `ci.yml` stays the one
required check. This is GitHub's recommended layout for required checks with
path selection: one workflow that always starts, jobs skipped by conditions
(a skipped job counts as passed) and a final job that requires every selected
one ([GitHub: troubleshooting required status checks](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks)).
A change to one component's workflow therefore runs only that component; a
change to `ci.yml` or the selection itself runs everything. The pull request
title check and Dependabot's settings select no product checks.

Which apps a shared package affects is read from the workspace manifests
(`workspace:*` dependencies, including packages that depend on packages), so a
new package or app needs no CI change to be scoped correctly.

A lockfile change is scoped the same way. The selection reads `webapp/bun.lock` on
both sides of the change (a pull request from its merge base) and lists the external
packages added, removed or changed in version, integrity or their own dependencies.
It follows the lockfile's dependency graph, including optional and peer dependencies
and Bun's nested copies, from each workspace's declared dependencies in both the old
and new lockfile; a workspace whose own dependency list changed counts too. Each
affected workspace then selects its apps as its source would: an app its own job, a
shared package the apps that depend on it. The Swift integration runs when the
website's own dependencies (`apps/web`, including its development dependencies)
reach a changed package, because its server installs all of them; a change that
reaches the website only through a shared package follows that package's rule, as
a source change there does. Anything the selection cannot be sure of runs every web
app and the integration, as before: an unreadable or unknown lockfile format, a new
or removed lockfile, a changed workspace list, root manifest, override or other
setting, or an unknown app or package. For example, adding `@shikijs/*` to
`packages/article` (#272) selects the website and the CMS without the Mac.

A merge-queue run
(`merge_group`) selects from the queue's whole range: the base branch plus every
queued pull request.

Component selection itself has tests, including real Git histories with
multi-commit pushes, divergent PR branches, renamed/deleted files and rewritten
base commits. It uses Git instead of a file-list API with a pagination cap.
Unrecognized events and unavailable comparisons run the full suite. A failed
selection step cannot produce a passing aggregate check.

Use **CI result** as the required CI status when repository protection is
available. It accepts only successful selected jobs and skipped unaffected jobs.
It fails if selection fails or a selected job fails, is cancelled or skips.
Keep **Conventional title** as the other required check. Workflow concurrency
cancels obsolete runs for the same PR or branch.

## Pull requests check fast, the merge queue checks everything

A pull request runs the fast checks only: for the website, **Web checks** (backend
tests against PostgreSQL, API drift, the production and image builds and the
journeys' type-check); for the CMS, **CMS service**. Every browser journey (web, blog,
CMS admin, funnel) and the zero-downtime deployment run in the merge queue, which tests
exactly what lands on `main`, and again on `main`. This follows GitHub's guidance for
merge queues: fast checks on `pull_request`, the expensive ones on `merge_group`, with a
job skipped on one event counting as passed
([GitHub: managing a merge queue](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue)).
Nothing reaches `main` without every journey; a journey that fails in the queue takes the
pull request out of it. Run the affected journeys locally before pushing a UI change; the whole suite is the
queue's job.

### No runner is a capacity problem, not a failure

GitHub sometimes has no macOS arm64 runner free. The Mac job then waits about 15
minutes and is cancelled with "The job was not acquired by Runner of type hosted
even after multiple attempts"; "CI result" fails and the queue removes the pull
request although nothing was tested. On 16 December 2026 this happened to three
queue runs (#263, #256, #272), each of which someone re-queued by hand.

`merge-queue-retry.yml` runs after every failed merge-queue run of CI and puts the
pull request back in the queue once (`.github/scripts/queue_retry.py`). It does so
only when every job passed or was skipped except "CI result" and jobs that never
started: cancelled, no runner, no steps and GitHub's annotation above. The queue
must have removed the pull request for that run with `failed_checks`, nobody may
have re-queued it since, and it must not have been re-queued automatically for its
current head commit before. That last rule is kept by a comment on the pull request
with a hidden marker naming the commit, so a second capacity failure of the same
commit is left to a person. The head commit must also be the one that was queued:
its first pull request run must predate the pull request's entry into the queue, and
the queue call names that head, so a commit pushed later is never queued on anyone's
behalf. Any other failure or an unknown signal leaves the pull request out of the
queue as before.

Queueing needs a GitHub App token. A merge group queued with `GITHUB_TOKEN` would
be an event `GITHUB_TOKEN` triggered, and such events start no workflow runs
([GitHub: `GITHUB_TOKEN`](https://docs.github.com/en/actions/concepts/security/github_token)),
so CI would never test the group. The workflow reads the App's client ID from the
repository variable `CLEMII_QUEUE_APP_CLIENT_ID` and its key from the secret
`CLEMII_QUEUE_APP_PRIVATE_KEY`; without them it only writes "re-queue by hand" to the
run summary. `workflow_run` runs the workflow file from `main`, so a pull request
cannot change what runs with the App's token.

Measured on 30 November 2026, before this split: a website pull request spent about
5 minutes in CI and the same again in the queue, and each web journey shard spent
about 4 minutes of its 5 running journeys with its single worker; the CMS admin
journeys ran their three devices one after another in about 3.5 minutes.

## Dependency advisories fail only the change that brings them in

**Dependency audit** (`dependency-audit.yml`, `bun audit` on `webapp/bun.lock`) runs
when a change touches the lockfile, a workspace `package.json` or the audit itself, and
"CI result" then requires it. Those files are the only ones that choose dependency
versions. An advisory published later for an unchanged dependency is not caused by the
next pull request, so it fails the daily run of the same workflow on `main` instead,
and the fix goes in its own `chore(deps)` pull request. Before this, a new advisory
failed every website pull request, including a version bump, until someone fixed it.

## Releases run from a tag

`release-macos.yml` is not a check. A pushed tag `v<version>` on a commit on
`main` builds, signs, notarizes and publishes the Mac app, lists it on clemii.com
and announces it; manual runs take an existing tag. Its build job runs in the
protected `release` environment, so it waits for the owner's approval and only
it can read the signing and publishing secrets. A Linux job checks the tag, its
release notes and the live appcast first, without secrets, so a release that
cannot ship is refused before anyone approves it. The website pull request is
opened by a GitHub App, because pull requests opened with `GITHUB_TOKEN` start no
workflows ([GitHub: triggering a workflow from a workflow](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow)),
and goes through the merge queue like any other. Signing follows
[GitHub's guide for Apple certificates on hosted runners](https://docs.github.com/en/actions/how-tos/deploy/deploy-to-third-party-platforms/sign-xcode-applications):
a temporary keychain with a random password, deleted at the end. Every action is
pinned by commit SHA. Editing the workflow selects no product checks: it runs
only for a tag, and the release scripts it calls are native files that the native
checks cover. The flow, its secrets and their rotation are in
[app updates](../../macos/docs/operations/app-updates.md#release-from-a-tag).

## Coverage and resource choices

Web changes run three kinds of jobs in parallel. **Web checks** runs the
blog output check, backend tests against PostgreSQL, API
drift detection, the production build and the image build. **Web journeys**
runs every Chromium desktop/mobile and WebKit journey, split across six
machines with [Playwright sharding](https://playwright.dev/docs/test-sharding);
`fullyParallel` splits by test, so each shard gets a sixth. **CMS admin
journeys** run one machine per device (desktop, phone, WebKit). **Blog journeys**
builds with the fixture articles and runs the blog journeys. Nothing is
selected away inside the website: a shared style or layout can break any
journey, so every web change runs all of them, only faster.

Whenever web journeys run, the **Zero-downtime deployment** job also runs
`webapp/apps/web/scripts/rolling-update-e2e.ts`: it builds the production image
and replaces the web service twice under continuous load behind Traefik with a
separate PostgreSQL, failing on any dropped request or changed signing key.
**CI result** requires every one of these jobs. Run `bun run lint` locally for a
type-check-only pass. Swift and native build commands remain pinned to the
existing toolchain and package lockfiles.

Service-only changes still exercise the real Swift client against the local
Hono service on macOS, but do not compile the unrelated desktop app. Native
changes also build the app in Debug, signed ad hoc because runners hold no
certificate, and run its unit tests (`ClemiiTests`) headless. Debug is the
configuration the tests are written for, and it reuses cached work far better
than an optimised Release build: with Xcode 26's compilation cache
(`COMPILATION_CACHE_ENABLE_CACHING`, kept in the restored build folder) a build
without build products took 68 s instead of 171 s on an M-series Mac. The Release
configuration is compiled, signed and verified by the release build of every
tagged version before anything is published. The macOS UI journeys need a signed
app with macOS permissions, so they run on a Mac before a release.

Each Playwright shard keeps one CI worker and its global timeout. Increasing
concurrency on one machine previously caused contention in software-rendered
WebGL tests; sharding adds machines instead. Its official
[CI guidance](https://playwright.dev/docs/ci) recommends one worker for stability
and does not recommend caching browser binaries by default. In the sampled run,
installing web dependencies took one second and browser setup took 43 seconds;
adding broad caches would not address the dominant cost. No DerivedData cache
is trusted as a replacement for a clean native compilation.

On CI each website journey that fails gets one retry, the
[standard Playwright setting](https://playwright.dev/docs/test-retries); locally
there are none. A journey that passes on its retry counts as flaky, not as
passed: the GitHub reporter annotates it with its first failure and lists it in
the run's Playwright summary, and the job uploads the failed attempt's trace
(`browser-failures-*`). Treat a flaky journey as a bug to fix, not as noise.
The retry exists because hosted runners are sometimes several times slower
than usual: on 10 December 2026 one shard's checkout, cache restore and build
took four to seven times as long as in the next run, and its WebGL-heavy
journeys timed out.

Dependabot groups weekly GitHub Actions updates into one PR. Existing PRs keep
their own review histories; the grouping applies to future updates.

## Cost evidence and limits

The successful website-only PR #9 run, before the history cleanup, took
9m 26s on macOS and 8m 40s on Linux. At GitHub's published standard rates
($0.062/min macOS and $0.006/min Linux, rounded up per job), those jobs represented
about $0.62 and $0.054 of gross usage respectively. These are usage estimates,
not invoices; included usage and public-repository discounts may cover them.

Removing the unrelated Mac job from an equivalent website change is expected
to reduce its compute usage by roughly 90%, including the two small Linux
selection/result jobs. This is an estimate from the old run, not a measured
post-change bill. Overall savings depend on the mix of native and web work.
The `main` push check intentionally remains, to validate the merged code.

Sources consulted:

- [GitHub runner pricing](https://docs.github.com/en/billing/reference/actions-runner-pricing)
- [GitHub job conditions and skipped checks](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-jobs-with-conditions)
- [iOS developers discussing runner costs](https://www.reddit.com/r/iOSProgramming/comments/1wwt739/ios_teams_on_github_actions_what_do_macos_runners/)
- [Community experiences with frequent AI-assisted CI runs](https://www.reddit.com/r/ChatGPTCoding/comments/1xd9yqp/github_actions_getting_really_expensive_any/)

The Reddit discussions are anecdotal. They informed the questions to investigate;
the decisions above use hush's job timings and official tool documentation.
Changing providers or adding self-hosted machines is a separate infrastructure
decision. This workflow does not change account budgets, paid runner tiers or
repository visibility.
