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
  { language: "en", path: "/mic-test", counterpart: "/de/mikrofon-test", title: "Mic Test Online With Playback - Check Your Microphone", heading: "Mic test", start: "Start mic test", stop: "Stop", device: "Microphone", meter: "Input level", recordKey: "Recording", record: "Record 10 s", stopRecording: "Stop recording", recorded: /s recorded/, play: "Play back", playing: "I am playing your recording.", monitor: "Hear yourself", live: "Speak at your normal volume while I listen.", save: "Save WAV", details: "Device details", readiness: "Dictation check", private: "No audio leaves your device", question: "Why is my microphone not working on my Mac?", faq: "Does the mic test work on a phone?" },
  { language: "de", path: "/de/mikrofon-test", counterpart: "/mic-test", title: "Mikrofon-Test online - Mikrofon testen und selber hören", heading: "Mikrofon-Test", start: "Mikrofon testen", stop: "Stopp", device: "Mikrofon", meter: "Eingangspegel", recordKey: "Aufnahme", record: "10 s aufnehmen", stopRecording: "Aufnahme beenden", recorded: /s aufgenommen/, play: "Anhören", playing: "Ich spiele deine Aufnahme ab.", monitor: "Selbst hören", live: "Sprich ganz normal und ich höre zu.", save: "WAV sichern", details: "Gerätedetails", readiness: "Diktat-Check", private: "Kein Ton verlässt dein Gerät", question: "Warum funktioniert mein Mikrofon am Mac nicht?", faq: "Kann ich mein Mikrofon am Handy testen?" },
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
    keys: [...document.querySelectorAll(".mic-pill")].map(box),
  };
});

type Signal = { tone: number; noise: number; steady?: boolean; leftOnly?: boolean };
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
      // As Safari delivers a Mac's built-in microphone: stereo with an empty right channel.
      const output = signal.leftOnly ? context.createChannelMerger(2) : destination;
      if (signal.leftOnly) output.connect(destination);
      const tone = context.createOscillator();
      tone.frequency.value = 220;
      const gate = context.createGain();
      gate.gain.value = signal.steady ? signal.tone : 0;
      // A third of the time is a pause: the noise floor is read there, also on a busy computer.
      for (let at = 0; !signal.steady && at < 120; at += 0.6) {
        gate.gain.setValueAtTime(signal.tone, context.currentTime + at);
        gate.gain.setValueAtTime(0, context.currentTime + at + 0.4);
      }
      tone.connect(gate).connect(output);
      tone.start();
      const buffer = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
      const samples = buffer.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = (Math.random() * 2 - 1) * signal.noise;
      const noise = context.createBufferSource();
      noise.buffer = buffer;
      noise.loop = true;
      noise.connect(output);
      noise.start();
      return destination.stream;
    };
  }, signal);
}

const fakeMic = (browserName: string) => test.skip(browserName !== "chromium", "fake microphones exist in Chromium only");

