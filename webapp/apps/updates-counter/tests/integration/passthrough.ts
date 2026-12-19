// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann

// Integration: the built Worker in workerd (Miniflare, the runtime behind `cf dev`)
// in front of an origin that answers like the R2 custom domain does today.
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { stripTypeScriptTypes } from "node:module";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Miniflare, Response as MiniflareResponse, type Request as MiniflareRequest } from "miniflare";
import { countingDay } from "../../src/days.ts";

const TOKEN = "integration-token-0123456789abcdef";
const IP = "203.0.113.42";
const UA = "clemii/0.1.0 Sparkle/2.9.0";
const READ_HOST = "https://clemii-updates-counter.example.workers.dev";

function bytes(length: number, seed: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(length);
  let x = seed;
  for (let i = 0; i < length; i++) {
    x = (x * 1103515245 + 12345) >>> 0;
    out[i] = x >>> 24;
  }
  return out;
}

interface Stored {
  body: Uint8Array<ArrayBuffer>;
  headers: Record<string, string>;
}

// Header sets copied from the live origin (curl -I https://updates.clemii.com/..., 2026-12-18).
const FILES: Record<string, Stored> = {
  "/alpha/appcast.xml": {
    body: new TextEncoder().encode(
      '<?xml version="1.0" standalone="yes"?>\n<rss xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle" version="2.0"><channel><title>clemii</title></channel></rss>\n',
    ),
    headers: { "content-type": "application/xml", "cache-control": "no-store", etag: '"8adaf1780bb84428294f4997628406ae"', "last-modified": "Thu, 10 Dec 2026 23:40:11 GMT" },
  },
  "/alpha/clemii-0.1.0-alpha.14-build.23.zip": {
    body: bytes(3 * 1024 * 1024 + 17, 23),
    headers: { "content-type": "application/zip", "cache-control": "public, max-age=31536000, immutable", etag: '"9b155cba6b2d650a679e92060775dbc5-5"', "last-modified": "Thu, 10 Dec 2026 23:40:10 GMT" },
  },
  // A delta has no content-type on the live origin.
  "/alpha/clemii23-22.delta": {
    body: bytes(512 * 1024 + 3, 2322),
    headers: { "cache-control": "public,max-age=31536000,immutable", etag: '"e803c0f6f81c2a9d6854b4ba7766ce1f"', "last-modified": "Thu, 10 Dec 2026 23:40:10 GMT" },
  },
  "/downloads/clemii-0.1.0-alpha.14-build.23.dmg": {
    body: bytes(2 * 1024 * 1024 + 5, 7),
    headers: {
      "content-type": "application/x-apple-diskimage",
      "content-disposition": 'attachment; filename="clemii-0.1.0-alpha.14-build.23.dmg"',
      "cache-control": "public, max-age=31536000, immutable",
      etag: '"b6a27f9163373b4de47ceb2fcb0cf281-5"',
      "last-modified": "Thu, 10 Dec 2026 23:40:28 GMT",
    },
  },
};

const originRequests: { url: string; headers: Record<string, string> }[] = [];

/** Serves FILES like R2: ranges, conditional requests and 404s. */
function origin(url: string, method: string, headers: Headers): Response {
  const path = new URL(url).pathname;
  const file = FILES[path];
  if (!file) return new Response("Not found", { status: 404, headers: { "content-type": "text/plain", "content-length": "9" } });
  const base = { ...file.headers, "accept-ranges": "bytes" };
  if (headers.get("if-none-match") === file.headers.etag) return new Response(null, { status: 304, headers: base });
  const range = /^bytes=(\d+)-(\d*)$/.exec(headers.get("range") ?? "");
  const size = file.body.length;
  if (range) {
    const start = Number(range[1]);
    const end = Math.min(range[2] ? Number(range[2]) : size - 1, size - 1);
    if (start >= size) return new Response(null, { status: 416, headers: { ...base, "content-range": `bytes */${size}`, "content-length": "0" } });
    const part = file.body.slice(start, end + 1);
    return new Response(method === "HEAD" ? null : part, {
      status: 206,
      headers: { ...base, "content-range": `bytes ${start}-${end}/${size}`, "content-length": String(part.length) },
    });
  }
  return new Response(method === "HEAD" ? null : file.body, { status: 200, headers: { ...base, "content-length": String(size) } });
}

