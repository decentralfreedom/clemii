#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Clemens Kressmann
"""Refuse a Sparkle private key that does not belong to the app's SUPublicEDKey.

Sparkle signs with whatever key it is given, and package-update.sh verifies with
that same key, so a wrong key would publish updates every installed copy refuses.
Exported keys (generate_keys -x) are the base64 32-byte seed, or for older keys
96 bytes whose last 32 bytes are the public key. Ed25519 needs OpenSSL 3; macOS's
own LibreSSL cannot derive it, so Homebrew's openssl@3 is preferred.
"""
import argparse
import base64
import plistlib
from pathlib import Path
import shutil
import subprocess
import sys

# DER (PKCS #8) header of an Ed25519 private key; the 32-byte seed follows.
ED25519_PKCS8_PREFIX = bytes.fromhex("302e020100300506032b657004220420")


def default_openssl() -> str:
    for candidate in ("/opt/homebrew/opt/openssl@3/bin/openssl", "/usr/local/opt/openssl@3/bin/openssl"):
        if Path(candidate).is_file():
            return candidate
    return shutil.which("openssl") or "openssl"


def public_key(private_key: bytes, openssl: str = "openssl") -> bytes:
    if len(private_key) == 96:
        return private_key[64:]
    if len(private_key) != 32:
        raise ValueError(f"Unexpected Sparkle key length {len(private_key)}: export it with generate_keys -x")
    result = subprocess.run([openssl, "pkey", "-inform", "DER", "-pubout", "-outform", "DER"],
                            input=ED25519_PKCS8_PREFIX + private_key, capture_output=True)
    if result.returncode or len(result.stdout) != 44:
        raise ValueError(f"{openssl} cannot derive an Ed25519 public key; install OpenSSL 3 (brew install openssl@3)")
    return result.stdout[-32:]


def check(key_file: Path, app: Path, openssl: str) -> str:
    """`app` is an app bundle or its Info.plist."""
    private_key = base64.b64decode(key_file.read_text().strip(), validate=True)
    info = app if app.suffix == ".plist" else app / "Contents/Info.plist"
    with info.open("rb") as source:
        expected = plistlib.load(source).get("SUPublicEDKey", "")
    actual = base64.b64encode(public_key(private_key, openssl)).decode()
    if actual != expected:
        raise ValueError("The Sparkle private key does not match the app's SUPublicEDKey; refusing to sign updates with it")
    return actual


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("key_file", type=Path)
    parser.add_argument("app", type=Path, help="The app bundle, or an Info.plist")
    parser.add_argument("--openssl", default=default_openssl())
    args = parser.parse_args()
    try:
        check(args.key_file, args.app, args.openssl)
    except (OSError, ValueError) as error:
        print(f"Sparkle key: failed: {error}", file=sys.stderr)
        return 1
    print("Sparkle key: matches the app's SUPublicEDKey")
    return 0


if __name__ == "__main__":
    sys.exit(main())
