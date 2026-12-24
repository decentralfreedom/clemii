// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

// Chromium's fake microphone: a real MediaStream with a periodic tone, granted without a prompt.
// WebKit has no fake device, so the live journeys run in the Chromium projects only.
test.use({
  launchOptions: [async ({ browserName, launchOptions }, use) => use(browserName === "chromium"
    ? { ...launchOptions, args: [...(launchOptions.args ?? []), "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] }
    : launchOptions), { scope: "worker" }],
  permissions: async ({ browserName, permissions }, use) => use(browserName === "chromium" ? [...(permissions ?? []), "microphone"] : permissions),
});

const pages = [
  { language: "en", path: "/mic-test", counterpart: "/de/mikrofon-test", title: "Mic Test for Mac: Check Your Microphone Online - clemii", heading: "Mic test", start: "Start mic test", stop: "Stop", device: "Microphone", meter: "Input level", record: "Record 10 s", stopRecording: "Stop recording", recorded: /s recorded/, play: "Play back", playing: "Playing your recording", monitor: "Hear yourself", live: "Listening. Speak at your normal volume.", save: "Save WAV", details: "Device details", readiness: "Dictation check", private: "No audio leaves your device", question: "Why is my microphone suddenly not working on my Mac?", faq: "Does the mic test work on a phone?" },
  { language: "de", path: "/de/mikrofon-test", counterpart: "/mic-test", title: "Mikrofon testen: Online-Mikrofontest, auch für den Mac", heading: "Mikrofon-Test", start: "Mikrofon testen", stop: "Stopp", device: "Mikrofon", meter: "Eingangspegel", record: "10 s aufnehmen", stopRecording: "Aufnahme beenden", recorded: /s aufgenommen/, play: "Anhören", playing: "Deine Aufnahme läuft", monitor: "Selbst hören", live: "Läuft. Sprich in normaler Lautstärke.", save: "WAV sichern", details: "Gerätedetails", readiness: "Diktat-Check", private: "Kein Ton verlässt dein Gerät", question: "Warum funktioniert mein Mikrofon am Mac plötzlich nicht mehr?", faq: "Kann man das Mikrofon am Handy testen?" },
] as const;

/** Keeps every stream and audio context the page creates, so the test can see them released. */
async function observeAudio(page: Page) {
  await page.addInitScript(() => {
    const seen = window as unknown as { micStreams: MediaStream[]; micContexts: AudioContext[]; micConstraints: MediaStreamConstraints[]; micDelays: DelayNode[] };
    seen.micStreams = []; seen.micContexts = []; seen.micConstraints = []; seen.micDelays = [];
    const getUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      seen.micConstraints.push(constraints ?? {});
      const stream = await getUserMedia(constraints);
      seen.micStreams.push(stream);
      return stream;
    };
    const Original = window.AudioContext;
    window.AudioContext = class extends Original {
      constructor(options?: AudioContextOptions) { super(options); seen.micContexts.push(this); }
    };
    const createDelay = window.AudioContext.prototype.createDelay;
    window.AudioContext.prototype.createDelay = function (this: AudioContext, max?: number) {
      const node = createDelay.call(this, max);
      seen.micDelays.push(node);
      return node;
    };
  });
}

const released = (page: Page) => page.evaluate(() => {
  const seen = window as unknown as { micStreams: MediaStream[]; micContexts: AudioContext[] };
  return {
    streams: seen.micStreams.length,
    live: seen.micStreams.flatMap((stream) => stream.getTracks()).filter((track) => track.readyState !== "ended").length,
    contexts: seen.micContexts.map((context) => context.state),
  };
});

/** Where the panel's parts sit, in page coordinates: equal before and after going live means no shift. */
const layout = (page: Page) => page.evaluate(() => {
  const box = (element: Element) => { const rect = element.getBoundingClientRect(); return [Math.round(rect.top + scrollY), Math.round(rect.height)]; };
  return {
    panel: box(document.querySelector(".mic-tool")!),
    power: box(document.querySelector(".mic-power")!),
    meter: box(document.querySelector(".mic-meter")!),
    cells: [...document.querySelectorAll(".mic-cell")].map(box),
    groups: [...document.querySelectorAll(".mic-group")].map(box),
  };
});

type Signal = { tone: number; noise: number; steady?: boolean };
/**
 * A stand-in microphone with a known signal: a 220 Hz tone switched on for 0.4 s of every 0.5 s,
 * like speech with short pauses (or held, with `steady`), over steady white noise. Chromium's own fake microphone only
 * beeps at full scale, which always clips.
 */
async function syntheticMic(page: Page, signal: Signal) {
  await page.addInitScript((signal: Signal) => {
    navigator.mediaDevices.getUserMedia = async () => {
      const context = new AudioContext();
      await context.resume();
      const destination = context.createMediaStreamDestination();
      const tone = context.createOscillator();
      tone.frequency.value = 220;
      const gate = context.createGain();
      gate.gain.value = signal.steady ? signal.tone : 0;
      for (let at = 0; !signal.steady && at < 120; at += 0.5) {
        gate.gain.setValueAtTime(signal.tone, context.currentTime + at);
        gate.gain.setValueAtTime(0, context.currentTime + at + 0.4);
      }
      tone.connect(gate).connect(destination);
      tone.start();
      const buffer = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
      const samples = buffer.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = (Math.random() * 2 - 1) * signal.noise;
      const noise = context.createBufferSource();
      noise.buffer = buffer;
      noise.loop = true;
      noise.connect(destination);
      noise.start();
      return destination.stream;
    };
  }, signal);
}

const fakeMic = (browserName: string) => test.skip(browserName !== "chromium", "fake microphones exist in Chromium only");

for (const mic of pages) {
  test(`MIC-001 the ${mic.language} mic test shows a live level, lists the microphone, records, plays back and releases the microphone`, async ({ page, browserName }, testInfo) => {
    test.skip(browserName !== "chromium", "fake microphones exist in Chromium only");
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await observeAudio(page);
    const started = page.waitForRequest((request) => request.method() === "POST" && new URL(request.url()).pathname === "/events/mic-test");
    await page.goto(mic.path);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(mic.heading);
    await expect(page.getByText(mic.private)).toBeVisible();
    const meter = page.getByRole("meter", { name: mic.meter });
    await expect(meter).toHaveAttribute("aria-valuetext", /./);
    await expect(page.getByRole("button", { name: mic.record })).toBeDisabled();

    // The helper beside the status is decoration: hidden from assistive technology, small, and
    // never part of the status message. Going live must not move the tool's layout.
    const helper = page.locator(".mic-helper");
    await expect(helper).toHaveAttribute("aria-hidden", "true");
    const helperBox = await helper.boundingBox();
    expect(helperBox!.width).toBeGreaterThanOrEqual(32);
    expect(helperBox!.width).toBeLessThanOrEqual(40);
    await expect(page.getByRole("status").first().locator("img, .clemii-avatar")).toHaveCount(0);
    await page.evaluate(() => document.fonts.ready);
    const idleLayout = await layout(page);

    await page.getByRole("button", { name: mic.start }).click();
    await expect(page.getByRole("status").first()).toContainText(mic.live);
    // Going live, and the readouts filling in, move nothing: same cells, same panel height.
    await expect(page.locator(".mic-tool")).toHaveAttribute("data-phase", "live");
    await page.waitForTimeout(1200);
    expect(await layout(page)).toEqual(idleLayout);
    // A gentle pulse while listening, and none for visitors who ask for reduced motion.
    const pulse = () => helper.evaluate((element) => getComputedStyle(element, "::before").animationName);
    expect(await pulse()).toBe("mic-listening");
    await page.emulateMedia({ reducedMotion: "reduce" });
    expect(await pulse()).toBe("none");
    await page.emulateMedia({ reducedMotion: null });
    // The analytics event names the page only.
    const event = await started;
    expect(new URL(event.url()).search).toBe(`?page=${encodeURIComponent(mic.path)}`);
    expect(event.postData()).toBeNull();

    // The fake tone moves the meter above the floor, and its accessible value says so in words.
    await expect(meter).toHaveAttribute("aria-valuetext", /(peak|Spitze) -?\d+ dBFS/, { timeout: 10_000 });
    const picker = page.getByLabel(mic.device, { exact: true });
    await expect(picker).toBeEnabled();
    await expect.poll(() => picker.locator("option").count()).toBeGreaterThan(0);
    expect((await picker.locator("option").first().innerText()).trim()).not.toBe("");

    // Record a moment, play it back from memory, and let it finish.
    await page.getByRole("button", { name: mic.record }).click();
    await page.waitForTimeout(1500);
    await page.getByRole("button", { name: mic.stopRecording }).click();
    await expect(page.getByText(mic.recorded)).toBeVisible();
    await page.getByRole("button", { name: mic.play, exact: true }).click();
    await expect(page.getByRole("status").first()).toContainText(mic.playing);
    await expect(page.getByRole("status").first()).toContainText(mic.live, { timeout: 5_000 });

    // Hearing yourself is off until chosen.
    const monitor = page.getByRole("group", { name: mic.monitor });
    await expect(monitor.getByRole("radio").first()).toBeChecked();
    await monitor.getByRole("radio", { name: "Live" }).check();

    await page.screenshot({ path: testInfo.outputPath(`mic-test-${mic.language}-live.png`), fullPage: true, scale: "css" });
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
    }

    await page.getByRole("button", { name: mic.stop, exact: true }).click();
    await expect(page.getByRole("button", { name: mic.start })).toBeVisible();
    await expect.poll(() => released(page)).toEqual({ streams: 1, live: 0, contexts: ["closed"] });
    await expect(monitor.getByRole("radio").first()).toBeChecked();
    await expect(page.getByRole("button", { name: mic.record })).toBeDisabled();

    // Leaving the page releases it too.
    await page.getByRole("button", { name: mic.start }).click();
    await expect(page.getByRole("status").first()).toContainText(mic.live);
    await page.evaluate(() => dispatchEvent(new PageTransitionEvent("pagehide")));
    await expect.poll(() => released(page)).toEqual({ streams: 2, live: 0, contexts: ["closed", "closed"] });
    expect(errors).toEqual([]);
  });
}