let mf: Miniflare;
let persist: string;
/** Everything the Worker writes to its console while the tests run. */
const workerLogs: string[] = [];

// The test runs the exact bundle `cf build` writes (bun run build) with the
// configuration cf deploys, only with a test token and a fake origin.
const OUTPUT = join(import.meta.dirname, "../../.cloudflare/output/v1/workers/default");

before(async () => {
  const config = JSON.parse(readFileSync(join(OUTPUT, "worker.config.json"), "utf8"));
  config.env.READ_TOKEN = { type: "text", value: TOKEN };
  // A test-only handle on the day objects, to run their day-end alarm now.
  config.env.DAY_COUNTER = { type: "durable-object", worker: config.name, exportName: "DayCounter" };
  config.manifest = {
    mainModule: "index.js",
    modulesRoot: join(OUTPUT, "bundle"),
    modules: { "index.js": { type: "esm", contents: readFileSync(join(OUTPUT, "bundle/index.js"), "utf8") } },
  };
  persist = mkdtempSync(join(tmpdir(), "updates-counter-"));
  mf = new Miniflare({
    resourcePersistencePath: persist,
    handleStructuredLogs: (log) => void workerLogs.push(JSON.stringify(log)),
    workers: [
      {
        config,
        dev: {
          // Keep CF-Connecting-IP as Cloudflare sets it.
          stripCfConnectingIp: false,
          outboundService: {
            type: "fetcher",
            handler: async (request: MiniflareRequest) => {
              originRequests.push({ url: request.url, headers: Object.fromEntries(request.headers) });
              const answer = origin(request.url, request.method, request.headers as unknown as Headers);
              return new MiniflareResponse(answer.body ? new Uint8Array(await answer.arrayBuffer()) : null, {
                status: answer.status,
                headers: Object.fromEntries(answer.headers),
              });
            },
          },
        },
      },
    ],
  });
  await mf.ready;
});

after(async () => {
  await mf?.dispose();
  if (persist) rmSync(persist, { recursive: true, force: true });
});

const VOLATILE = new Set(["date"]);

function headerSet(headers: Headers | Iterable<[string, string]>): Record<string, string> {
  return Object.fromEntries([...(headers as Iterable<[string, string]>)].filter(([name]) => !VOLATILE.has(name)));
}

async function viaWorker(path: string, headers: Record<string, string> = {}, method = "GET") {
  const response = await mf.dispatchFetch(`https://updates.clemii.com${path}`, {
    method,
    // identity: the test client asks Miniflare not to re-encode its own hop.
    headers: { "user-agent": UA, "cf-connecting-ip": IP, "accept-encoding": "identity", ...headers },
  });
  return { status: response.status, headers: headerSet(response.headers), body: new Uint8Array(await response.arrayBuffer()) };
}

async function direct(path: string, headers: Record<string, string> = {}, method = "GET") {
  const response = origin(`https://updates.clemii.com${path}`, method, new Headers(headers));
  return { status: response.status, headers: headerSet(response.headers), body: new Uint8Array(await response.arrayBuffer()) };
}

interface Totals {
  partial_day: string;
  time_zone: string;
  pacific_days_since: string;
  totals: { kind: string; version: string; count: number }[];
}

async function totals(): Promise<Totals> {
  const response = await mf.dispatchFetch(`${READ_HOST}/v1/totals`, { headers: { authorization: `Bearer ${TOKEN}` } });
  assert.equal(response.status, 200);
  return (await response.json()) as never;
}

async function eventually<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const value = await read();
    if (done(value)) return value;
    await sleep(50);
  }
  return read();
}