/** A key on the console, found by its label; each opens its sheet. */
const key = (page: Page, label: string) => page.locator(".mic-pill").filter({ has: page.locator(".mic-pill-label", { hasText: new RegExp(`^${label}$`) }) });
/** Opens a key's sheet and returns the dialog. */
async function openKey(page: Page, label: string, title = label) {
  await key(page, label).click();
  const dialog = page.getByRole("dialog", { name: title, exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}

for (const mic of pages) {
  test(`MIC-001 the ${mic.language} mic test shows a live level, lists the microphone, records, plays back and releases the microphone`, async ({ page, browserName }, testInfo) => {
    test.skip(browserName !== "chromium", "fake microphones exist in Chromium only");
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await observeAudio(page);
    const started = page.waitForRequest((request) => request.method() === "POST" && new URL(request.url()).pathname === "/events/mic-test");
    await page.goto(mic.path);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(mic.heading);
    await expect(page.locator(".mic-intro").getByText(mic.private)).toBeVisible();
    const meter = page.getByRole("meter", { name: mic.meter });
    await expect(meter).toHaveAttribute("aria-valuetext", /./);
    // At rest the tool is one object: the switch inside its dial, and one sentence. No control
    // waits greyed out.
    await expect(page.locator(".mic-pill").first()).toBeHidden();
    await expect(page.locator(".mic-readouts")).toBeHidden();
    await expect(page.getByRole("button", { name: mic.start })).toBeVisible();

    await page.getByRole("button", { name: mic.start }).click();
    await expect(page.getByRole("status").first()).toContainText(mic.live);
    await expect(page.locator(".mic-tool")).toHaveAttribute("data-phase", "live");
    // The helper beside the status is decoration: hidden from assistive technology, small, and
    // never part of the status message.
    const helper = page.locator(".mic-helper");
    await expect(helper).toHaveAttribute("aria-hidden", "true");
    const helperBox = await helper.boundingBox();
    expect(helperBox!.width).toBeGreaterThanOrEqual(28);
    expect(helperBox!.width).toBeLessThanOrEqual(40);
    await expect(page.getByRole("status").first().locator("img, .clemii-avatar")).toHaveCount(0);
    // Once the instrument has arrived, the readouts filling in move nothing: same cells, same height.
    await page.evaluate(() => document.fonts.ready);
    // Measured once the arrival has finished: the keys rise in one after another.
    await page.evaluate(() => Promise.all(document.getAnimations().filter((animation) => animation.effect?.getTiming().iterations !== Infinity).map((animation) => animation.finished)));
    const liveLayout = await layout(page);
    await page.waitForTimeout(1200);
    expect(await layout(page)).toEqual(liveLayout);
    // The instrument is the headline now: the title folds away but stays in the page.
    await expect(page.locator(".mic-intro")).toHaveCSS("opacity", "0");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(mic.heading);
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
    // The microphone key names the input; its sheet lists every microphone by name.
    await expect(key(page, mic.device).locator(".mic-pill-value")).not.toHaveText("");
    const sheet = await openKey(page, mic.device);
    const picker = sheet.getByLabel(mic.device, { exact: true });
    await expect(picker).toBeEnabled();
    await expect.poll(() => picker.locator("option").count()).toBeGreaterThan(0);
    expect((await picker.locator("option").first().innerText()).trim()).not.toBe("");
    await page.keyboard.press("Escape");
    await expect(key(page, mic.device)).toBeFocused();

    // Record a moment, play it back from memory, and let it finish.
    const recording = await openKey(page, mic.recordKey);
    await recording.getByRole("button", { name: mic.record }).click();
    await expect(key(page, mic.recordKey)).toHaveAttribute("data-active", "true");
    await page.waitForTimeout(1500);
    await recording.getByRole("button", { name: mic.stopRecording }).click();
    await expect(recording.getByText(mic.recorded)).toBeVisible();
    await recording.getByRole("button", { name: mic.play, exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("status").first()).toContainText(mic.playing);
    await expect(page.getByRole("status").first()).toContainText(mic.live, { timeout: 5_000 });

    // Hearing yourself is off until chosen; the key's light shows it on.
    const hear = await openKey(page, mic.monitor);
    const monitor = hear.getByRole("group", { name: mic.monitor });
    await expect(monitor.getByRole("radio").first()).toBeChecked();
    await monitor.getByRole("radio", { name: "Live" }).check();
    await page.keyboard.press("Escape");
    await expect(key(page, mic.monitor)).toHaveAttribute("data-on", "true");

    await page.screenshot({ path: testInfo.outputPath(`mic-test-${mic.language}-live.png`), fullPage: true, scale: "css" });
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
    }

    await page.getByRole("button", { name: mic.stop, exact: true }).click();
    await expect(page.getByRole("button", { name: mic.start })).toBeVisible();
    await expect.poll(() => released(page)).toEqual({ streams: 1, live: 0, contexts: ["closed"] });
    await expect(page.locator(".mic-pill").first()).toBeHidden();
    await expect(key(page, mic.monitor)).toHaveCount(1);
    await expect(page.locator(".mic-intro")).toHaveCSS("opacity", "1");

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
      await expect(page.locator(".mic-intro").getByText(mic.private)).toBeVisible();
      await expect(page.getByRole("button", { name: mic.start })).toBeVisible();
      expect(await page.content()).not.toContain("—");
      await expect(page.getByRole("contentinfo").getByRole("link", { name: mic.language === "de" ? "English" : "Deutsch" })).toHaveAttribute("href", mic.counterpart);
    }
  } finally { await context.close(); }
  const sitemap = await (await request.get("/sitemap.xml")).text();
  expect(sitemap).toContain("<loc>https://clemii.com/mic-test</loc>");
  expect(sitemap).toContain("<loc>https://clemii.com/de/mikrofon-test</loc>");
});

test("MIC-004 the switch sits in the centre of its dial above the fold, and the live instrument fits one screen", async ({ page, browserName }) => {
  for (const [width, height] of [[1280, 800], [390, 844]] as const) {
    await page.setViewportSize({ width, height });
    await page.goto("/mic-test");
    await page.evaluate(() => document.fonts.ready);
    const power = (await page.getByRole("button", { name: "Start mic test" }).boundingBox())!;
    const meter = (await page.getByRole("meter", { name: "Input level" }).boundingBox())!;
    expect(power.y + power.height).toBeLessThanOrEqual(height);
    expect(power.width).toBeGreaterThanOrEqual(160);
    // The switch is the dial's centre: the meter is the ring round the thing you press.
    expect(Math.abs((power.x + power.width / 2) - (meter.x + meter.width / 2))).toBeLessThanOrEqual(1);
    expect(Math.abs((power.y + power.height / 2) - (meter.y + meter.height / 2))).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
    if (browserName !== "chromium") continue;
    // Switched on, every control is on screen at once: no scrolling to reach a key.
    await page.context().grantPermissions(["microphone"]);
    await page.getByRole("button", { name: "Start mic test" }).click();
    await expect(page.locator(".mic-tool")).toHaveAttribute("data-phase", "live");
    await page.waitForTimeout(900);
    for (const part of [page.getByRole("button", { name: "Stop", exact: true }), page.locator(".mic-readouts"), page.locator(".mic-pill").last()]) {
      const box = (await part.boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(height);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  }
});

const verdicts = [
  { name: "ready", voice: "a clear voice", signal: { tone: 0.3, noise: 0.001 }, title: "Ready for dictation" },
  // Peaks near -34 dBFS: a normal voice at a MacBook, clearly above a quiet room.
  { name: "ready", voice: "a normal voice at a MacBook", signal: { tone: 0.02, noise: 0.0005 }, title: "Ready for dictation" },
  { name: "quiet", voice: "a barely audible voice", signal: { tone: 0.005, noise: 0.0002 }, title: "Too quiet" },
  { name: "noise", voice: "a voice in a loud room", signal: { tone: 0.3, noise: 0.1 }, title: "Too much background noise" },
  { name: "clipping", voice: "an overdriven voice", signal: { tone: 2, noise: 0.001 }, title: "Clipping" },
] as const;

for (const verdict of verdicts) {
  test(`MIC-005 the dictation readiness check says "${verdict.title}" for ${verdict.voice} and shows the numbers behind it`, async ({ page, browserName }) => {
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
  expect(response?.headers()["content-security-policy"]).toBe("default-src 'self'; connect-src 'self'; img-src 'self' data:; media-src 'self' blob:; script-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
  const errors: string[] = [];
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  await page.getByRole("button", { name: "Start mic test" }).click();
  const sheet = await openKey(page, "Recording");
  await expect(sheet.locator(".mic-button", { hasText: "Save WAV" })).toHaveAttribute("aria-disabled", "true");
  await sheet.getByRole("button", { name: "Record 10 s" }).click();
  await page.waitForTimeout(1500);
  await sheet.getByRole("button", { name: "Stop recording" }).click();
  await expect(sheet.getByText(/s recorded/)).toBeVisible();
  await expect(key(page, "Recording").locator(".mic-pill-value")).toContainText("s recorded");
  const [download] = await Promise.all([page.waitForEvent("download"), sheet.getByRole("link", { name: "Save WAV" }).click()]);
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
  await expect(key(page, "Hear yourself")).toBeHidden();
  await page.getByRole("button", { name: "Start mic test" }).click();
  const sheet = await openKey(page, "Hear yourself");
  const hear = sheet.getByRole("group", { name: "Hear yourself" });
  await expect(hear.getByRole("radio", { name: "Off" })).toBeEnabled();
  await expect(hear.getByRole("radio", { name: "Off" })).toBeChecked();
  const delay = () => page.evaluate(() => (window as unknown as { micDelays: DelayNode[] }).micDelays.map((node) => node.delayTime.value));
  for (const [name, seconds] of [["2 s", 2], ["0.5 s", 0.5], ["1 s", 1], ["Live", 0]] as const) {
    await hear.getByRole("radio", { name }).check();
    await expect(hear.getByRole("radio", { name })).toBeChecked();
    await expect.poll(delay).toEqual([seconds]);
  }
  await expect(sheet).toContainText("Use headphones");
  await page.keyboard.press("Escape");
  await expect(key(page, "Hear yourself").locator(".mic-pill-value")).toHaveText("Live");
});

test("MIC-008 the microphone sheet shows what the browser applied and switches its processing", async ({ page, browserName }) => {
  fakeMic(browserName);
  await observeAudio(page);
  await page.goto("/mic-test");
  await expect(key(page, "Microphone")).toBeHidden();
  await page.getByRole("button", { name: "Start mic test" }).click();
  const opener = key(page, "Microphone");
  const dialog = await openKey(page, "Microphone");
  const reported = () => page.evaluate(() => {
    const streams = (window as unknown as { micStreams: MediaStream[] }).micStreams;
    return streams.at(-1)!.getAudioTracks()[0]!.getSettings();
  });
  const settings = await reported();
  await expect(dialog.getByRole("definition").nth(0)).toHaveText(`${settings.sampleRate!.toLocaleString("en")} Hz`);
  await expect(dialog.getByRole("definition").nth(1)).toHaveText(String(settings.channelCount));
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
  const sheet = await openKey(page, "Compare two microphones");
  await expect(sheet.getByRole("button", { name: "Play A, then B" })).toBeDisabled();
  const picker = sheet.getByLabel("Microphone", { exact: true });
  await expect.poll(() => picker.locator("option").count()).toBeGreaterThan(0);
  await expect(picker).toBeEnabled();
  const options = await picker.locator("option").allInnerTexts();
  await sheet.getByRole("button", { name: "Record A" }).click();
  await page.waitForTimeout(1000);
  await sheet.getByRole("button", { name: "Stop recording" }).click();
  await expect(sheet).toContainText(`A: ${options[0]}`);
  // Another input when there is one; the comparison works with the same one too.
  const second = options[1] ?? options[0]!;
  if (options[1]) await picker.selectOption({ label: second });
  await expect(sheet.getByRole("button", { name: "Record B" })).toBeEnabled();
  await sheet.getByRole("button", { name: "Record B" }).click();
  await page.waitForTimeout(1000);
  await sheet.getByRole("button", { name: "Stop recording" }).click();
  await expect(sheet).toContainText(`A: ${options[0]} · B: ${second}`);
  await sheet.getByRole("button", { name: "Play A, then B" }).click();
  await page.keyboard.press("Escape");
  const status = page.getByRole("status").first();
  await expect(status).toContainText(`I am playing A from ${options[0]}.`);
  await expect(status).toContainText(`I am playing B from ${second}.`, { timeout: 5_000 });
  await expect(status).toContainText("while I listen", { timeout: 5_000 });
  await expect(key(page, "Compare two microphones").locator(".mic-pill-value")).toHaveText(`A: ${options[0]} · B: ${second}`);
});

/** Reads the dial's canvas along the arc: whether each share of the scale is inked. */
const dialInk = (page: Page, shares: number[]) => page.locator(".mic-dial").evaluate((canvas: HTMLCanvasElement, shares) => {
  const context = canvas.getContext("2d")!, scale = canvas.width / 344;
  return shares.map((share) => {
    const angle = (135 + share * 270) * Math.PI / 180;
    const [r, g, b, a] = context.getImageData(Math.round((172 + 148 * Math.cos(angle)) * scale), Math.round((172 + 148 * Math.sin(angle)) * scale), 1, 1).data;
    return a! > 200 && r! > 200 && g! > 200 && b! > 200;
  });
}, shares);

/** The voice line's newest settled bars, found by their ink since the line glides: height in CSS pixels, and whether ember. */
const voiceBars = (page: Page) => page.locator(".mic-scope canvas").evaluate((canvas: HTMLCanvasElement) => {
  const context = canvas.getContext("2d")!, ratio = canvas.width / canvas.clientWidth;
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  const bars: Array<{ height: number; ember: boolean }> = [];
  let current: { height: number; ember: boolean } | undefined;
  for (let x = 0; x < canvas.width; x++) {
    let inked = 0, ember = false;
    for (let y = 0; y < canvas.height; y++) {
      const offset = (y * canvas.width + x) * 4;
      if (data[offset + 3]! > 128) { inked++; if (data[offset]! > 200 && data[offset + 1]! < 160) ember = true; }
    }
    if (!inked) { current = undefined; continue; }
    if (!current) bars.push(current = { height: 0, ember: false });
    current.height = Math.max(current.height, inked / ratio);
    current.ember ||= ember;
  }
  // The last few are still sliding in and growing.
  return { bars: bars.slice(-12, -4), height: canvas.clientHeight };
});

test("MIC-010 the dial is drawn to the level, the voice line follows the voice, and empty readings say so in words", async ({ page, browserName }) => {
  fakeMic(browserName);
  // A held 0.1 amplitude tone: -23 dBFS RMS (the arc's fill) and -20 dBFS peak (the voice line).
  await syntheticMic(page, { tone: 0.1, noise: 0.001, steady: true });
  await page.goto("/mic-test");
  const cells = page.locator(".mic-cell");
  for (const index of [0, 1, 2]) {
    await expect(cells.nth(index).locator(".mic-value [data-empty]")).toHaveText("Not measured");
    await expect(cells.nth(index).locator(".mic-value small")).toBeHidden();
  }
  await page.getByRole("button", { name: "Start mic test" }).click();
  await expect(cells.nth(0).locator(".mic-value")).toHaveText(/^-2[0-6]\s*dBFS$/);
  await expect(cells.nth(2).locator(".mic-value")).toHaveText("Not measured");
  // The arc is inked from the left end up to the level, (60 - 23) / 60 of the scale, and no further.
  await expect.poll(() => dialInk(page, [0.05, 0.3, 0.55, 0.72, 0.9]), { timeout: 5_000 }).toEqual([true, true, true, false, false]);
  // Every bar of the voice line stands at the composer's height for -20 dBFS: 3 px plus 0.555 of the rest, in ink.
  await expect.poll(async () => {
    const { bars, height } = await voiceBars(page);
    const expected = 3 + (((0.1 - 0.02) / 0.98) ** 0.45 * 1.7) * (height - 3);
    return bars.length === 8 && bars.every((bar) => Math.abs(bar.height - expected) <= 2 && !bar.ember);
  }, { timeout: 5_000 }).toBe(true);
});

test("MIC-010 silence draws the voice line as a row of dots and leaves the arc empty", async ({ page, browserName }) => {
  fakeMic(browserName);
  await syntheticMic(page, { tone: 0, noise: 0, steady: true });
  await page.goto("/mic-test");
  await page.getByRole("button", { name: "Start mic test" }).click();
  await expect(page.locator(".mic-tool")).toHaveAttribute("data-phase", "live");
  await page.waitForTimeout(1600);
  const { bars } = await voiceBars(page);
  expect(bars).toHaveLength(8);
  for (const bar of bars) expect(bar.height).toBeLessThanOrEqual(4);
  expect(await dialInk(page, [0.05, 0.5, 0.95])).toEqual([false, false, false]);
});

test("MIC-011 live, the instrument redraws on canvas only: no long tasks, no per-frame DOM writes, every frame on time", async ({ page, browserName }) => {
  fakeMic(browserName);
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      // Speech-like: syllables of changing loudness with pauses.
      const context = new AudioContext();
      await context.resume();
      const destination = context.createMediaStreamDestination();
      const tone = context.createOscillator();
      tone.frequency.value = 180;
      const gate = context.createGain();
      gate.gain.value = 0;
      for (let at = 0, step = 0; at < 60; at += 0.18, step++) gate.gain.setTargetAtTime(step % 4 === 3 ? 0 : 0.03 + (step * 0.37 % 1) * 0.25, context.currentTime + at, 0.03);
      tone.connect(gate).connect(destination);
      tone.start();
      return destination.stream;
    };
  });
  // With reduced motion the CSS pulses stand still, so every recalculation left is the script's.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/mic-test");
  await page.getByRole("button", { name: "Start mic test" }).click();
  await expect(page.locator(".mic-tool")).toHaveAttribute("data-phase", "live");
  await page.waitForTimeout(2000);
  const session = await page.context().newCDPSession(page);
  await session.send("Performance.enable");
  const counts = async () => Object.fromEntries((await session.send("Performance.getMetrics")).metrics.map((metric) => [metric.name, metric.value]));
  const before = await counts();
  const frames = await page.evaluate(() => new Promise<{ p95: number; long: number }>((resolve) => {
    const gaps: number[] = [];
    let long = 0, last = performance.now();
    const start = last;
    new PerformanceObserver((list) => { long += list.getEntries().length; }).observe({ type: "longtask" });
    const tick = (now: number) => {
      gaps.push(now - last);
      last = now;
      if (now - start < 4000) requestAnimationFrame(tick);
      else { gaps.sort((a, b) => a - b); resolve({ p95: gaps[Math.floor(gaps.length * 0.95)]!, long }); }
    };
    requestAnimationFrame(tick);
  }));
  const after = await counts();
  expect(frames.long).toBe(0);
  expect(frames.p95).toBeLessThan(25);
  // The readouts change four times a second and the check once a second; the dial and the voice
  // line never touch the DOM. Per-frame writes would show as hundreds of recalculations.
  expect(after.RecalcStyleCount! - before.RecalcStyleCount!).toBeLessThan(120);
  expect(after.LayoutCount! - before.LayoutCount!).toBeLessThan(60);
});

test("MIC-012 the voice line glides at one speed, a little on every frame, instead of jumping bar by bar", async ({ page, browserName }) => {
  fakeMic(browserName);
  await syntheticMic(page, { tone: 0.1, noise: 0.001, steady: true });
  await page.addInitScript(() => {
    // Every path the voice line builds: where its first bar stands, in canvas pixels.
    const seen: Array<{ at: number; x: number }> = [];
    (window as unknown as { voiceSteps: typeof seen }).voiceSteps = seen;
    const draw = Path2D.prototype.roundRect;
    Path2D.prototype.roundRect = function (x, ...rest) {
      const at = document.timeline.currentTime as number;
      if (seen.at(-1)?.at !== at) seen.push({ at, x });
      return draw.call(this, x, ...rest);
    };
  });
  await page.goto("/mic-test");
  await page.getByRole("button", { name: "Start mic test" }).click();
  await expect(page.locator(".mic-tool")).toHaveAttribute("data-phase", "live");
  await page.waitForTimeout(3500);
  const { speed, still, frames } = await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>(".mic-scope canvas")!;
    const pitch = 6.5 * canvas.width / canvas.clientWidth;
    const steps = (window as unknown as { voiceSteps: Array<{ at: number; x: number }> }).voiceSteps.slice(-120);
    let travelled = 0, still = 0;
    for (let index = 1; index < steps.length; index++) {
      const step = (steps[index - 1]!.x - steps[index]!.x + pitch) % pitch;
      travelled += step;
      if (step < 0.01) still++;
    }
    return { speed: travelled / pitch / ((steps.at(-1)!.at - steps[0]!.at) / 1000), still, frames: steps.length };
  });
  expect(frames).toBe(120);
  expect(still).toBe(0);
  // Twenty bars a second, whatever the display's refresh rate.
  expect(speed).toBeGreaterThan(18);
  expect(speed).toBeLessThan(22);
});