test("MIC-002 a blocked microphone explains how to allow it, in a dialog", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "fake microphones exist in Chromium only");
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("Permission denied", "NotAllowedError"));
  });
  let events = 0;
  page.on("request", (request) => { if (new URL(request.url()).pathname === "/events/mic-test") events++; });
  await page.goto("/mic-test");
  await page.getByRole("button", { name: "Start mic test" }).click();
  await expect(page.getByText("Microphone access is blocked")).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  const help = page.getByRole("button", { name: "How to allow access" });
  await help.click();
  const dialog = page.getByRole("dialog", { name: "Allow microphone access" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("System Settings > Privacy & Security > Microphone");
  await expect(dialog).toContainText("Safari > Settings");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(help).toBeFocused();
  expect(events).toBe(0);
});

test("MIC-003 both mic test pages are prerendered, indexable and described for search", async ({ browser, request }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  try {
    for (const mic of pages) {
      const response = await page.goto(`${test.info().project.use.baseURL}${mic.path}`);
      expect(response?.status()).toBe(200);
      await expect(page).toHaveTitle(mic.title);
      await expect(page.locator("html")).toHaveAttribute("lang", mic.language);
      await expect(page.locator("h1")).toHaveText(mic.heading);
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /^index, follow/);
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", `https://clemii.com${mic.path}`);
      await expect(page.locator('link[hreflang="en"]')).toHaveAttribute("href", "https://clemii.com/mic-test");
      await expect(page.locator('link[hreflang="de"]')).toHaveAttribute("href", "https://clemii.com/de/mikrofon-test");
      await expect(page.locator('link[hreflang="x-default"]')).toHaveAttribute("href", "https://clemii.com/mic-test");
      // The guide is in the HTML itself, not drawn by script.
      await expect(page.getByRole("heading", { level: 2, name: mic.question })).toBeVisible();
      await expect(page.getByRole("heading", { level: 3, name: mic.faq })).toBeVisible();
      await expect(page.getByText(mic.private)).toBeVisible();
      await expect(page.getByRole("button", { name: mic.start })).toBeVisible();
      expect(await page.content()).not.toContain("—");
      await expect(page.getByRole("contentinfo").getByRole("link", { name: mic.language === "de" ? "English" : "Deutsch" })).toHaveAttribute("href", mic.counterpart);
    }
  } finally { await context.close(); }
  const sitemap = await (await request.get("/sitemap.xml")).text();
  expect(sitemap).toContain("<loc>https://clemii.com/mic-test</loc>");
  expect(sitemap).toContain("<loc>https://clemii.com/de/mikrofon-test</loc>");
});