describe("byte-for-byte passthrough", () => {
  const cases: [string, string, Record<string, string>, string?][] = [
    ["the appcast", "/alpha/appcast.xml", {}],
    ["an unchanged appcast (304)", "/alpha/appcast.xml", { "if-none-match": '"8adaf1780bb84428294f4997628406ae"' }],
    ["a ZIP range request from the start", "/alpha/clemii-0.1.0-alpha.14-build.23.zip", { range: "bytes=0-1048575" }],
    ["a ZIP range request in the middle", "/alpha/clemii-0.1.0-alpha.14-build.23.zip", { range: "bytes=1048576-2097151" }],
    ["a ZIP range request past the end (416)", "/alpha/clemii-0.1.0-alpha.14-build.23.zip", { range: "bytes=999999999-" }],
    ["a full ZIP", "/alpha/clemii-0.1.0-alpha.14-build.23.zip", {}],
    ["a delta update", "/alpha/clemii23-22.delta", {}],
    ["a delta range request", "/alpha/clemii23-22.delta", { range: "bytes=0-4095" }],
    ["a DMG", "/downloads/clemii-0.1.0-alpha.14-build.23.dmg", {}],
    ["a DMG HEAD", "/downloads/clemii-0.1.0-alpha.14-build.23.dmg", {}, "HEAD"],
    ["a missing file (404)", "/downloads/missing.dmg", {}],
  ];

  for (const [name, path, headers, method] of cases) {
    test(name, async () => {
      const expected = await direct(path, headers, method);
      const actual = await viaWorker(path, headers, method);
      assert.equal(actual.status, expected.status);
      assert.deepEqual(actual.headers, expected.headers);
      assert.equal(actual.body.length, expected.body.length);
      assert.equal(Buffer.from(actual.body).equals(Buffer.from(expected.body)), true);
    });
  }

  test("the origin receives the client's request headers unchanged", async () => {
    originRequests.length = 0;
    await viaWorker("/alpha/clemii-0.1.0-alpha.14-build.23.zip", { range: "bytes=0-9", "if-none-match": '"x"' });
    assert.equal(originRequests.length, 1);
    assert.equal(originRequests[0]?.url, "https://updates.clemii.com/alpha/clemii-0.1.0-alpha.14-build.23.zip");
    assert.deepEqual(
      { range: originRequests[0]?.headers.range, "if-none-match": originRequests[0]?.headers["if-none-match"], "user-agent": originRequests[0]?.headers["user-agent"] },
      { range: "bytes=0-9", "if-none-match": '"x"', "user-agent": UA },
    );
  });
});