/** Safari on a Mac as the page recognises it. */
const likeSafariOnMac = (page: Page) => page.addInitScript(() => {
  // Safari on a Mac: no touch screen, and no noiseSuppression in its list.
  Object.defineProperty(Navigator.prototype, "maxTouchPoints", { get: () => 0 });
  const supported = MediaDevices.prototype.getSupportedConstraints;
  MediaDevices.prototype.getSupportedConstraints = function () { const { noiseSuppression: _, ...rest } = supported.call(this); return rest; };
});

test("MIC-013 where the browser is known to set up every capture, the loader shows at once, before any stall", async ({ page, browserName }) => {
  fakeMic(browserName);
  await syntheticMic(page, { tone: 0.1, noise: 0.001 });
  await likeSafariOnMac(page);
  await page.goto("/mic-test");
  await page.getByRole("button", { name: "Start mic test" }).click();
  await expect(page.locator(".mic-percent")).toBeVisible({ timeout: 2_000 });
  // Nothing stalls here, as in a WebKit that no longer does this: the wait must not last its full length.
  await expect(page.locator(".mic-tool")).toHaveAttribute("data-phase", "live", { timeout: 4_000 });
});

test("MIC-013 while the browser still sets up the microphone, as Safari does, the instrument waits and nothing is judged", async ({ page, browserName }) => {
  fakeMic(browserName);
  await likeSafariOnMac(page);
  await syntheticMic(page, { tone: 0.1, noise: 0.001 });
  await page.addInitScript(() => {
    // Safari's audio clock stands still when its voice processor starts and when it is dropped.
    const clock = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, "currentTime")!.get!;
    const stalls = [[50, 750], [3500, 3900], [4200, 4550]];
    const open = navigator.mediaDevices.getUserMedia;
    navigator.mediaDevices.getUserMedia = async (constraints) => { const stream = await open(constraints); live = performance.now(); return stream; };
    let live = 0, held: number | undefined;
    Object.defineProperty(BaseAudioContext.prototype, "currentTime", { get(this: BaseAudioContext) {
      const now = performance.now(), value = clock.call(this) as number;
      if (!live || !stalls.some(([from, to]) => now - live >= from! && now - live < to!)) { held = undefined; return value; }
      return held ??= value;
    } });
  });
  await page.goto("/mic-test");
  await page.getByRole("button", { name: "Start mic test" }).click();
  const status = page.getByRole("status").first(), tool = page.locator(".mic-tool");
  await expect(status).toContainText("Give me a few seconds while I prepare the microphone.", { timeout: 2_000 });
  // The instrument stays away until it can run smoothly, and the test can be stopped meanwhile.
  await expect(tool).toHaveAttribute("data-phase", "starting");
  // A percentage climbs in the middle of the ring; it is no Stop button.
  const percent = async () => Number((await page.locator(".mic-percent span").textContent()) ?? "0");
  await expect(page.getByRole("button", { name: "Stop" })).toHaveCount(0);
  await expect.poll(percent).toBeGreaterThan(5);
  const early = await percent();
  await expect.poll(percent).toBeGreaterThan(early);
  expect(await percent()).toBeLessThan(100);
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(tool).toHaveAttribute("data-phase", "idle");
  await page.getByRole("button", { name: "Start mic test" }).click();
  await expect(status).toContainText("Give me a few seconds while I prepare the microphone.", { timeout: 2_000 });
  await page.waitForTimeout(2000);
  await expect(tool).toHaveAttribute("data-phase", "starting");
  await expect(tool).toHaveAttribute("data-phase", "live", { timeout: 6_000 });
  await expect(status).toContainText("Speak at your normal volume while I listen.");
  // Speech during the preparation has not counted.
  await expect(page.locator(".mic-cell").nth(3).locator(".mic-verdict")).toHaveText(/^[01]/);
  await expect(page.locator(".mic-cell").nth(3).locator(".mic-verdict")).toHaveText(/^[2-4]/, { timeout: 5_000 });
});

