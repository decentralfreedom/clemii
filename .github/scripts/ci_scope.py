# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Clemens Kressmann
"""Select CI jobs from a complete git diff. Unknown inputs run all checks."""

import json
import os
from pathlib import Path
import re
import subprocess


# Each deployable web app has its own CI job, named after its folder.
WEB_APPS = ("web", "cms", "insights", "updates-counter")
# A deployable service with an image, tools and lockfile of its own (Python): no
# change to the Bun workspace reaches it.
SERVICES = ("speech",)
# Each component's checks live in its own reusable workflow, which ci.yml calls;
# a change to one of them affects only that component (the standard monorepo
# layout). ci.yml itself, this script and its tests affect every component.
COMPONENT_WORKFLOWS = {
    ".github/workflows/ci-web.yml": ("web",),
    ".github/workflows/ci-cms.yml": ("cms",),
    ".github/workflows/ci-insights.yml": ("insights",),
    ".github/workflows/ci-updates-counter.yml": ("updates-counter",),
    ".github/workflows/ci-speech.yml": ("speech",),
    ".github/workflows/ci-macos.yml": ("native", "integration"),
}
# GitHub configuration that builds or tests no component: the pull request
# title check and labels (their own workflows, which run on every pull request),
# the tag-triggered release workflow (it runs only for a release tag, and the
# release scripts it calls are native files the native checks cover), the GitHub
# release notes categories, Dependabot's schedule, CodeQL (its own workflow, which
# runs on every pull request, so a change to it is checked by that run) and the
# merge queue retry (it runs after a failed queue run; the selection job runs its
# script's tests on every run).
NO_COMPONENT = {".github/workflows/pull-request.yml", ".github/workflows/pull-request-labels.yml",
                ".github/workflows/dependency-audit.yml", ".github/workflows/release-macos.yml",
                ".github/workflows/codeql.yml", ".github/workflows/merge-queue-retry.yml",
                ".github/scripts/queue_retry.py", ".github/scripts/test_queue_retry.py",
                ".github/release.yml", ".github/dependabot.yml"}

# Apps checked by another app's job: the admin ships inside the CMS image, and
# the CLI is a client of the CMS API, so a change to either side runs both.
SHIPPED_WITH = {"cms-admin": "cms", "cms-cli": "cms"}
REPOSITORY = Path(__file__).resolve().parents[2]
# A release bump changes only these two settings in the Xcode project. The
# release build compiles that exact commit and verifies the embedded version
# before anything is published, so it needs no native CI run of its own.
XCODE_PROJECT = "macos/Clemii/Clemii.xcodeproj/project.pbxproj"
VERSION_SETTING = re.compile(r"[+-]\t*(CURRENT_PROJECT_VERSION|CLEMII_RELEASE_SLUG) = [A-Za-z0-9.]+;")
LOCKFILE = "webapp/bun.lock"
# The lockfile format lockfile_scope() reads; any other version runs every web app.
LOCKFILE_VERSION = 1


def full_scope():
    return {**dict.fromkeys((*WEB_APPS, *SERVICES), True), "native": True, "integration": True}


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


class LockfileError(ValueError):
    """A lockfile this script cannot read with certainty."""


def parse_lockfile(text):
    """Parse bun.lock: JSON with trailing commas, which are dropped outside strings."""
    out, in_string, escaped, comma = [], False, False, None
    for char in text:
        if in_string:
            out.append(char)
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == '"':
                in_string = False
            continue
        if char.isspace():
            out.append(char)
            continue
        if comma is not None:
            # A comma counts only when another value follows before the closing bracket.
            if char not in "}]":
                out.insert(comma, ",")
            comma = None
        if char == ",":
            comma = len(out)
            continue
        out.append(char)
        in_string = char == '"'
    try:
        data = json.loads("".join(out))
    except ValueError as error:
        raise LockfileError(f"unreadable lockfile: {error}") from error
    if not isinstance(data, dict) or data.get("lockfileVersion") != LOCKFILE_VERSION:
        raise LockfileError("unknown lockfile version")
    workspaces, packages = data.get("workspaces"), data.get("packages")
    if not isinstance(workspaces, dict) or not isinstance(packages, dict):
        raise LockfileError("no workspaces or packages section")
    if not all(isinstance(entry, dict) for entry in workspaces.values()):
        raise LockfileError("a workspace entry is not an object")
    for key, entry in packages.items():
        if not (isinstance(entry, list) and entry and isinstance(entry[0], str)):
            raise LockfileError(f"the package {key} has an unknown format")
    return data


