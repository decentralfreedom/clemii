// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { audioToTextPaths, speechPath } from "../shared/transcription";

const fixture = "tests/fixtures/fleurs-en-000.mp3";
// The journeys run against a stand-in for the speech service. To run the last one with the real
// model, start webapp/apps/speech and set CLEMII_SPEECH_URL=http://127.0.0.1:4175.
const realService = Boolean(process.env.CLEMII_SPEECH_URL);

/** Answers each piece with one word per second of sound; the last word reads differently every time. */
async function speechService(page: Page, options: { busy?: () => boolean } = {}) {
  const pieces: number[] = [];
  // Live speech and the pieces of a file (speechFilePath).
  await page.route(`**${speechPath}*`, async (route) => {
    if (options.busy?.()) return route.fulfill({ status: 503, json: { error: { code: "busy" } } });
    const seconds = (route.request().postDataBuffer()?.length ?? 0) / 32_000;
    pieces.push(seconds);
    const count = Math.max(1, Math.floor(seconds));
    await route.fulfill({ json: { words: Array.from({ length: count }, (_, index) => ({ text: index === count - 1 ? `maybe${pieces.length}` : "word", start: index, end: index + 0.6 })) } });
  });
  return pieces;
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
      source.start(context.currentTime + 0.2);
      tracks.push(...out.stream.getTracks());
      return out.stream;
    };
  }, speech);
}
const micReleased = (page: Page) => page.evaluate(() => (window as unknown as { micTracks: MediaStreamTrack[] }).micTracks.every((track) => track.readyState === "ended"));
const paper = (page: Page) => page.getByRole("region", { name: "Transcript" });
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

async function chooseFixture(page: Page) {
  const chooser = page.waitForEvent("filechooser");
  await page.locator("label.ton-way").click();
  await (await chooser).setFiles(fixture);
}

test("AUDIO-001 says where the sound goes before anything is recorded, downloads no model and fits the screen", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (request) => requests.push(new URL(request.url()).pathname));
  await page.goto(audioToTextPaths.en);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Audio to text as you speak");
  await expect(page.getByRole("button", { name: "Start recording" })).toHaveAccessibleDescription(/our server in Germany.*do not store it/);
  await page.waitForLoadState("networkidle");
  expect(requests.filter((path) => path === speechPath || path.startsWith("/tools/") || path.includes("parakeet"))).toEqual([]);
  await page.setViewportSize({ width: 320, height: 700 });
  expect(await fits(page)).toBe(true);
  await page.goto(audioToTextPaths.de);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Audio in Text während du sprichst");
  expect(await fits(page)).toBe(true);
  const html = await (await page.request.get(audioToTextPaths.en)).text();
  expect(html).toContain("Show transcript");
  expect(html).not.toContain("—");
  expect(html).not.toMatch(/on your device\.|never uploaded/i);
});