test("MIC-014 a stereo microphone with one empty channel reads as loud as the channel that hears", async ({ page, browserName }) => {
  fakeMic(browserName);
  await syntheticMic(page, { tone: 0.1, noise: 0.001, steady: true, leftOnly: true });
  await page.goto("/mic-test");
  await page.getByRole("button", { name: "Start mic test" }).click();
  // -20 dBFS peak in the left channel; the average with the empty right one would read -26.
  await expect(page.locator(".mic-cell").nth(1).locator(".mic-value")).toHaveText(/^-(19|20|21)\s*dBFS$/, { timeout: 5_000 });
  await expect(page.locator(".mic-cell").nth(0).locator(".mic-value")).toHaveText(/^-2[2-4]\s*dBFS$/);
});

test("MIC-015 the live instrument reaches from edge to edge, and the voice ends at the needle", async ({ page, browserName }) => {
  fakeMic(browserName);
  await syntheticMic(page, { tone: 0.1, noise: 0.001 });
  await page.goto("/mic-test");
  await page.getByRole("button", { name: "Start mic test" }).click();
  await expect(page.locator(".mic-tool")).toHaveAttribute("data-phase", "live");
  for (const width of [1024, 1280, 1512, 1728]) {
    await page.setViewportSize({ width, height: 900 });
    const { tool, voice, needle, inner } = await page.evaluate(() => {
      const box = (name: string) => { const { left, right } = document.querySelector(name)!.getBoundingClientRect(); return { left, right, middle: (left + right) / 2 }; };
      return { tool: box(".mic-tool"), voice: box(".mic-scope canvas"), needle: box(".mic-scope .ton-needle"), inner: document.documentElement.clientWidth };
    });
    expect(tool.left).toBe(0);
    expect(Math.abs(tool.right - inner)).toBeLessThanOrEqual(1);
    expect(Math.abs(voice.right - needle.middle)).toBeLessThanOrEqual(1);
  }
});