describe("counting in workerd", () => {
  test("counts each kind once per address and agent, and the read endpoint returns totals only", async () => {
    // The cases above already made requests; count from a fresh address.
    const earlier = await totals();
    const ip = "198.51.100.9";
    for (let i = 0; i < 3; i++) await viaWorker("/alpha/appcast.xml", { "cf-connecting-ip": ip });
    await viaWorker("/alpha/clemii-0.1.0-alpha.14-build.23.zip", { "cf-connecting-ip": ip, range: "bytes=0-1023" });
    await viaWorker("/alpha/clemii-0.1.0-alpha.14-build.23.zip", { "cf-connecting-ip": ip, range: "bytes=1024-2047" });
    await viaWorker("/alpha/clemii23-22.delta", { "cf-connecting-ip": ip });
    await viaWorker("/alpha/clemii23-22.delta", { "cf-connecting-ip": ip });
    // From alpha 16 the app names its release in the User-Agent.
    await viaWorker("/alpha/appcast.xml", { "cf-connecting-ip": ip, "user-agent": "clemii/0.1.0-alpha.16 (24) Sparkle/2.9.0" });
    await viaWorker("/downloads/clemii-0.1.0-alpha.14-build.23.dmg", { "cf-connecting-ip": ip, "user-agent": "Mozilla/5.0 Safari/605.1.15" });

    const count = (data: Awaited<ReturnType<typeof totals>>, kind: string, version: string) =>
      data.totals.find((total) => total.kind === kind && total.version === version)?.count ?? 0;
    const later = await eventually(totals, (data) => count(data, "dmg", "0.1.0-alpha.14-build.23") > count(earlier, "dmg", "0.1.0-alpha.14-build.23"));
    assert.equal(count(later, "appcast_check", "0.1.0") - count(earlier, "appcast_check", "0.1.0"), 1);
    assert.equal(count(later, "zip", "0.1.0-alpha.14-build.23") - count(earlier, "zip", "0.1.0-alpha.14-build.23"), 1);
    assert.equal(count(later, "dmg", "0.1.0-alpha.14-build.23") - count(earlier, "dmg", "0.1.0-alpha.14-build.23"), 1);
    assert.equal(count(later, "delta", "23-22") - count(earlier, "delta", "23-22"), 1);
    assert.equal(count(later, "appcast_check", "0.1.0-alpha.16") - count(earlier, "appcast_check", "0.1.0-alpha.16"), 1);
    for (const total of later.totals) assert.deepEqual(Object.keys(total).sort(), ["count", "day", "kind", "version"]);
  });

  test("the read endpoint names its day basis, and today is the counting day", async () => {
    const before = countingDay(Date.now());
    const data = await totals();
    const after = countingDay(Date.now());
    assert.equal(data.time_zone, "America/Los_Angeles");
    assert.equal(data.pacific_days_since, "2026-12-23");
    assert.ok(data.partial_day === before || data.partial_day === after);
  });

  test("the read endpoint refuses a wrong token", async () => {
    const response = await mf.dispatchFetch(`${READ_HOST}/v1/totals`, { headers: { authorization: "Bearer nope" } });
    assert.equal(response.status, 401);
  });

  test("no address, User-Agent, salt or hash reaches Durable Object storage on disk", async () => {
    await viaWorker("/alpha/appcast.xml", { "cf-connecting-ip": "192.0.2.77", "user-agent": "clemii/9.9.9 Sparkle/2.9.0" });
    await eventually(totals, (data) => data.totals.some((total) => total.version === "9.9.9"));
    // The day's database holds its day and totals only: no table for hashes, no salt.
    const folder = join(persist, "do/clemii-updates-counter-DayCounter");
    const [dayFile] = readdirSync(folder).filter((name) => /^[0-9a-f]{64}\.sqlite$/.test(name));
    const db = new DatabaseSync(join(folder, dayFile!), { readOnly: true });
    try {
      const names = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' ORDER BY name")
        .all()
        .map((row) => row.name);
      assert.deepEqual(names, ["meta", "totals"]);
      assert.deepEqual(db.prepare("SELECT key FROM meta").all().map((row) => row.key), ["day"]);
    } finally {
      db.close();
    }
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else files.push(path);
      }
    };
    walk(persist);
    // The day's Durable Object database is among the files searched.
    assert.ok(files.some((file) => /DayCounter\/[0-9a-f]{64}\.sqlite$/.test(file)));
    const stored = Buffer.concat(files.map((file) => readFileSync(file)));
    for (const personal of ["192.0.2.77", IP, "198.51.100.9", "Sparkle/2.9.0", "Mozilla/5.0", "Safari"]) {
      assert.equal(stored.includes(Buffer.from(personal)), false);
      // SQLite may store text as UTF-16 only if configured so; check that too.
      assert.equal(stored.includes(Buffer.from(personal, "utf16le")), false);
    }
  });

  test("an alarm that fires before the day ends (one set by the UTC deployment) leaves the day open", async () => {
    const { partial_day: today } = await totals();
    const namespace = await mf.getDurableObjectNamespace("DAY_COUNTER");
    const day = namespace.get(namespace.idFromName(today)) as unknown as { alarmFired(): Promise<void> };
    await day.alarmFired();
    const ip = "192.0.2.150";
    const earlier = await totals();
    await viaWorker("/alpha/appcast.xml", { "cf-connecting-ip": ip, "user-agent": "clemii/7.7.7 Sparkle/2.9.0" });
    const later = await eventually(totals, (data) => data.totals.some((total) => total.version === "7.7.7"));
    assert.equal(later.partial_day, earlier.partial_day);
    assert.equal(later.totals.find((total) => total.version === "7.7.7")?.count, 1);
  });

  test("at day end counting stops and the totals move to the archive", async () => {
    const { partial_day: today } = await totals();
    const checksOf = (data: Awaited<ReturnType<typeof totals>>) =>
      data.totals.find((total) => total.kind === "appcast_check" && total.version === "0.1.0")?.count;
    const checks = checksOf(await totals());
    assert.ok(checks !== undefined && checks > 0);

    const namespace = await mf.getDurableObjectNamespace("DAY_COUNTER");
    const day = namespace.get(namespace.idFromName(today)) as unknown as { endDay(): Promise<void> };
    await day.endDay();

    // The archive now holds today's totals.
    assert.equal(checksOf(await totals()), checks);
    // The day's database keeps only its day and the closed flag.
    const folder = join(persist, "do/clemii-updates-counter-DayCounter");
    const dayFiles = readdirSync(folder).filter((name) => /^[0-9a-f]{64}\.sqlite$/.test(name));
    assert.equal(dayFiles.length, 1);
    const db = new DatabaseSync(join(folder, dayFiles[0]!), { readOnly: true });
    try {
      assert.deepEqual(db.prepare("SELECT key FROM meta ORDER BY key").all().map((row) => row.key), ["closed", "day"]);
      assert.deepEqual({ ...db.prepare("SELECT count(*) AS n FROM totals").get() }, { n: 0 });
    } finally {
      db.close();
    }

    // A late request for the closed day still passes through and is not counted.
    const late = await viaWorker("/alpha/appcast.xml", { "cf-connecting-ip": "192.0.2.200" });
    assert.equal(late.status, 200);
    await sleep(200);
    assert.equal(checksOf(await totals()), checks);
  });

  test("the Worker logs no address or User-Agent", () => {
    const logged = workerLogs.join("\n");
    for (const personal of [IP, "198.51.100.9", "192.0.2.77", "192.0.2.150", "192.0.2.200", "Sparkle/", "Mozilla/5.0"]) {
      assert.equal(logged.includes(personal), false);
    }
  });
});