def _declared(entry):
    """Every dependency name a workspace entry or package metadata object declares."""
    names = set()
    for field, value in entry.items():
        if field.endswith(("ependencies", "Peers")):
            names.update(value if isinstance(value, (dict, list)) else ())
    return {name for name in names if isinstance(name, str)}


def _closures(lock):
    """Each workspace's external packages, transitively, as lockfile keys.

    Over-approximate on purpose: a dependency name reaches every key that is that
    name or ends with "/<name>" (Bun's nested copies such as "parent/name"), and
    optional and peer dependencies count too, so no installed package is missed.
    """
    packages = {key: entry for key, entry in lock["packages"].items() if "@workspace:" not in entry[0]}
    by_name = {}
    for key in packages:
        parts = key.split("/")
        for index in range(len(parts)):
            by_name.setdefault("/".join(parts[index:]), set()).add(key)
    requires = {key: set().union(*(_declared(meta) for meta in entry if isinstance(meta, dict)))
                for key, entry in packages.items()}
    closures = {}
    for workspace, entry in lock["workspaces"].items():
        reached, frontier = set(), set().union(*(by_name.get(name, set()) for name in _declared(entry)))
        while frontier:
            key = frontier.pop()
            if key not in reached:
                reached.add(key)
                frontier.update(*(by_name.get(name, set()) for name in requires[key]))
        closures[workspace] = reached
    return closures


def lockfile_scope(old_text, new_text, dependents=None):
    """The checks a change to webapp/bun.lock needs, and why; None runs every web app.

    Compares both sides: the external packages added, removed or changed (version,
    integrity or their own dependencies), and every workspace whose dependency
    closure in either lockfile reaches one of them. A workspace whose own dependency
    list changed is affected too. Workspaces map to apps as their source does in
    classify(), and integration runs when apps/web's own dependencies reach a change.
    Anything not understood returns None: never silently under-select.
    """
    try:
        if old_text is None or new_text is None:
            raise LockfileError("the lockfile is new, removed or unreadable from Git")
        old, new = parse_lockfile(old_text), parse_lockfile(new_text)
        sections = ("workspaces", "packages")
        if {k: v for k, v in old.items() if k not in sections} != {k: v for k, v in new.items() if k not in sections}:
            raise LockfileError("the lockfile's version, overrides or settings changed")
        if old["workspaces"].keys() != new["workspaces"].keys() or old["workspaces"].get("") != new["workspaces"].get(""):
            raise LockfileError("the workspace list or the root manifest changed")
        if any(old["workspaces"][key].get("name") != new["workspaces"][key].get("name") for key in old["workspaces"]):
            raise LockfileError("a workspace was renamed")
        changed = {key for key in old["packages"].keys() | new["packages"].keys()
                   if old["packages"].get(key) != new["packages"].get(key)}
        if any("@workspace:" in side["packages"][key][0] for side in (old, new) for key in changed if key in side["packages"]):
            raise LockfileError("a workspace package entry changed")
        affected = {key for key in new["workspaces"] if old["workspaces"][key] != new["workspaces"][key]}
        old_closures, new_closures = _closures(old), _closures(new)
        reached = set().union(*old_closures.values(), *new_closures.values())
        affected |= {key for key in new["workspaces"] if changed & (old_closures[key] | new_closures[key])}
        if unreached := sorted(changed - reached):
            # The graph walk missed it, so which apps install it is unknown.
            raise LockfileError(f"no workspace reaches {', '.join(unreached[:3])}")
    except LockfileError as error:
        return None, f"The lockfile change cannot be scoped ({error}): every web app."
    scope = dict.fromkeys(full_scope(), False)
    for workspace in sorted(affected):
        if match := re.fullmatch(r"apps/([^/]+)", workspace):
            app = SHIPPED_WITH.get(match.group(1), match.group(1))
            if app not in WEB_APPS:
                return None, f"The lockfile changes the unknown app {workspace}: every web app."
            scope[app] = True
            # The server installs every dependency of apps/web, so any change to its
            # own dependency closure counts, not only the server's imports.
            if workspace == "apps/web":
                scope["integration"] = True
        elif match := re.fullmatch(r"packages/([^/]+)", workspace):
            dependents = workspace_dependents() if dependents is None else dependents
            users = dependents.get(match.group(1))
            if users is None:
                return None, f"The lockfile changes the unknown package {workspace}: every web app."
            for app in users:
                scope[app] = True
        else:
            return None, f"The lockfile changes the workspace {workspace or 'root'}: every web app."
    names = sorted(changed)
    listed = ", ".join(names[:8]) + (f" and {len(names) - 8} more" if len(names) > 8 else "")
    return scope, (f"The lockfile changes {len(names)} packages ({listed or 'none'}) "
                   f"used by: {', '.join(sorted(affected)) or 'no workspace'}.")