test("MIC-004 the Start button sits on the meter's reading line, above the fold, on desktop and phone", async ({ page }) => {
  for (const [width, height] of [[1280, 800], [390, 844]] as const) {
    await page.setViewportSize({ width, height });
    await page.goto("/mic-test");
    await page.evaluate(() => document.fonts.ready);
    const power = (await page.getByRole("button", { name: "Start mic test" }).boundingBox())!;
    const meter = (await page.getByRole("meter", { name: "Input level" }).boundingBox())!;
    expect(power.y + power.height).toBeLessThanOrEqual(height);
    expect(meter.y + meter.height).toBeLessThanOrEqual(height);
    expect(power.width).toBeGreaterThanOrEqual(80);
    if (width >= 640) {
      // Left of the meter, its centre on the bar's centre line.
      expect(power.x + power.width).toBeLessThan(meter.x);
      expect(Math.abs((power.y + power.height / 2) - (meter.y + meter.height / 2))).toBeLessThanOrEqual(2);
    } else {
      expect(power.y + power.height).toBeLessThanOrEqual(meter.y);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  }
});

const verdicts = [
  { name: "ready", signal: { tone: 0.3, noise: 0.001 }, title: "Ready for dictation" },
  { name: "quiet", signal: { tone: 0.01, noise: 0.0005 }, title: "Too quiet" },
  { name: "noise", signal: { tone: 0.3, noise: 0.1 }, title: "Too much background noise" },
  { name: "clipping", signal: { tone: 2, noise: 0.001 }, title: "Clipping" },
] as const;

for (const verdict of verdicts) {
  test(`MIC-005 the dictation readiness check says "${verdict.title}" and shows the numbers behind it`, async ({ page, browserName }) => {
    fakeMic(browserName);
    test.setTimeout(60_000);
    await syntheticMic(page, verdict.signal);
    await page.goto("/mic-test");
    await page.getByRole("button", { name: "Start mic test" }).click();
    const cell = page.locator(".mic-cell").filter({ hasText: "Dictation check" });
    await expect(cell.locator(".mic-verdict")).toContainText("of 10 s");
    await expect(cell.locator(".mic-verdict")).toHaveAttribute("data-verdict", verdict.name, { timeout: 30_000 });
    await expect(cell.locator(".mic-verdict")).toHaveText(verdict.title);
    await expect(cell).toContainText(/Peak -?\d+ · noise (< )?-?\d+ · SNR -?\d+ dB/);
    await cell.getByRole("button", { name: "Details" }).click();
    const dialog = page.getByRole("dialog", { name: "Dictation readiness" });
    await expect(dialog).toContainText(verdict.title);
    for (const row of ["Speech peaks", "Noise floor", "Voice above noise", "Clipped moments", "Speech heard"]) await expect(dialog.getByRole("row", { name: new RegExp(row) })).toBeVisible();
    await expect(dialog.getByRole("link", { name: "About clemii" })).toHaveAttribute("href", "/");
    await expect(dialog).toContainText("Apple silicon");
    await dialog.getByRole("button", { name: "Check again" }).click();
    await expect(dialog).toBeHidden();
    await expect(cell.getByRole("button", { name: "Details" })).toBeFocused();
    await expect(cell.locator(".mic-verdict")).toContainText("of 10 s");
    // Before the next verdict, Details explains the measures and their targets, with no values.
    await cell.getByRole("button", { name: "Details" }).click();
    await expect(dialog).toContainText("The check listens until it has heard 10");
    await expect(dialog.getByRole("columnheader")).toHaveText(["Measure", "Target"]);
    await expect(dialog.getByRole("button", { name: "Check again" })).toHaveCount(0);
    await page.keyboard.press("Escape");
  });
}

test("MIC-006 a recording downloads as a WAV file made in the browser, under the site's Content-Security-Policy", async ({ page, browserName }) => {
  fakeMic(browserName);
  const response = await page.goto("/mic-test");
  // The policy production sends: the download must work with it, unchanged.
  expect(response?.headers()["content-security-policy"]).toBe("default-src 'self'; connect-src 'self'; img-src 'self' data:; script-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
  const errors: string[] = [];
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  await expect(page.locator(".mic-button", { hasText: "Save WAV" })).toHaveAttribute("aria-disabled", "true");
  await page.getByRole("button", { name: "Start mic test" }).click();
  await page.getByRole("button", { name: "Record 10 s" }).click();
  await page.waitForTimeout(1500);
  await page.getByRole("button", { name: "Stop recording" }).click();
  await expect(page.getByText(/s recorded/)).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Save WAV" }).click()]);
  expect(download.suggestedFilename()).toMatch(/^mic-test-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}\.wav$/);
  const bytes = readFileSync((await download.path())!);
  expect(bytes.length).toBeGreaterThan(44 + 48_000);
  expect(bytes.subarray(0, 4).toString("ascii")).toBe("RIFF");
  expect(bytes.subarray(8, 16).toString("ascii")).toBe("WAVEfmt ");
  expect(bytes.readUInt32LE(4)).toBe(bytes.length - 8);
  expect(bytes.readUInt16LE(22)).toBe(1);
  expect(bytes.readUInt16LE(34)).toBe(16);
  expect(errors.filter((text) => /Content Security Policy/i.test(text))).toEqual([]);
});

test("MIC-006 a blob download works under the site's policy in every engine, WebKit included", async ({ page }) => {
  await page.goto("/mic-test");
  const [download] = await Promise.all([page.waitForEvent("download"), page.evaluate(() => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0])], { type: "audio/wav" }));
    link.download = "check.wav";
    document.body.append(link);
    link.click();
    link.remove();
  })]);
  expect(download.suggestedFilename()).toBe("check.wav");
  expect(readFileSync((await download.path())!).subarray(0, 4).toString("ascii")).toBe("RIFF");
});