test("AUDIO-002 writes while the person still speaks, and settled words never change", async ({ page }) => {
  const pieces = await speechService(page);
  await speakingMic(page);
  await page.goto(audioToTextPaths.en);
  await page.getByRole("button", { name: "Start recording" }).click();
  await expect(paper(page)).toContainText("maybe", { timeout: 8_000 });
  // Still recording: the text did not wait for Stop.
  await expect(page.getByRole("button", { name: "Stop and read" })).toBeVisible();
  await expect(page.locator(".ton-status")).toHaveText("Listening");
  await expect(page.getByRole("timer")).toHaveText("00:05", { timeout: 10_000 });
  expect(pieces.length).toBeGreaterThan(1);
  await page.getByRole("button", { name: "Stop and read" }).click();
  await expect(page.getByRole("button", { name: "Copy text" })).toBeVisible();
  await expect(page.locator(".ton-soft")).toHaveCount(0);
  expect(await micReleased(page)).toBe(true);
  const first = (await paper(page).innerText()).trim();

  // Recording again goes on after what is there, on the same tape.
  await page.getByRole("button", { name: "Keep recording" }).click();
  await expect(page.getByRole("timer")).toHaveText("00:03", { timeout: 10_000 });
  await page.getByRole("button", { name: "Stop and read" }).click();
  await expect(page.getByRole("button", { name: "Copy text" })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect.poll(async () => (await paper(page).innerText()).split("word").length).toBeGreaterThan(first.split("word").length);
  expect(Number(await page.getByRole("slider").getAttribute("aria-valuemax"))).toBeGreaterThanOrEqual(7);

  await page.getByRole("button", { name: "Share", exact: true }).click();
  const saved = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Recording (.wav)" }).click();
  const file = await saved;
  expect(file.suggestedFilename()).toBe("Recording.wav");
  expect((await readFile((await file.path())!)).subarray(0, 4).toString()).toBe("RIFF");
  // The next visit finds it again.
  await page.goto(audioToTextPaths.en);
  await expect(page.getByRole("link", { name: "Your recordings" })).toBeVisible();
});

test("AUDIO-003 loses nothing while the service is busy, and catches up", async ({ page }) => {
  let busy = true;
  const pieces = await speechService(page, { busy: () => busy });
  await speakingMic(page);
  await page.goto(audioToTextPaths.en);
  await page.getByRole("button", { name: "Start recording" }).click();
  await expect(page.locator(".ton-status")).toContainText("Nothing is lost", { timeout: 8_000 });
  await expect(page.getByRole("timer")).toHaveText("00:04", { timeout: 10_000 });
  busy = false;
  await expect(paper(page)).toContainText("word");
  // The first answered piece holds everything said until then.
  expect(pieces[0]).toBeGreaterThan(3);
  await page.getByRole("button", { name: "Stop and read" }).click();
  await expect(page.getByRole("button", { name: "Copy text" })).toBeVisible();
});

test("AUDIO-004 writes down a file, by keyboard too, and saves text and subtitles", async ({ page, isMobile }) => {
  await speechService(page);
  await page.goto(audioToTextPaths.en);
  if (isMobile) await chooseFixture(page);
  else {
    await page.getByLabel("Upload", { exact: true }).focus();
    const chooser = page.waitForEvent("filechooser");
    await page.keyboard.press("Enter");
    await (await chooser).setFiles(fixture);
  }
  await expect(page.getByRole("button", { name: "Copy text" })).toBeVisible({ timeout: 15_000 });
  await expect(paper(page)).toContainText("word");
  for (const [item, name, content] of [["Text (.txt)", "fleurs-en-000.txt", /^word/], ["Subtitles (.srt)", "fleurs-en-000.srt", /^1\n00:00:0\d,\d{3} --> 00:00:\d\d,\d{3}\nword/]] as const) {
    await page.getByRole("button", { name: "Share", exact: true }).click();
    await expect(page.getByRole("menuitem").first()).toBeFocused();
    const download = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: item }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe(name);
    expect(await readFile((await file.path())!, "utf8")).toMatch(content);
  }
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
});

