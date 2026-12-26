// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { readdir, readFile } from "node:fs/promises";
import { expect, test, type Page, type Request } from "@playwright/test";
import { audioToTextPaths } from "../shared/transcription";

const fixture = "tests/fixtures/fleurs-en-000.mp3";
const strictPolicy = "default-src 'self'; connect-src 'self'; img-src 'self' data:; script-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
// The model comes from its own origin, models.clemii.com in production. For the real-model
// journeys, prepare its parts once and build and test with a local stand-in origin:
//   bun scripts/models/publish-transcription-model.ts prepare <dir>
//   CLEMII_MODEL_ORIGIN=http://127.0.0.1:4174 bun run build
//   CLEMII_MODEL_ORIGIN=http://127.0.0.1:4174 CLEMII_MODEL_PARTS_DIR=<dir> bunx playwright test tests/audio-to-text.spec.ts
const modelOrigin = process.env.CLEMII_MODEL_ORIGIN ?? "https://models.clemii.com";
// The origin as a whole string literal in the bundle, so a longer host never matches.
const modelOriginLiteral = new RegExp("[\"'`]" + modelOrigin.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "[\"'`/]");
const toolPolicy = strictPolicy
  .replace("connect-src 'self'", `connect-src 'self' ${modelOrigin}`)
  .replace("script-src 'self'", "script-src 'self' 'wasm-unsafe-eval'");
const modelParts = process.env.CLEMII_MODEL_PARTS_DIR;

async function workerFile() {
  const files = await readdir("dist/tools/transcribe");
  const worker = files.find((name) => /^transcribe\.worker-.*\.js$/.test(name));
  if (!worker) throw new Error("Build the site first: the worker is missing from dist/tools/transcribe");
  return `/tools/transcribe/${worker}`;
}

async function chooseFixture(page: Page) {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Choose a file" }).click();
  await (await chooser).setFiles(fixture);
}

/**
 * A microphone that says the fixture once, as Safari delivers a Mac's built-in one: stereo with an
 * empty right channel. window.micTracks holds the tracks, to see them released.
 */
async function speakingMic(page: Page) {
  const speech = (await readFile(fixture)).toString("base64");
  await page.addInitScript((data) => {
    const tracks: MediaStreamTrack[] = [];
    Object.assign(window, { micTracks: tracks });
    // On the prototype: Safari can drop properties set on navigator.mediaDevices itself.
    MediaDevices.prototype.getUserMedia = async () => {
      const context = new AudioContext(), source = context.createBufferSource();
      source.buffer = await context.decodeAudioData(Uint8Array.from(atob(data), (char) => char.charCodeAt(0)).buffer);
      const stereo = context.createChannelMerger(2), out = context.createMediaStreamDestination();
      source.connect(stereo, 0, 0);
      stereo.connect(out);
      source.start(context.currentTime + 0.5);
      tracks.push(...out.stream.getTracks());
      return out.stream;
    };
  }, speech);
}
const micReleased = (page: Page) => page.evaluate(() => (window as unknown as { micTracks: MediaStreamTrack[] }).micTracks.every((track) => track.readyState === "ended"));

test("AUDIO-001 sends WebAssembly and isolation headers on the tool's paths only", async ({ request }) => {
  for (const path of Object.values(audioToTextPaths)) {
    const page = await request.get(path);
    expect(page.status()).toBe(200);
    expect(page.headers()["content-security-policy"]).toBe(toolPolicy);
    expect(page.headers()["cross-origin-embedder-policy"]).toBe("require-corp");
    expect(page.headers()["cross-origin-opener-policy"]).toBe("same-origin");
  }
  const worker = await request.get(await workerFile());
  expect(worker.headers()["content-security-policy"]).toBe(toolPolicy);
  expect(worker.headers()["cross-origin-embedder-policy"]).toBe("require-corp");
  expect(worker.headers()["cache-control"]).toBe("public, max-age=31536000, immutable");
  for (const path of ["/", "/about", "/de/audio-transkribieren-x", "/assets/missing.js"]) {
    const other = await request.get(path);
    expect(other.headers()["content-security-policy"]).toBe(strictPolicy);
    expect(other.headers()["cross-origin-embedder-policy"]).toBeUndefined();
  }
});

