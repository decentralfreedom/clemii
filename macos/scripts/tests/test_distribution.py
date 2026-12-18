"""Release-tool regression tests. Application tests remain in Swift Testing."""
import base64
import json
import io
import os
import plistlib
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from check_distribution import (check, check_provisioning, check_signature, expected_preflight_findings,
                                xprotect_launch_scans_disabled)
from check_dmg_layout import check_volume
from check_sparkle_key import check as check_sparkle_key, default_openssl
from notarize_artifact import fingerprint, notarize, notary_credentials, save


METADATA = """Authority=Developer ID Application: Example (TEAM)
TeamIdentifier=TEAM
Timestamp=Nov 3, 2026
CodeDirectory flags=0x10000(runtime)
"""
SUBMISSION_ID = "ab3c4e69-2a39-4bc1-a324-8d52f006a402"


class InstallerLayoutChecks(unittest.TestCase):
    def test_packaged_assets_and_release_identity(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            volume = root / "volume"
            app = root / "export/clemii.app"
            metadata = {"CFBundleIdentifier": "com.decentralfreedom.clemii",
                        "CFBundleShortVersionString": "0.1.0",
                        "CFBundleVersion": "14", "ClemiiReleaseSlug": "alpha.5"}
            for target in (volume / "clemii.app", app):
                (target / "Contents").mkdir(parents=True)
                (target / "Contents/Info.plist").write_bytes(plistlib.dumps(metadata))
            background = root / "dmg-background.png"
            background.write_bytes(b"reviewed background fixture")
            (volume / ".background").mkdir()
            packaged_background = volume / ".background" / background.name
            packaged_background.write_bytes(background.read_bytes())
            (volume / "Applications").symlink_to("/Applications")
            # Reproduce the published headless image: assets exist but no layout.
            with self.assertRaisesRegex(ValueError, "Finder layout is missing"):
                check_volume(volume, background, app)
            (volume / ".DS_Store").write_bytes(b"Finder layout fixture")
            check_volume(volume, background, app)
            packaged_background.write_bytes(b"wrong background")
            with self.assertRaisesRegex(ValueError, "background"):
                check_volume(volume, background, app)
            packaged_background.write_bytes(background.read_bytes())
            (volume / "Applications").unlink()
            (volume / "Applications").symlink_to("/tmp")
            with self.assertRaisesRegex(ValueError, "Applications"):
                check_volume(volume, background, app)
            (volume / "Applications").unlink()
            (volume / "Applications").symlink_to("/Applications")
            metadata["CFBundleVersion"] = "13"
            (app / "Contents/Info.plist").write_bytes(plistlib.dumps(metadata))
            with self.assertRaisesRegex(ValueError, "CFBundleVersion"):
                check_volume(volume, background, app)

    def test_headless_release_stops_before_packaging_or_submission(self):
        script = Path(__file__).resolve().parents[1] / "release-dmg.sh"
        result = subprocess.run(["/bin/bash", str(script), "--app", "missing.app"],
                                capture_output=True, text=True,
                                env=dict(os.environ, CLEMII_DMG_HEADLESS="1", CLEMII_NOTARIZE="1"))
        self.assertEqual(result.returncode, 1)
        self.assertIn("only allowed with --local", result.stderr)


class SignatureChecks(unittest.TestCase):
    def test_valid_signature(self):
        check_signature(METADATA, {}, "TEAM", True)

    def test_keychain_group_stays_inside_the_team(self):
        check_signature(METADATA, {"keychain-access-groups": ["TEAM.com.decentralfreedom.clemii"]}, "TEAM", True)
        with self.assertRaises(ValueError):
            check_signature(METADATA, {"keychain-access-groups": ["OTHER.com.example"]}, "TEAM", True)

    def test_keychain_group_needs_an_embedded_profile(self):
        with tempfile.TemporaryDirectory() as directory:
            app = Path(directory, "clemii.app")
            (app / "Contents").mkdir(parents=True)
            entitlements = {"keychain-access-groups": ["TEAM.com.decentralfreedom.clemii"]}
            with self.assertRaises(ValueError):
                check_provisioning(app, entitlements)
            (app / "Contents/embedded.provisionprofile").write_bytes(b"profile")
            check_provisioning(app, entitlements)
            # Without the entitlement, secrets would fall back to the file-based keychain.
            with self.assertRaises(ValueError):
                check_provisioning(app, {})

    def test_rejects_debug_signature(self):
        with self.assertRaisesRegex(ValueError, "Debug"):
            check_signature(METADATA, {"com.apple.security.get-task-allow": True}, "TEAM", True)

    def test_rejects_each_signing_defect(self):
        for old, new in (("Developer ID Application", "Apple Development"),
                         ("TeamIdentifier=TEAM", "TeamIdentifier=OTHER"),
                         ("Timestamp=", "Signed Time="), ("(runtime)", "(none)")):
            with self.subTest(defect=old), self.assertRaises(ValueError):
                check_signature(METADATA.replace(old, new), {}, "TEAM", True)

    def test_dylib_does_not_require_process_runtime_flag(self):
        check_signature(METADATA.replace("(runtime)", "(none)"), {}, "TEAM", False)

    def test_only_missing_ticket_is_expected_before_submission(self):
        missing = {"SyspolicyCheckShortError": "Notary Ticket Missing"}
        def result(findings, code=70):
            return subprocess.CompletedProcess([], code, json.dumps({"output": findings}), "")
        for launch_scans_disabled in (False, True):
            self.assertEqual(expected_preflight_findings(result([missing]), launch_scans_disabled),
                             ["Notary Ticket Missing"])
            for value in (result([]), result([missing], 1), result([missing, {}]),
                          result([{"SyspolicyCheckShortError": "Invalid Signature"}]),
                          result([missing, {"SyspolicyCheckShortError": "Invalid Signature"}]),
                          result({"SyspolicyCheckShortError": "Notary Ticket Missing"}),
                          subprocess.CompletedProcess([], 70, "invalid JSON", "")):
                with self.subTest(value=value, launch_scans_disabled=launch_scans_disabled):
                    self.assertIsNone(expected_preflight_findings(value, launch_scans_disabled))

    def test_xprotect_error_is_expected_only_where_launch_scans_are_off(self):
        # syspolicy_check's output for alpha.16 on GitHub's macos-26 runner (run 50396263684).
        release_runner = subprocess.CompletedProcess([], 70, json.dumps({"output": [
            {"SyspolicyCheckErrorLevel": "Fatal", "SyspolicyCheckShortError": "Notary Ticket Missing",
             "SyspolicyCheckErrorFile": "/Users/runner/work/clemii/clemii/macos/artifacts/release/export/clemii.app"},
            {"SyspolicyCheckErrorLevel": "Fatal", "SyspolicyCheckShortError": "Internal Xprotect Error",
             "SyspolicyCheckLongError": "One or more files in your application triggered an Xprotect error."},
        ]}), "")
        self.assertEqual(expected_preflight_findings(release_runner, True),
                         ["Notary Ticket Missing", "Internal Xprotect Error"])
        # Where XProtect scans apps at launch, the same error is a real finding.
        self.assertIsNone(expected_preflight_findings(release_runner, False))
        # It never stands in for the missing ticket: a notarized app must assess cleanly.
        xprotect_only = subprocess.CompletedProcess([], 70, json.dumps({"output": [
            {"SyspolicyCheckShortError": "Internal Xprotect Error"}]}), "")
        self.assertIsNone(expected_preflight_findings(xprotect_only, True))

    def test_reads_launch_scans_from_xprotect_status(self):
        def status(stdout, code=0):
            return subprocess.CompletedProcess([], code, stdout, "")
        # `xprotect status` on GitHub's macos-26 runner and on a developer Mac.
        self.assertTrue(xprotect_launch_scans_disabled(status(
            "XProtect launch scans: disabled\nXProtect background scans: enabled\n")))
        for value in (status("XProtect launch scans: enabled\nXProtect background scans: enabled\n"),
                      status("XProtect launch scans: disabled\n", 1), status(""),
                      status("XProtect launch scans: disabled for now\n")):
            with self.subTest(value=value):
                self.assertFalse(xprotect_launch_scans_disabled(value))

    def test_postflight_never_tolerates_policy_findings(self):
        # Drive check() itself so the phase rule cannot drift from the helpers above.
        findings = json.dumps({"output": [{"SyspolicyCheckShortError": "Notary Ticket Missing"},
                                          {"SyspolicyCheckShortError": "Internal Xprotect Error"}]})
        for phase, passes in (("preflight", True), ("postflight", False)):
            with self.subTest(phase=phase), tempfile.TemporaryDirectory() as temporary:
                app = Path(temporary, "clemii.app")
                (app / "Contents/MacOS").mkdir(parents=True)
                (app / "Contents/Info.plist").write_bytes(plistlib.dumps({
                    "CFBundleIdentifier": "com.decentralfreedom.clemii", "CFBundleExecutable": "clemii"}))
                (app / "Contents/MacOS/clemii").write_bytes(b"\xcf\xfa\xed\xfe fixture")
                (app / "Contents/embedded.provisionprofile").write_bytes(b"profile")
                entitlements = plistlib.dumps({"keychain-access-groups": ["TEAM.com.decentralfreedom.clemii"]})
                def fake_run(*args, required=True):
                    tool = Path(args[0]).name
                    stdout, stderr, code = "", "", 0
                    if tool == "lipo":
                        stdout = "arm64\n"
                    elif tool == "otool":
                        stdout = "MH_MAGIC_64 ARM64 EXECUTE\n"
                    elif tool == "codesign" and "--entitlements" in args:
                        stdout = entitlements.decode()
                    elif tool == "codesign" and "-d" in args:
                        stderr = METADATA
                    elif tool == "syspolicy_check":
                        stdout, code = findings, 70
                    elif tool == "xprotect":
                        stdout = "XProtect launch scans: disabled\nXProtect background scans: enabled\n"
                    return subprocess.CompletedProcess(args, code, stdout, stderr)
                with patch("check_distribution.run", fake_run), patch("sys.stdout", new_callable=io.StringIO):
                    if passes:
                        report = check(app, "TEAM", phase)
                        self.assertEqual(report["policy"]["expected_before_notarization"],
                                         ["Notary Ticket Missing", "Internal Xprotect Error"])
                    else:
                        with self.assertRaisesRegex(RuntimeError, "Distribution assessment failed"):
                            check(app, "TEAM", phase)


class NotaryChecks(unittest.TestCase):
    def test_dmg_submission_covers_app_and_failure_stops_stapling(self):
        # Exercise the packaging entry point with a real app plist and isolated
        # command doubles. No signing identity, network or Apple account is used.
        for notary_exit in (0, 37):
            with self.subTest(notary_exit=notary_exit), tempfile.TemporaryDirectory() as temporary:
                root = Path(temporary)
                app = root / "clemii.app"
                (app / "Contents").mkdir(parents=True)
                (app / "Contents/Info.plist").write_bytes(plistlib.dumps({
                    "CFBundleShortVersionString": "0.1.0",
                    "CFBundleVersion": "13",
                    "ClemiiReleaseSlug": "alpha.4",
                }))
                commands_path = root / "commands.jsonl"
                binaries = root / "bin"
                binaries.mkdir()
                tool_source = f"#!{sys.executable}\n" + '''import json, os, pathlib, sys
tool = pathlib.Path(sys.argv[0]).name
args = sys.argv[1:]
with open(os.environ["CLEMII_TEST_COMMANDS"], "a") as log:
    log.write(json.dumps([tool, *args]) + "\\n")
if tool == "create-dmg":
    pathlib.Path(args[-2]).write_bytes(b"packaging fixture")
if tool == "codesign":
    for arg in args:
        if arg.startswith("--extract-certificates="):
            pathlib.Path(arg.split("=", 1)[1] + "0").write_bytes(b"certificate fixture")
if tool == "python3" and pathlib.Path(args[0]).name == "notarize_artifact.py":
    sys.exit(int(os.environ["CLEMII_TEST_NOTARY_EXIT"]))
'''
                for name in ("python3", "create-dmg", "codesign", "xcrun"):
                    tool = binaries / name
                    tool.write_text(tool_source)
                    tool.chmod(0o755)
                environment = {key: value for key, value in os.environ.items() if not key.startswith(("HUSH_", "CLEMII_"))}
                environment.update(PATH=f"{binaries}:{os.environ['PATH']}",
                                   CLEMII_NOTARIZE="1", CLEMII_TEST_NOTARY_EXIT=str(notary_exit),
                                   CLEMII_TEST_COMMANDS=str(commands_path))
                output = root / "clemii.dmg"
                script = Path(__file__).resolve().parents[1] / "release-dmg.sh"
                result = subprocess.run(["/bin/bash", str(script), "--app", str(app),
                                         "--output", str(output)], capture_output=True,
                                        text=True, env=environment)
                self.assertEqual(result.returncode, notary_exit, result.stderr)
                commands = [json.loads(line) for line in commands_path.read_text().splitlines()]
                submissions = [command for command in commands
                               if command[0] == "python3" and Path(command[1]).name == "notarize_artifact.py"]
                self.assertEqual([command[2:] for command in submissions], [[str(output)]])
                staples = [command for command in commands if command[:3] == ["xcrun", "stapler", "staple"]]
                if notary_exit:
                    self.assertEqual(staples, [])
                    self.assertFalse(any("postflight" in command for command in commands))
                else:
                    self.assertEqual(staples, [["xcrun", "stapler", "staple", str(app)]])
                    self.assertLess(commands.index(submissions[0]), commands.index(staples[0]))
                    self.assertIn("postflight", commands[-1])

    def test_default_build_reaches_archive_under_macos_bash(self):
        # Stop at the archive invocation; no signing, build or upload occurs.
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            fake_xcode = root / "xcodebuild"
            fake_xcode.write_text('#!/bin/sh\n[ "$1" != "-version" ] || exit 0\nprintf "%s\\n" "$@"\nexit 42\n')
            fake_xcode.chmod(0o755)
            environment = {key: value for key, value in os.environ.items() if not key.startswith(("HUSH_", "CLEMII_"))}
            environment.update(PATH=f"{root}:{os.environ['PATH']}", CLEMII_RELEASE_DIRECTORY=str(root / "release"))
            script = Path(__file__).resolve().parents[1] / "build-dmg.sh"
            result = subprocess.run(["/bin/bash", str(script)], capture_output=True, text=True, env=environment)
            self.assertEqual(result.returncode, 42, result.stderr)
            self.assertIn("archive", result.stdout)
            self.assertIn("-onlyUsePackageVersionsFromResolvedFile", result.stdout)
            self.assertIn("ARCHS=arm64", result.stdout)
            self.assertNotIn("-skipMacroValidation", result.stdout)
            self.assertIn("-allowProvisioningUpdates", result.stdout)
            self.assertIn("CODE_SIGN_STYLE=Automatic", result.stdout)
            # The project's development placeholders stay unless a release names itself.
            self.assertNotIn("CURRENT_PROJECT_VERSION=", result.stdout)

    def test_ci_build_signs_manually_with_the_release_identity(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            fake_xcode = root / "xcodebuild"
            fake_xcode.write_text('#!/bin/sh\n[ "$1" != "-version" ] || exit 0\nprintf "%s\\n" "$@"\nexit 42\n')
            fake_xcode.chmod(0o755)
            environment = {key: value for key, value in os.environ.items() if not key.startswith(("HUSH_", "CLEMII_"))}
            environment.update(PATH=f"{root}:{os.environ['PATH']}", CLEMII_RELEASE_DIRECTORY=str(root / "release"),
                               CLEMII_PROVISIONING_PROFILE="clemii Developer ID", CLEMII_MARKETING_VERSION="1.0.0",
                               CLEMII_BUILD_NUMBER="30", CLEMII_RELEASE_SLUG="", CLEMII_RELEASE_CHANNEL="")
            script = Path(__file__).resolve().parents[1] / "build-dmg.sh"
            result = subprocess.run(["/bin/bash", str(script)], capture_output=True, text=True, env=environment)
            self.assertEqual(result.returncode, 42, result.stderr)
            arguments = result.stdout.splitlines()
            for expected in ("CODE_SIGN_STYLE=Manual", "CODE_SIGN_IDENTITY=Developer ID Application",
                             "CLEMII_PROVISIONING_PROFILE=clemii Developer ID",
                             "CLEMII_CODE_SIGN_ENTITLEMENTS=Clemii/Clemii-Team.entitlements",
                             "MARKETING_VERSION=1.0.0", "CURRENT_PROJECT_VERSION=30",
                             "CLEMII_RELEASE_SLUG=", "CLEMII_RELEASE_CHANNEL="):
                self.assertIn(expected, arguments)
            self.assertNotIn("-allowProvisioningUpdates", arguments)
            # On the command line the entitlements would reach every package target too.
            self.assertFalse(any(argument.startswith("CODE_SIGN_ENTITLEMENTS=") for argument in arguments))
            with (root / "release/ExportOptions.plist").open("rb") as source:
                options = plistlib.load(source)
            self.assertEqual(options["signingStyle"], "manual")
            self.assertEqual(options["signingCertificate"], "Developer ID Application")
            self.assertEqual(options["provisioningProfiles"], {"com.decentralfreedom.clemii": "clemii Developer ID"})

    def test_a_notarized_build_must_name_its_release(self):
        environment = {key: value for key, value in os.environ.items() if not key.startswith(("HUSH_", "CLEMII_"))}
        environment.update(CLEMII_NOTARIZE="1")
        script = Path(__file__).resolve().parents[1] / "build-dmg.sh"
        result = subprocess.run(["/bin/bash", str(script)], capture_output=True, text=True, env=environment)
        self.assertEqual(result.returncode, 1)
        self.assertIn("CLEMII_RELEASE_TAG", result.stderr)

    def test_submission_requires_explicit_opt_in(self):
        environment = dict(os.environ, CLEMII_NOTARIZE="0")
        script = Path(__file__).resolve().parents[1] / "notarize_artifact.py"
        result = subprocess.run([sys.executable, str(script), "missing.app"],
                                capture_output=True, text=True, env=environment)
        self.assertEqual(result.returncode, 2)
        self.assertIn("Submission is opt-in", result.stderr)

    def test_notary_credentials_from_an_api_key_or_the_keychain_profile(self):
        self.assertEqual(notary_credentials({}), ("--keychain-profile", "HushNotary"))
        self.assertEqual(notary_credentials({"CLEMII_NOTARY_KEYCHAIN_PROFILE": "Other"}), ("--keychain-profile", "Other"))
        with tempfile.NamedTemporaryFile(suffix=".p8") as key:
            environment = {"CLEMII_NOTARY_KEY_PATH": key.name, "CLEMII_NOTARY_KEY_ID": "KEYID",
                           "CLEMII_NOTARY_ISSUER": "issuer-uuid", "CLEMII_NOTARY_KEYCHAIN_PROFILE": "Ignored"}
            self.assertEqual(notary_credentials(environment),
                             ("--key", key.name, "--key-id", "KEYID", "--issuer", "issuer-uuid"))
            with self.assertRaisesRegex(ValueError, "CLEMII_NOTARY_ISSUER"):
                notary_credentials({"CLEMII_NOTARY_KEY_PATH": key.name, "CLEMII_NOTARY_KEY_ID": "KEYID"})
        with self.assertRaisesRegex(ValueError, "not found"):
            notary_credentials({"CLEMII_NOTARY_KEY_PATH": "/missing.p8", "CLEMII_NOTARY_KEY_ID": "K", "CLEMII_NOTARY_ISSUER": "I"})

    def test_sparkle_key_must_belong_to_the_app(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            info = root / "Info.plist"
            public = os.urandom(32)
            info.write_bytes(plistlib.dumps({"SUPublicEDKey": base64.b64encode(public).decode()}))
            # Older exports: 64 private bytes, then the public key.
            key = root / "sparkle.key"
            key.write_text(base64.b64encode(os.urandom(64) + public).decode() + "\n")
            self.assertEqual(check_sparkle_key(key, info, "openssl"), base64.b64encode(public).decode())
            key.write_text(base64.b64encode(os.urandom(96)).decode())
            with self.assertRaisesRegex(ValueError, "does not match"):
                check_sparkle_key(key, info, "openssl")
            key.write_text(base64.b64encode(os.urandom(48)).decode())
            with self.assertRaisesRegex(ValueError, "length 48"):
                check_sparkle_key(key, info, "openssl")

    @unittest.skipUnless(subprocess.run([default_openssl(), "version"], capture_output=True, text=True).stdout.startswith("OpenSSL 3"),
                         "requires OpenSSL 3 for Ed25519")
    def test_sparkle_seed_derives_the_public_key(self):
        # RFC 8032, section 7.1, test 1.
        seed = bytes.fromhex("9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60")
        expected = bytes.fromhex("d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a")
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            info = root / "Info.plist"
            info.write_bytes(plistlib.dumps({"SUPublicEDKey": base64.b64encode(expected).decode()}))
            key = root / "sparkle.key"
            key.write_text(base64.b64encode(seed).decode())
            check_sparkle_key(key, info, default_openssl())

    def test_fingerprint_detects_resource_and_symlink_changes(self):
        with tempfile.TemporaryDirectory() as temporary:
            app = Path(temporary)
            resource = app / "resource"
            resource.write_text("original")
            before = fingerprint(app)
            resource.write_text("changed")
            self.assertNotEqual(fingerprint(app), before)
            link = app / "link"
            link.symlink_to("resource")
            before = fingerprint(app)
            link.unlink()
            link.symlink_to("elsewhere")
            self.assertNotEqual(fingerprint(app), before)

    def test_resume_never_resubmits_and_only_accepted_can_staple(self):
        for status in ("In Progress", "Invalid", "Accepted"):
            with self.subTest(status=status), tempfile.TemporaryDirectory() as temporary:
                root = Path(temporary)
                app = root / "clemii.dmg"
                app.write_bytes(b"signed fixture")
                reports = root / "reports"
                reports.mkdir()
                save(reports / f"clemii.dmg-{fingerprint(app)}.json", {"id": SUBMISSION_ID})
                commands = []
                def fake_run(*args, **kwargs):
                    commands.append(args)
                    body = json.dumps({"id": SUBMISSION_ID, "status": status})
                    return subprocess.CompletedProcess(args, 1 if "validate" in args else 0, body, "")
                with patch("notarize_artifact.check", return_value={}), patch("notarize_artifact.run", fake_run), patch("sys.stdout", new_callable=io.StringIO):
                    if status == "Accepted":
                        notarize(app, ("--keychain-profile", "profile"), "TEAM", reports, SUBMISSION_ID)
                    else:
                        with self.assertRaisesRegex(RuntimeError, "Apple status"):
                            notarize(app, ("--keychain-profile", "profile"), "TEAM", reports, SUBMISSION_ID)
                self.assertFalse(any("submit" in command for command in commands))
                self.assertEqual(any("staple" in command for command in commands), status == "Accepted")


@unittest.skipUnless(os.environ.get("CLEMII_DISTRIBUTION_TEST_APP"), "requires an exported app")
class ExportedBundleChecks(unittest.TestCase):
    def test_modified_resource_invalidates_actual_export(self):
        original = Path(os.environ["CLEMII_DISTRIBUTION_TEST_APP"])
        script = Path(__file__).resolve().parents[1] / "check_distribution.py"
        with tempfile.TemporaryDirectory(prefix="hush-seal-test-") as temporary:
            candidate = Path(temporary) / "clemii.app"
            subprocess.run(["/usr/bin/ditto", str(original), str(candidate)], check=True)
            # Bundle resources are covered by the outer signature seal.
            with (candidate / "Contents/Info.plist").open("ab") as target:
                target.write(b"\n<!-- modified after export -->\n")
            result = subprocess.run([sys.executable, str(script), str(candidate)],
                                    capture_output=True, text=True)
            self.assertEqual(result.returncode, 1)
            self.assertIn("codesign --verify", result.stdout)


if __name__ == "__main__":
    unittest.main()