test("MIC-007 Hear yourself plays the microphone live or after 0.5, 1 or 2 seconds", async ({ page, browserName }) => {
  fakeMic(browserName);
  await observeAudio(page);
  await page.goto("/mic-test");
  const hear = page.getByRole("group", { name: "Hear yourself" });
  await expect(hear.getByRole("radio", { name: "Off" })).toBeDisabled();
  await page.getByRole("button", { name: "Start mic test" }).click();
  await expect(hear.getByRole("radio", { name: "Off" })).toBeEnabled();
  await expect(hear.getByRole("radio", { name: "Off" })).toBeChecked();
  const delay = () => page.evaluate(() => (window as unknown as { micDelays: DelayNode[] }).micDelays.map((node) => node.delayTime.value));
  for (const [name, seconds] of [["2 s", 2], ["0.5 s", 0.5], ["1 s", 1], ["Live", 0]] as const) {
    await hear.getByRole("radio", { name }).check();
    await expect(hear.getByRole("radio", { name })).toBeChecked();
    await expect.poll(delay).toEqual([seconds]);
  }
  await expect(hear).toContainText("Use headphones");
});

test("MIC-008 Device details shows what the browser applied and switches its processing", async ({ page, browserName }) => {
  fakeMic(browserName);
  await observeAudio(page);
  await page.goto("/mic-test");
  await expect(page.getByRole("button", { name: "Device details" })).toBeDisabled();
  await page.getByRole("button", { name: "Start mic test" }).click();
  await expect(page.locator(".mic-group").first()).toContainText(/\d+(\.\d)? kHz · \d ch/);
  const opener = page.getByRole("button", { name: "Device details" });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Device details" });
  const reported = () => page.evaluate(() => {
    const streams = (window as unknown as { micStreams: MediaStream[] }).micStreams;
    return streams.at(-1)!.getAudioTracks()[0]!.getSettings();
  });
  const settings = await reported();
  await expect(dialog.getByRole("definition").nth(1)).toHaveText(`${settings.sampleRate!.toLocaleString("en")} Hz`);
  await expect(dialog.getByRole("definition").nth(2)).toHaveText(String(settings.channelCount));
  const echo = dialog.getByRole("switch", { name: "Echo cancellation" });
  await expect(echo).not.toBeChecked();
  // The test asks for the raw signal first.
  const constraints = () => page.evaluate(() => (window as unknown as { micConstraints: Array<{ audio: MediaTrackConstraints }> }).micConstraints.map((entry) => entry.audio.echoCancellation));
  expect(await constraints()).toEqual([false]);
  await echo.check();
  await expect.poll(constraints).toEqual([false, true]);
  await expect(echo).toBeChecked();
  // The new stream, once it has opened: its settings are what the dialog must show.
  await expect.poll(() => page.evaluate(() => (window as unknown as { micStreams: MediaStream[] }).micStreams.length)).toBe(2);
  const applied = (await reported()).echoCancellation;
  await expect(dialog.locator(".mic-switch").first()).toContainText(`Applied: ${applied === undefined ? "Not reported" : applied ? "on" : "off"}`);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

test("MIC-009 two microphones are compared by recording A and B, then playing A, then B", async ({ page, browserName }) => {
  fakeMic(browserName);
  await page.goto("/mic-test");
  await page.getByRole("button", { name: "Start mic test" }).click();
  await expect(page.getByRole("button", { name: "Play A, then B" })).toBeDisabled();
  const picker = page.getByLabel("Microphone", { exact: true });
  await expect(picker).toBeEnabled();
  const options = await picker.locator("option").allInnerTexts();
  await page.getByRole("button", { name: "Record A" }).click();
  await page.waitForTimeout(1000);
  await page.getByRole("button", { name: "Stop recording" }).click();
  const group = page.locator(".mic-group").filter({ hasText: "Compare two microphones" });
  await expect(group).toContainText(`A: ${options[0]}`);
  // Another input when there is one; the comparison works with the same one too.
  const second = options[1] ?? options[0]!;
  if (options[1]) await picker.selectOption({ label: second });
  await expect(page.getByRole("status").first()).toContainText("Listening");
  await page.getByRole("button", { name: "Record B" }).click();
  await page.waitForTimeout(1000);
  await page.getByRole("button", { name: "Stop recording" }).click();
  await expect(group).toContainText(`A: ${options[0]} · B: ${second}`);
  await page.getByRole("button", { name: "Play A, then B" }).click();
  const status = page.getByRole("status").first();
  await expect(status).toContainText(`Playing A: ${options[0]}`);
  await expect(status).toContainText(`Playing B: ${second}`, { timeout: 5_000 });
  await expect(status).toContainText("Listening", { timeout: 5_000 });
});

test("MIC-010 the meter's fill follows the level while live, and empty readings say so in words", async ({ page, browserName }) => {
  fakeMic(browserName);
  await syntheticMic(page, { tone: 0.1, noise: 0.001, steady: true });
  await page.goto("/mic-test");
  const cells = page.locator(".mic-cell");
  for (const index of [0, 1, 2]) {
    await expect(cells.nth(index).locator(".mic-value [data-empty]")).toHaveText("Not measured");
    await expect(cells.nth(index).locator(".mic-value small")).toBeHidden();
  }
  await expect(cells.nth(3).locator(".mic-value [data-empty]")).toHaveText("Not checked");
  await page.getByRole("button", { name: "Start mic test" }).click();
  const meter = page.getByRole("meter", { name: "Input level" });
  await expect(cells.nth(0).locator(".mic-value")).toHaveText(/^-\d+\s*dBFS$/);
  await expect(cells.nth(0).locator(".mic-value small")).toBeVisible();
  // A 0.1 amplitude sine is -23 dBFS RMS: the bar fills (60 - 23) / 60 of the track.
  const reading = () => meter.evaluate((element) => {
    const fill = element.querySelector(".mic-meter-fill")!, track = element.querySelector(".mic-meter-track")!;
    const right = Number(/inset\(0(?:px)? ([\d.]+)%/.exec(getComputedStyle(fill).clipPath)?.[1] ?? 100);
    return { share: 1 - right / 100, level: Number(element.getAttribute("aria-valuenow")), visible: track.getBoundingClientRect().width * (1 - right / 100) };
  });
  await expect.poll(async () => (await reading()).level).toBeGreaterThan(-26);
  const { share, level, visible } = await reading();
  expect(Math.abs(share - (level + 60) / 60)).toBeLessThan(0.05);
  expect(share).toBeGreaterThan(0.55);
  expect(visible).toBeGreaterThan(150);
  // The fill is ink on a light track and on the target band.
  const colours = await meter.evaluate((element) => [".mic-meter-fill", ".mic-meter-track", ".mic-meter-zone"].map((selector) => getComputedStyle(element.querySelector(selector)!).backgroundColor));
  expect(colours).toEqual(["rgb(31, 32, 30)", "rgb(239, 239, 235)", "rgb(226, 227, 220)"]);
});