test("AUDIO-005 names a blocked microphone and an unreadable file, and explains itself in a dialog", async ({ page }) => {
  await speechService(page);
  await page.addInitScript(() => { MediaDevices.prototype.getUserMedia = () => Promise.reject(new DOMException("", "NotAllowedError")); });
  await page.goto(audioToTextPaths.en);
  await page.getByRole("button", { name: "How it works" }).click();
  const dialog = page.getByRole("dialog", { name: "How it works" });
  await expect(dialog).toContainText("We store no sound, no text and no voices");
  await expect(dialog).toContainText("CC BY 4.0");
  expect(await dialog.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeLessThanOrEqual(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "Start recording" }).click();
  await expect(page.getByRole("alert")).toContainText("Microphone access is blocked");
  await page.locator('input[type="file"]').setInputFiles({ name: "notes.mp3", mimeType: "audio/mpeg", buffer: Buffer.from("not sound") });
  await expect(page.getByRole("alert")).toContainText("cannot read the sound");
  await chooseFixture(page);
  await expect(page.getByRole("button", { name: "Copy text" })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("the note about the Mac app closes for a few hours, and the header with the way home stays", async ({ page }) => {
  await page.goto(audioToTextPaths.en);
  const note = page.locator(".mac-note"), header = page.locator(".tool-header");
  await expect(note).toContainText("Record your meetings locally on your Mac.");
  await note.getByRole("button", { name: "Dismiss" }).click();
  await expect(note).toHaveCount(0);
  const deckTop = () => page.locator(".ton-start").evaluate((element) => element.getBoundingClientRect().top);
  const headerHeight = await header.evaluate((element) => element.getBoundingClientRect().height);
  expect(await deckTop()).toBe(headerHeight);
  // On the next visit it is already hidden in the page as it arrives, before the app starts.
  await page.route("**/assets/*.js", (route) => route.abort());
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(note).toBeHidden();
  await expect(header.getByRole("link", { name: "clemii home" })).toBeVisible();
  expect(await deckTop()).toBe(headerHeight);
  // Later that day it is back.
  await page.evaluate(() => localStorage.setItem("clemii.mac-bar", String(Date.now() - 6 * 60 * 60 * 1000 - 1)));
  await page.unroute("**/assets/*.js");
  await page.reload();
  await expect(note).toBeVisible();
});

test("the header leads to the other tool and to the home page, on phones through its menu", async ({ page }) => {
  await page.goto(audioToTextPaths.de);
  const header = page.locator(".tool-header"), menu = header.getByRole("button", { name: "Navigation öffnen" });
  const links = header.getByRole("navigation");
  const open = async () => { if (await menu.isVisible()) { await expect(links).toBeHidden(); await menu.click(); } };
  await open();
  await expect(links.getByRole("link", { name: "Audio zu Text" })).toHaveAttribute("aria-current", "page");
  await links.getByRole("link", { name: "Mikrofon-Test" }).click();
  await expect(page).toHaveURL(/\/de\/mikrofon-test$/);
  await open();
  await expect(links.getByRole("link", { name: "Mikrofon-Test" })).toHaveAttribute("aria-current", "page");
  await links.getByRole("link", { name: "clemii für Mac" }).click();
  await expect(page).toHaveURL(/\/de$/);
});

test("the first screen is the deck alone, and a question opens in place", async ({ page }) => {
  await page.goto(audioToTextPaths.en);
  const below = await page.locator(".ton-uses").evaluate((element) => element.getBoundingClientRect().top - innerHeight);
  expect(below).toBeGreaterThanOrEqual(-1);
  expect(await page.locator(".ton-notice").evaluate((element) => element.getBoundingClientRect().top < innerHeight)).toBe(true);
  const answer = page.getByText(/It is not stored and nobody listens to it/);
  await expect(answer).toBeHidden();
  await page.getByText("Is my audio uploaded?").click();
  await expect(answer).toBeVisible();
});

test("AUDIO-006 writes down real speech with the real model", async ({ page }) => {
  test.skip(!realService, "needs the speech service (see the top of this file)");
  await speakingMic(page);
  await page.goto(audioToTextPaths.en);
  await page.getByRole("button", { name: "Start recording" }).click();
  await expect(page.locator(".ton-said p:not(.ton-hint)").last()).toContainText(/\w+ \w+/, { timeout: 8_000 });
  await expect(page.getByRole("button", { name: "Stop and read" })).toBeVisible();
  await expect(page.getByRole("timer")).toHaveText("00:12", { timeout: 20_000 });
  await page.getByRole("button", { name: "Stop and read" }).click();
  await expect(page.getByRole("button", { name: "Copy text" })).toBeVisible();
  await expect(paper(page)).toContainText(/slow communication channels/i);
  await expect(paper(page)).toContainText(/lag behind/i);
});
