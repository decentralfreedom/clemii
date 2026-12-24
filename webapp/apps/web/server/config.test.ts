import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig, loadServiceKey } from "./config";
import { createEphemeralServiceKey } from "./crypto/p256";

describe("settings named before the rename", () => {
  test("a HUSH_ setting stands in for its missing CLEMII_ twin", () => {
    const config = loadConfig({ NODE_ENV: "test", HUSH_PUBLIC_BASE_URL: "https://old.example", HUSH_READ_ONLY: "1" });
    expect([config.publicBaseUrl, config.readOnly]).toEqual(["https://old.example", true]);
  });

  test("the CLEMII_ setting wins when both are set", () => {
    const config = loadConfig({ NODE_ENV: "test", HUSH_PUBLIC_BASE_URL: "https://old.example", CLEMII_PUBLIC_BASE_URL: "https://clemii.com" });
    expect(config.publicBaseUrl).toBe("https://clemii.com");
  });

  test("an empty CLEMII_ setting counts as missing", () => {
    // BuildKit sets an optional build secret that was not passed to an empty string.
    const config = loadConfig({ NODE_ENV: "test", HUSH_PUBLIC_BASE_URL: "https://old.example", CLEMII_PUBLIC_BASE_URL: "" });
    expect(config.publicBaseUrl).toBe("https://old.example");
  });
});

