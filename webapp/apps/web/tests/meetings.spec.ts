// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { recordingsPaths } from "../shared/site";
import { speechFilePath, speechPath, voicesPath } from "../shared/transcription";

const fixture = "tests/fixtures/fleurs-en-000.mp3";
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

/** One word per second of sound, and two voices that take turns of two seconds. */
async function speechService(page: Page) {
  const asked = { voices: 0 };
  await page.route(`**${speechFilePath}*`, async (route) => {
    const count = Math.max(1, Math.floor((route.request().postDataBuffer()?.length ?? 0) / 32_000));
    await route.fulfill({ json: { words: Array.from({ length: count }, (_, index) => ({ text: `word${index}`, start: index, end: index + 0.6 })) } });
  });
  await page.route(`**${voicesPath}`, async (route) => {
    asked.voices++;
    await route.fulfill({ json: { voices: [
      { window: 0, turns: [[0, 1.9], [4, 20]], alone: 9, voice: [1, 0] }, { window: 0, turns: [[1.9, 3.9]], alone: 2, voice: [0, 1] },
    ] } });
  });
  return asked;
}
async function addMeeting(page: Page) {
  await page.locator('input[type="file"]').first().setInputFiles(fixture);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveText("fleurs-en-000", { timeout: 15_000 });
}
const names = (page: Page) => page.locator(".meet-name");

