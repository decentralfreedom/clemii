# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Clemens Kressmann
"""Select CI jobs from a complete git diff. Unknown inputs run all checks."""

import json
import os
from pathlib import Path
import re
import subprocess


# Each deployable web app has its own CI job, named after its folder.
WEB_APPS = ("web", "cms")
# Each component's checks live in its own reusable workflow, which ci.yml calls;
# a change to one of them affects only that component (the standard monorepo
# layout). ci.yml itself, this script and its tests affect every component.
COMPONENT_WORKFLOWS = {
    ".github/workflows/ci-web.yml": ("web",),
    ".github/workflows/ci-cms.yml": ("cms",),
    ".github/workflows/ci-macos.yml": ("native", "integration"),
}
# GitHub configuration that builds or tests no component: the pull request
# title check and labels (their own workflows, which run on every pull request),
# the tag-triggered release workflow (it runs only for a release tag, and the
# release scripts it calls are native files the native checks cover), the GitHub
# release notes categories, Dependabot's schedule and CodeQL (its own workflow, which
# runs on every pull request, so a change to it is checked by that run).
NO_COMPONENT = {".github/workflows/pull-request.yml", ".github/workflows/pull-request-labels.yml",
                ".github/workflows/dependency-audit.yml", ".github/workflows/release-macos.yml",
                ".github/workflows/codeql.yml", ".github/release.yml", ".github/dependabot.yml"}

# Apps checked by another app's job: the admin ships inside the CMS image, and
# the CLI is a client of the CMS API, so a change to either side runs both.
SHIPPED_WITH = {"cms-admin": "cms", "cms-cli": "cms"}
REPOSITORY = Path(__file__).resolve().parents[2]
# A release bump changes only these two settings in the Xcode project. The
# release build compiles that exact commit and verifies the embedded version
# before anything is published, so it needs no native CI run of its own.
XCODE_PROJECT = "macos/Clemii/Clemii.xcodeproj/project.pbxproj"
VERSION_SETTING = re.compile(r"[+-]\t*(CURRENT_PROJECT_VERSION|CLEMII_RELEASE_SLUG) = [A-Za-z0-9.]+;")


def full_scope():
    return {**dict.fromkeys(WEB_APPS, True), "native": True, "integration": True}


def workspace_dependents(root=REPOSITORY):
    """Map each webapp/packages/<name> folder to the apps that depend on it.

    Read from the workspace manifests, including packages that depend on other
    packages, so a shared change runs exactly the apps that use it.
    """
    webapp = root / "webapp"
    names = {}
    requires = {}
    for manifest in [*webapp.glob("apps/*/package.json"), *webapp.glob("packages/*/package.json")]:
        data = json.loads(manifest.read_text())
        key = f"{manifest.parent.parent.name}/{manifest.parent.name}"
        names[data["name"]] = key
        requires[key] = {dep for section in ("dependencies", "devDependencies")
                         for dep, version in data.get(section, {}).items() if str(version).startswith("workspace:")}
    dependents = {}
    for package in (key for key in requires if key.startswith("packages/")):
        users, frontier = set(), {package}
        while frontier:
            current = frontier.pop()
            for key, deps in requires.items():
                if key not in users and any(names.get(dep) == current for dep in deps):
                    users.add(key)
                    frontier.add(key)
        dependents[package.split("/", 1)[1]] = {
            SHIPPED_WITH.get(name, name) for name in (key.split("/", 1)[1] for key in users if key.startswith("apps/"))
        }
    return dependents


def classify(paths, dependents=None):
    """The checks a change needs."""
    scope = dict.fromkeys(full_scope(), False)
    for path in paths:
        # Encrypted deployment secrets (webapp/deploy/README.md) build and test nothing.
        if path == "webapp/.sops.yaml" or path.startswith("webapp/deploy/"):
            continue
        if path in NO_COMPONENT:
            continue
        # The release notes (Markdown) are the website's release catalogue and are
        # validated by its job, so they must not fall under the documentation rule.
        if path.startswith("macos/release-notes/"):
            scope["web"] = True
            continue
        if path in COMPONENT_WORKFLOWS:
            scope.update(dict.fromkeys(COMPONENT_WORKFLOWS[path], True))
            continue
        if path.endswith(".md") or path.startswith(
            ("docs/", "macos/docs/", ".github/ISSUE_TEMPLATE/")
        ) or re.match(r"webapp/(apps|packages)/[^/]+/docs/", path) or Path(path).name in {"LICENSE", "NOTICE"}:
            continue
        if path.startswith("macos/"):
            scope["native"] = scope["integration"] = True
        elif match := re.match(r"webapp/apps/([^/]+)/", path):
            app = SHIPPED_WITH.get(match.group(1), match.group(1))
            if app not in WEB_APPS:
                return full_scope()  # A new app must not silently skip CI.
            scope[app] = True
            if app == "web" and path.startswith((
                "webapp/apps/web/server/", "webapp/apps/web/openapi/",
                "webapp/apps/web/shared/contracts/", "webapp/apps/web/shared/provenance/",
            )) or path in {"webapp/apps/web/package.json", "webapp/apps/web/tsconfig.json"}:
                scope["integration"] = True
            # The funnel's end-to-end check (CMS job) runs on the website's counting too.
            if path in {"webapp/apps/web/server/analytics.ts", "webapp/apps/web/tests/funnel.spec.ts"}:
                scope["cms"] = True
        elif match := re.match(r"webapp/packages/([^/]+)/", path):
            dependents = workspace_dependents() if dependents is None else dependents
            users = dependents.get(match.group(1))
            if users is None:
                return full_scope()
            for app in users:
                scope[app] = True
        elif path.startswith("webapp/"):
            # Workspace root: manifest, lockfile, Docker and Compose files affect every app.
            scope.update(dict.fromkeys(WEB_APPS, True), integration=True)
        else:
            # CI, root configuration and future components must not silently skip.
            return full_scope()
    return scope


