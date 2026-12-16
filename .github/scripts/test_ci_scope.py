# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Clemens Kressmann

from pathlib import Path
import subprocess
import tempfile
import unittest

import json

from ci_scope import (COMPONENT_WORKFLOWS, NO_COMPONENT, REPOSITORY, XCODE_PROJECT, audits_dependencies, changed_paths,
                      classify, full_scope, only_version_changed, scope_for_event, workspace_dependents)


class ScopeTests(unittest.TestCase):
    def test_website_does_not_allocate_a_mac(self):
        for path in ["webapp/apps/web/src/landing/landing.css", "webapp/apps/web/public/art/rose.glb",
                     "webapp/apps/web/shared/legal.ts", "webapp/apps/web/shared/releases.ts",
                     "webapp/apps/web/tests/landing.spec.ts", "webapp/apps/web/vite.config.ts"]:
            with self.subTest(path=path):
                self.assertEqual(classify([path]), dict(web=True, cms=False, native=False, integration=False))

    def test_contract_and_service_changes_keep_native_integration(self):
        for path in ["webapp/apps/web/server/app.ts", "webapp/apps/web/shared/contracts/proof.ts",
                     "webapp/apps/web/shared/provenance/canonical.ts", "webapp/apps/web/openapi/hush-provenance.json",
                     "webapp/apps/web/package.json", "webapp/apps/web/tsconfig.json"]:
            with self.subTest(path=path):
                self.assertEqual(classify([path]), dict(web=True, cms=False, native=False, integration=True))

    def test_native_changes_build_and_test_without_browser_jobs(self):
        for path in ["macos/Clemii/Clemii/App.swift", "macos/Packages/ClemiiProvenance/Package.resolved",
                     "macos/scripts/build-dmg.sh", "macos/Clemii/Clemii.xcodeproj/project.pbxproj"]:
            with self.subTest(path=path):
                self.assertEqual(classify([path]), dict(web=False, cms=False, native=True, integration=True))

    def test_release_notes_run_the_website_checks(self):
        # The website lists them and its job validates their format.
        for path in ["macos/release-notes/0.1.0-alpha.11.md", "macos/release-notes/README.md"]:
            with self.subTest(path=path):
                self.assertEqual(classify([path]), dict(web=True, cms=False, native=False, integration=False))

    def test_github_release_configuration_builds_nothing(self):
        for path in [".github/release.yml", ".github/workflows/pull-request-labels.yml", ".github/workflows/release-macos.yml"]:
            with self.subTest(path=path):
                self.assertEqual(classify([path]), dict(web=False, cms=False, native=False, integration=False))

    def test_documentation_does_not_start_product_builds(self):
        paths = ["README.md", "LICENSE", "macos/LICENSE", "macos/docs/settings.png",
                 "docs/explanation/ci.md", "webapp/apps/web/docs/user-journeys/legal-information.md",
                 ".github/ISSUE_TEMPLATE/bug.yml"]
        self.assertEqual(classify(paths), dict(web=False, cms=False, native=False, integration=False))

    def test_cms_changes_run_only_the_cms(self):
        for path in ["webapp/apps/cms/src/app.ts", "webapp/apps/cms/Dockerfile",
                     "webapp/apps/cms/src/db/migrations/0000_initial.sql"]:
            with self.subTest(path=path):
                self.assertEqual(classify([path]), dict(web=False, cms=True, native=False, integration=False))

    def test_website_counting_also_runs_the_funnel_check(self):
        self.assertTrue(classify(["webapp/apps/web/tests/funnel.spec.ts"])["cms"])
        self.assertTrue(classify(["webapp/apps/web/server/analytics.ts"])["cms"])
        self.assertFalse(classify(["webapp/apps/web/src/App.tsx"])["cms"])

    def test_shared_packages_run_the_apps_that_depend_on_them(self):
        dependents = {"article": {"web", "cms"}, "ui": {"cms"}}
        self.assertEqual(classify(["webapp/packages/article/src/article.ts"], dependents),
                         dict(web=True, cms=True, native=False, integration=False))
        self.assertEqual(classify(["webapp/packages/ui/src/button.tsx"], dependents),
                         dict(web=False, cms=True, native=False, integration=False))

    def test_workspace_root_files_run_every_web_app(self):
        for path in ["webapp/package.json", "webapp/bun.lock", "webapp/.dockerignore", "webapp/compose.yaml"]:
            with self.subTest(path=path):
                self.assertEqual(classify([path]), dict(web=True, cms=True, native=False, integration=True))

    def test_the_cms_admin_is_checked_by_the_cms_job(self):
        # The admin ships inside the CMS image, so the CMS job checks it.
        self.assertEqual(classify(["webapp/apps/cms-admin/src/main.tsx"]), dict(web=False, cms=True, native=False, integration=False))

    def test_the_cms_cli_is_checked_by_the_cms_job(self):
        # The CLI calls the CMS API, so the CMS job runs its journeys.
        self.assertEqual(classify(["webapp/apps/cms-cli/src/cli.ts"]), dict(web=False, cms=True, native=False, integration=False))
        self.assertIn("cms", workspace_dependents()["article"])

    def test_a_package_used_by_the_admin_runs_the_cms_job(self):
        self.assertIn("cms", workspace_dependents()["article"])
        self.assertNotIn("cms-admin", workspace_dependents()["article"])

    def test_encrypted_deployment_secrets_run_no_product_checks(self):
        for path in ["webapp/.sops.yaml", "webapp/deploy/production/cms.env", "webapp/deploy/README.md"]:
            with self.subTest(path=path):
                self.assertEqual(classify([path]), dict(web=False, cms=False, native=False, integration=False))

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
                         dict(web=True, cms=False, native=True, integration=True))

    def test_a_component_workflow_runs_only_its_component(self):
        self.assertEqual(classify([".github/workflows/ci-cms.yml"]), dict(web=False, cms=True, native=False, integration=False))
        self.assertEqual(classify([".github/workflows/ci-web.yml"]), dict(web=True, cms=False, native=False, integration=False))
        self.assertEqual(classify([".github/workflows/ci-macos.yml"]), dict(web=False, cms=False, native=True, integration=True))
        self.assertEqual(classify([".github/workflows/ci-cms.yml", "webapp/apps/web/src/main.tsx"]),
                         dict(web=True, cms=True, native=False, integration=False))

    def test_configuration_without_a_component_runs_no_product_checks(self):
        for path in [".github/workflows/pull-request.yml", ".github/workflows/codeql.yml", ".github/dependabot.yml"]:
            with self.subTest(path=path):
                self.assertEqual(classify([path]), dict(web=False, cms=False, native=False, integration=False))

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
                         dict(web=False, cms=False, native=False, integration=False))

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
        self.assertEqual(scope, dict(web=False, cms=False, native=True, integration=True))

    def test_merge_group_checks_every_queued_change(self):
        base = self.git("rev-parse", "HEAD")
        self.commit("webapp/apps/web/src/main.tsx", "first queued pull request")
        head = self.commit("macos/Clemii/App.swift", "second queued pull request")
        event = {"merge_group": {"base_sha": base, "head_sha": head}}
        scope, _ = scope_for_event("merge_group", event, self.repo)
        self.assertEqual(scope, dict(web=True, cms=False, native=True, integration=True))

    def test_pr_uses_merge_base_not_unrelated_base_branch_changes(self):
        self.git("checkout", "-b", "feature")
        head = self.commit("webapp/apps/web/src/main.tsx", "new website")
        self.git("checkout", "main")
        base = self.commit("macos/Clemii/App.swift", "unrelated native change")
        event = {"pull_request": {"base": {"sha": base}, "head": {"sha": head}}}
        scope, _ = scope_for_event("pull_request", event, self.repo)
        self.assertEqual(scope, dict(web=True, cms=False, native=False, integration=False))

    def test_rename_out_of_component_still_checks_deleted_source(self):
        base = self.git("rev-parse", "HEAD")
        self.git("mv", "webapp/apps/web/src/main.tsx", "example.md")
        self.git("commit", "-m", "rename")
        head = self.git("rev-parse", "HEAD")
        scope, _ = scope_for_event("push", dict(before=base, after=head), self.repo)
        self.assertEqual(scope, dict(web=True, cms=False, native=False, integration=False))

    def test_a_release_bump_runs_only_the_release_notes_check(self):
        settings = "\t\t\t\tCURRENT_PROJECT_VERSION = {};\n\t\t\t\tCLEMII_RELEASE_SLUG = alpha.{};\n\t\t\t\tENABLE_APP_SANDBOX = NO;\n"
        self.commit(XCODE_PROJECT, settings.format(22, 13))
        base = self.git("rev-parse", "HEAD")
        self.write(XCODE_PROJECT, settings.format(23, 14))
        head = self.commit("macos/release-notes/0.1.0-alpha.14.md", "notes")
        scope, _ = scope_for_event("push", dict(before=base, after=head), self.repo)
        self.assertEqual(scope, dict(web=True, cms=False, native=False, integration=False))

        self.write(XCODE_PROJECT, settings.format(24, 15).replace("NO", "YES"))
        changed = self.commit("README.md", "settings")
        scope, _ = scope_for_event("push", dict(before=head, after=changed), self.repo)
        self.assertEqual(scope, dict(web=False, cms=False, native=True, integration=True))

    def test_rewritten_or_missing_base_runs_everything(self):
        scope, _ = scope_for_event("push", dict(before="a" * 40, after=self.git("rev-parse", "HEAD")), self.repo)
        self.assertEqual(scope, full_scope())


if __name__ == "__main__":
    unittest.main()
