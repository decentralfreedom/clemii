# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Clemens Kressmann

from pathlib import Path
import subprocess
import tempfile
import unittest

import json

from ci_scope import (COMPONENT_WORKFLOWS, NO_COMPONENT, REPOSITORY, XCODE_PROJECT, audits_dependencies, changed_paths,
                      classify, full_scope, lockfile_scope, only_version_changed, parse_lockfile, scope_for_event,
                      workspace_dependents)


def selection(**enabled):
    """A selection with the named checks on and every other check off."""
    return {**dict.fromkeys(full_scope(), False), **enabled}


# The fallback for a workspace-wide change: every web app and the integration check.
EVERY_WEB_APP = selection(web=True, cms=True, insights=True, integration=True, **{"updates-counter": True})


class ScopeTests(unittest.TestCase):
    def test_website_does_not_allocate_a_mac(self):
        for path in ["webapp/apps/web/src/landing/landing.css", "webapp/apps/web/public/art/rose.glb",
                     "webapp/apps/web/shared/legal.ts", "webapp/apps/web/shared/releases.ts",
                     "webapp/apps/web/tests/landing.spec.ts", "webapp/apps/web/vite.config.ts"]:
            with self.subTest(path=path):
                self.assertEqual(classify([path]), selection(web=True, cms=False, native=False, integration=False))

    def test_contract_and_service_changes_keep_native_integration(self):
        for path in ["webapp/apps/web/server/app.ts", "webapp/apps/web/shared/contracts/proof.ts",
                     "webapp/apps/web/shared/provenance/canonical.ts", "webapp/apps/web/openapi/hush-provenance.json",
                     "webapp/apps/web/package.json", "webapp/apps/web/tsconfig.json"]:
            with self.subTest(path=path):
                self.assertEqual(classify([path]), selection(web=True, cms=False, native=False, integration=True))

    def test_the_speech_service_runs_only_its_own_checks(self):
        for path in ["webapp/apps/speech/server.py", "webapp/apps/speech/Dockerfile", "webapp/apps/speech/uv.lock",
                     ".github/workflows/ci-speech.yml"]:
            with self.subTest(path=path):
                self.assertEqual(classify([path]), selection(speech=True))
        self.assertEqual(classify(["webapp/apps/speech/README.md"]), selection())

    def test_native_changes_build_and_test_without_browser_jobs(self):
        for path in ["macos/Clemii/Clemii/App.swift", "macos/Packages/ClemiiProvenance/Package.resolved",
                     "macos/scripts/build-dmg.sh", "macos/Clemii/Clemii.xcodeproj/project.pbxproj"]:
            with self.subTest(path=path):
                self.assertEqual(classify([path]), selection(web=False, cms=False, native=True, integration=True))

    def test_release_notes_run_the_website_checks(self):
        # The website lists them and Insights matches update checks to them; both jobs check them.
        for path in ["macos/release-notes/0.1.0-alpha.11.md", "macos/release-notes/README.md"]:
            with self.subTest(path=path):
                self.assertEqual(classify([path]), selection(web=True, insights=True))

    def test_github_release_configuration_builds_nothing(self):
        for path in [".github/release.yml", ".github/workflows/pull-request-labels.yml", ".github/workflows/release-macos.yml"]:
            with self.subTest(path=path):
                self.assertEqual(classify([path]), selection(web=False, cms=False, native=False, integration=False))

    def test_documentation_does_not_start_product_builds(self):
        paths = ["README.md", "LICENSE", "macos/LICENSE", "macos/docs/settings.png",
                 "docs/explanation/ci.md", "webapp/apps/web/docs/user-journeys/legal-information.md",
                 ".github/ISSUE_TEMPLATE/bug.yml"]
        self.assertEqual(classify(paths), selection(web=False, cms=False, native=False, integration=False))

    def test_cms_changes_run_only_the_cms(self):
        for path in ["webapp/apps/cms/src/app.ts", "webapp/apps/cms/Dockerfile",
                     "webapp/apps/cms/src/db/migrations/0000_initial.sql"]:
            with self.subTest(path=path):
                self.assertEqual(classify([path]), selection(web=False, cms=True, native=False, integration=False))

    def test_update_counter_changes_run_only_the_update_counter(self):
        for path in ["webapp/apps/updates-counter/src/handler.ts", "webapp/apps/updates-counter/cloudflare.config.ts",
                     "webapp/apps/updates-counter/package.json", ".github/workflows/ci-updates-counter.yml"]:
            with self.subTest(path=path):
                self.assertEqual(classify([path]), selection(**{"updates-counter": True}))
        # Its journey document is documentation.
        self.assertEqual(classify(["webapp/apps/updates-counter/docs/user-journeys/update-counting.md"]), selection())

    def test_insights_changes_run_only_insights(self):
        for path in ["webapp/apps/insights/server/kpis.ts", "webapp/apps/insights/Dockerfile",
                     "webapp/apps/insights/src/app.tsx", ".github/workflows/ci-insights.yml"]:
            with self.subTest(path=path):
                self.assertEqual(classify([path]), selection(insights=True))
        # Its documentation builds nothing.
        self.assertEqual(classify(["webapp/apps/insights/docs/operations/coolify.md"]), selection())

    def test_the_shared_link_rules_run_the_cms_and_insights(self):
        self.assertEqual(workspace_dependents()["links"], {"cms", "insights"})
        self.assertEqual(classify(["webapp/packages/links/src/links.ts"]), selection(cms=True, insights=True))

    def test_the_shared_transcript_cases_run_the_website_and_the_mac(self):
        self.assertEqual(classify(["webapp/packages/transcript/fixtures/cases.json"]),
                         selection(web=True, native=True, integration=True))

    def test_website_counting_also_runs_the_funnel_check(self):
        self.assertTrue(classify(["webapp/apps/web/tests/funnel.spec.ts"])["cms"])
        self.assertTrue(classify(["webapp/apps/web/server/analytics.ts"])["cms"])
        self.assertFalse(classify(["webapp/apps/web/src/App.tsx"])["cms"])

    def test_shared_packages_run_the_apps_that_depend_on_them(self):
        dependents = {"article": {"web", "cms"}, "ui": {"cms"}}
        self.assertEqual(classify(["webapp/packages/article/src/article.ts"], dependents),
                         selection(web=True, cms=True, native=False, integration=False))
        self.assertEqual(classify(["webapp/packages/ui/src/button.tsx"], dependents),
                         selection(web=False, cms=True, native=False, integration=False))

    def test_workspace_root_files_run_every_web_app(self):
        for path in ["webapp/package.json", "webapp/bun.lock", "webapp/.dockerignore", "webapp/compose.yaml"]:
            with self.subTest(path=path):
                self.assertEqual(classify([path]), EVERY_WEB_APP)

    def test_the_cms_admin_is_checked_by_the_cms_job(self):
        # The admin ships inside the CMS image, so the CMS job checks it.
        self.assertEqual(classify(["webapp/apps/cms-admin/src/main.tsx"]), selection(web=False, cms=True, native=False, integration=False))

    def test_the_cms_cli_is_checked_by_the_cms_job(self):
        # The CLI calls the CMS API, so the CMS job runs its journeys.
        self.assertEqual(classify(["webapp/apps/cms-cli/src/cli.ts"]), selection(web=False, cms=True, native=False, integration=False))
        self.assertIn("cms", workspace_dependents()["article"])

    def test_a_package_used_by_the_admin_runs_the_cms_job(self):
        self.assertIn("cms", workspace_dependents()["article"])
        self.assertNotIn("cms-admin", workspace_dependents()["article"])

    def test_encrypted_deployment_secrets_run_no_product_checks(self):
        for path in ["webapp/.sops.yaml", "webapp/deploy/production/cms.env", "webapp/deploy/README.md"]:
            with self.subTest(path=path):
                self.assertEqual(classify([path]), selection(web=False, cms=False, native=False, integration=False))

    def test_unknown_apps_and_packages_run_everything(self):
        self.assertEqual(classify(["webapp/apps/new-app/src/index.ts"]), full_scope())
        self.assertEqual(classify(["webapp/packages/new-package/index.ts"], {}), full_scope())

    def test_dependents_come_from_the_workspace_manifests(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            manifests = {
                "apps/web": {"name": "@x/web", "dependencies": {"@x/article": "workspace:*"}},
                "apps/cms": {"name": "@x/cms", "dependencies": {"@x/editor": "workspace:*"}},
                "packages/article": {"name": "@x/article"},
                "packages/editor": {"name": "@x/editor", "dependencies": {"@x/article": "workspace:*"}},
            }
            for folder, manifest in manifests.items():
                (root / "webapp" / folder).mkdir(parents=True)
                (root / "webapp" / folder / "package.json").write_text(json.dumps(manifest))
            self.assertEqual(workspace_dependents(root), {"article": {"web", "cms"}, "editor": {"cms"}})

    def test_mixed_changes_run_both_components(self):
        self.assertEqual(classify(["macos/Clemii/App.swift", "webapp/apps/web/src/main.tsx"]),
                         selection(web=True, cms=False, native=True, integration=True))

    def test_a_component_workflow_runs_only_its_component(self):
        self.assertEqual(classify([".github/workflows/ci-cms.yml"]), selection(web=False, cms=True, native=False, integration=False))
        self.assertEqual(classify([".github/workflows/ci-web.yml"]), selection(web=True, cms=False, native=False, integration=False))
        self.assertEqual(classify([".github/workflows/ci-macos.yml"]), selection(web=False, cms=False, native=True, integration=True))
        self.assertEqual(classify([".github/workflows/ci-cms.yml", "webapp/apps/web/src/main.tsx"]),
                         selection(web=True, cms=True, native=False, integration=False))

    def test_configuration_without_a_component_runs_no_product_checks(self):
        for path in [".github/workflows/pull-request.yml", ".github/workflows/codeql.yml", ".github/dependabot.yml",
                     ".github/workflows/merge-queue-retry.yml", ".github/scripts/queue_retry.py"]:
            with self.subTest(path=path):
                self.assertEqual(classify([path]), selection(web=False, cms=False, native=False, integration=False))

    def test_every_workflow_is_classified(self):
        # An unlisted workflow falls back to every check, including the macOS build:
        # each one must be a component's, ci.yml itself, or build nothing.
        for workflow in sorted((REPOSITORY / ".github/workflows").glob("*.yml")):
            path = workflow.relative_to(REPOSITORY).as_posix()
            with self.subTest(path=path):
                self.assertTrue(path in COMPONENT_WORKFLOWS or path in NO_COMPONENT or path == ".github/workflows/ci.yml")

    def test_every_component_workflow_exists_and_is_called(self):
        workflows = REPOSITORY / ".github/workflows"
        ci = (workflows / "ci.yml").read_text()
        for path in COMPONENT_WORKFLOWS:
            with self.subTest(path=path):
                self.assertTrue((REPOSITORY / path).is_file())
                self.assertIn(f"uses: ./{path}", ci)

    def test_workflow_or_unknown_configuration_runs_everything(self):
        for path in [".github/workflows/ci.yml", ".github/scripts/ci_scope.py",
                     ".github/scripts/test_ci_scope.py", "future-component/main.rs", "Makefile"]:
            with self.subTest(path=path):
                self.assertEqual(classify([path]), full_scope())

    def test_manual_initial_and_invalid_comparisons_run_everything(self):
        for name, event in [("workflow_dispatch", {}), ("merge_group", {}),
                            ("push", {"before": "0" * 40, "after": "a" * 40}),
                            ("pull_request", {}),
                            ("push", {"before": "--output=oops", "after": "a" * 40})]:
            with self.subTest(name=name, event=event):
                self.assertEqual(scope_for_event(name, event)[0], full_scope())

    def test_only_the_lockfile_and_manifests_audit_dependencies(self):
        for path in ["webapp/bun.lock", ".github/workflows/dependency-audit.yml", "webapp/package.json", "webapp/apps/web/package.json",
                     "webapp/packages/article/package.json"]:
            with self.subTest(path=path):
                self.assertTrue(audits_dependencies([path]))
        for path in ["webapp/apps/web/src/main.tsx", "macos/release-notes/0.1.0-alpha.14.md",
                     "webapp/apps/web/tests/fixtures/package.json", "macos/Clemii/Clemii.xcodeproj/project.pbxproj"]:
            with self.subTest(path=path):
                self.assertFalse(audits_dependencies([path]))

    def test_the_daily_audit_runs_no_product_checks(self):
        self.assertEqual(classify([".github/workflows/dependency-audit.yml"]),
                         selection(web=False, cms=False, native=False, integration=False))

    def test_events_without_a_comparison_have_no_changed_paths(self):
        self.assertIsNone(changed_paths("workflow_dispatch", {})[0])

    def test_a_release_bump_changes_only_the_version(self):
        bump = ("--- a/p\n+++ b/p\n@@ -530 +530 @@\n-\t\t\t\tCURRENT_PROJECT_VERSION = 22;\n"
                "+\t\t\t\tCURRENT_PROJECT_VERSION = 23;\n@@ -537 +537 @@\n"
                "-\t\t\t\tCLEMII_RELEASE_SLUG = alpha.13;\n+\t\t\t\tCLEMII_RELEASE_SLUG = alpha.14;\n")
        self.assertTrue(only_version_changed(bump))
        for other in ["-\t\t\t\tMARKETING_VERSION = 0.1.0;\n+\t\t\t\tMARKETING_VERSION = 0.2.0;\n",
                      "+\t\t\t\tCURRENT_PROJECT_VERSION = 23; OTHER_SWIFT_FLAGS = -Onone;\n",
                      "+\t\t\t\tCURRENT_PROJECT_VERSION = 23;\n+\t\t\t\tENABLE_APP_SANDBOX = YES;\n", ""]:
            with self.subTest(diff=other):
                self.assertFalse(only_version_changed(other))


def lockfile(packages, workspaces=None, **settings):
    """A bun.lock as Bun writes it: JSON with trailing commas."""
    data = {"lockfileVersion": 1, "configVersion": 1, "workspaces": workspaces or {
        "": {"name": "root"},
        "apps/web": {"name": "@x/web", "dependencies": {"@x/article": "workspace:*", "hono": "4.0.0", "zod": "4.0.0"}},
        "apps/cms": {"name": "@x/cms", "dependencies": {"@x/article": "workspace:*"}},
        "packages/article": {"name": "@x/article", "dependencies": {"shiki": "1.0.0", "zod": "4.0.0"}},
    }, **settings, "packages": {
        "@x/article": ["@x/article@workspace:packages/article"],
        "@x/web": ["@x/web@workspace:apps/web"],
        "@x/cms": ["@x/cms@workspace:apps/cms"],
        **packages,
    }}
    text = json.dumps(data, indent=2)
    return text.replace("\n  }", ",\n  }").replace("\n    }", ",\n    }").replace('"]', '",]')


BASE_PACKAGES = {
    "hono": ["hono@4.0.0", "", {"dependencies": {"tslib": "^2"}}, "sha512-hono"],
    "shiki": ["shiki@1.0.0", "", {"dependencies": {"oniguruma": "^1"}}, "sha512-shiki"],
    "oniguruma": ["oniguruma@1.0.0", "", {}, "sha512-oniguruma"],
    "zod": ["zod@4.0.0", "", {}, "sha512-zod"],
    "tslib": ["tslib@2.0.0", "", {}, "sha512-tslib"],
}
DEPENDENTS = {"article": {"web", "cms"}}


class LockfileScopeTests(unittest.TestCase):
    def scope(self, new_packages=None, old=None, new=None):
        old = old if old is not None else lockfile(BASE_PACKAGES)
        new = new if new is not None else lockfile(new_packages)
        return lockfile_scope(old, new, DEPENDENTS)[0]

    def test_bun_writes_trailing_commas_which_are_parsed(self):
        text = lockfile(BASE_PACKAGES)
        self.assertIn(",\n  }", text)
        self.assertEqual(parse_lockfile(text)["packages"]["zod"][3], "sha512-zod")
        # A comma inside a string is kept.
        self.assertEqual(parse_lockfile(lockfile({"a": ["a@1", "", {}, "x,}"]}))["packages"]["a"][3], "x,}")

    def test_the_repository_lockfile_is_understood(self):
        text = (REPOSITORY / "webapp/bun.lock").read_text()
        self.assertEqual(lockfile_scope(text, text)[0], selection(web=False, cms=False, native=False, integration=False))

    def test_a_package_only_the_article_package_uses_runs_its_apps_without_integration(self):
        changed = {**BASE_PACKAGES, "shiki": ["shiki@1.1.0", "", {"dependencies": {"oniguruma": "^1"}}, "sha512-new"]}
        self.assertEqual(self.scope(changed), selection(web=True, cms=True, native=False, integration=False))

    def test_a_transitive_dependency_reaches_the_workspace(self):
        changed = {**BASE_PACKAGES, "oniguruma": ["oniguruma@1.0.1", "", {}, "sha512-new"]}
        self.assertEqual(self.scope(changed), selection(web=True, cms=True, native=False, integration=False))
        changed = {**BASE_PACKAGES, "tslib": ["tslib@2.0.0", "", {}, "sha512-other-integrity"]}
        self.assertEqual(self.scope(changed), selection(web=True, cms=False, native=False, integration=True))

    def test_a_change_to_the_web_apps_own_dependencies_runs_integration(self):
        changed = {**BASE_PACKAGES, "hono": ["hono@4.0.1", "", {"dependencies": {"tslib": "^2"}}, "sha512-new"]}
        self.assertEqual(self.scope(changed), selection(web=True, cms=False, native=False, integration=True))
        # Shared with the article package: both rules apply.
        changed = {**BASE_PACKAGES, "zod": ["zod@4.0.1", "", {}, "sha512-new"]}
        self.assertEqual(self.scope(changed), selection(web=True, cms=True, native=False, integration=True))

    def test_a_removed_package_counts_for_the_workspaces_that_used_it(self):
        removed = {key: value for key, value in BASE_PACKAGES.items() if key != "oniguruma"}
        removed["shiki"] = ["shiki@1.0.0", "", {}, "sha512-shiki"]
        self.assertEqual(self.scope(removed), selection(web=True, cms=True, native=False, integration=False))

    def test_a_nested_copy_counts_for_its_parent(self):
        nested = {**BASE_PACKAGES, "hono/tslib": ["tslib@1.0.0", "", {}, "sha512-old-tslib"]}
        self.assertEqual(self.scope(nested), selection(web=True, cms=False, native=False, integration=True))

    def test_a_workspace_that_declares_a_new_dependency_is_affected(self):
        workspaces = json.loads(json.dumps(parse_lockfile(lockfile(BASE_PACKAGES))["workspaces"]))
        workspaces["apps/cms"]["dependencies"]["left-pad"] = "1.0.0"
        new = lockfile({**BASE_PACKAGES, "left-pad": ["left-pad@1.0.0", "", {}, "sha512-pad"]}, workspaces)
        self.assertEqual(self.scope(new=new), selection(web=False, cms=True, native=False, integration=False))

    def test_unreadable_or_restructured_lockfiles_fall_back_to_every_web_app(self):
        old = lockfile(BASE_PACKAGES)
        workspaces = json.loads(json.dumps(parse_lockfile(old)["workspaces"]))
        workspaces["apps/new"] = {"name": "@x/new"}
        renamed = json.loads(json.dumps(parse_lockfile(old)["workspaces"]))
        renamed["apps/cms"]["name"] = "@x/content"
        for name, new in [("malformed", old[:-20]), ("missing", None), ("not JSON", "lockfile v2\n"),
                          ("another version", old.replace('"lockfileVersion": 1', '"lockfileVersion": 2')),
                          ("overrides", lockfile(BASE_PACKAGES, overrides={"zod": "4.0.1"})),
                          ("new workspace", lockfile(BASE_PACKAGES, workspaces)),
                          ("renamed workspace", lockfile(BASE_PACKAGES, renamed)),
                          ("package no workspace reaches", lockfile({**BASE_PACKAGES, "orphan": ["orphan@1.0.0", "", {}, "sha512-o"]})),
                          ("unknown entry format", lockfile({**BASE_PACKAGES, "zod": {"version": "4"}}))]:
            with self.subTest(name=name):
                self.assertIsNone(lockfile_scope(old, new, DEPENDENTS)[0])
                self.assertEqual(classify(["webapp/bun.lock"], DEPENDENTS, lockfile_scope(old, new, DEPENDENTS)[0]),
                                 EVERY_WEB_APP)

    def test_other_workspace_root_files_keep_every_web_app(self):
        cms_only = selection(web=False, cms=True, native=False, integration=False)
        self.assertEqual(classify(["webapp/bun.lock", "webapp/package.json"], DEPENDENTS, cms_only), EVERY_WEB_APP)
        self.assertEqual(classify(["webapp/bun.lock"], DEPENDENTS, cms_only), cms_only)


class GitJourneyTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.repo = Path(self.temp.name)
        self.git("init", "-b", "main")
        self.git("config", "user.name", "CI fixture")
        self.git("config", "user.email", "ci@example.invalid")
        self.commit("webapp/apps/web/src/main.tsx", "initial")

    def git(self, *args):
        return subprocess.check_output(["git", "-C", str(self.repo), *args], stderr=subprocess.PIPE).decode().strip()

    def write(self, path, content):
        file = self.repo / path
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(content)

    def commit(self, path, content):
        self.write(path, content)
        self.git("add", ".")
        self.git("commit", "-m", "fixture")
        return self.git("rev-parse", "HEAD")

    def test_push_includes_all_commits_in_the_push(self):
        base = self.git("rev-parse", "HEAD")
        self.commit("macos/Clemii/App.swift", "native")
        head = self.commit("README.md", "docs")
        scope, _ = scope_for_event("push", dict(before=base, after=head), self.repo)
        self.assertEqual(scope, selection(web=False, cms=False, native=True, integration=True))

    def test_merge_group_checks_every_queued_change(self):
        base = self.git("rev-parse", "HEAD")
        self.commit("webapp/apps/web/src/main.tsx", "first queued pull request")
        head = self.commit("macos/Clemii/App.swift", "second queued pull request")
        event = {"merge_group": {"base_sha": base, "head_sha": head}}
        scope, _ = scope_for_event("merge_group", event, self.repo)
        self.assertEqual(scope, selection(web=True, cms=False, native=True, integration=True))

    def test_pr_uses_merge_base_not_unrelated_base_branch_changes(self):
        self.git("checkout", "-b", "feature")
        head = self.commit("webapp/apps/web/src/main.tsx", "new website")
        self.git("checkout", "main")
        base = self.commit("macos/Clemii/App.swift", "unrelated native change")
        event = {"pull_request": {"base": {"sha": base}, "head": {"sha": head}}}
        scope, _ = scope_for_event("pull_request", event, self.repo)
        self.assertEqual(scope, selection(web=True, cms=False, native=False, integration=False))

    def test_rename_out_of_component_still_checks_deleted_source(self):
        base = self.git("rev-parse", "HEAD")
        self.git("mv", "webapp/apps/web/src/main.tsx", "example.md")
        self.git("commit", "-m", "rename")
        head = self.git("rev-parse", "HEAD")
        scope, _ = scope_for_event("push", dict(before=base, after=head), self.repo)
        self.assertEqual(scope, selection(web=True, cms=False, native=False, integration=False))

    def test_a_release_bump_runs_only_the_release_notes_check(self):
        settings = "\t\t\t\tCURRENT_PROJECT_VERSION = {};\n\t\t\t\tCLEMII_RELEASE_SLUG = alpha.{};\n\t\t\t\tENABLE_APP_SANDBOX = NO;\n"
        self.commit(XCODE_PROJECT, settings.format(22, 13))
        base = self.git("rev-parse", "HEAD")
        self.write(XCODE_PROJECT, settings.format(23, 14))
        head = self.commit("macos/release-notes/0.1.0-alpha.14.md", "notes")
        scope, _ = scope_for_event("push", dict(before=base, after=head), self.repo)
        self.assertEqual(scope, selection(web=True, insights=True))

        self.write(XCODE_PROJECT, settings.format(24, 15).replace("NO", "YES"))
        changed = self.commit("README.md", "settings")
        scope, _ = scope_for_event("push", dict(before=head, after=changed), self.repo)
        self.assertEqual(scope, selection(web=False, cms=False, native=True, integration=True))

    def test_a_pull_request_lockfile_is_compared_from_its_merge_base(self):
        # main took the same package update meanwhile: the PR still changes it.
        self.commit("webapp/bun.lock", lockfile(BASE_PACKAGES))
        updated = lockfile({**BASE_PACKAGES, "shiki": ["shiki@1.1.0", "", {"dependencies": {"oniguruma": "^1"}}, "sha512-new"]})
        self.git("checkout", "-b", "feature")
        head = self.commit("webapp/bun.lock", updated)
        self.git("checkout", "main")
        self.write("README.md", "an unrelated change on main")
        base = self.commit("webapp/bun.lock", updated)
        event = {"pull_request": {"base": {"sha": base}, "head": {"sha": head}}}
        scope, reason = scope_for_event("pull_request", event, self.repo, DEPENDENTS)
        self.assertEqual(scope, selection(web=True, cms=True, native=False, integration=False))
        self.assertIn("shiki", reason)

    def test_a_merge_group_scopes_its_lockfile_change(self):
        base = self.commit("webapp/bun.lock", lockfile(BASE_PACKAGES))
        head = self.commit("webapp/bun.lock", lockfile({**BASE_PACKAGES, "hono": ["hono@4.0.1", "", {}, "sha512-new"]}))
        event = {"merge_group": {"base_sha": base, "head_sha": head}}
        scope, _ = scope_for_event("merge_group", event, self.repo, DEPENDENTS)
        self.assertEqual(scope, selection(web=True, cms=False, native=False, integration=True))

    def test_a_new_lockfile_runs_every_web_app(self):
        base = self.git("rev-parse", "HEAD")
        head = self.commit("webapp/bun.lock", lockfile(BASE_PACKAGES))
        scope, _ = scope_for_event("push", dict(before=base, after=head), self.repo, DEPENDENTS)
        self.assertEqual(scope, EVERY_WEB_APP)

    def test_rewritten_or_missing_base_runs_everything(self):
        scope, _ = scope_for_event("push", dict(before="a" * 40, after=self.git("rev-parse", "HEAD")), self.repo)
        self.assertEqual(scope, full_scope())


if __name__ == "__main__":
    unittest.main()