def audits_dependencies(paths):
    """Whether a change can bring in a new dependency advisory.

    Only the lockfile and the workspace manifests choose dependency versions. New
    advisories for unchanged dependencies are the daily audit's job
    (dependency-audit.yml), so they never fail an unrelated change.
    """
    return any(path in {"webapp/bun.lock", ".github/workflows/dependency-audit.yml"} or re.fullmatch(r"webapp/((apps|packages)/[^/]+/)?package\.json", path)
               for path in paths)


def only_version_changed(diff):
    """Whether a zero-context diff of the Xcode project changes only the release identity."""
    lines = [line for line in diff.splitlines() if line[:1] in "+-" and not line.startswith(("+++", "---"))]
    return bool(lines) and all(VERSION_SETTING.fullmatch(line) for line in lines)


def changed_paths(event_name, event, cwd=None):
    """The paths an event changed, or None when every check must run."""
    if event_name == "pull_request":
        base = event.get("pull_request", {}).get("base", {}).get("sha", "")
        head = event.get("pull_request", {}).get("head", {}).get("sha", "")
        comparison = f"{base}...{head}"
    elif event_name == "push":
        base, head = event.get("before", ""), event.get("after", "")
        comparison = f"{base}..{head}"
    elif event_name == "merge_group":
        # The queue's temporary branch: the base branch plus every queued pull request.
        group = event.get("merge_group", {})
        base, head = group.get("base_sha", ""), group.get("head_sha", "")
        comparison = f"{base}..{head}"
    else:
        return None, "Manual or unrecognized event: all checks."
    if not all(isinstance(sha, str) and re.fullmatch(r"[0-9a-f]{40}", sha)
               and sha != "0" * 40 for sha in (base, head)):
        return None, "No complete comparison range: all checks."
    try:
        changed = subprocess.check_output(
            ["git", "diff", "--name-only", "--no-renames", "-z", comparison, "--"],
            cwd=cwd, stderr=subprocess.PIPE,
        ).decode("utf-8").split("\0")
    except (subprocess.CalledProcessError, UnicodeError):
        return None, "Comparison unavailable (for example, rewritten history): all checks."
    paths = [path for path in changed if path]
    reason = f"Compared {len(paths)} changed paths, including deletions."
    if XCODE_PROJECT in paths:
        try:
            diff = subprocess.check_output(
                ["git", "diff", "-U0", "--no-renames", comparison, "--", XCODE_PROJECT],
                cwd=cwd, stderr=subprocess.PIPE,
            ).decode("utf-8")
        except (subprocess.CalledProcessError, UnicodeError):
            return None, "Comparison unavailable (for example, rewritten history): all checks."
        if only_version_changed(diff):
            paths.remove(XCODE_PROJECT)
            reason += " The Xcode project changes only the release version, which the release build verifies."
    return paths, reason


def scope_for_event(event_name, event, cwd=None):
    paths, reason = changed_paths(event_name, event, cwd)
    return (full_scope() if paths is None else classify(paths)), reason


def main():
    event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())
    paths, reason = changed_paths(os.environ["GITHUB_EVENT_NAME"], event)
    scope = full_scope() if paths is None else classify(paths)
    audit = paths is None or audits_dependencies(paths)
    with open(os.environ["GITHUB_OUTPUT"], "a") as output:
        for name, enabled in scope.items():
            output.write(f"{name}={str(enabled).lower()}\n")
        output.write(f"audit={str(audit).lower()}\n")
    print(reason)
    print(json.dumps({**scope, "audit": audit}))
    if summary := os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(summary, "a") as output:
            output.write("## Selected checks\n\n" + reason + "\n\n")
            for name, enabled in scope.items():
                output.write(f"- {name}: {'run' if enabled else 'unaffected'}\n")
            output.write(f"- dependency audit: {'run' if audit else 'dependencies unchanged'}\n")


if __name__ == "__main__":
    main()