describe("proof short-link configuration", () => {
  test("uses the local resolver path by default", () => {
    const config = loadConfig({
      NODE_ENV: "test",
      CLEMII_PUBLIC_BASE_URL: "http://127.0.0.1:4173",
    });

    expect(config.shortBaseUrl).toBe("http://127.0.0.1:4173/s/");
  });

  test("derives the production resolver path from the canonical origin", () => {
    const config = loadConfig({
      NODE_ENV: "production",
      CLEMII_PUBLIC_BASE_URL: "https://behu.sh",
    });

    expect(config.shortBaseUrl).toBe("https://behu.sh/s/");
    expect(config.allowedOrigin).toBe("https://behu.sh");
  });

  test("normalizes a first-party short domain", () => {
    const config = loadConfig({
      NODE_ENV: "production",
      CLEMII_PUBLIC_BASE_URL: "https://verify.hush.app",
      CLEMII_SHORT_BASE_URL: "https://behu.sh",
    });

    expect(config.shortBaseUrl).toBe("https://behu.sh/");
  });

  test("rejects insecure production and credential-bearing domains", () => {
    expect(() =>
      loadConfig({
        NODE_ENV: "production",
        CLEMII_SHORT_BASE_URL: "http://behu.sh",
      }),
    ).toThrow("must use HTTPS in production");
    expect(() =>
      loadConfig({
        NODE_ENV: "test",
        CLEMII_SHORT_BASE_URL: "https://user:secret@behu.sh/",
      }),
    ).toThrow("must not contain credentials");
  });

  test("generates the signing key on first start, reuses it, and keeps every public key", async () => {
    const dataDirectory = await mkdtemp(join(tmpdir(), "hush-service-key-"));
    try {
      const production = loadConfig({
        NODE_ENV: "production",
        CLEMII_PUBLIC_BASE_URL: "https://behu.sh",
        CLEMII_SHORT_BASE_URL: "https://behu.sh",
        CLEMII_DATA_DIR: dataDirectory,
        CLEMII_SERVICE_KEY_ID: "hush-production-1",
      });
      const first = await loadServiceKey(production);
      const second = await loadServiceKey(production);
      // Generated keys name themselves by fingerprint, so a replacement never reuses an id.
      expect(first.id).toMatch(/^hush-[A-Za-z0-9_-]{16}$/);
      expect(second.id).toBe(first.id);
      expect(second.publicJwk).toEqual(first.publicJwk);

      // Rotation: delete the private key and restart. A new key signs from now
      // on; the old public key stays known for the receipts it signed.
      await rm(join(dataDirectory, "service-key.json"));
      const rotated = await loadServiceKey(production);
      expect(rotated.id).not.toBe(first.id);
      expect(rotated.publicKeys).toEqual({ [first.id]: first.publicJwk, [rotated.id]: rotated.publicJwk });
      const stored = await Bun.file(join(dataDirectory, "service-public-keys.json")).json();
      expect(Object.keys(stored).sort()).toEqual([first.id, rotated.id].sort());
      expect(JSON.stringify(stored)).not.toContain('"d"');
    } finally {
      await rm(dataDirectory, { recursive: true, force: true });
    }
  });

  test("keeps an existing key with its original id", async () => {
    const dataDirectory = await mkdtemp(join(tmpdir(), "hush-service-key-"));
    try {
      const legacy = await createEphemeralServiceKey();
      const privateJwk = await crypto.subtle.exportKey("jwk", legacy.privateKey);
      await Bun.write(join(dataDirectory, "service-key.json"), JSON.stringify({ id: "hush-production-1", privateJwk }));
      const loaded = await loadServiceKey(loadConfig({
        NODE_ENV: "production",
        CLEMII_PUBLIC_BASE_URL: "https://behu.sh",
        CLEMII_SHORT_BASE_URL: "https://behu.sh",
        CLEMII_DATA_DIR: dataDirectory,
      }));
      expect(loaded.id).toBe("hush-production-1");
      expect(loaded.publicJwk).toEqual(legacy.publicJwk);
      expect(loaded.publicKeys).toEqual({ "hush-production-1": legacy.publicJwk });
    } finally {
      await rm(dataDirectory, { recursive: true, force: true });
    }
  });

  test("reads read-only mode and a bounded shutdown drain", () => {
    expect(loadConfig({ NODE_ENV: "test" })).toMatchObject({ readOnly: false, shutdownDrainMs: 10_000 });
    expect(loadConfig({ NODE_ENV: "test", CLEMII_READ_ONLY: "1", CLEMII_SHUTDOWN_DRAIN_MS: "2500" }))
      .toMatchObject({ readOnly: true, shutdownDrainMs: 2_500 });
    expect(() => loadConfig({ NODE_ENV: "test", CLEMII_SHUTDOWN_DRAIN_MS: "-1" })).toThrow("CLEMII_SHUTDOWN_DRAIN_MS");
    expect(() => loadConfig({ NODE_ENV: "test", CLEMII_SHUTDOWN_DRAIN_MS: "90000" })).toThrow("CLEMII_SHUTDOWN_DRAIN_MS");
  });
});

describe("audio-to-text model source", () => {
  test("uses the pinned upstream outside tests, a local directory when given, and nothing upstream in tests", () => {
    expect(loadConfig({ NODE_ENV: "production", CLEMII_PUBLIC_BASE_URL: "https://clemii.com", CLEMII_DATA_DIR: "/app/data" }).models).toEqual({ directory: undefined, upstream: "https://huggingface.co", cacheDirectory: "/app/data/models" });
    expect(loadConfig({ NODE_ENV: "test" }).models).toEqual({ directory: undefined });
    expect(loadConfig({ NODE_ENV: "test", CLEMII_MODEL_DIR: "/srv/models" }).models).toEqual({ directory: "/srv/models" });
    expect(loadConfig({ NODE_ENV: "development", CLEMII_MODEL_UPSTREAM: "none" }).models.upstream).toBeUndefined();
    expect(loadConfig({ NODE_ENV: "development", CLEMII_MODEL_UPSTREAM: "https://models.example/path" }).models.upstream).toBe("https://models.example");
    expect(() => loadConfig({ NODE_ENV: "production", CLEMII_PUBLIC_BASE_URL: "https://clemii.com", CLEMII_MODEL_UPSTREAM: "http://models.example" })).toThrow("HTTPS");
  });
});