test("MEET-001 keeps a meeting, its corrections and its names in the browser until it is deleted", async ({ page, isMobile, browserName }) => {
  const asked = await speechService(page);
  const sent: string[] = [];
  page.on("request", (request) => sent.push(request.url()));
  await page.goto(recordingsPaths.en);
  await expect(page.getByRole("button", { name: "Start recording" })).toHaveAccessibleDescription(/our server in Germany.*do not store it/);
  await addMeeting(page);

  if (isMobile) await page.getByRole("link", { name: "Your recordings" }).click();
  const privacy = page.getByRole("dialog", { name: "Where your audio goes" });
  await expect(privacy).toBeHidden();
  await page.getByRole("button", { name: "Privacy" }).click();
  await expect(privacy).toContainText("stores neither");
  await expect(privacy).toContainText("Kept in this browser");
  await expect(page.getByText("Safari may delete them")).toHaveCount(browserName === "webkit" ? 1 : 0);
  await expect(privacy.getByText("Get clemii for Mac")).toBeVisible();
  await privacy.getByRole("button", { name: "Done" }).click();
  await expect(privacy).toBeHidden();
  await expect(page.getByRole("button", { name: "Privacy" })).toBeFocused();
  if (isMobile) await page.goBack();
  // How somebody sounds is only looked at when the visitor asks for it.
  expect(asked.voices).toBe(0);
  await page.getByRole("button", { name: "Tell people apart" }).click();
  await expect(names(page)).toHaveText(["Person 1", "Person 2", "Person 1"]);
  // What is said about the people stands with them, not over the list.
  const [told, heading] = await Promise.all([page.getByText("Told apart automatically").boundingBox(), page.getByRole("textbox", { name: "Title" }).boundingBox()]);
  expect(Math.abs(told!.x - heading!.x)).toBeLessThan(2);
  await names(page).nth(1).click();
  await page.getByRole("dialog", { name: "Who is Person 2?" }).getByRole("textbox", { name: "Name" }).fill("Jana");
  await page.keyboard.press("Enter");
  await expect(names(page)).toHaveText(["Person 1", "Jana", "Person 1"]);

  await page.getByRole("textbox", { name: "Title" }).fill("Launch");
  await page.keyboard.press("Enter");
  const turn = page.getByRole("textbox", { name: "Text at 00:02" });
  await turn.fill("corrected word3");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(300);

  await page.reload();
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveText("Launch");
  await expect(page.getByRole("textbox", { name: "Text at 00:02" })).toHaveText("corrected word3");
  await expect(names(page)).toHaveText(["Person 1", "Jana", "Person 1"]);
  expect(await fits(page)).toBe(true);

  await page.getByRole("button", { name: "Share", exact: true }).click();
  await expect(page.getByRole("menuitem").first()).toBeFocused();
  await expect(page.getByRole("menuitem", { name: /delete/i })).toHaveCount(0);
  const saved = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Text with times and names (.txt)" }).click();
  const file = await saved;
  expect(file.suggestedFilename()).toBe("Launch.txt");
  expect(await readFile((await file.path())!, "utf8")).toContain("[00:02] Jana: corrected word3");

  if (isMobile) await page.getByRole("link", { name: "Your recordings" }).click();
  const row = page.getByRole("listitem").filter({ hasText: "Launch" });
  await row.hover();
  await row.getByRole("button", { name: "Delete Launch" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Your recordings" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Your recordings" })).toBeVisible();
  // No address the browser asked for says which meeting was open, and no text left it.
  expect(sent.filter((url) => /Launch|corrected|Jana|#/.test(url))).toEqual([]);
});

test("MEET-002 plays from any time, and works by keyboard", async ({ page }) => {
  await speechService(page);
  await page.goto(recordingsPaths.en);
  await addMeeting(page);
  const slider = page.getByRole("slider", { name: "Position in the recording" });
  await page.getByRole("button", { name: "Tell people apart" }).click();
  await page.getByRole("button", { name: "Play from 00:04" }).click();
  await expect(page.locator(".meet-player").getByRole("button", { name: "Pause" })).toBeVisible();
  await expect(slider).toHaveAttribute("aria-valuenow", "5", { timeout: 6_000 });
  await page.locator(".meet-player").getByRole("button", { name: "Pause" }).click();
  await slider.focus();
  await page.keyboard.press("Home");
  await expect(slider).toHaveAttribute("aria-valuenow", "0");
  await page.keyboard.press("ArrowRight");
  await expect(slider).toHaveAttribute("aria-valuetext", "00:05");
  // The same person after all.
  await names(page).nth(1).click();
  await page.getByRole("dialog").getByRole("button", { name: "Person 1" }).click();
  await expect(names(page)).toHaveText(["Person 1"]);
});

test("MEET-003 says so when the browser keeps nothing, and loses nothing until the page is closed", async ({ page }) => {
  await speechService(page);
  await page.addInitScript(() => { IDBObjectStore.prototype.put = () => { throw new DOMException("full", "QuotaExceededError"); }; });
  await page.goto(recordingsPaths.en);
  await addMeeting(page);
  await expect(page.getByRole("alert")).toContainText("does not keep this recording");
  await expect(page.getByRole("textbox", { name: "Text at 00:00" })).toContainText("word0");
});

test("MEET-004 is not for search engines, and speaks German", async ({ page }) => {
  const answer = await page.goto(recordingsPaths.de);
  expect(answer!.headers()["x-robots-tag"]).toContain("noindex");
  await expect(page.getByRole("heading", { name: "Deine Aufnahmen" })).toBeVisible();
  await expect(page.locator(".mac-bar")).toContainText("Nimm deine Meetings lokal");
  await page.setViewportSize({ width: 320, height: 640 });
  expect(await fits(page)).toBe(true);
});

test("MEET-005 finds a meeting by what was said, marks it and goes there", async ({ page, isMobile }) => {
  await speechService(page);
  await page.setViewportSize({ width: isMobile ? 390 : 1100, height: 420 });
  await page.goto(recordingsPaths.en);
  await addMeeting(page);
  await page.getByRole("button", { name: "Tell people apart" }).click();
  await expect(names(page)).toHaveCount(3);
  const last = page.getByRole("textbox", { name: "Text at 00:04" });
  await last.fill("the Mietverträge are signed");
  await page.keyboard.press("Enter");
  if (isMobile) await page.getByRole("link", { name: "Your recordings" }).click();
  else {
    // The browser first brings the text that was just written into view, in its own time.
    await page.waitForTimeout(300);
    await page.evaluate(() => scrollTo(0, 0));
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
  }

  const search = page.getByRole("searchbox", { name: "Search" }), row = page.getByRole("listitem");
  const marked = () => page.evaluate(() => [...CSS.highlights.get("meet-found") ?? []].map(String));
  // One meeting is enough for the field to be there.
  await search.fill("vertrage SIGNED");
  await expect(row).toContainText("the Mietverträge are signed");
  await expect.poll(marked).toEqual(["verträge", "signed"]);
  // Typing moves nothing; choosing the result does.
  if (!isMobile) expect(await page.evaluate(() => scrollY)).toBe(0);
  await row.getByRole("link").click();
  await expect(last).toBeInViewport();
  await expect(last).toHaveText("the Mietverträge are signed");
  await last.fill("the verträge again");
  await expect.poll(marked).toEqual(["verträge"]);
  await page.keyboard.press("Enter");

  if (isMobile) await page.getByRole("link", { name: "Your recordings" }).click();
  await search.fill("nowhere");
  await expect(page.getByText("Nothing found.")).toBeVisible();
  await search.press("Escape");
  await expect(search).toHaveValue("");
  await expect(row).toHaveCount(1);
  expect(await marked()).toEqual([]);
  expect(page.url()).not.toMatch(/nowhere|SIGNED/);
});

/** A WAV file of a steady tone. */
function tone(seconds: number) {
  const rate = 8_000, data = Buffer.alloc(44 + seconds * rate);
  data.write("RIFF", 0); data.writeUInt32LE(36 + seconds * rate, 4); data.write("WAVEfmt ", 8);
  data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22); data.writeUInt32LE(rate, 24); data.writeUInt32LE(rate, 28);
  data.writeUInt16LE(1, 32); data.writeUInt16LE(8, 34); data.write("data", 36); data.writeUInt32LE(seconds * rate, 40);
  for (let index = 0; index < seconds * rate; index++) data[44 + index] = 128 + Math.round(60 * Math.sin(index / 4));
  return { name: "Long meeting.wav", mimeType: "audio/wav", buffer: data };
}