test("MIC-016 the page follows the system's dark appearance, its sheets too, and the note about the app stays closed", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/mic-test");
  await expect(page.locator(".mic-scope")).toHaveCSS("background-color", "rgb(20, 21, 23)");
  // The guide's pictures are drawn in the theme's voice colour.
  await expect(page.locator(".mic-picture.is-echo path").first()).toHaveCSS("stroke", "rgb(134, 169, 255)");
  await page.getByRole("button", { name: "How the check works" }).click();
  await expect(page.getByRole("dialog")).toHaveCSS("background-color", "rgb(30, 31, 34)");
  await page.keyboard.press("Escape");
  const note = page.getByText("Write with your voice in every app on your Mac.");
  await expect(note).toBeVisible();
  await page.locator(".mac-bar-close").click();
  await expect(note).toBeHidden();
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(note).toBeHidden();
});

test("MIC-017 the header leads to the other tool and to the home page, on phones through its menu, and stays when the note is closed", async ({ page }) => {
  await page.goto("/de/mikrofon-test");
  await page.locator(".mac-bar-close").click();
  const header = page.locator(".tool-header"), links = header.getByRole("navigation");
  await expect(header.getByRole("link", { name: "clemii Startseite" })).toHaveAttribute("href", "/de");
  const open = async () => {
    const menu = header.getByRole("button", { name: "Navigation öffnen" });
    if (await menu.isVisible()) { await expect(links).toBeHidden(); await menu.click(); }
  };
  await open();
  await expect(links.getByRole("link", { name: "Mikrofon-Test" })).toHaveAttribute("aria-current", "page");
  await expect(links.getByRole("link", { name: "Audio zu Text" })).toHaveAttribute("href", "/de/audio-transkribieren");
  await links.getByRole("link", { name: "clemii für Mac" }).click();
  await expect(page).toHaveURL(/\/de$/);
});