def classify(paths, dependents=None, lockfile=None):
    """The checks a change needs.

    lockfile is lockfile_scope()'s selection for a change to webapp/bun.lock;
    without one, the lockfile counts as a workspace root file.
    """
    scope = dict.fromkeys(full_scope(), False)
    for path in paths:
        # Encrypted deployment secrets (webapp/deploy/README.md) build and test nothing.
        if path == "webapp/.sops.yaml" or path.startswith("webapp/deploy/"):
            continue
        if path in NO_COMPONENT:
            continue
        # The release notes (Markdown) are the website's release catalogue and
        # Insights' (its update speed per release), validated by both jobs, so
        # they must not fall under the documentation rule.
        if path.startswith("macos/release-notes/"):
            scope["web"] = scope["insights"] = True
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
            if app in SERVICES:
                scope[app] = True
                continue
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
            # Its cases are the Mac app's too (macos/Packages/ClemiiMeetings).
            if match.group(1) == "transcript":
                scope.update(web=True, native=True, integration=True)
        elif path == LOCKFILE and lockfile is not None:
            scope.update({name: True for name, enabled in lockfile.items() if enabled})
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


def comparison_range(event_name, event):
    """The event's (base, head, Git range separator), or None and why every check runs."""
    if event_name == "pull_request":
        base = event.get("pull_request", {}).get("base", {}).get("sha", "")
        head = event.get("pull_request", {}).get("head", {}).get("sha", "")
        separator = "..."
    elif event_name == "push":
        base, head = event.get("before", ""), event.get("after", "")
        separator = ".."
    elif event_name == "merge_group":
        # The queue's temporary branch: the base branch plus every queued pull request.
        group = event.get("merge_group", {})
        base, head = group.get("base_sha", ""), group.get("head_sha", "")
        separator = ".."
    else:
        return None, "Manual or unrecognized event: all checks."
    if not all(isinstance(sha, str) and re.fullmatch(r"[0-9a-f]{40}", sha)
               and sha != "0" * 40 for sha in (base, head)):
        return None, "No complete comparison range: all checks."
    return (base, head, separator), None


def changed_paths(event_name, event, cwd=None):
    """The paths an event changed, or None when every check must run."""
    found, reason = comparison_range(event_name, event)
    if found is None:
        return None, reason
    base, head, separator = found
    comparison = f"{base}{separator}{head}"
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


def lockfile_sides(event_name, event, cwd=None):
    """webapp/bun.lock before and after the event's change, None for a missing side.

    A pull request is compared from its merge base, like its diff, so a package
    change that also reached main in the meantime is not hidden.
    """
    found, _ = comparison_range(event_name, event)
    if found is None:
        return None, None
    base, head, separator = found

    def show(revision):
        try:
            return subprocess.check_output(["git", "show", f"{revision}:{LOCKFILE}"], cwd=cwd,
                                           stderr=subprocess.PIPE).decode("utf-8")
        except (subprocess.CalledProcessError, UnicodeError):
            return None

    if separator == "...":
        try:
            base = subprocess.check_output(["git", "merge-base", base, head], cwd=cwd,
                                           stderr=subprocess.PIPE).decode("utf-8").strip()
        except (subprocess.CalledProcessError, UnicodeError):
            return None, None
    return show(base), show(head)


def select(event_name, event, cwd=None, dependents=None):
    """The selected checks, whether to audit dependencies, and why."""
    paths, reason = changed_paths(event_name, event, cwd)
    if paths is None:
        return full_scope(), True, reason
    lockfile = None
    if LOCKFILE in paths:
        lockfile, why = lockfile_scope(*lockfile_sides(event_name, event, cwd), dependents)
        reason += " " + why
    return classify(paths, dependents, lockfile), audits_dependencies(paths), reason


def scope_for_event(event_name, event, cwd=None, dependents=None):
    scope, _, reason = select(event_name, event, cwd, dependents)
    return scope, reason


def main():
    event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())
    scope, audit, reason = select(os.environ["GITHUB_EVENT_NAME"], event)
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
