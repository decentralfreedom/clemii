// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
/** A local S3-compatible server for tests. No live bucket is accessed. */
export function startS3Fixture() {
  const objects = new Map<string, Uint8Array>();
  const state = { down: false };
  const server = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    async fetch(request) {
      const path = new URL(request.url).pathname;
      if (state.down || !request.headers.get("authorization")?.startsWith("AWS4-HMAC-SHA256 ")) {
        return new Response(null, { status: 403 });
      }
      if (request.method === "PUT") {
        objects.set(path, new Uint8Array(await request.arrayBuffer()));
        return new Response(null, { status: 200 });
      }
      if (request.method === "DELETE") {
        objects.delete(path);
        return new Response(null, { status: 204 });
      }
      const bytes = objects.get(path);
      return bytes ? new Response(Uint8Array.from(bytes).buffer) : new Response(
        '<?xml version="1.0"?><Error><Code>NoSuchKey</Code><Message>Missing fixture</Message></Error>',
        { status: 404, headers: { "content-type": "application/xml" } },
      );
    },
  });
  return {
    objects, state,
    options: {
      region: "auto", endpoint: server.url.toString(),
      accessKeyId: "test-access-key", secretAccessKey: "test-secret-key",
    },
    stop: () => server.stop(true),
  };
}
