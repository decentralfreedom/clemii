import { expect, test } from "@playwright/test";
import { downloadPath, latestRelease } from "../shared/releases";
import { e2eBaseUrl, makeProofFixture, publishProof } from "./support/proof-fixture";

test("verifies and decrypts a complete signed message proof", async ({ page, isMobile }, testInfo) => {
  const fixture = await makeProofFixture();
  const errors: string[] = [];
  const outbound: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", request => outbound.push(request.url() + (request.postData() ?? "")));

  await page.route(`**/v1/proofs/${fixture.slug}`, async (route) => {
    await route.fulfill({ json: fixture.metadata });
  });
  await page.route(`**/v1/proofs/${fixture.slug}/content`, async (route) => {
    await route.fulfill({
      contentType: "application/vnd.hush.proof+encrypted",
      body: Buffer.from(fixture.ciphertext),
    });
  });

  await page.goto(`/p/${fixture.slug}#k=${fixture.key}`);

  await expect(page.getByText("Verified clemii message")).toBeVisible();
  await expect(page.getByText("Perfect, let's lock in Thursday at 10.")).toBeVisible();
  await expect(page.getByText("Created from voice")).toBeVisible();
  await expect(page.getByText(/Alex.*self-declared/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Refined by local AI", exact: true })).toBeVisible();
  await expect(page.getByText("Local AI disclosed", { exact: true })).toBeVisible();
  await expect(page.locator(".proof-timeline li h3")).toHaveText(["Voice recorded", "Cleaned up locally", "Refined by local AI", "Signed and encrypted"]);
  await expect(page.locator('.proof-timeline li[data-kind="voice"] time')).toHaveAttribute("datetime", "2026-08-01T11:59:55.000Z");
  await expect(page.getByText("Business style.", { exact: false })).toBeVisible();
  await expect(page.getByText("AI-refined message", { exact: true })).toBeVisible();
  await expect(page.getByRole("list", { name: "What was checked" }).getByRole("listitem")).toHaveText(["Mac signature valid", "Unchanged since signing", "clemii receipt valid"]);
  await expect(page.getByText("Verifies the signed history, not the author's identity or the truth of the message.")).toBeVisible();
  await expect(page.getByText("3 seconds captured and transcribed locally with Large v3.")).toBeVisible();
  await expect(page.getByText("Original audio was not shared.")).toBeVisible();
  if (isMobile) {
    await expect(page.locator(".site-header-download")).toBeHidden();
    await expect(page.locator(".proof-download")).toBeVisible();
  } else {
    // Opened without a referrer: the visit is direct (DOWNLOAD-005).
    const counted = downloadPath(new URL(page.url()).pathname, "", "direct");
    await expect(page.locator(".site-header").getByRole("link", { name: "Download", exact: true })).toHaveAttribute("href", counted);
    await expect(page.getByRole("link", { name: "Download for Mac", exact: true })).toHaveAttribute("href", counted);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  await page.screenshot({ path: testInfo.outputPath("recipient-voice.png"), fullPage: true, scale: "css" });
  await page.getByRole("button", { name: "Explore its history" }).click();
  const history = page.locator("#message-history");
  await expect(history).toBeFocused();
  // Focus changes before native smooth scrolling finishes. In WebKit, clicking
  // the next disclosure mid-scroll can move it between mouse down and mouse up.
  await expect.poll(() => history.evaluate((element) => {
    const root = document.documentElement;
    const margin = Number.parseFloat(getComputedStyle(element).scrollMarginTop) || 0;
    const padding = Number.parseFloat(getComputedStyle(root).scrollPaddingTop) || 0;
    const destination = Math.max(0, Math.min(
      scrollY + element.getBoundingClientRect().top - margin - padding,
      root.scrollHeight - root.clientHeight,
    ));
    return Math.abs(scrollY - destination);
  }), { message: "History navigation reaches its visible destination" }).toBeLessThan(1);
  await expect.poll(() => page.evaluate(() => window.location.hash)).toBe(
    `#k=${fixture.key}`,
  );

  await page.locator(".proof-comparison summary").click();
  await expect(page.locator(".proof-comparison")).toHaveAttribute("open", "");
  await page.getByRole("textbox", { name: "Received text" }).fill(fixture.manifest.finalText);
  await expect(page.getByText("Exact match with the signed message")).toBeVisible();
  await page.getByRole("textbox", { name: "Received text" }).fill("A different message.");
  await expect(page.getByText("Message changed", { exact: true })).toBeVisible();
  expect(outbound.some(value => value.includes(fixture.key) || value.includes(fixture.manifest.finalText) || value.includes("A different message."))).toBe(false);

  await page.reload();
  await expect(page.getByText("Verified clemii message")).toBeVisible();
  await expect(page.getByText("Perfect, let's lock in Thursday at 10.")).toBeVisible();
  expect(errors).toEqual([]);
});

test("keeps a signed version 1 proof verifiable without inventing history", async ({ page }) => {
  const fixture = await makeProofFixture(undefined, undefined, "microphone", 1);

  await page.route(`**/v1/proofs/${fixture.slug}`, async (route) => {
    await route.fulfill({ json: fixture.metadata });
  });
  await page.route(`**/v1/proofs/${fixture.slug}/content`, async (route) => {
    await route.fulfill({
      contentType: "application/vnd.hush.proof+encrypted",
      body: Buffer.from(fixture.ciphertext),
    });
  });

  await page.goto(`/p/${fixture.slug}#k=${fixture.key}`);

  await expect(page.getByText("Verified clemii message")).toBeVisible();
  await expect(page.getByText("Voice captured locally")).toBeVisible();
  await expect(page.getByText("Voice recorded")).toHaveCount(0);
  await expect(page.locator(".proof-timeline time")).toHaveCount(1);
});

test("explains a message typed inside clemii without claiming voice origin", async ({ page }, testInfo) => {
  const fixture = await makeProofFixture(undefined, undefined, "keyboard");

  await page.route(`**/v1/proofs/${fixture.slug}`, async (route) => {
    await route.fulfill({ json: fixture.metadata });
  });
  await page.route(`**/v1/proofs/${fixture.slug}/content`, async (route) => {
    await route.fulfill({
      contentType: "application/vnd.hush.proof+encrypted",
      body: Buffer.from(fixture.ciphertext),
    });
  });

  await page.goto(`/p/${fixture.slug}#k=${fixture.key}`);

  await expect(page.getByText("Verified clemii message")).toBeVisible();
  await expect(page.getByText("Typed in clemii")).toBeVisible();
  await expect(page.getByText("Message started in clemii")).toBeVisible();
  await expect(page.getByText("Original text and changes")).toBeVisible();
  await expect(page.getByText("Created from voice")).toHaveCount(0);
  await expect(page.getByText("Original audio was not shared", { exact: false })).toHaveCount(0);
  await expect(page.getByText("Local AI disclosed", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Manual edits recorded", { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("recipient-typed.png"), fullPage: true, scale: "css" });
});

test("shows immutable revision lineage and composer voice sections", async ({ page }, testInfo) => {
  const fixture = await makeProofFixture(undefined, undefined, "hush_history");

  await page.route(`**/v1/proofs/${fixture.slug}`, async (route) => {
    await route.fulfill({ json: fixture.metadata });
  });
  await page.route(`**/v1/proofs/${fixture.slug}/content`, async (route) => {
    await route.fulfill({
      contentType: "application/vnd.hush.proof+encrypted",
      body: Buffer.from(fixture.ciphertext),
    });
  });

  await page.goto(`/p/${fixture.slug}#k=${fixture.key}`);

  await expect(page.getByText("Voice recorded")).toBeVisible();
  await expect(page.getByText("Cleaned up locally")).toBeVisible();
  await expect(page.getByText("Voice section 1 added")).toBeVisible();
  await expect(page.getByText("Voice section 2 added")).toBeVisible();
  await expect(page.getByText("Edited inside clemii")).toBeVisible();
  await expect(page.getByText("Edited and re-signed")).toBeVisible();
  await expect(page.getByText("Signed edited message")).toBeVisible();
  await expect(page.getByText("Local AI disclosed", { exact: true })).toHaveCount(0);
  await expect(page.locator(".proof-timeline li h3")).toHaveText(["Voice recorded", "Cleaned up locally", "Voice section 1 added", "Voice section 2 added", "Edited inside clemii", "Edited and re-signed", "Signed and encrypted"]);
  await expect(page.locator('.proof-timeline li[data-kind="voice"] time')).toHaveCount(3);
  await page.screenshot({ path: testInfo.outputPath("recipient-revision.png"), fullPage: true, scale: "css" });
  await expect(page.getByText("Signed refinement")).toHaveCount(0);
  await expect(page.getByText("Reopened in clemii")).toHaveCount(0);
  await expect(
    page.getByText("The complete history recorded in this signed proof."),
  ).toBeVisible();
  await page.getByText("Technical details").click();
  await expect(page.getByText("Previous proof")).toBeVisible();
  await expect(page.getByText("Previous commitment")).toBeVisible();
});

test("fails closed when signed expiry instants differ", async ({ page }) => {
  const fixture = await makeProofFixture("2026-08-31T12:00:00.000Z");

  await page.route(`**/v1/proofs/${fixture.slug}`, async (route) => {
    await route.fulfill({ json: fixture.metadata });
  });
  await page.route(`**/v1/proofs/${fixture.slug}/content`, async (route) => {
    await route.fulfill({
      contentType: "application/vnd.hush.proof+encrypted",
      body: Buffer.from(fixture.ciphertext),
    });
  });

  await page.goto(`/p/${fixture.slug}#k=${fixture.key}`);

  await expect(page.getByText("This message could not be verified")).toBeVisible();
  await expect(page.getByText("The proof expiry does not match.")).toBeVisible();
  await expect(page.locator('.proof-verification[data-tone="invalid"]')).toBeVisible();
  await expect(page.getByText("Verified clemii message")).toHaveCount(0);
  await expect(page.locator(".proof-message, .proof-timeline, .proof-invitation")).toHaveCount(0);
});

test("fails closed when the private key fragment is missing", async ({ page }) => {
  await page.goto("/p/nondiscoverable-proof-slug");
  await expect(page.getByText("This private proof link is incomplete")).toBeVisible();
  await expect(page.getByText("Verified clemii message")).toHaveCount(0);
});

// A missing proof and a service outage are not tampering, so they are not red, but they are never green either.
for (const [label, status, title] of [
  ["a missing proof", 404, "This proof isn't available"],
  ["an unavailable proof service", 503, "The proof couldn't be loaded"],
] as const) {
  test(`keeps ${label} unverified without calling it tampered`, async ({ page }) => {
    const fixture = await makeProofFixture();
    await page.route(`**/v1/proofs/${fixture.slug}`, route => route.fulfill({ status, json: { error: "unavailable" } }));
    await page.goto(`/p/${fixture.slug}#k=${fixture.key}`);
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
    await expect(page.locator('.proof-verification[data-tone="neutral"]')).toBeVisible();
    await expect(page.locator('.proof-verification:is([data-tone="valid"], [data-tone="invalid"]), .proof-message, .proof-timeline, .proof-invitation')).toHaveCount(0);
    if (status === 503) {
      await page.getByRole("button", { name: "Try again" }).click();
      await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
      await expect.poll(() => page.evaluate(() => location.hash)).toBe(`#k=${fixture.key}`);
    }
  });
}

test.describe("in German", () => {
  test.use({ locale: "de-DE" });

  test("speaks the reader's language and counts a single second correctly", async ({ page }) => {
    const fixture = await makeProofFixture(undefined, undefined, "microphone", 2, { localAI: false, displayName: null, durationMs: 1_000 });
    await page.route(`**/v1/proofs/${fixture.slug}`, route => route.fulfill({ json: fixture.metadata }));
    await page.route(`**/v1/proofs/${fixture.slug}/content`, route => route.fulfill({ body: Buffer.from(fixture.ciphertext) }));
    await page.goto(`/p/${fixture.slug}#k=${fixture.key}`);
    await expect(page.getByRole("heading", { level: 1, name: "Verifizierte clemii-Nachricht" })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "de");
    await expect(page.getByText("1 Sekunde aufgenommen und lokal mit Large v3 transkribiert.")).toBeVisible();
    await expect(page.getByText("Bestätigt den signierten Verlauf, nicht die Identität der Person dahinter oder ob die Nachricht wahr ist.")).toBeVisible();
    await expect(page.getByText("Die Originalaufnahme wurde nicht geteilt.")).toBeVisible();
    await expect(page.getByText("Anonym", { exact: true })).toBeVisible();

    // Switching language happens in place: the private link and its key stay where they are.
    await page.getByRole("button", { name: "English" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Verified clemii message" })).toBeVisible();
    await expect(page.getByText("1 second captured and transcribed locally with Large v3.")).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect.poll(() => page.evaluate(() => location.hash)).toBe(`#k=${fixture.key}`);
    // The choice is remembered, as the site's language switcher remembers it.
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "Verified clemii message" })).toBeVisible();
  });

  test("explains a failed proof in German without turning green", async ({ page }) => {
    const fixture = await makeProofFixture("2026-08-31T12:00:00.000Z");
    await page.route(`**/v1/proofs/${fixture.slug}`, route => route.fulfill({ json: fixture.metadata }));
    await page.route(`**/v1/proofs/${fixture.slug}/content`, route => route.fulfill({ body: Buffer.from(fixture.ciphertext) }));
    await page.goto(`/p/${fixture.slug}#k=${fixture.key}`);
    await expect(page.getByRole("heading", { level: 1, name: "Diese Nachricht konnte nicht verifiziert werden" })).toBeVisible();
    await expect(page.getByText("Das Ablaufdatum des Nachweises stimmt nicht.")).toBeVisible();
    await expect(page.locator('.proof-verification[data-tone="valid"]')).toHaveCount(0);
  });
});

for (const status of ["expired", "revoked"] as const) {
  test(`keeps the redesigned ${status} proof unavailable`, async ({ page }, testInfo) => {
    const fixture = await makeProofFixture();
    const contentRequests: string[] = [];
    page.on("request", request => { if (request.url().endsWith("/content")) contentRequests.push(request.url()); });
    await page.route(`**/v1/proofs/${fixture.slug}`, route => route.fulfill({ json: { ...fixture.metadata, status } }));
    await page.goto(`/p/${fixture.slug}#k=${fixture.key}`);
    await expect(page.getByRole("heading", { name: status === "expired" ? "This proof expired" : "The author revoked this proof" })).toBeVisible();
    await expect(page.locator('.proof-verification[data-tone="valid"], .proof-message, .proof-timeline, .proof-invitation')).toHaveCount(0);
    await expect(page.locator(".site-header")).toBeVisible();
    expect(contentRequests).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath(`recipient-${status}.png`), fullPage: true, scale: "css" });
  });
}

test("distinguishes automatic cleanup from AI and keeps long messages readable", async ({ page }) => {
  const fixture = await makeProofFixture(undefined, undefined, "microphone", 2, {
    localAI: false,
    displayName: null,
    finalText: "A thought can take more than a few words.\n".repeat(24) + "x".repeat(160),
  });
  await page.route(`**/v1/proofs/${fixture.slug}`, route => route.fulfill({ json: fixture.metadata }));
  await page.route(`**/v1/proofs/${fixture.slug}/content`, route => route.fulfill({ body: Buffer.from(fixture.ciphertext) }));
  await page.goto(`/p/${fixture.slug}#k=${fixture.key}`);
  await expect(page.getByText("Anonymous author", { exact: true })).toBeVisible();
  await expect(page.locator(".proof-message-text")).toHaveText(fixture.manifest.finalText);
  await expect(page.locator(".proof-timeline li h3")).toHaveText(["Voice recorded", "Cleaned up locally", "Signed and encrypted"]);
  await expect(page.getByText("Local AI disclosed", { exact: true })).toHaveCount(0);
  await expect(page.getByText("AI-refined message", { exact: true })).toHaveCount(0);
  await expect(page.locator(".proof-ai-share")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
});

test("downloads clemii from the recipient invitation without losing the private link", async ({ page, context, browserName, isMobile }) => {
  const fixture = await makeProofFixture();
  const release = latestRelease!;
  await page.route(`**/v1/proofs/${fixture.slug}`, route => route.fulfill({ json: fixture.metadata }));
  await page.route(`**/v1/proofs/${fixture.slug}/content`, route => route.fulfill({ body: Buffer.from(fixture.ciphertext) }));
  await context.route(release.downloadURL, route => route.fulfill({
    body: "local test download",
    headers: { "content-type": "application/x-apple-diskimage", "content-disposition": `attachment; filename="${release.downloadName}"` },
  }));
  await page.goto(`/p/${fixture.slug}#k=${fixture.key}`);
  await expect(page.getByRole("heading", { name: "Verified clemii message", exact: true })).toBeVisible();
  if (isMobile) {
    await page.locator(".proof-download").click();
    const sheet = page.getByRole("dialog", { name: "Meet you on your Mac." });
    await expect(sheet.getByRole("textbox", { name: "clemii download page" })).toHaveValue("https://clemii.com/");
    const email = await sheet.getByRole("link", { name: "Email myself the link" }).getAttribute("href");
    expect(email).not.toContain(fixture.key);
    expect(decodeURIComponent(email!)).not.toContain(fixture.manifest.finalText);
    await sheet.getByRole("button", { name: "Close", exact: true }).click();
    await expect.poll(() => page.evaluate(() => location.hash)).toBe(`#k=${fixture.key}`);
    return;
  }
  const request = page.waitForRequest(release.downloadURL);
  let newTabs = 0;
  context.on("page", () => newTabs++);
  const download = browserName === "webkit" ? undefined : page.waitForEvent("download");
  await page.getByRole("link", { name: "Download for Mac", exact: true }).click();
  await request;
  if (download) {
    const file = await download;
    expect(file.suggestedFilename()).toBe(release.downloadName);
    await file.cancel();
  }
  // The recipient stays with their message: no new tab (Safari would ask "Allow downloads?" behind
  // it) and no release notes in its place.
  await expect(page).toHaveURL(new RegExp(`/p/${fixture.slug}#k=`));
  await expect(page.getByRole("heading", { name: "Verified clemii message", exact: true })).toBeVisible();
  expect(newTabs).toBe(0);
});

test("preserves the private key through a real short proof redirect", async ({
  page,
  request,
}) => {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  expiresAt.setUTCMilliseconds(789);
  const fixture = await makeProofFixture(undefined, {
    createdAt: now.toISOString(),
    manifestExpiresAt: expiresAt.toISOString(),
  });
  const completed = await publishProof(request, fixture);

  const shortProofUrl = new URL(completed.proofUrl);
  expect(shortProofUrl.origin).toBe(e2eBaseUrl);
  expect(shortProofUrl.pathname).toMatch(/^\/s\/[A-Za-z0-9_-]{6}$/);
  const code = shortProofUrl.pathname.split("/").at(-1);
  await page.goto(`${e2eBaseUrl}/${code}#k=${fixture.key}`);

  await expect(page.getByText("Verified clemii message")).toBeVisible();
  await expect(page.getByText("Perfect, let's lock in Thursday at 10.")).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.location.hash)).toBe(
    `#k=${fixture.key}`,
  );
  expect(new URL(page.url()).pathname).toBe(`/p/${completed.slug}`);

  const forwardedPage = await page.context().newPage();
  await forwardedPage.goto(page.url());
  await expect(forwardedPage.getByText("Verified clemii message")).toBeVisible();
  await expect(
    forwardedPage.getByText("Perfect, let's lock in Thursday at 10."),
  ).toBeVisible();
  await forwardedPage.close();
});