test("MEET-007 offers the AI summary of the Mac app, and says so before anything is loaded", async ({ page }) => {
  await speechService(page);
  await page.goto(recordingsPaths.en);
  await addMeeting(page);
  const ask = page.getByRole("button", { name: "AI summary" });
  await ask.click();
  const sheet = page.getByRole("dialog", { name: "Want an AI summary?" });
  await expect(sheet.getByText("Get clemii for Mac")).toBeVisible();
  await sheet.getByRole("button", { name: "Not now" }).click();
  await expect(sheet).toBeHidden();
  await expect(ask).toBeFocused();
  await page.setViewportSize({ width: 320, height: 640 });
  expect(await fits(page)).toBe(true);
});

test("MEET-006 writes down ten minutes, says so and offers the Mac app for the rest", async ({ page }) => {
  await speechService(page);
  await page.goto(recordingsPaths.en);
  await page.locator('input[type="file"]').first().setInputFiles(tone(640));
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveText("Long meeting", { timeout: 15_000 });
  await expect(page.getByText("the first 10 minutes", { exact: false }).first()).toBeVisible();
  expect(Number(await page.getByRole("slider").getAttribute("aria-valuemax"))).toBe(600);
  await expect(page.getByRole("button", { name: "Keep recording" })).toHaveCount(0);
  const more = page.getByRole("complementary").filter({ hasText: "The web stops at 10 minutes" });
  await expect(more.getByText("Get clemii for Mac")).toBeVisible();
});

test("MEET-006 goes on only until the ten minutes are full", async ({ page }) => {
  await speechService(page);
  await page.route(`**${speechPath}`, (route) => route.fulfill({ json: { words: [{ text: "word", start: 0, end: 0.5 }] } }));
  await page.addInitScript(() => {
    MediaDevices.prototype.getUserMedia = async () => {
      const context = new AudioContext(), voice = context.createOscillator(), out = context.createMediaStreamDestination();
      voice.connect(out); voice.start();
      return out.stream;
    };
  });
  await page.goto(recordingsPaths.en);
  await page.locator('input[type="file"]').first().setInputFiles(tone(594));
  await page.getByRole("button", { name: "Keep recording" }).click({ timeout: 15_000 });
  await expect(page.locator(".ton-status")).toHaveText(/Ends in [1-6] s/);
  // Nobody presses Stop.
  await expect(page.getByText("The web stops at 10 minutes")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Keep recording" })).toHaveCount(0);
});