test("AUDIO-002 loads no runtime or model until a file is added, and fits the screen", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (request) => requests.push(new URL(request.url()).pathname));
  await page.goto(audioToTextPaths.en);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Transcribe audio to text");
  await expect(page.getByRole("button", { name: "Choose a file" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(requests.filter((path) => path.startsWith("/tools/") || path.includes("parakeet"))).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", "https://clemii.com/audio-to-text");
  await expect(page.locator('link[hreflang="de"]')).toHaveAttribute("href", "https://clemii.com/de/audio-transkribieren");
  await expect(page).toHaveTitle("Transcribe Audio to Text Free, On Your Device - clemii");
  // The explanation is in the prerendered page, answer first, with the YouTube question answered truthfully.
  const html = await (await page.request.get(audioToTextPaths.en)).text();
  expect(html).toContain("How to transcribe audio to text for free");
  expect(html).toContain("Show transcript");
  expect(html).not.toContain("—");
});

test("AUDIO-003 works by keyboard, states the download before it starts, and explains itself in a dialog", async ({ page, isMobile }) => {
  test.skip(isMobile, "keyboard journey; touch is covered by the other journeys");
  await page.goto(audioToTextPaths.en);
  const choose = page.getByRole("button", { name: "Choose a file" });
  await choose.focus();
  const chooser = page.waitForEvent("filechooser");
  await page.keyboard.press("Enter");
  await (await chooser).setFiles(fixture);
  await expect(page.getByRole("heading", { name: "One download, then it is ready" })).toBeVisible();
  await expect(page.getByText("the speech model once: 660 MB")).toBeVisible();
  await expect(page.getByRole("button", { name: "Download and start" })).toBeFocused();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(choose).toBeVisible();

  await page.getByRole("button", { name: "How it works" }).click();
  const dialog = page.getByRole("dialog", { name: "How it works" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("CC BY 4.0");
  await expect(dialog).toContainText("all but two of your processor's cores");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("AUDIO-004 shows the download honestly and stops it at once", async ({ page }) => {
  // The model's first part never arrives, so the download is caught mid-way.
  await page.context().route("**/parakeet-tdt-0.6b-v3-int8/**", () => undefined);
  await page.goto(audioToTextPaths.en);
  await chooseFixture(page);
  await page.getByRole("button", { name: "Download and start" }).click();
  await expect(page.locator(".att-status-text")).toHaveText("Getting ready: 0 of 660 MB");
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuetext", "0 percent");
  await expect(page.getByRole("status")).toContainText("Getting ready");
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.locator(".att-status-text")).toHaveText("Stopped. Nothing was kept.");
  await expect(page.getByRole("status")).toHaveText("Stopped. Nothing was kept.");
  await expect(page.getByRole("button", { name: "Choose a file" })).toBeVisible();
});

test("AUDIO-008 records the voice, lets the person save it, and releases the microphone", async ({ page }) => {
  await speakingMic(page);
  await page.goto(audioToTextPaths.en);
  await page.getByRole("button", { name: "Record your voice" }).click();
  const recorder = page.getByRole("group", { name: "Voice recording" });
  await expect(recorder).toContainText("It stays on your device.", { timeout: 10_000 });
  await expect(recorder.getByRole("timer")).toHaveText("00:03", { timeout: 6_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(page.getByRole("button", { name: "Stop and transcribe" })).toBeFocused();
  await page.getByRole("button", { name: "Stop and transcribe" }).click();
  await expect(page.getByRole("heading", { name: "One download, then it is ready" })).toBeVisible();
  expect(await micReleased(page)).toBe(true);
  const saved = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save recording" }).click();
  const file = await saved;
  expect(file.suggestedFilename()).toMatch(/^recording-[\d-]+\.wav$/);
  const wav = await readFile((await file.path())!);
  expect(wav.subarray(0, 4).toString()).toBe("RIFF");
  expect((wav.length - 44) / 2 / wav.readUInt32LE(24)).toBeGreaterThan(2.9);
  // The empty right channel did not halve the voice.
  let peak = 0;
  for (let at = 44; at + 1 < wav.length; at += 2) peak = Math.max(peak, Math.abs(wav.readInt16LE(at)));
  expect(peak).toBeGreaterThan(1000);

  // Discarding goes back to the start and keeps nothing.
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Record your voice" }).click();
  await expect(recorder.getByRole("timer")).toBeVisible({ timeout: 10_000 });
  await page.getByRole("button", { name: "Discard" }).click();
  await expect(page.getByRole("button", { name: "Choose a file" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save recording" })).toHaveCount(0);
  expect(await micReleased(page)).toBe(true);
});

test("AUDIO-008 says what to do when the microphone is blocked, and files still work", async ({ page }) => {
  await page.addInitScript(() => { MediaDevices.prototype.getUserMedia = () => Promise.reject(new DOMException("", "NotAllowedError")); });
  await page.goto(audioToTextPaths.en);
  await page.getByRole("button", { name: "Record your voice" }).click();
  await expect(page.getByRole("alert")).toContainText("Microphone access is blocked");
  await chooseFixture(page);
  await expect(page.getByRole("heading", { name: "One download, then it is ready" })).toBeVisible();
});

test.describe("with the real model", () => {
  test.skip(!modelParts, "needs CLEMII_MODEL_PARTS_DIR with the model's 660 MB of parts; run locally (see the top of this file)");
  test.setTimeout(240_000);
  test.beforeAll(async () => {
    const files = await readdir("dist/tools/transcribe");
    const built = await Promise.all(files.filter((name) => name.endsWith(".js")).map((name) => readFile(`dist/tools/transcribe/${name}`, "utf8")));
    const page = (await readdir("dist/assets")).filter((name) => name.startsWith("AudioToTextPage-") && name.endsWith(".js"));
    const pageCode = await Promise.all(page.map((name) => readFile(`dist/assets/${name}`, "utf8")));
    if (![...built, ...pageCode].some((code) => modelOriginLiteral.test(code))) throw new Error(`Build the site with CLEMII_MODEL_ORIGIN=${modelOrigin} first`);
  });

  test("AUDIO-005 transcribes on the device with zero requests while transcribing, saves TXT and SRT, and starts instantly next time", async ({ page, context, browserName }) => {
    const seen: { path: string; url: string; at: number }[] = [];
    const record = (request: Request) => seen.push({ path: new URL(request.url()).pathname, url: request.url(), at: Date.now() });
    context.on("request", record);
    await page.goto(audioToTextPaths.en);
    await page.evaluate(() => {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) (window as unknown as { longTasks: number[] }).longTasks.push(entry.duration);
      }).observe({ type: "longtask" });
      (window as unknown as { longTasks: number[] }).longTasks = [];
    });
    await page.waitForLoadState("networkidle");
    const afterLoad = seen.length;
    await chooseFixture(page);
    await page.getByRole("button", { name: "Download and start" }).click();
    await expect(page.locator(".att-status-text")).toHaveText(/^Writing it down/, { timeout: 180_000 });
    const writingFrom = Date.now();
    await expect(page.locator(".att-status-text")).toHaveText("Done", { timeout: 60_000 });
    const doneAt = Date.now();
    const transcript = page.getByRole("region", { name: "Transcript" });
    await expect(transcript).toContainText(/slow communication channels/i);
    await expect(transcript).toContainText(/lag behind/i);
    // The page's own count, and the browser's request log for the same span, agree: nothing.
    await expect(page.getByTestId("network-requests")).toHaveText("0");
    expect(seen.filter((entry) => entry.at >= writingFrom && entry.at <= doneAt && entry.path !== "/events/transcription")).toEqual([]);
    // After the page loaded, only the model's parts (from the model origin), the runtime and the two counts went out.
    const after = seen.slice(afterLoad).map((entry) => entry.url);
    expect(after.filter((url) => !(new URL(url).origin === modelOrigin && new URL(url).pathname.startsWith("/parakeet-tdt-0.6b-v3-int8/")) && !/^\/(tools\/transcribe\/|events\/transcription$)/.test(new URL(url).pathname))).toEqual([]);
    expect(after.filter((url) => new URL(url).origin === modelOrigin)).toHaveLength(21);
    await expect.poll(() => seen.slice(afterLoad).filter((entry) => entry.path === "/events/transcription").length).toBe(2);
    expect(await page.evaluate(() => (window as unknown as { longTasks: number[] }).longTasks.filter((duration) => duration > 200))).toEqual([]);

    const txt = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download .txt" }).click();
    const txtFile = await txt;
    expect(txtFile.suggestedFilename()).toBe("fleurs-en-000.txt");
    expect(await readFile((await txtFile.path())!, "utf8")).toMatch(/slow communication channels/i);
    const srt = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download .srt" }).click();
    const srtFile = await srt;
    expect(srtFile.suggestedFilename()).toBe("fleurs-en-000.srt");
    expect(await readFile((await srtFile.path())!, "utf8")).toMatch(/^1\n00:00:0\d,\d{3} --> 00:00:\d\d,\d{3}\n/);

    // Another file in the same visit starts at once.
    const again = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Transcribe another file" }).click();
    await (await again).setFiles(fixture);
    await expect(page.locator(".att-status-text")).toHaveText("Done", { timeout: 60_000 });
    await expect(page.getByTestId("network-requests")).toHaveText("0");

    // On the next visit the model comes from this browser's storage: no question, no download.
    // Playwright's WebKit contexts are ephemeral, like a private window, and keep no 660 MB in Cache Storage.
    if (browserName === "webkit") return;
    await page.reload();
    const before = seen.length;
    await chooseFixture(page);
    await expect(page.locator(".att-status-text")).toHaveText("Done", { timeout: 60_000 });
    await expect(page.getByText("The speech model came from this browser's storage.")).toBeVisible();
    expect(seen.slice(before).filter((entry) => new URL(entry.url).origin === modelOrigin)).toEqual([]);
    await expect(page.getByTestId("network-requests")).toHaveText("0");
  });

  test("AUDIO-008 writes down what was said into the microphone", async ({ page }) => {
    await speakingMic(page);
    await page.goto(audioToTextPaths.en);
    await page.getByRole("button", { name: "Record your voice" }).click();
    await expect(page.getByRole("timer")).toHaveText("00:12", { timeout: 30_000 });
    await page.getByRole("button", { name: "Stop and transcribe" }).click();
    await page.getByRole("button", { name: "Download and start" }).click();
    await expect(page.locator(".att-status-text")).toHaveText("Done", { timeout: 200_000 });
    await expect(page.getByRole("region", { name: "Transcript" })).toContainText(/slow communication channels/i);
    await expect(page.getByTestId("network-requests")).toHaveText("0");
    await expect(page.getByRole("button", { name: "Record again" })).toBeVisible();
  });

  test("AUDIO-006 cannot run WebAssembly when the worker gets the site's strict policy", async ({ page, context }) => {
    const worker = await workerFile();
    await context.route(`**${worker}`, async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, headers: { ...response.headers(), "content-security-policy": strictPolicy } });
    });
    await page.goto(audioToTextPaths.en);
    await chooseFixture(page);
    await page.getByRole("button", { name: "Download and start" }).click();
    await expect(page.getByRole("alert")).toContainText("could not be loaded", { timeout: 180_000 });
  });

  test("AUDIO-007 cannot use a model the model origin does not share with the site (CORS)", async ({ page, baseURL }) => {
    // The same page from another origin (localhost instead of 127.0.0.1): the model origin's
    // CORS rule names only the site, so the browser keeps the bytes from this page.
    const elsewhere = baseURL!.replace("127.0.0.1", "localhost");
    await page.goto(`${elsewhere}${audioToTextPaths.en}`);
    await chooseFixture(page);
    await page.getByRole("button", { name: "Download and start" }).click();
    await expect(page.getByRole("alert")).toContainText("could not be loaded", { timeout: 60_000 });
  });
});