describe("US Pacific days in workerd", () => {
  // The unit tests run on Bun's time zone data; this runs src/days.ts in workerd,
  // whose ICU data decides the day boundaries in production.
  test("workerd finds the same Pacific midnights, daylight saving days and switch day", async () => {
    const days = stripTypeScriptTypes(readFileSync(join(import.meta.dirname, "../../src/days.ts"), "utf8"));
    const probe = new Miniflare({
      workers: [
        {
          config: {
            name: "days-probe",
            compatibilityDate: "2026-12-01",
            manifest: {
              mainModule: "probe.js",
              modulesRoot: import.meta.dirname,
              modules: {
                "days.js": { type: "esm", contents: days },
                "probe.js": {
                  type: "esm",
                  contents: `import * as d from "./days.js";
export default {
  fetch() {
    const at = (iso) => Date.parse(iso);
    return Response.json({
      winter: d.pacificMidnight("2027-01-15"),
      summer: d.pacificMidnight("2027-07-15"),
      springForward: d.countingDayEnd("2027-03-14") - d.countingDayEnd("2027-03-13"),
      fallBack: d.countingDayEnd("2027-11-07") - d.countingDayEnd("2027-11-06"),
      switchDay: d.countingDay(at("2026-12-23T07:59:59.999Z")),
      firstPacific: d.countingDay(at("2026-12-23T08:00:00.000Z")),
      switchLength: d.countingDayEnd("2026-12-22") - d.countingDayEnd("2026-12-21"),
    });
  },
};`,
                },
              },
            },
          },
        },
      ],
    } as never);
    try {
      const response = await probe.dispatchFetch("https://probe.example/");
      assert.deepEqual(await response.json(), {
        winter: Date.parse("2027-01-15T08:00:00.000Z"),
        summer: Date.parse("2027-07-15T07:00:00.000Z"),
        springForward: 23 * 3_600_000,
        fallBack: 25 * 3_600_000,
        switchDay: "2026-12-22",
        firstPacific: "2026-12-23",
        switchLength: 32 * 3_600_000,
      });
    } finally {
      await probe.dispose();
    }
  });
});
