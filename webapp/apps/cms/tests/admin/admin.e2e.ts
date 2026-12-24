// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// CMS-001 to CMS-010 (docs/user-journeys/cms.md): the owner's journeys in the
// admin, on desktop, a phone and WebKit. Each test writes its own posts, so
// browsers running in parallel never share one.
import { expect, test as base, type Page } from "@playwright/test";
import sharp from "sharp";
import { validPost } from "../fixtures";

type Post = { id: string; slug: string; status: string };

const test = base.extend<{ signedIn: Page; draft: (overrides?: Record<string, unknown>) => Promise<Post> }>({
  signedIn: async ({ page }, use) => {
    // The website serves published posts' thumbnails; the tests never reach it.
    const thumbnail = await sharp({ create: { width: 800, height: 420, channels: 3, background: "#c9b8ff" } }).webp().toBuffer();
    await page.route("https://clemii.com/blog/covers/**", (route) => route.fulfill({ contentType: "image/webp", body: thumbnail }));
    await page.goto("/__e2e/sign-in");
    // WebKit can report the sign-in loaded before its redirect to the posts list has; a test's own goto would then be cut off.
    await expect(page.getByRole("heading", { name: "Posts", exact: true })).toBeVisible();
    await use(page);
  },
  draft: async ({ signedIn }, use, testInfo) => {
    let count = 0;
    await use(async (overrides = {}) => {
      const slug = `journey-${testInfo.project.name}-${testInfo.workerIndex}-${Date.now().toString(36)}-${count++}`;
      const response = await signedIn.request.post("/v1/posts", {
        data: validPost({ slug, keyword: slug.replaceAll("-", " "), ...overrides }),
      });
      expect(response.status()).toBe(201);
      return await response.json() as Post;
    });
  },
});

const order = ["Scheduled", "Draft", "Published"];
const statusOf = async (page: Page, id: string) => (await (await page.request.get(`/v1/posts/${id}`)).json() as Post).status;

test("CMS-001 the owner signs in with GitHub and sees every post with its status", async ({ browser, signedIn, draft, baseURL }, testInfo) => {
  // A visitor without a session, in a browser of their own.
  const visitor = await browser.newContext({ ...testInfo.project.use, baseURL, ignoreHTTPSErrors: true });
  const anonymous = await visitor.newPage();
  await anonymous.goto("/");
  await expect(anonymous).toHaveURL(/\/sign-in$/);
  await expect(anonymous.getByRole("link", { name: "Sign in with GitHub" })).toHaveAttribute("href", "/auth/github");
  await visitor.close();

  const post = await draft();
  await signedIn.goto("/");
  await expect(signedIn.getByRole("heading", { name: "Posts", exact: true })).toBeVisible();
  const row = signedIn.getByRole("listitem").filter({ has: signedIn.locator(`a[href="/posts/${post.id}"]`) });
  await expect(row).toContainText("By Clemens Kressmann - in Dictation without the cloud");
  await expect(row).toContainText("Draft");
  await expect(signedIn.getByRole("listitem").filter({ hasText: "Published" }).first()).toBeVisible();
  // A published post shows its thumbnail from the website; a draft, which has none yet, the placeholder.
  await expect(row.locator("img")).toHaveCount(0);
  // Thumbnails load lazily, once their row scrolls into view.
  const thumbnail = signedIn.getByRole("main").getByRole("listitem").filter({ hasText: /Published$/ }).first().locator("img");
  await expect(thumbnail).toHaveAttribute("src", /^https:\/\/clemii\.com\/blog\/covers\/.+-card\.webp$/);
  await thumbnail.scrollIntoViewIfNeeded();
  await expect.poll(() => thumbnail.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth)).toBe(800);

  // Drafts come before published posts, whichever way they are sorted.
  const statuses = async () => await signedIn.getByRole("main").getByRole("listitem").evaluateAll((rows) => rows.map((item) => /Draft|Scheduled|Published/.exec(item.textContent ?? "")?.[0]));
  expect(await statuses()).toEqual([...(await statuses())].sort((a, b) => order.indexOf(a!) - order.indexOf(b!)));
  await signedIn.getByRole("combobox", { name: "Sort: Newest first" }).click();
  await signedIn.getByRole("option", { name: "Oldest first" }).click();
  await expect(signedIn.getByRole("combobox", { name: "Sort: Oldest first" })).toBeVisible();

  // The views live in the sidebar, which is a sheet behind the bottom bar on a phone.
  const published = signedIn.getByRole("link", { name: "Published", exact: true });
  const sidebar = signedIn.getByRole("button", { name: "Toggle Sidebar" });
  const sheet = !await published.isVisible();
  if (sheet) await sidebar.click();
  await published.click();
  await expect(signedIn).toHaveURL(/status=published/);
  await expect(signedIn.getByRole("heading", { name: "Published", exact: true })).toBeVisible();
  await expect(signedIn.locator(`a[href="/posts/${post.id}"]`)).toHaveCount(0);
  // Choosing a view closes the sheet.
  if (sheet) {
    await expect(published).toBeHidden();
    await sidebar.click();
  }
  await expect(published).toHaveAttribute("aria-current", "page");
});

/** The article's editable body, and the way to its end. */
const article = (page: Page) => page.getByRole("textbox", { name: "Article" });
async function endOfArticle(page: Page) {
  await article(page).locator("p").last().click();
  await page.keyboard.press("End");
}
const status = (page: Page) => page.getByRole("banner").locator("[aria-live]");
/** While the writer types, the editor's header fades out; moving the pointer brings it back, as in Ghost. */
async function showChrome(page: Page) {
  await page.mouse.move(10, 300);
  await page.mouse.move(60, 340);
}

test("CMS-002 writing in the block editor saves the draft by itself, and the preview lists what the contract refuses", async ({ signedIn, draft }) => {
  // Waits out the editor's three-second autosave and two preview renders by design.
  test.slow();
  const post = await draft();
  await signedIn.goto(`/posts/${post.id}`);
  await expect(signedIn.getByRole("textbox", { name: "Post title" })).toHaveValue("How to dictate on a Mac without the cloud");
  await expect(article(signedIn).getByRole("heading", { name: "Frequently asked questions" })).toBeVisible();
  await expect(status(signedIn)).toHaveText("Draft - Saved");

  await endOfArticle(signedIn);
  await signedIn.keyboard.press("Enter");
  await signedIn.keyboard.type("A sentence written in the admin.");
  await expect(status(signedIn)).toHaveText("Draft");
  // Saved three seconds after the writer stops, with nothing pressed.
  await expect(status(signedIn)).toHaveText("Draft - Saved", { timeout: 10_000 });
  const saved = await (await signedIn.request.get(`/v1/posts/${post.id}`)).json() as { markdown: string };
  expect(saved.markdown).toBe(`${validPost().markdown}\n\nA sentence written in the admin.\n`);

  await showChrome(signedIn);
  await signedIn.getByRole("button", { name: "Preview" }).click();
  const preview = signedIn.frameLocator("iframe[title=Preview]");
  await expect(preview.getByText("A sentence written in the admin.")).toBeVisible();
  await expect(signedIn.locator("iframe[title=Preview]")).toHaveAttribute("sandbox", "allow-same-origin");

  // The preview covers the screen, as Ghost's does; Escape returns to writing.
  await signedIn.keyboard.press("Escape");
  await expect(signedIn.locator("iframe[title=Preview]")).toHaveCount(0);

  // A Markdown link typed in the editor becomes a link; one to a missing page is refused.
  await endOfArticle(signedIn);
  await signedIn.keyboard.type(" See [a dead link](/blog/does-not-exist) ");
  await expect(article(signedIn).getByRole("link", { name: "a dead link" })).toBeVisible();
  await signedIn.keyboard.press("ControlOrMeta+p");
  await expect(signedIn.getByRole("dialog", { name: "Preview" }).getByRole("alert")).toContainText("does not resolve");
  await signedIn.getByRole("button", { name: "Close" }).click();
  await signedIn.keyboard.press("ControlOrMeta+s");
  await expect(status(signedIn)).toHaveText("Draft - Saved");
});

test("CMS-002 the editor and the preview show the article's images, as the site will", async ({ signedIn }, testInfo) => {
  const slug = `previewed-picture-${testInfo.project.name}-${Date.now().toString(36)}`;
  const base = validPost({ slug, keyword: slug.replaceAll("-", " ") });
  const markdown = base.markdown.replace("## How does it work?", `![The dictation settings on a Mac](media/${slug}/settings.png "Where it lives")\n\n## How does it work?`);
  const post = await (await signedIn.request.post("/v1/posts", { data: { ...base, markdown } })).json() as Post;
  const png = await sharp({ create: { width: 800, height: 500, channels: 3, background: "#7667d7" } }).png().toBuffer();
  expect((await signedIn.request.put(`/v1/posts/${post.id}/media/settings.png`, { data: png, headers: { "content-type": "image/png" } })).status()).toBe(200);
  await signedIn.goto(`/posts/${post.id}`);
  // The editor's card shows the stored picture too.
  const card = article(signedIn).locator("figure");
  await expect(card.getByRole("img", { name: "The dictation settings on a Mac" })).toBeVisible();
  await expect(card).not.toContainText("not uploaded yet");
  await signedIn.getByRole("button", { name: "Preview" }).click();
  const image = signedIn.frameLocator("iframe[title=Preview]").getByRole("img", { name: "The dictation settings on a Mac" });
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth)).toBeGreaterThan(0);
});

test("CMS-007 a new post starts with its title, saves itself and gets its address from it", async ({ signedIn }, testInfo) => {
  const title = `A post written in the browser ${testInfo.project.name} ${Date.now().toString(36)}`;
  await signedIn.goto("/posts/new");
  const titleField = signedIn.getByRole("textbox", { name: "Post title" });
  await expect(titleField).toBeFocused();
  await signedIn.keyboard.type(title);
  await signedIn.keyboard.press("Enter");
  await signedIn.keyboard.type("What this post is about.");
  await signedIn.keyboard.press("Enter");
  await signedIn.keyboard.type("## A section");
  await signedIn.keyboard.press("Enter");
  await signedIn.keyboard.type("Some **bold** words.");
  // The address moves to the saved post while the same editor stays open.
  await expect(signedIn).toHaveURL(/\/posts\/[0-9a-f-]{36}$/, { timeout: 10_000 });
  await expect(status(signedIn)).toHaveText("Draft - Saved", { timeout: 10_000 });
  const id = signedIn.url().split("/").at(-1);
  const saved = await (await signedIn.request.get(`/v1/posts/${id}`)).json() as Record<string, string>;
  expect(saved.slug).toBe(title.toLowerCase().replaceAll(" ", "-"));
  expect(saved.description).toBe("What this post is about.");
  expect(saved.markdown).toBe(`# ${title}\n\n## A section\n\nSome **bold** words.\n`);

  // "/" offers the blocks of an article.
  await signedIn.keyboard.press("Enter");
  await signedIn.keyboard.type("/div");
  await expect(signedIn.getByRole("option", { name: /Divider/ })).toBeVisible();
  await signedIn.keyboard.press("Enter");
  await expect(article(signedIn).locator("hr")).toHaveCount(1);
  await expect(article(signedIn)).not.toContainText("/div");
});

test("CMS-008 an image goes into a new post through its card and follows the post's address", async ({ signedIn }, testInfo) => {
  // Saves a new post, uploads its image and moves it to the post's new address by design.
  test.slow();
  const png = await sharp({ create: { width: 800, height: 500, channels: 3, background: "#7667d7" } }).png().toBuffer();
  // As on a slow connection: the list of the post's images, read when the first save names the post, answers
  // without the new image, and reading it again takes longer than the card may wait.
  let reads = 0;
  await signedIn.route(/\/v1\/posts\/[0-9a-f-]{36}\/media$/, async (route) => {
    reads += 1;
    if (reads === 1) return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ media: [] }) });
    await new Promise((resolve) => setTimeout(resolve, 15_000));
    await route.continue().catch(() => undefined);
  });
  await signedIn.goto("/posts/new");
  await article(signedIn).click();
  await signedIn.keyboard.type("/image");
  await signedIn.keyboard.press("Enter");
  const card = article(signedIn).locator("figure");
  await expect(card).toContainText("Click to select an image");
  // Choosing the picture saves the new post first: its images live under its address.
  await card.locator("input[type=file]").setInputFiles({ name: "Dictation Settings.png", mimeType: "image/png", buffer: png });
  await expect(card.locator("img")).toBeVisible({ timeout: 10_000 });
  await expect(signedIn).toHaveURL(/\/posts\/[0-9a-f-]{36}$/);
  await card.getByLabel("Caption").fill("Where the setting lives");
  await card.getByRole("button", { name: "Alt" }).click();
  await card.getByLabel("Alt text").fill("The dictation settings on a Mac");

  // The post is named after the title it gets; the picture moves with it.
  // Unique per run: two runs in the same millisecond would otherwise share a slug.
  const title = `A post with a picture ${testInfo.project.name} ${crypto.randomUUID().slice(0, 8)}`;
  const slug = title.toLowerCase().replaceAll(" ", "-");
  await signedIn.getByRole("textbox", { name: "Post title" }).fill(title);
  const id = signedIn.url().split("/").at(-1);
  await expect.poll(async () => (await (await signedIn.request.get(`/v1/posts/${id}`)).json() as { markdown: string }).markdown, { timeout: 15_000 })
    .toBe(`# ${title}\n\n![The dictation settings on a Mac](media/${slug}/dictation-settings.png "Where the setting lives")\n`);
  await expect(card.locator("img")).toBeVisible();

  // With its metadata complete, the article contract finds the image where the post says it is.
  const { markdown: _markdown, slug: _slug, ...metadata } = validPost({ keyword: slug.replaceAll("-", " ") });
  const preview = await (await signedIn.request.post(`/v1/posts/${id}/preview`, { data: metadata })).json() as { problems: string[] };
  expect(preview.problems).toEqual(['missing the "## Frequently asked questions" section']);
});

test("CMS-003 publishing now takes a valid draft live", async ({ signedIn, draft }) => {
  const post = await draft();
  await signedIn.goto(`/posts/${post.id}`);
  await signedIn.getByRole("banner").getByRole("button", { name: "Publish", exact: true }).click();
  const flow = signedIn.getByRole("dialog", { name: "Publish" });
  await expect(flow).toContainText("Ready, set, publish.");
  await expect(flow.getByRole("button", { name: "Right now" })).toBeVisible();
  await flow.getByRole("button", { name: /Continue, final review/ }).click();
  await expect(flow).toContainText("Your post will be published on your site.");
  await flow.getByRole("button", { name: "Publish post, right now" }).click();
  // As in Ghost, the editor goes to the posts list, which celebrates the post (CMS-010).
  await expect(signedIn).toHaveURL(/\/$/);
  await expect(signedIn.getByRole("dialog")).toContainText("Boom! It’s out there.");
  expect(await statusOf(signedIn, post.id)).toBe("published");
  await signedIn.getByRole("button", { name: "Close" }).click();
  await signedIn.locator(`a[href="/posts/${post.id}"]`).first().click();
  // No website builds here: the post stays on its way to clemii.com, and the editor does not link to it yet (CMS-031).
  await expect(status(signedIn)).toHaveText("Published - going live on clemii.com…");
  await expect(signedIn.getByRole("button", { name: "Unpublish" })).toBeVisible();
});

test("CMS-003 a draft that breaks the contract is refused in the review, with the reasons", async ({ signedIn, draft }) => {
  const post = await draft({ markdown: "# A heading\n\nText without the questions section." });
  await signedIn.goto(`/posts/${post.id}`);
  await expect(status(signedIn)).toHaveText("Draft - Saved");
  await signedIn.keyboard.press("ControlOrMeta+Shift+p");
  const flow = signedIn.getByRole("dialog", { name: "Publish" });
  await flow.getByRole("button", { name: /Continue, final review/ }).click();
  await flow.getByRole("button", { name: "Publish post, right now" }).click();
  await expect(flow.getByRole("alert")).toContainText("Frequently asked questions");
  expect(await statusOf(signedIn, post.id)).toBe("draft");
});

test("CMS-004 scheduling sets a future time and the post waits for it", async ({ signedIn, draft }) => {
  const post = await draft();
  await signedIn.goto(`/posts/${post.id}`);
  await signedIn.getByRole("banner").getByRole("button", { name: "Publish", exact: true }).click();
  const flow = signedIn.getByRole("dialog", { name: "Publish" });
  await flow.getByRole("button", { name: "Right now" }).click();
  await flow.getByLabel("Schedule for later").click();
  await flow.getByLabel("Publish date").fill("2031-05-04");
  await flow.getByLabel("Publish time").fill("09:30");
  await flow.getByRole("button", { name: /Continue, final review/ }).click();
  await expect(flow).toContainText("On 4 May 2031 at 09:30 your post will be published on your site.");
  await flow.getByRole("button", { name: "Publish post, on May 4th" }).click();
  // The list says "All set!" for a schedule rather than celebrating a publish.
  await expect(signedIn).toHaveURL(/\/$/);
  const celebration = signedIn.getByRole("dialog");
  await expect(celebration).toContainText("All set!");
  await expect(celebration).not.toContainText("out there");
  expect(await statusOf(signedIn, post.id)).toBe("scheduled");
  await signedIn.keyboard.press("Escape");
  await expect(celebration).toBeHidden();
  await expect(signedIn.getByRole("listitem").filter({ has: signedIn.locator(`a[href="/posts/${post.id}"]`) })).toContainText("Scheduled");
  await signedIn.goto(`/posts/${post.id}`);
  await expect(status(signedIn)).toHaveText("Scheduled");
});

test("CMS-005 unpublishing asks first, then returns the post to drafts", async ({ signedIn, draft, baseURL }) => {
  const post = await draft();
  // A bodyless POST counts as a form for the CSRF check: it must name its origin, as browsers do.
  expect((await signedIn.request.post(`/v1/posts/${post.id}/publish`, { headers: { origin: baseURL! } })).status()).toBe(200);
  await signedIn.goto(`/posts/${post.id}`);
  await signedIn.getByRole("button", { name: "Unpublish" }).click();
  const flow = signedIn.getByRole("dialog", { name: "Unpublish" });
  await expect(flow).toContainText("This post has been published");
  await flow.getByRole("button", { name: "Close" }).click();
  expect(await statusOf(signedIn, post.id)).toBe("published");
  await signedIn.getByRole("button", { name: "Unpublish" }).click();
  await flow.getByRole("button", { name: /Unpublish and revert to private draft/ }).click();
  await expect(signedIn.getByText("Post reverted to a draft.")).toBeVisible();
  expect(await statusOf(signedIn, post.id)).toBe("draft");
  await expect(status(signedIn)).toHaveText("Draft - Saved");
});

test("CMS-036 unpublishing or moving a post other posts link to names them in a dialog first, and the owner confirms or keeps it", async ({ signedIn, draft, baseURL }, testInfo) => {
  const owner = { headers: { origin: baseURL! } };
  const target = await draft();
  expect((await signedIn.request.post(`/v1/posts/${target.id}/publish`, owner)).status()).toBe(200);
  const linking = await draft({ markdown: validPost().markdown.replace("## How does it work?", `Read [the other guide](/blog/${target.slug}).\n\n## How does it work?`) });
  expect((await signedIn.request.post(`/v1/posts/${linking.id}/publish`, owner)).status()).toBe(200);

  // Moving it: the dialog names the linking post; kept, nothing is saved.
  await signedIn.goto(`/posts/${target.id}`);
  await settingsToggle(signedIn).click();
  await settings(signedIn).getByLabel("Post URL").fill(`${target.slug}-moved`);
  // On a phone the settings cover the editor: the shortcut closes them.
  await signedIn.keyboard.press("ControlOrMeta+Period");
  await expect(settings(signedIn)).toHaveCount(0);
  await signedIn.getByRole("button", { name: "Update" }).click();
  const dialog = signedIn.getByRole("alertdialog", { name: "Change the address of a linked post?" });
  await expect(dialog).toContainText(`en/${linking.slug} (published)`);
  await expect(dialog).toContainText("the old address redirects there");
  // The flow's button keeps spinning while it asks; only the dialog's own animations end.
  await signedIn.evaluate(() => Promise.allSettled((document.querySelector("[role=alertdialog]")?.getAnimations({ subtree: true }) ?? []).map((animation) => animation.finished)));
  await signedIn.screenshot({ path: testInfo.outputPath("move-dialog.png") });
  await dialog.getByRole("button", { name: "Keep the address" }).click();
  await expect(dialog).toBeHidden();
  // Kept: the field shows the address it has, and nothing is left unsaved.
  await expect(signedIn.getByText("Kept the address.")).toBeVisible();
  expect((await (await signedIn.request.get(`/v1/posts/${target.id}`)).json() as Post).slug).toBe(target.slug);
  await settingsToggle(signedIn).click();
  await expect(settings(signedIn).getByLabel("Post URL")).toHaveValue(target.slug);
  // Confirmed, it moves.
  await settings(signedIn).getByLabel("Post URL").fill(`${target.slug}-moved`);
  await signedIn.keyboard.press("ControlOrMeta+Period");
  await signedIn.getByRole("button", { name: "Update" }).click();
  await dialog.getByRole("button", { name: "Change address" }).click();
  await expect.poll(async () => (await (await signedIn.request.get(`/v1/posts/${target.id}`)).json() as Post).slug).toBe(`${target.slug}-moved`);

  // Unpublishing: the dialog names it too; kept live, the flow closes and nothing changed.
  await signedIn.goto(`/posts/${target.id}`);
  await signedIn.getByRole("button", { name: "Unpublish" }).click();
  const flow = signedIn.getByRole("dialog", { name: "Unpublish" });
  await flow.getByRole("button", { name: /Unpublish and revert to private draft/ }).click();
  const unpublish = signedIn.getByRole("alertdialog", { name: "Unpublish a linked post?" });
  await expect(unpublish).toContainText(`en/${linking.slug} (published)`);
  await expect(unpublish).toContainText("show as plain text");
  // The flow's button keeps spinning while it asks; only the dialog's own animations end.
  await signedIn.evaluate(() => Promise.allSettled((document.querySelector("[role=alertdialog]")?.getAnimations({ subtree: true }) ?? []).map((animation) => animation.finished)));
  await signedIn.screenshot({ path: testInfo.outputPath("unpublish-dialog.png") });
  await unpublish.getByRole("button", { name: "Keep it live" }).click();
  await expect(signedIn.getByText("Kept live: the post was not unpublished.")).toBeVisible();
  expect(await statusOf(signedIn, target.id)).toBe("published");
  await signedIn.getByRole("button", { name: "Unpublish" }).click();
  await flow.getByRole("button", { name: /Unpublish and revert to private draft/ }).click();
  await unpublish.getByRole("button", { name: "Unpublish anyway" }).click();
  await expect(signedIn.getByText("Post reverted to a draft.")).toBeVisible();
  expect(await statusOf(signedIn, target.id)).toBe("draft");

  // While a post still links to it, the draft is not deleted, and the delete dialog says which.
  await settingsToggle(signedIn).click();
  await settings(signedIn).getByRole("button", { name: "Delete post" }).click();
  const confirm = signedIn.getByRole("alertdialog", { name: "Are you sure you want to delete this post?" });
  await confirm.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(confirm).toContainText(`remove those links before deleting it. en/${linking.slug} (published)`);
  await signedIn.evaluate(() => Promise.allSettled((document.querySelector("[role=alertdialog]")?.getAnimations({ subtree: true }) ?? []).map((animation) => animation.finished)));
  await signedIn.screenshot({ path: testInfo.outputPath("delete-linked.png") });
  expect(await statusOf(signedIn, target.id)).toBe("draft");
});

test("CMS-006 an earlier revision can be restored from the post's history", async ({ signedIn, draft }) => {
  const post = await draft();
  const changed = validPost().markdown.replace("The speech model runs on your Mac.", "A later wording of the answer.");
  expect((await signedIn.request.patch(`/v1/posts/${post.id}`, { data: { markdown: changed } })).status()).toBe(200);
  await signedIn.goto(`/posts/${post.id}`);
  await expect(article(signedIn)).toContainText("A later wording of the answer.");
  await signedIn.getByRole("button", { name: "Settings" }).click();
  await signedIn.getByRole("button", { name: "Post history" }).click();
  const history = signedIn.getByRole("complementary", { name: "Post history" });
  await expect(history.getByText("Latest")).toBeVisible();
  await history.getByRole("button", { name: "Restore" }).first().click();
  await expect(signedIn.getByText("Revision restored")).toBeVisible();
  await expect(article(signedIn)).toContainText("The speech model runs on your Mac.");
});

/** The settings panel beside the editor, and the toggle in its header. */
const settings = (page: Page) => page.getByRole("complementary", { name: "Post settings" });
const settingsToggle = (page: Page) => page.getByRole("button", { name: "Settings" });

test("CMS-009 the post settings dock beside the editor, and Cmd/Ctrl+. toggles them", async ({ signedIn, draft }, testInfo) => {
  const post = await draft();
  await signedIn.goto(`/posts/${post.id}`);
  await expect(article(signedIn)).toBeVisible();
  await expect(settings(signedIn)).toHaveCount(0);
  await expect(settingsToggle(signedIn)).toHaveAttribute("aria-expanded", "false");

  await settingsToggle(signedIn).click();
  await expect(settings(signedIn)).toBeVisible();
  await expect(settingsToggle(signedIn)).toHaveAttribute("aria-expanded", "true");
  await expect(settings(signedIn).getByRole("heading", { name: "Post settings" })).toBeVisible();
  // A panel beside the editor, never a modal over it.
  await expect(signedIn.getByRole("dialog")).toHaveCount(0);
  // Wait for its 450ms slide to end before measuring it.
  const viewport = signedIn.viewportSize()!;
  await expect.poll(async () => Math.round((await settings(signedIn).boundingBox())!.width)).toBe(viewport.width < 500 ? viewport.width : 350 - 2 * 4);
  if (viewport.width >= 1024) {
    // The writing area narrows: the article ends before the panel starts.
    const [text, panel] = [(await article(signedIn).boundingBox())!, (await settings(signedIn).boundingBox())!];
    expect(text.x + text.width).toBeLessThanOrEqual(panel.x);
  }
  await expect(settings(signedIn).getByText(`clemii.com/blog/${post.slug}`)).toBeVisible();

  // Meta data opens as a pane over the list; Escape returns to the list.
  await settings(signedIn).getByRole("button", { name: "Meta data" }).click();
  const meta = signedIn.getByRole("complementary", { name: "Meta data" });
  await expect(meta.getByRole("heading", { name: "Meta data" })).toBeVisible();
  await expect(meta.getByText("Search Engine Result Preview")).toBeVisible();
  const seoTitle = "How to dictate on a Mac without the cloud, a calm guide";
  await meta.getByLabel("Meta title").fill(seoTitle);
  await expect(meta.getByText(`You've used ${seoTitle.length}`)).toBeVisible();
  await signedIn.keyboard.press("Escape");
  await expect(settings(signedIn).getByRole("button", { name: "Meta data" })).toBeFocused();
  // The edit saves itself as every draft change does.
  await expect.poll(async () => (await (await signedIn.request.get(`/v1/posts/${post.id}`)).json() as { title: string }).title, { timeout: 10_000 }).toBe(seoTitle);

  // The shortcut closes the panel from inside it, leaving the focus on the toggle.
  await signedIn.keyboard.press("ControlOrMeta+.");
  await expect(settings(signedIn)).toHaveCount(0);
  await expect(settingsToggle(signedIn)).toBeFocused();
  await expect(settingsToggle(signedIn)).toHaveAttribute("aria-expanded", "false");
  // From the article it opens the panel and leaves the writer where they type.
  await endOfArticle(signedIn);
  await signedIn.keyboard.press("ControlOrMeta+.");
  await expect(settings(signedIn)).toBeVisible();
  await expect(article(signedIn)).toBeFocused();
  // Cmd/Ctrl+S still saves, and the preview's own shortcut still opens it; there the settings shortcut does nothing.
  await signedIn.keyboard.press("ControlOrMeta+p");
  await expect(signedIn.getByRole("dialog", { name: "Preview" })).toBeVisible();
  await signedIn.keyboard.press("ControlOrMeta+.");
  await signedIn.keyboard.press("Escape");
  await expect(signedIn.getByRole("dialog", { name: "Preview" })).toHaveCount(0);
  await expect(settings(signedIn)).toBeVisible();

  // Above 1024px the editor opens with the panel as the writer left it; below, always closed.
  await signedIn.reload();
  await expect(article(signedIn)).toBeVisible();
  if (testInfo.project.name === "mobile") await expect(settings(signedIn)).toHaveCount(0);
  else await expect(settings(signedIn)).toBeVisible();
});

test("CMS-010 publishing celebrates the post on the posts list, with its link to share", async ({ signedIn, draft }) => {
  const post = await draft();
  // The website has not built the new post's cover yet; once it has, the fixture serves it.
  let built = false;
  await signedIn.route(`https://clemii.com/blog/covers/${post.slug}-*`, (route) => built ? route.fallback() : route.fulfill({ status: 404 }));
  await signedIn.goto(`/posts/${post.id}`);
  await expect(status(signedIn)).toHaveText("Draft - Saved");
  await signedIn.keyboard.press("ControlOrMeta+Shift+p");
  const flow = signedIn.getByRole("dialog", { name: "Publish" });
  await flow.getByRole("button", { name: /Continue, final review/ }).click();
  await flow.getByRole("button", { name: "Publish post, right now" }).click();

  await expect(signedIn).toHaveURL(/\/$/);
  // The editor's publish dialog can still be closing as the list opens.
  const celebration = signedIn.getByRole("dialog").filter({ hasText: "Boom! It’s out there." });
  await expect(celebration.getByRole("heading", { level: 2 })).toContainText("Boom! It’s out there.");
  await expect(celebration.getByRole("heading", { level: 2 })).toContainText(/That’s \d+ posts? published\./);
  // The post as a card, linking to it on clemii.com.
  const url = `https://clemii.com/blog/${post.slug}`;
  const card = celebration.getByRole("link", { name: /How to dictate on a Mac without the cloud/ });
  await expect(card).toHaveAttribute("href", url);
  await expect(card).toHaveAttribute("target", "_blank");
  await expect(card).toContainText("A practical guide to dictating on a Mac");
  await expect(card).toContainText("clemii");
  await expect(card).toContainText("Clemens Kressmann");
  // Its cover, as Ghost shows the feature image: the placeholder until the website has built it, then the
  // cover itself, without a reload.
  const cover = (scope: typeof card) => scope.locator(`img[src*="/blog/covers/"]`);
  const loaded = (scope: typeof card) => cover(scope).evaluateAll((images: HTMLImageElement[]) => images.some((image) => image.complete && image.naturalWidth > 0));
  await expect(card.locator("svg.lucide-image")).toBeVisible();
  expect(await loaded(card)).toBe(false);
  built = true;
  await expect.poll(() => loaded(card), { timeout: 25_000 }).toBe(true);
  await expect(cover(card)).toHaveCSS("opacity", "1");
  // Sharing names the post's address.
  await expect(celebration.getByRole("link", { name: "Share on X" })).toHaveAttribute("href", `https://twitter.com/intent/tweet?text=${encodeURIComponent("How to dictate on a Mac without the cloud")}%0A${encodeURIComponent(url)}`);
  await expect(celebration.getByRole("link", { name: "Share on LinkedIn" })).toHaveAttribute("href", new RegExp(encodeURIComponent(url).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  await celebration.getByRole("button", { name: "Copy link" }).click();
  await expect(celebration.getByRole("button", { name: "Copied!" })).toBeVisible();

  // Closed, it stays closed: the celebration is read once.
  await celebration.getByRole("button", { name: "Close" }).click();
  await expect(celebration).toBeHidden();
  await signedIn.reload();
  await expect(signedIn.getByRole("heading", { name: "Posts", exact: true })).toBeVisible();
  await expect(signedIn.getByRole("dialog")).toHaveCount(0);
  // Its row shows the cover the website has built.
  const row = signedIn.getByRole("main").getByRole("listitem").filter({ has: signedIn.locator(`a[href="/posts/${post.id}"]`) });
  await row.scrollIntoViewIfNeeded();
  await expect(row).toContainText("Published");
  await expect.poll(() => loaded(row)).toBe(true);
});

test("CMS-011 the owner approves a draft in its preview, for an agent to schedule or publish it as it is", async ({ signedIn, draft }) => {
  const post = await draft();
  const approval = async () => (await (await signedIn.request.get(`/v1/posts/${post.id}`)).json() as { approval: { current: boolean; approvedBy: string } | null }).approval;
  await signedIn.goto(`/posts/${post.id}`);
  await expect(status(signedIn)).toHaveText("Draft - Saved");
  await signedIn.keyboard.press("ControlOrMeta+p");
  const preview = signedIn.getByRole("dialog", { name: "Preview" });
  await expect(signedIn.frameLocator("iframe[title=Preview]").getByRole("heading", { name: "How does it work?" })).toBeVisible();
  await preview.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(preview.getByText("Approved", { exact: true })).toBeVisible();
  await expect(signedIn.getByText("Approved. An agent may now schedule or publish it as it is.")).toBeVisible();
  expect(await approval()).toMatchObject({ current: true, approvedBy: "github:owner" });

  // A change after the approval leaves it lapsed until the owner approves again.
  await preview.getByRole("button", { name: "Close" }).click();
  await endOfArticle(signedIn);
  await signedIn.keyboard.type(" One more sentence.");
  await signedIn.keyboard.press("ControlOrMeta+s");
  await expect(status(signedIn)).toHaveText("Draft - Saved");
  expect((await approval())?.current).toBe(false);
  await signedIn.keyboard.press("ControlOrMeta+p");
  await preview.getByRole("button", { name: "Approve again" }).click();
  await expect(preview.getByText("Approved", { exact: true })).toBeVisible();
  expect((await approval())?.current).toBe(true);
});

test("CMS-029 a draft linking to a draft previews in full, names the pending link and can be approved, and publishing waits for the linked post", async ({ signedIn, draft }, testInfo) => {
  const first = await draft();
  const post = await draft({ markdown: validPost().markdown.replace("## How does it work?", `Start with [the first part](/blog/${first.slug}).\n\n## How does it work?`) });
  await signedIn.goto(`/posts/${post.id}`);
  await expect(status(signedIn)).toHaveText("Draft - Saved");

  // Going live now is refused until the linked post is live, with the reason in the final review.
  await signedIn.getByRole("banner").getByRole("button", { name: "Publish", exact: true }).click();
  const flow = signedIn.getByRole("dialog", { name: "Publish" });
  await flow.getByRole("button", { name: /Continue, final review/ }).click();
  await flow.getByRole("button", { name: "Publish post, right now" }).click();
  await expect(flow.getByRole("alert")).toContainText(`internal link /blog/${first.slug} points to ${first.slug}, which is not live yet (a draft); publish or schedule it first`);
  expect(await statusOf(signedIn, post.id)).toBe("draft");
  await signedIn.keyboard.press("Escape");
  await expect(flow).toHaveCount(0);

  // The preview shows the article and the pending link, not that refusal, and the owner approves it.
  await signedIn.keyboard.press("ControlOrMeta+p");
  const preview = signedIn.getByRole("dialog", { name: "Preview" });
  await expect(signedIn.frameLocator("iframe[title=Preview]").getByRole("link", { name: "the first part" })).toBeVisible();
  await expect(preview.getByTestId("pending-links")).toContainText(`links to ${first.slug}, which is not live yet (a draft)`);
  await expect(preview.getByText("Not ready to publish")).toHaveCount(0);
  await signedIn.screenshot({ path: testInfo.outputPath("pending-links.png") });
  await preview.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(preview.getByText("Approved", { exact: true })).toBeVisible();
});

test("CMS-012 the owner connects the CLI on the device page, like github.com/login/device", async ({ signedIn, browser, baseURL }) => {
  const start = async (clientName: string) => (await (await signedIn.request.post("/v1/auth/device", { data: { clientName } })).json()) as { deviceCode: string; userCode: string; verificationUriComplete: string };
  const poll = async (deviceCode: string) => (await signedIn.request.post("/v1/auth/device/token", { data: { deviceCode } })).json() as Promise<{ token?: string; error?: { code: string } }>;

  const cli = await start("hush-cms on a test Mac");
  await signedIn.goto(new URL(cli.verificationUriComplete).pathname + new URL(cli.verificationUriComplete).search);
  await expect(signedIn.getByRole("heading", { name: "Authorize hush-cms" })).toBeVisible();
  await expect(signedIn.getByText("hush-cms on a test Mac")).toBeVisible();
  await expect(signedIn.getByLabel("Code")).toHaveText(cli.userCode);
  await expect(signedIn.getByText("Schedule or publish posts you have approved")).toBeVisible();
  await signedIn.getByRole("button", { name: "Authorize" }).click();
  await expect(signedIn.getByRole("heading", { name: "Device connected" })).toBeVisible();
  expect((await poll(cli.deviceCode)).token).toMatch(/^hcms_/);

  // Denied: the CLI gets no token.
  const other = await start("hush-cms on another Mac");
  await signedIn.goto("/device");
  await signedIn.getByLabel("Code").fill(other.userCode.toLowerCase().replace("-", ""));
  await signedIn.getByRole("button", { name: "Continue" }).click();
  await signedIn.getByRole("button", { name: "Deny" }).click();
  await expect(signedIn.getByRole("heading", { name: "Access denied" })).toBeVisible();
  expect((await poll(other.deviceCode)).error?.code).toBe("access_denied");
  // A used code is not waiting any more.
  await signedIn.goto(`/device?code=${other.userCode}`);
  await expect(signedIn.getByText("That code is not waiting for approval.")).toBeVisible();

  // Signed out, the page asks to sign in and comes back to the code afterwards.
  const guest = await browser.newPage({ baseURL, ignoreHTTPSErrors: true });
  const third = await start("hush-cms signed out");
  await guest.goto(`/device?code=${third.userCode}`);
  await expect(guest.getByRole("link", { name: "Sign in with GitHub" })).toHaveAttribute("href", `/auth/github?next=${encodeURIComponent(`/device?code=${third.userCode}`)}`);
  await guest.close();
});

test("CMS-013 Search site, or Cmd/Ctrl+K, finds posts and opens them, as Ghost's global search", async ({ signedIn, draft }, testInfo) => {
  // One post per run, so repeated runs never find each other's.
  const name = `${testInfo.project.name}${crypto.randomUUID().slice(0, 8)}`;
  const post = await draft({ title: `A searchable post about dictation ${name}`, keyword: `searchable ${name}` });
  await signedIn.goto("/");
  // The shortcut listens once the admin has drawn its posts list.
  await expect(signedIn.getByRole("heading", { name: "Posts", exact: true })).toBeVisible();
  await signedIn.keyboard.press("ControlOrMeta+k");
  const search = signedIn.getByRole("dialog", { name: "Search site" });
  await expect(search.getByPlaceholder("Search site")).toBeFocused();
  // Every word, in any order; the first result is selected, so Enter opens it.
  await signedIn.keyboard.type(`${name} searchable`);
  const result = search.getByRole("option", { name: new RegExp(`A searchable post about dictation ${name}`) });
  await expect(result).toContainText("Draft");
  await expect(result).toHaveAttribute("aria-selected", "true");
  await signedIn.keyboard.press("Enter");
  await expect(signedIn).toHaveURL(new RegExp(`/posts/${post.id}$`));

  // From the sidebar's button too (on a phone, in the sheet behind the bottom bar), with the appearance switch.
  await signedIn.goto("/");
  if (testInfo.project.name === "mobile") await signedIn.getByRole("button", { name: "Toggle Sidebar" }).click();
  await signedIn.getByRole("button", { name: /Search site/ }).click();
  await signedIn.keyboard.type("dark mode");
  await search.getByRole("option", { name: /Switch to (dark|light) mode/ }).click();
  await expect(search).toHaveCount(0);
  await signedIn.keyboard.press("ControlOrMeta+k");
  await signedIn.keyboard.type("nothing matches this at all");
  await expect(search.getByText("No results found")).toBeVisible();
});

test("CMS-014 Settings, as Ghost's: the sidebar becomes its navigation, and Integrations lists and revokes tokens", async ({ signedIn, baseURL }, testInfo) => {
  const mobile = testInfo.project.name === "mobile";
  // A CLI signed in through /device, as `hush-cms auth login` does.
  const device = `hush-cms on a ${testInfo.project.name} Mac ${crypto.randomUUID().slice(0, 8)}`;
  const { deviceCode, userCode } = await (await signedIn.request.post("/v1/auth/device", { data: { clientName: device } })).json() as { deviceCode: string; userCode: string };
  expect((await signedIn.request.post(`/v1/auth/device/${userCode}/approve`, { headers: { origin: baseURL! } })).status()).toBe(204);
  const { token } = await (await signedIn.request.post("/v1/auth/device/token", { data: { deviceCode } })).json() as { token: string };

  await signedIn.goto("/");
  if (mobile) await signedIn.getByRole("button", { name: "Toggle Sidebar" }).click();
  await signedIn.getByRole("link", { name: "Settings" }).click();
  await expect(signedIn).toHaveURL(/\/settings$/);
  if (!mobile) {
    // The sidebar is the settings navigation now, its search focused, as in Ghost;
    // the main navigation, swiped away, is out of reach until Settings closes.
    const nav = signedIn.getByRole("navigation", { name: "Settings" });
    await expect(signedIn.getByRole("link", { name: "View site" })).toHaveCount(0);
    await expect(signedIn.getByRole("textbox", { name: "Search settings" })).toBeFocused();
    await nav.getByRole("button", { name: "Integrations" }).click();
    await expect(nav.getByRole("button", { name: "Integrations" })).toHaveAttribute("aria-current", "page");
  }
  const integrations = signedIn.getByTestId("integrations");
  const row = integrations.getByTestId("token").filter({ hasText: device });
  await expect(row).toContainText("Read, write, publish");
  await expect(row).toContainText("never used");

  await integrations.getByRole("button", { name: "Connect CLI" }).click();
  await expect(signedIn.getByRole("dialog", { name: "Connect the CLI" })).toContainText("hush-cms auth login");
  await signedIn.keyboard.press("Escape");
  await expect(signedIn).toHaveURL(/\/settings$/);

  // The settings search hides what does not match.
  await signedIn.getByRole("textbox", { name: "Search settings" }).first().fill("token");
  await expect(signedIn.getByTestId("account")).toBeHidden();
  await signedIn.getByRole("textbox", { name: "Search settings" }).first().fill("");

  await row.hover();
  await row.getByRole("button", { name: "Revoke" }).click();
  await signedIn.getByRole("alertdialog", { name: "Revoke token?" }).getByRole("button", { name: "Revoke" }).click();
  await expect(row).toHaveCount(0);
  expect((await signedIn.request.get("/v1/me", { headers: { authorization: `Bearer ${token}` } })).status()).toBe(401);

  // Cmd/Ctrl+K opens a settings section too; Escape goes back to the posts.
  await signedIn.keyboard.press("ControlOrMeta+k");
  await signedIn.keyboard.type("integrations");
  await signedIn.getByRole("dialog", { name: "Search site" }).getByRole("option", { name: "Integrations" }).click();
  await expect(signedIn).toHaveURL(/\/settings\/integrations$/);
  await signedIn.locator("body").click({ position: { x: 5, y: 5 } });
  await signedIn.keyboard.press("Escape");
  await expect(signedIn).toHaveURL(/\/$/);
  if (!mobile) await expect(signedIn.getByRole("link", { name: "View site" })).toBeVisible();
});

test("CMS-015 Settings > History, as Ghost's, lists who changed what and opens the post", async ({ signedIn, draft, baseURL }, testInfo) => {
  const mobile = testInfo.project.name === "mobile";
  const title = `History journey ${crypto.randomUUID().slice(0, 8)}: a post the owner edits`;
  const post = await draft({ title });
  expect((await signedIn.request.patch(`/v1/posts/${post.id}`, { headers: { origin: baseURL! }, data: { imageAlt: "A Mac with the dictation settings open." } })).status()).toBe(200);

  await signedIn.goto("/settings/history");
  const card = signedIn.getByTestId("history");
  await expect(card).toContainText("Who or which token changed what, and when.");
  if (!mobile) await expect(signedIn.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "History" })).toBeVisible();
  await card.getByRole("button", { name: "View history" }).click();
  const modal = signedIn.getByRole("dialog", { name: "History" });
  const entries = modal.getByTestId("history-entry").filter({ hasText: title });
  // Newest first: the edit, then the draft being added, each by the signed-in owner, with date and time.
  await expect(entries.first()).toContainText(`Post edited: ${title} by @owner`);
  await expect(entries.nth(1)).toContainText(`Post added: ${title} by @owner`);
  await expect(entries.first()).toContainText(/\d{1,2} \w{3} \d{4} \| \d{2}:\d{2}:\d{2}/);
  // The dialog has finished opening before it is looked at.
  // A cancelled animation rejects its finished promise (WebKit does this); it has stopped all the same.
  await signedIn.evaluate(() => Promise.allSettled(document.getAnimations().map((animation) => animation.finished)));
  await signedIn.screenshot({ path: testInfo.outputPath("history.png") });

  // The filter narrows the log; tokens and sign-ins hold no post entries.
  await modal.getByRole("button", { name: "Filter history" }).click();
  await signedIn.getByRole("menuitemradio", { name: "Tokens & sign-ins" }).click();
  await expect(modal.getByTestId("history-entry").filter({ hasText: title })).toHaveCount(0);
  await modal.getByRole("button", { name: "Filter history" }).click();
  await signedIn.getByRole("menuitemradio", { name: "Posts" }).click();
  await expect(entries.first()).toBeVisible();

  // Close leaves the log, on a phone too, where it fills the screen.
  await modal.getByRole("button", { name: "Close", exact: true }).click();
  await expect(modal).toBeHidden();
  await card.getByRole("button", { name: "View history" }).click();
  await modal.getByRole("button", { name: "Filter history" }).click();
  await signedIn.getByRole("menuitemradio", { name: "Posts" }).click();

  // An entry links to its post.
  await entries.first().getByRole("link", { name: title }).click();
  await expect(signedIn).toHaveURL(new RegExp(`/posts/${post.id}$`));
});

test("CMS-016 a published post's settings show its Google Search numbers over Ghost's date ranges, and only days the CMS has", async ({ signedIn }, testInfo) => {
  // The live post the test server seeds: numbers on two days, the history starting 2025-07-24.
  const { posts } = await (await signedIn.request.get("/v1/posts?status=published")).json() as { posts: Array<Post & { slug: string }> };
  const live = posts.find((post) => post.slug === "dictate-without-cloud")!;
  await signedIn.goto(`/posts/${live.id}`);
  await settingsToggle(signedIn).click();
  const panel = settings(signedIn);
  await expect(panel.getByRole("heading", { name: /Google Search/ })).toBeVisible();
  // Last 90 days by default (the blog's few daily readers make short ranges noise): both days are in it.
  const stats = panel.getByRole("definition").first().locator("xpath=ancestor::dl");
  await expect(panel.getByText(/Web search, 23 Aug 2026 to 20 Nov 2026/)).toBeVisible();
  await expect(stats).toContainText("1.5K");
  const range = async (name: string) => {
    await panel.getByRole("combobox", { name: "Date range" }).click();
    await signedIn.getByRole("option", { name }).click();
  };
  // The last 7 days hold only the 20 November day.
  await range("Last 7 days");
  await expect(panel.getByText(/Web search, 14 Nov 2026 to 20 Nov 2026/)).toBeVisible();
  await expect(stats).toContainText("300");
  // All time starts where the numbers start, never before.
  await range("All time");
  // 1,500 impressions and 36 clicks; the position weighted by impressions: (1200×8 + 300×6) / 1500.
  await expect(stats).toContainText("1.5K");
  await expect(stats).toContainText("36");
  await expect(stats).toContainText("2.4%");
  await expect(stats).toContainText("7.6");
  await expect(panel.getByText(/Web search, 24 Jul 2025 to 20 Nov 2026/)).toBeVisible();
  await expect(panel.getByRole("img", { name: "Impressions per day" })).toBeVisible();
  const searches = panel.getByRole("list", { name: "Top searches" });
  await expect(searches.getByRole("listitem").first()).toContainText("dictate without cloud");
  await expect(panel.getByText("Google leaves out rare searches")).toBeVisible();
  await signedIn.evaluate(() => Promise.allSettled(document.getAnimations().map((animation) => animation.finished)));
  await panel.screenshot({ path: testInfo.outputPath("search.png") });
});

test("CMS-017 a draft is deleted from its settings, as in Ghost, and a live post asks to be unpublished first", async ({ signedIn, draft }, testInfo) => {
  const title = `Delete journey ${crypto.randomUUID().slice(0, 8)}: a draft that goes`;
  const post = await draft({ title });
  await signedIn.goto(`/posts/${post.id}`);
  await expect(article(signedIn)).toBeVisible();
  // A change still waiting for its autosave must not reach the deleted post.
  await signedIn.keyboard.type(" and one more word");
  await settingsToggle(signedIn).click();
  await settings(signedIn).getByRole("button", { name: "Delete post" }).click();
  const confirm = signedIn.getByRole("alertdialog", { name: "Are you sure you want to delete this post?" });
  await expect(confirm).toContainText(`You're about to delete "${title}". This is permanent!`);
  // Cancel keeps it.
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(confirm).toBeHidden();
  await settings(signedIn).getByRole("button", { name: "Delete post" }).click();
  await signedIn.evaluate(() => Promise.allSettled(document.getAnimations().map((animation) => animation.finished)));
  await signedIn.screenshot({ path: testInfo.outputPath("delete.png") });
  await confirm.getByRole("button", { name: "Delete", exact: true }).click();
  // Back on the posts, without asking to leave, and the draft is gone.
  await expect(signedIn).toHaveURL(/\/$/);
  await expect(signedIn.getByRole("alertdialog")).toHaveCount(0);
  await expect(signedIn.getByText(title)).toHaveCount(0);
  expect((await signedIn.request.get(`/v1/posts/${post.id}`)).status()).toBe(404);
  // Back does not return to the deleted post: the posts list took the editor's place in the history.
  await signedIn.goBack();
  await expect(signedIn).not.toHaveURL(new RegExp(`/posts/${post.id}`));
  // The deletion stays in the History.
  const history = await (await signedIn.request.get(`/v1/audit?postId=${post.id}`)).json() as { entries: Array<{ action: string; subject: string }> };
  expect(history.entries[0]).toMatchObject({ action: "post.deleted", subject: title });

  // A published post is not deleted from here: it is unpublished first.
  const { posts } = await (await signedIn.request.get("/v1/posts?status=published")).json() as { posts: Array<Post & { slug: string }> };
  await signedIn.goto(`/posts/${posts.find((live) => live.slug === "dictate-without-cloud")!.id}`);
  await settingsToggle(signedIn).click();
  await expect(settings(signedIn).getByRole("button", { name: "Delete post" })).toBeDisabled();
  await expect(settings(signedIn).getByText("Unpublish this post to delete it")).toBeVisible();
});

test("CMS-018 a published post's analytics page, as Ghost's: from the posts list, one view with KPI tabs over the chart, the funnel, searches that open in place and changes, only days the CMS has", async ({ signedIn }, testInfo) => {
  // The live post the test server seeds: impressions on 1 and 20 November, history from 24 July 2025.
  // Other journeys publish posts with the same heading, so it is found by its id.
  const { posts: published } = await (await signedIn.request.get("/v1/posts?status=published")).json() as { posts: Array<Post & { slug: string }> };
  const seeded = published.find((post) => post.slug === "dictate-without-cloud")!;
  await signedIn.goto("/?status=published");
  const analytics = signedIn.locator(`a[href="/posts/${seeded.id}/analytics"]`);
  await analytics.locator("xpath=ancestor::li").hover();
  await expect(analytics).toHaveAccessibleName(/^Analytics of /);
  await analytics.click();
  await expect(signedIn).toHaveURL(/\/posts\/[0-9a-f-]+\/analytics$/);
  await expect(signedIn.getByRole("heading", { level: 1 })).toContainText("How to dictate on a Mac without the cloud");
  // Last 90 days by default: both days are in it; the 90 days before have no impressions, so no change is claimed.
  if (testInfo.project.name === "mobile") {
    // On a phone, as Ghost, the metrics are a menu over the chart.
    const choose = signedIn.getByRole("button", { name: "Choose metric" });
    await expect(choose).toContainText("1,500");
    await choose.click();
    await signedIn.getByRole("menuitem", { name: /Avg. position: 7.6/ }).click();
    await expect(choose).toContainText("7.6");
  } else {
    const metrics = signedIn.getByRole("tablist", { name: "Search metrics" });
    await expect(metrics.getByTestId("kpi-impressions")).toHaveText("1,500");
    await expect(metrics.getByTestId("kpi-clicks")).toHaveText("36");
    await expect(metrics.getByTestId("kpi-ctr")).toHaveText("2.4%");
    await expect(metrics.getByTestId("kpi-position")).toHaveText("7.6");
    await expect(signedIn.getByTestId("kpi-impressions-diff")).toHaveCount(0);
    await metrics.getByRole("tab", { name: /Avg. position/ }).click();
    await expect(metrics.getByRole("tab", { name: /Avg. position/ })).toHaveAttribute("aria-selected", "true");
  }
  // The funnel keeps to the days both sources have, 15 to 20 November: the 1 November impressions and the 21 November visits are left out.
  // Each source in its own group, side by side: Google's clicks never lead into the site's page views.
  const google = signedIn.getByRole("region", { name: "Google Search" });
  const site = signedIn.getByRole("region", { name: "On clemii.com" });
  await expect(google.getByTestId("funnel-impressions-value")).toHaveText("300");
  await expect(google.getByTestId("funnel-clicks")).toContainText("2.0% CTR");
  await expect(site.getByTestId("funnel-pageviews-value")).toHaveText("40");
  await expect(site.getByTestId("funnel-downloads")).toContainText("7.5% of page views");
  await expect(signedIn.getByText(/15 Nov 2026 to 20 Nov 2026: the days both Search Console and Umami have/)).toBeVisible();
  // Each day with a position is drawn, also between days without one.
  await expect(signedIn.locator(".recharts-area-dots circle")).toHaveCount(2);
  await expect(signedIn.getByRole("table", { name: "Top searches" }).getByRole("row").nth(1)).toContainText("dictate without cloud");
  await expect(signedIn.getByText("Changes in this period", { exact: true })).toBeVisible();
  await expect(signedIn.getByText(/Google Search Console, web search, 23 Aug 2026 to 20 Nov 2026/)).toBeVisible();
  await signedIn.evaluate(() => Promise.allSettled(document.getAnimations().map((animation) => animation.finished)));
  await signedIn.screenshot({ path: testInfo.outputPath("analytics-overview.png"), fullPage: true });

  // All time starts where the numbers start.
  await signedIn.getByRole("combobox", { name: "Date range" }).click();
  await signedIn.getByRole("option", { name: "All time" }).click();
  await expect(signedIn).toHaveURL(/range=all/);
  await expect(signedIn.getByText(/web search, 24 Jul 2025 to 20 Nov 2026/)).toBeVisible();

  // The top five searches first; every search opens in place, no tab: the ones close to the first page marked.
  const searches = signedIn.getByRole("table", { name: "Top searches" }).getByRole("row");
  await expect(searches).toHaveCount(6);
  await signedIn.getByRole("button", { name: "Show all searches" }).click();
  await expect(searches).toHaveCount(8);
  const offline = signedIn.getByRole("row").filter({ hasText: "offline dictation mac" });
  await expect(offline).toContainText("Striking distance");
  await expect(signedIn).not.toHaveURL(/tab=/);
  await signedIn.screenshot({ path: testInfo.outputPath("analytics-search.png"), fullPage: true });

  // Back to Analytics, keeping the range; and from the editor's Google Search block in.
  await signedIn.locator('a[href="/analytics?range=all"]').filter({ hasText: "Analytics" }).click();
  await expect(signedIn).toHaveURL(/\/analytics\?range=all$/);
  await signedIn.goto(`/posts/${seeded.id}`);
  await settingsToggle(signedIn).click();
  await settings(signedIn).getByRole("link", { name: "Open analytics" }).click();
  await expect(signedIn).toHaveURL(new RegExp(`/posts/${seeded.id}/analytics$`));
});

test("CMS-019 Analytics is one blog page, as Ghost's: the blog's funnel to downloads over the days both sources have, then the posts by downloads, each opening its own analytics", async ({ signedIn }, testInfo) => {
  const mobile = testInfo.project.name === "mobile";
  await signedIn.goto("/");
  if (mobile) await signedIn.getByRole("link", { name: "Analytics", exact: true }).click();
  else await signedIn.getByRole("navigation").or(signedIn.locator("[data-sidebar=sidebar]")).getByRole("link", { name: "Analytics", exact: true }).click();
  await expect(signedIn).toHaveURL(/\/analytics$/);
  await expect(signedIn.getByRole("heading", { level: 1 })).toHaveText("Analytics");
  // One page: no tabs to choose from.
  await expect(signedIn.getByRole("tab", { name: "Traffic" })).toHaveCount(0);
  await expect(signedIn.getByRole("combobox", { name: "Date range" })).toContainText("Last 90 days");
  // Posts only, over the days both Search Console and Umami have (15 to 20 November): the 1 November impressions and the 21 November visits are left out.
  if (mobile) {
    await expect(signedIn.getByRole("button", { name: "Choose step" })).toContainText("3");
  } else {
    const funnel = signedIn.getByRole("tablist", { name: "The blog's numbers" });
    await expect(funnel.getByTestId("blog-impressions")).toContainText("300");
    await expect(funnel.getByTestId("blog-clicks")).toContainText("6");
    await expect(funnel.getByTestId("blog-pageviews")).toContainText("40");
    await expect(funnel.getByTestId("blog-downloads")).toContainText("3");
    // Downloads lead: the one number the blog is for, with its share of page views (40 page views are enough to mean something).
    await expect(funnel.getByRole("tab", { name: /Downloads/ })).toHaveAttribute("aria-selected", "true");
  }
  await expect(signedIn.getByTestId("blog-step-note")).toHaveText("Downloads: 7.5% of page views.");
  await expect(signedIn.locator(".recharts-reference-line")).toHaveCount(1);
  await expect(signedIn.getByText(/Posts only: impressions and clicks from Google Search Console, page views and downloads from Umami, over the same days/)).toBeVisible();
  const posts = signedIn.getByRole("table", { name: "Posts" });
  await expect(posts.getByRole("row")).toHaveCount(2);
  await expect(posts.getByRole("row").nth(1)).toContainText("How to dictate on a Mac without the cloud");
  await expect(posts.getByRole("row").nth(1)).toContainText("40");
  await signedIn.evaluate(() => Promise.allSettled(document.getAnimations().map((animation) => animation.finished)));
  await signedIn.screenshot({ path: testInfo.outputPath("analytics.png"), fullPage: true });
  await posts.scrollIntoViewIfNeeded();
  await signedIn.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await signedIn.screenshot({ path: testInfo.outputPath("analytics-posts.png") });

  // Deeper by clicking, keeping the range.
  await signedIn.getByRole("combobox", { name: "Date range" }).click();
  await signedIn.getByRole("option", { name: "All time" }).click();
  await expect(signedIn).toHaveURL(/range=all/);
  await posts.getByRole("link", { name: "How to dictate on a Mac without the cloud" }).click();
  await expect(signedIn).toHaveURL(/\/posts\/[0-9a-f-]+\/analytics\?range=all$/);
  await expect(signedIn.getByText(/web search, 24 Jul 2025 to 20 Nov 2026/)).toBeVisible();
});

test("CMS-024 before Umami counts Google's days, Analytics shows Google's numbers alone and page views and downloads as not counted yet, never zero", async ({ signedIn }, testInfo) => {
  // As in production on 22 November 2026: Umami started on the 21st, Google's newest day was earlier.
  await signedIn.route(/\/v1\/blog(\?|$)/, async (route) => {
    const response = await route.fetch();
    const body = await response.json() as Record<string, any>;
    const unknown = (row: Record<string, unknown>) => ({ ...row, pageviews: null, downloads: null });
    await route.fulfill({ response, json: { ...body, trafficCounted: false, trafficFrom: "2026-11-21", totals: unknown(body.totals), days: body.days.map(unknown), posts: body.posts.map(unknown) } });
  });
  await signedIn.goto("/analytics");
  if (testInfo.project.name !== "mobile") {
    const funnel = signedIn.getByRole("tablist", { name: "The blog's numbers" });
    await expect(funnel.getByTestId("blog-clicks")).toContainText("6");
    await expect(funnel.getByTestId("blog-pageviews")).toContainText("–");
    await expect(funnel.getByTestId("blog-downloads")).toContainText("–");
    // The chart opens on what there is.
    await expect(funnel.getByRole("tab", { name: /Google clicks/ })).toHaveAttribute("aria-selected", "true");
  }
  await expect(signedIn.getByTestId("blog-step-note")).toContainText("Page views and downloads are not counted yet: Umami counts from 21 Nov 2026");
  const row = signedIn.getByRole("table", { name: "Posts" }).getByRole("row").nth(1);
  await expect(row).toContainText("–");
  await expect(row).not.toContainText("too few views");
  await expect(signedIn.getByText(/Umami's page views and downloads join once Google's numbers reach the days Umami counts/)).toBeVisible();
  await signedIn.screenshot({ path: testInfo.outputPath("google-only.png"), fullPage: true });
});

test("CMS-021 a post's analytics shows where its readers came from, and a channel opens its sources in place", async ({ signedIn }, testInfo) => {
  const { posts } = await (await signedIn.request.get("/v1/posts?status=published")).json() as { posts: Array<Post & { slug: string }> };
  await signedIn.goto(`/posts/${posts.find((post) => post.slug === "dictate-without-cloud")!.id}/analytics`);
  const sources = signedIn.getByRole("table", { name: "Sources by channel" });
  await expect(sources.getByRole("row").nth(1)).toContainText("Organic search");
  await expect(sources.getByRole("row").nth(1)).toContainText("35");
  await expect(sources.getByRole("row")).toHaveCount(4);
  await sources.getByRole("button", { name: "Show Organic social only" }).click();
  const within = signedIn.getByRole("table", { name: "Sources by source" });
  await expect(within.getByRole("row").nth(1)).toContainText("reddit");
  // Its tagged downloads are exact.
  await expect(within.getByRole("row").nth(1)).toContainText("2");
  await signedIn.getByRole("button", { name: "All channels" }).click();
  await expect(signedIn.getByRole("table", { name: "Sources by channel" })).toBeVisible();
  await signedIn.screenshot({ path: testInfo.outputPath("post-sources.png"), fullPage: true });
});

test("CMS-023 a goal an agent proposed waits on Analytics until the owner approves it, and the History says so", async ({ signedIn }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "one shared proposal: the owner approves it once");
  await signedIn.goto("/analytics");
  const card = signedIn.getByRole("region", { name: "Goal proposals" }).or(signedIn.locator("[aria-label='Goal proposals']"));
  await expect(card).toContainText("A goal proposal waits for you");
  await expect(card).toContainText("Become the answer for private Mac dictation");
  await expect(card).toContainText("proposed by hush-seo");
  await expect(card).toContainText("Partner articles published");
  await signedIn.screenshot({ path: testInfo.outputPath("proposal.png"), fullPage: true });
  await card.getByRole("button", { name: "Approve" }).click();
  // Nothing waits any more: the card leaves the page.
  await expect(card).toHaveCount(0);
  await signedIn.goto("/settings/history");
  await signedIn.getByTestId("history").getByRole("button", { name: "View history" }).click();
  const history = signedIn.getByRole("dialog", { name: "History" });
  await expect(history.getByTestId("history-entry").filter({ hasText: "Goal approved" }).first()).toContainText("Become the answer for private Mac dictation");
  // The proposal was seeded before the other journeys wrote theirs, so it may sit past the first page: scroll until it loads.
  const proposed = history.getByTestId("history-entry").filter({ hasText: "Goal proposed" }).first();
  await expect(async () => {
    await history.getByTestId("history-entry").last().scrollIntoViewIfNeeded();
    await expect(proposed).toBeAttached({ timeout: 1_000 });
  }).toPass();
  await expect(proposed).toContainText("by hush-seo");
});

test("CMS-025 an agent's proposed update to a live post goes live only after the owner reviews it and says yes", async ({ signedIn, draft, baseURL }, testInfo) => {
  const live = async () => {
    const post = await draft();
    expect((await signedIn.request.post(`/v1/posts/${post.id}/publish`, { headers: { origin: baseURL! } })).status()).toBe(200);
    return post;
  };
  const propose = async (id: string) => expect((await signedIn.request.put(`/v1/posts/${id}/proposal`, { headers: { origin: baseURL! }, data: {
    fields: {
      markdown: validPost().markdown.replace("The speech model runs on your Mac.", "The speech model runs on your Mac, as clemii now says."),
      imageAlt: "A Mac with the clemii dictation waveform.",
    },
    note: "Rename hush to clemii.",
  } })).status()).toBe(200);

  const post = await live();
  await propose(post.id);
  // The editor says an update waits, and readers see nothing of it yet.
  await signedIn.goto(`/posts/${post.id}`);
  await expect(signedIn.getByTestId("proposal-banner")).toContainText("An update to this live post is waiting for your review.");
  await expect(article(signedIn)).not.toContainText("as clemii now says");

  // Review lists it, counted in the navigation.
  await signedIn.goto("/review");
  await expect(signedIn.getByRole("link", { name: /^Review, \d+ waiting$/ }).first()).toBeAttached();
  const row = signedIn.getByRole("list", { name: "Updates to review" }).getByRole("link").filter({ hasText: "Rename hush to clemii." }).first();
  await expect(row).toContainText("proposed");
  await signedIn.goto(`/review/${post.id}`);
  await expect(signedIn.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(signedIn.getByTestId("proposal-note")).toHaveText("Rename hush to clemii.");
  // Each changed field, and every changed line with its changed words marked.
  await expect(signedIn.getByTestId("proposal-field")).toContainText("Image alt text");
  const diff = signedIn.getByTestId("proposal-diff");
  await expect(diff.locator('[data-diff="add"]')).toContainText("The speech model runs on your Mac, as clemii now says.");
  await expect(diff.locator('[data-diff="del"]')).toContainText("The speech model runs on your Mac.");
  await expect(diff.locator('[data-diff="add"] span.rounded-xs')).toContainText("as clemii now says");
  await signedIn.screenshot({ path: testInfo.outputPath("review.png"), fullPage: true });
  await signedIn.getByRole("tab", { name: "Preview" }).click();
  await expect(signedIn.frameLocator('iframe[title="Preview"]').locator("body")).toContainText("as clemii now says");
  await signedIn.getByRole("tab", { name: "Changes" }).click();

  // Nothing changes without the confirmation.
  await signedIn.getByRole("button", { name: "Accept update" }).first().click();
  const confirm = signedIn.getByRole("alertdialog", { name: "Update the live post?" });
  await expect(confirm).toContainText("next site build");
  await signedIn.screenshot({ path: testInfo.outputPath("confirm.png") });
  await confirm.getByRole("button", { name: "Yes, update" }).click();
  await expect(signedIn).toHaveURL(/\/review$/);
  await expect(signedIn.getByText(/^Updated “.+”\. Readers see it with the next site build\.$/)).toBeVisible();
  const updated = await (await signedIn.request.get(`/v1/posts/${post.id}`)).json() as { proposal: unknown; markdown: string; imageAlt: string };
  expect(updated.proposal).toBeNull();
  expect(updated.markdown).toContain("as clemii now says");
  expect(updated.imageAlt).toBe("A Mac with the clemii dictation waveform.");
  await signedIn.goto(`/posts/${post.id}`);
  await expect(article(signedIn)).toContainText("as clemii now says");
  await expect(signedIn.getByTestId("proposal-banner")).toHaveCount(0);

  // A discarded proposal leaves the live post as it was.
  const other = await live();
  await propose(other.id);
  await signedIn.goto(`/posts/${other.id}`);
  await signedIn.getByTestId("proposal-banner").getByRole("link", { name: "Review update" }).click();
  await expect(signedIn).toHaveURL(new RegExp(`/review/${other.id}$`));
  await signedIn.getByRole("button", { name: "Discard" }).first().click();
  await expect(signedIn).toHaveURL(/\/review$/);
  expect((await (await signedIn.request.get(`/v1/posts/${other.id}`)).json() as { markdown: string; proposal: unknown }))
    .toMatchObject({ proposal: null, markdown: expect.stringContaining("The speech model runs on your Mac.") });

  // An update proposed before the owner changed the live post cannot overwrite that change.
  const changed = await live();
  await propose(changed.id);
  expect((await signedIn.request.patch(`/v1/posts/${changed.id}`, { headers: { origin: baseURL! }, data: { imageAlt: "A Mac, as its owner described it." } })).status()).toBe(200);
  await signedIn.goto(`/review/${changed.id}`);
  await expect(signedIn.getByRole("alert").filter({ hasText: "The live post changed after this was proposed" })).toBeVisible();
  await expect(signedIn.getByRole("button", { name: "Accept update" }).first()).toBeDisabled();
});

test("CMS-027 the owner adds a title image above the headline, as in Ghost, and the preview shows it above the article", async ({ signedIn, draft }, testInfo) => {
  const post = await draft();
  await signedIn.goto(`/posts/${post.id}`);
  const field = signedIn.getByTestId("editor-title-image");
  // Without one, a strip above the headline offers it.
  await expect(field.getByRole("button", { name: "Add title image" })).toBeVisible();
  const [strip, heading] = [await field.boundingBox(), await signedIn.getByRole("textbox", { name: "Post title" }).boundingBox()];
  expect(strip!.y + strip!.height).toBeLessThanOrEqual(heading!.y);
  await signedIn.screenshot({ path: testInfo.outputPath("empty.png") });
  // An image in the wrong shape is named as such.
  const wide = await sharp({ create: { width: 1600, height: 400, channels: 3, background: "#7667d7" } }).png().toBuffer();
  await field.getByLabel("Add title image").setInputFiles({ name: "Banner.png", mimeType: "image/png", buffer: wide });
  await expect(field.getByRole("alert")).toHaveText("1600×400: a title image is 1200×630 or larger in that shape.");
  // Removed, then uploaded in the right shape, with its alt text on the line below.
  await field.hover();
  await field.getByRole("button", { name: "Remove title image" }).click();
  const title = await sharp({ create: { width: 1200, height: 630, channels: 3, background: "#5b47e0" } }).png().toBuffer();
  await field.getByLabel("Add title image").setInputFiles({ name: "Title Image.png", mimeType: "image/png", buffer: title });
  await field.getByRole("textbox", { name: "Alt text for title image" }).fill("A purple title image for the test article.");
  const picture = field.getByRole("img", { name: "A purple title image for the test article." });
  await expect(picture).toBeVisible();
  await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1200);
  await expect(field.getByRole("alert")).toHaveCount(0);
  const [image, below] = [await picture.boundingBox(), await signedIn.getByRole("textbox", { name: "Post title" }).boundingBox()];
  expect(image!.y + image!.height).toBeLessThanOrEqual(below!.y);
  await signedIn.screenshot({ path: testInfo.outputPath("title-image.png") });
  // The preview shows it above the article, as the website will.
  await signedIn.getByRole("button", { name: "Preview" }).click();
  const shown = signedIn.frameLocator("iframe[title=Preview]").locator(".article-title-image img");
  await expect(shown).toHaveAttribute("alt", "A purple title image for the test article.");
  await expect.poll(() => shown.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBeGreaterThan(0);
  await signedIn.keyboard.press("Escape");
  await expect.poll(async () => (await (await signedIn.request.get(`/v1/posts/${post.id}`)).json() as { image: string }).image)
    .toBe(`media/${post.slug}/title-image.png`);
  // A draft's thumbnail in the posts list is its title image, before the website has a card for it.
  await signedIn.goto("/");
  const thumbnail = signedIn.getByRole("listitem").filter({ has: signedIn.locator(`a[href="/posts/${post.id}"]`) }).locator("img").first();
  await expect(thumbnail).toHaveAttribute("src", /^\/v1\/media\/[0-9a-f]{64}\/thumbnail$/);
  await expect.poll(() => thumbnail.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(800);
});

test("CMS-028 a draft an agent wrote waits in Review, opens in its preview and leaves Review once approved", async ({ signedIn, baseURL }, testInfo) => {
  // An agent's CLI, signed in through /device.
  const device = `hush-cms on a ${testInfo.project.name} Mac ${crypto.randomUUID().slice(0, 8)}`;
  const { deviceCode, userCode } = await (await signedIn.request.post("/v1/auth/device", { data: { clientName: device } })).json() as { deviceCode: string; userCode: string };
  expect((await signedIn.request.post(`/v1/auth/device/${userCode}/approve`, { headers: { origin: baseURL! } })).status()).toBe(204);
  const { token } = await (await signedIn.request.post("/v1/auth/device/token", { data: { deviceCode } })).json() as { token: string };
  const slug = `agent-draft-${testInfo.project.name}-${Date.now().toString(36)}`;
  const written = validPost({ slug, keyword: slug.replaceAll("-", " ") });
  const created = await signedIn.request.post("/v1/posts", { data: written, headers: { authorization: `Bearer ${token}` } });
  expect(created.status()).toBe(201);
  const post = await created.json() as Post & { lastEditedBy: string };
  expect(post.lastEditedBy).toBe(`token:${device}`);

  await signedIn.goto("/review");
  const section = signedIn.getByRole("list", { name: "New articles to approve" });
  const row = section.getByRole("link").filter({ hasText: written.title }).filter({ has: signedIn.locator(`[href^="/posts/${post.id}"]`) }).or(section.locator(`a[href^="/posts/${post.id}"]`)).first();
  await expect(row).toContainText("wrote it");
  await row.click();
  // The draft opens in its preview, with Approve.
  const preview = signedIn.getByRole("dialog", { name: "Preview" });
  await expect(preview).toBeVisible();
  await preview.getByRole("button", { name: "Approve" }).click();
  await expect(preview.getByText("Approved")).toBeVisible();
  await signedIn.goto("/review");
  await expect(signedIn.locator(`a[href^="/posts/${post.id}"]`)).toHaveCount(0);
});

/** An agent's token, as hush-cms gets one through /device, and a writer of drafts with it. */
async function agent(page: Page, baseURL: string, name: string) {
  const { deviceCode, userCode } = await (await page.request.post("/v1/auth/device", { data: { clientName: name } })).json() as { deviceCode: string; userCode: string };
  expect((await page.request.post(`/v1/auth/device/${userCode}/approve`, { headers: { origin: baseURL } })).status()).toBe(204);
  const { token } = await (await page.request.post("/v1/auth/device/token", { data: { deviceCode } })).json() as { token: string };
  const headers = { authorization: `Bearer ${token}` };
  return {
    write: async (slug: string, overrides: Record<string, unknown> = {}) => {
      const created = await page.request.post("/v1/posts", { data: validPost({ slug, keyword: slug.replaceAll("-", " "), ...overrides }), headers });
      expect(created.status()).toBe(201);
      return await created.json() as Post & { title: string };
    },
    plan: async (id: string, publishAt: string | null) => expect((await page.request.put(`/v1/posts/${id}/go-live-plan`, { data: { publishAt }, headers })).status()).toBe(200),
    /** Any other call of the API, as the agent. */
    send: async (method: "POST" | "PUT", path: string, data: unknown) => {
      const response = await page.request.fetch(path, { method, data, headers });
      expect(response.status(), await response.text()).toBeLessThan(300);
      return await response.json() as Record<string, any>;
    },
  };
}

/** A change set an agent gathered: a new article and the update of a live post that links to it. */
async function changeSet(page: Page, baseURL: string, name: string, options: { clusterLinks?: string } = {}) {
  const writer = await agent(page, baseURL, `hush-cms set ${name} ${crypto.randomUUID().slice(0, 8)}`);
  const suffix = `${name}-${Date.now().toString(36)}`;
  // The pillar went live before, by the owner.
  const pillar = await writer.write(`pillar-${suffix}`);
  await page.request.post(`/v1/posts/${pillar.id}/publish`, { headers: { origin: baseURL } });
  const cluster = await writer.write(`cluster-${suffix}`, {
    markdown: validPost().markdown.replace("# How to dictate on a Mac without the cloud", "# Local speech to text on a Mac")
      .replace("## How does it work?", `${options.clusterLinks ? `Read [the draft](/blog/${options.clusterLinks}) first.\n\n` : ""}## How does it work?`),
  });
  const title = `Local speech to text cluster ${suffix}`;
  const set = await writer.send("POST", "/v1/sets", { title, note: "A new cluster article, and the pillar's link to it so readers find it.", publishAt: null });
  await writer.send("POST", `/v1/sets/${set.id}/members`, { postId: cluster.id });
  await writer.send("PUT", `/v1/posts/${pillar.id}/proposal`, {
    fields: {
      markdown: validPost().markdown.replace("## How does it work?", `Next, read [the cluster article](/blog/${cluster.slug}).\n\n## How does it work?`),
      imageAlt: "A Mac with a dictation waveform and the cluster's diagram.",
    },
    note: "Link the new cluster article.", setId: set.id,
  });
  return { set: set as { id: string }, title, pillar, cluster };
}

test("CMS-032 a change set waits in Review as one; its page shows every post with its check, links and preview, and one approval puts them live together", async ({ signedIn, baseURL }, testInfo) => {
  const { set, title, pillar, cluster } = await changeSet(signedIn, baseURL!, testInfo.project.name);

  // Review lists the set once; its posts do not wait on their own.
  await signedIn.goto("/review");
  const row = signedIn.getByRole("list", { name: "Change sets" }).locator(`a[href="/sets/${set.id}"]`);
  await expect(row).toContainText(title);
  await expect(row.getByTestId("set-line")).toContainText("1 new article and 1 update - go live together as soon as you approve them");
  await expect(signedIn.locator(`a[href^="/posts/${cluster.id}"]`)).toHaveCount(0);
  await expect(signedIn.locator(`a[href="/review/${pillar.id}"]`)).toHaveCount(0);
  await row.scrollIntoViewIfNeeded();
  await signedIn.screenshot({ path: testInfo.outputPath("review.png") });

  // A post of the set points to the set from its editor, never to a Publish of its own.
  await signedIn.goto(`/posts/${cluster.id}`);
  await expect(signedIn.getByTestId("set-banner")).toContainText(`This draft is part of the change set “${title}”.`);
  await expect(signedIn.getByRole("banner").getByRole("button", { name: "Publish", exact: true })).toHaveCount(0);
  await signedIn.getByTestId("set-banner").getByRole("link", { name: "Review set" }).click();
  await expect(signedIn).toHaveURL(new RegExp(`/sets/${set.id}$`));

  // The set: who proposed it and why, the combined result, and each post with its check and links.
  await expect(signedIn.getByRole("heading", { level: 1 })).toHaveText(title);
  await expect(signedIn.getByTestId("set-note")).toHaveText("A new cluster article, and the pillar's link to it so readers find it.");
  await expect(signedIn.getByTestId("set-status")).toContainText("Goes live as soon as you approve it");
  await expect(signedIn.getByTestId("set-checks")).toContainText("Ready to approve");
  const members = signedIn.getByTestId("set-member");
  await expect(members).toHaveCount(2);
  const clusterCard = members.filter({ hasText: "New article" });
  const pillarCard = members.filter({ hasText: "Update to a live post" });
  await expect(clusterCard.getByTestId("member-check")).toHaveText("Meets the article contract inside the set");
  await expect(pillarCard.getByTestId("member-links")).toContainText("Links to Local speech to text on a Mac");
  await expect(clusterCard.getByTestId("member-links")).toContainText("Linked from How to dictate on a Mac without the cloud");
  await expect(clusterCard.frameLocator("iframe[title=Preview]").getByRole("heading", { level: 1 })).toHaveText("Local speech to text on a Mac");
  // The update: its changed field and lines, and the article before and after.
  await expect(pillarCard.getByTestId("proposal-field")).toContainText("Image alt text");
  await expect(pillarCard.getByTestId("proposal-diff").locator('[data-diff="add"]').filter({ hasText: "Next, read" })).toContainText(`Next, read [the cluster article](/blog/${cluster.slug}).`);
  await signedIn.evaluate(() => Promise.allSettled(document.getAnimations().map((animation) => animation.finished)));
  await signedIn.screenshot({ path: testInfo.outputPath("set.png"), fullPage: true });
  await pillarCard.getByRole("tab", { name: "Before" }).click();
  await expect(pillarCard.frameLocator("iframe[title=Preview]").locator("body")).toContainText("The speech model runs on your Mac.");
  await expect(pillarCard.frameLocator("iframe[title=Preview]").locator("body")).not.toContainText("Next, read");
  await pillarCard.getByRole("tab", { name: "After" }).click();
  await expect(pillarCard.frameLocator("iframe[title=Preview]").getByRole("link", { name: "the cluster article" })).toBeVisible();

  // One approval, confirmed once, puts both live together.
  await signedIn.getByRole("button", { name: "Approve and publish the set" }).filter({ visible: true }).click();
  const confirm = signedIn.getByRole("alertdialog", { name: "Publish 2 posts together?" });
  await expect(confirm).toContainText("next site build");
  await signedIn.screenshot({ path: testInfo.outputPath("confirm.png") });
  await confirm.getByRole("button", { name: "Yes, publish" }).click();
  await expect(signedIn).toHaveURL(/\/review$/);
  await expect(signedIn.getByText(`Published 2 posts of “${title}” together. Readers see them with the next site build.`)).toBeVisible();
  expect(await statusOf(signedIn, cluster.id)).toBe("published");
  const updated = await (await signedIn.request.get(`/v1/posts/${pillar.id}`)).json() as { proposal: unknown; changeSet: unknown; markdown: string };
  expect(updated).toMatchObject({ proposal: null, changeSet: null, markdown: expect.stringContaining(`(/blog/${cluster.slug})`) });
  await expect(signedIn.locator(`a[href="/sets/${set.id}"]`)).toHaveCount(0);
});

test("CMS-032 a set whose posts do not all meet the contract says why and cannot be approved", async ({ signedIn, baseURL }, testInfo) => {
  const outside = await agent(signedIn, baseURL!, `hush-cms outside ${crypto.randomUUID().slice(0, 8)}`);
  const draft = await outside.write(`outside-${testInfo.project.name}-${Date.now().toString(36)}`);
  const { set } = await changeSet(signedIn, baseURL!, `blocked-${testInfo.project.name}`, { clusterLinks: draft.slug });
  await signedIn.goto(`/sets/${set.id}`);
  const checks = signedIn.getByTestId("set-checks");
  await expect(checks).toContainText("Not ready to approve");
  await expect(checks).toContainText(`internal link /blog/${draft.slug} points to ${draft.slug}, which is not live yet (a draft)`);
  await expect(signedIn.getByRole("button", { name: "Approve and publish the set" }).filter({ visible: true })).toBeDisabled();
  await signedIn.evaluate(() => Promise.allSettled(document.getAnimations().map((animation) => animation.finished)));
  await signedIn.screenshot({ path: testInfo.outputPath("blocked.png") });
});

test("CMS-034 an update or a set linking to a scheduled post is approved at once and waits for it, saying what for", async ({ signedIn, baseURL }, testInfo) => {
  const writer = await agent(signedIn, baseURL!, `hush-cms waits ${testInfo.project.name} ${crypto.randomUUID().slice(0, 8)}`);
  const suffix = `${testInfo.project.name}-${Date.now().toString(36)}`;
  // The owner scheduled a new article for tomorrow, 21:00 UTC.
  const at = new Date();
  at.setUTCDate(at.getUTCDate() + 1);
  at.setUTCHours(21, 0, 0, 0);
  const scheduled = await writer.write(`scheduled-${suffix}`);
  expect((await signedIn.request.post(`/v1/posts/${scheduled.id}/schedule`, { headers: { origin: baseURL! }, data: { publishedAt: at.toISOString() } })).status()).toBe(200);
  const wait = `waits for ${scheduled.slug}, goes live ${at.toISOString().slice(0, 16).replace("T", " ")} UTC`;

  // An agent proposes a link to it in a live post, which the CMS accepts.
  const live = await writer.write(`linking-${suffix}`);
  expect((await signedIn.request.post(`/v1/posts/${live.id}/publish`, { headers: { origin: baseURL! } })).status()).toBe(200);
  await writer.send("PUT", `/v1/posts/${live.id}/proposal`, {
    fields: { markdown: validPost().markdown.replace("## How does it work?", `Next, read [the new article](/blog/${scheduled.slug}).\n\n## How does it work?`) },
    note: "Link the article going live tomorrow.",
  });
  await signedIn.goto(`/review/${live.id}`);
  await expect(signedIn.getByTestId("proposal-waits")).toContainText(wait);
  await signedIn.getByRole("button", { name: "Approve update" }).filter({ visible: true }).click();
  const confirm = signedIn.getByRole("alertdialog", { name: "Approve the update?" });
  await expect(confirm).toContainText("as soon as the posts it links to are live");
  await confirm.getByRole("button", { name: "Yes, approve" }).click();
  await expect(signedIn).toHaveURL(/\/review$/);
  await expect(signedIn.getByText(/^Approved the update to “.+”\. It goes live once the posts it links to are live\.$/)).toBeVisible();
  // Review keeps it in its list, approved and waiting, without counting it as waiting for the owner.
  const row = signedIn.getByRole("list", { name: "Updates to review" }).locator(`a[href="/review/${live.id}"]`);
  await expect(row.getByTestId("update-line")).toHaveText(`Approved, ${wait}`);
  await row.scrollIntoViewIfNeeded();
  await signedIn.evaluate(() => Promise.allSettled(document.getAnimations().map((animation) => animation.finished)));
  await signedIn.screenshot({ path: testInfo.outputPath("review.png") });
  await row.click();
  await expect(signedIn.getByTestId("proposal-approved")).toContainText(wait);
  await expect(signedIn.getByRole("button", { name: "Approve update" })).toHaveCount(0);
  await signedIn.evaluate(() => Promise.allSettled(document.getAnimations().map((animation) => animation.finished)));
  await signedIn.screenshot({ path: testInfo.outputPath("approved-update.png"), fullPage: true });
  await signedIn.goto(`/posts/${live.id}`);
  await expect(signedIn.getByTestId("proposal-banner")).toContainText(`You approved an update to this post: it goes live once the posts it links to are live. ${wait}`);
  // Readers still see the post as it was.
  expect((await (await signedIn.request.get(`/v1/posts/${live.id}`)).json() as { markdown: string }).markdown).not.toContain(scheduled.slug);

  // A set to go live when approved whose new article links to it: approved at once, waiting for it.
  const { set } = await changeSet(signedIn, baseURL!, `waits-${testInfo.project.name}`, { clusterLinks: scheduled.slug });
  await signedIn.goto(`/sets/${set.id}`);
  await expect(signedIn.getByTestId("set-checks")).toContainText("Ready to approve");
  await expect(signedIn.getByTestId("set-checks")).toContainText(wait);
  await signedIn.getByRole("button", { name: "Approve, goes live after linked posts" }).filter({ visible: true }).click();
  await signedIn.getByRole("alertdialog", { name: "Approve the set?" }).getByRole("button", { name: "Yes, approve" }).click();
  await expect(signedIn).toHaveURL(/\/review$/);
  const setRow = signedIn.getByRole("list", { name: "Change sets" }).locator(`a[href="/sets/${set.id}"]`);
  await expect(setRow.getByTestId("set-line")).toHaveText(`Approved, ${wait}`);
  await signedIn.goto(`/sets/${set.id}`);
  await expect(signedIn.getByTestId("set-status")).toContainText("Approved, goes live once the posts it links to are live");
  await expect(signedIn.getByTestId("set-approved")).toContainText(wait);
  await signedIn.evaluate(() => Promise.allSettled(document.getAnimations().map((animation) => animation.finished)));
  await signedIn.screenshot({ path: testInfo.outputPath("approved-set.png") });
});

test("CMS-035 an approved update or set that can no longer go live says it failed and the CMS stopped trying; the owner approves it again", async ({ signedIn, baseURL }, testInfo) => {
  const writer = await agent(signedIn, baseURL!, `hush-cms fails ${testInfo.project.name} ${crypto.randomUUID().slice(0, 8)}`);
  const suffix = `${testInfo.project.name}-${Date.now().toString(36)}`;
  const owner = { headers: { origin: baseURL! } };
  const later = () => new Date(Date.now() + 3 * 3600_000).toISOString();
  const scheduled = await writer.write(`failing-target-${suffix}`);
  expect((await signedIn.request.post(`/v1/posts/${scheduled.id}/schedule`, { ...owner, data: { publishedAt: later() } })).status()).toBe(200);
  const live = await writer.write(`failing-linking-${suffix}`);
  expect((await signedIn.request.post(`/v1/posts/${live.id}/publish`, owner)).status()).toBe(200);
  const proposal = await writer.send("PUT", `/v1/posts/${live.id}/proposal`, {
    fields: { markdown: validPost().markdown.replace("## How does it work?", `Next, read [the new article](/blog/${scheduled.slug}).\n\n## How does it work?`) },
    note: "Link the article going live later.",
  }) as { proposal: { contentHash: string } };
  expect((await signedIn.request.post(`/v1/posts/${live.id}/proposal/apply`, { ...owner, data: { contentHash: proposal.proposal.contentHash } })).status()).toBe(200);
  const { set } = await changeSet(signedIn, baseURL!, `fails-${testInfo.project.name}`, { clusterLinks: scheduled.slug });
  const hash = (await (await signedIn.request.get(`/v1/sets/${set.id}`)).json() as { hash: string }).hash;
  expect((await signedIn.request.post(`/v1/sets/${set.id}/approve`, { ...owner, data: { hash } })).status()).toBe(200);

  // The owner takes the linked article back to a draft: the scheduler keeps trying for 30 minutes, then both fail.
  expect((await signedIn.request.post(`/v1/posts/${scheduled.id}/unpublish`, owner)).status()).toBe(200);
  expect((await signedIn.request.post("/__e2e/scheduler-round")).status()).toBe(200);
  await signedIn.goto(`/review/${live.id}`);
  await expect(signedIn.getByTestId("proposal-refusal")).toContainText("Approved, but it cannot go live yet");
  await expect(signedIn.getByTestId("proposal-refusal")).toContainText("tries again every minute for 30 minutes");
  expect((await signedIn.request.post("/__e2e/scheduler-round?grace=over")).status()).toBe(200);
  await signedIn.goto("/review");
  const row = signedIn.getByRole("list", { name: "Updates to review" }).locator(`a[href="/review/${live.id}"]`);
  await expect(row.getByTestId("update-line")).toContainText("Failed, the CMS stopped trying:");
  await row.click();
  await expect(signedIn.getByTestId("proposal-refusal")).toContainText("Failed: it could not go live as approved");
  await expect(signedIn.getByTestId("proposal-refusal")).toContainText("The CMS stopped trying");
  await signedIn.evaluate(() => Promise.allSettled(document.getAnimations().map((animation) => animation.finished)));
  await signedIn.screenshot({ path: testInfo.outputPath("failed-update.png"), fullPage: true });

  // Scheduled again, the owner approves it again: it waits once more.
  expect((await signedIn.request.post(`/v1/posts/${scheduled.id}/schedule`, { ...owner, data: { publishedAt: later() } })).status()).toBe(200);
  await signedIn.getByRole("button", { name: "Approve again" }).filter({ visible: true }).click();
  const confirm = signedIn.getByRole("alertdialog", { name: "Approve the update again?" });
  await expect(confirm).toContainText("The CMS checks it again now");
  await confirm.getByRole("button", { name: "Yes, approve again" }).click();
  await expect(signedIn.getByText(/^Approved again the update to “.+”\. It goes live once the posts it links to are live\.$/)).toBeVisible();
  await signedIn.goto(`/review/${live.id}`);
  await expect(signedIn.getByTestId("proposal-approved")).toContainText(`waits for ${scheduled.slug}`);

  // The set says the same, with Try again.
  await signedIn.goto(`/sets/${set.id}`);
  await expect(signedIn.getByTestId("set-status")).toContainText("Failed: it could not go live as approved");
  await expect(signedIn.getByTestId("set-refusal")).toContainText("Failed: it could not go live as approved");
  await expect(signedIn.getByTestId("set-refusal")).toContainText("The CMS stopped trying");
  await signedIn.evaluate(() => Promise.allSettled(document.getAnimations().map((animation) => animation.finished)));
  await signedIn.screenshot({ path: testInfo.outputPath("failed-set.png"), fullPage: true });
  // Its linked article is scheduled again (above): trying it again makes it wait once more, which is no error.
  await signedIn.getByRole("button", { name: "Try again" }).filter({ visible: true }).click();
  await expect(signedIn.getByText(/waits again: it goes live once the posts it links to are live\.$/)).toBeVisible();
  await expect(signedIn.getByTestId("set-status")).toContainText("Approved, goes live once the posts it links to are live");
  await expect(signedIn.getByTestId("set-refusal")).toHaveCount(0);
  await expect(signedIn.locator("p[role=alert]")).toHaveCount(0);
});

test("CMS-030 an agent's go-live plan shows in Review and on Approve, which carries it out; the owner changes it or approves without it", async ({ signedIn, baseURL }, testInfo) => {
  const writer = await agent(signedIn, baseURL!, `hush-cms on a ${testInfo.project.name} Mac ${crypto.randomUUID().slice(0, 8)}`);
  const slug = (name: string) => `${name}-${testInfo.project.name}-${Date.now().toString(36)}`;
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(8, 0, 0, 0);
  const post = await writer.write(slug("planned"));
  await writer.plan(post.id, tomorrow.toISOString());

  // Review shows the plan with the draft, and Approve says what it will do.
  await signedIn.goto("/review");
  const row = signedIn.getByRole("list", { name: "New articles to approve" }).locator(`a[href^="/posts/${post.id}"]`);
  await expect(row.getByTestId("plan-line")).toContainText(/Goes live \d+ \w{3} \d{4} at 08:00 once you approve it - planned by hush-cms on a/);
  await row.scrollIntoViewIfNeeded();
  await signedIn.evaluate(() => Promise.allSettled(document.getAnimations().map((animation) => animation.finished)));
  await signedIn.screenshot({ path: testInfo.outputPath("review.png") });
  await row.click();
  const preview = signedIn.getByRole("dialog", { name: "Preview" });
  const approve = preview.getByTestId("approve-with-plan");
  await expect(approve).toHaveAccessibleName(/^Approve, goes live \d+ \w{3} at 08:00$/);
  await expect(preview.getByTestId("plan-note")).toContainText("once you approve it");
  await expect(signedIn.frameLocator("iframe[title=Preview]").getByRole("heading", { name: "How does it work?" })).toBeVisible();
  // With a plan, Approve is the way live: Publish stays in the editor.
  await expect(preview.getByRole("button", { name: "Publish", exact: true })).toHaveCount(0);
  await signedIn.evaluate(() => Promise.allSettled(document.getAnimations().map((animation) => animation.finished)));
  await signedIn.screenshot({ path: testInfo.outputPath("preview-planned.png") });
  // The narrowest phones still fit Close and the split Approve.
  if (testInfo.project.name === "mobile") {
    const size = signedIn.viewportSize()!;
    await signedIn.setViewportSize({ width: 320, height: size.height });
    await expect(approve).toBeInViewport({ ratio: 1 });
    await signedIn.screenshot({ path: testInfo.outputPath("preview-planned-320.png") });
    await signedIn.setViewportSize(size);
  }

  // The owner changes the plan: publish as soon as approved.
  await preview.getByRole("button", { name: "Approval options" }).click();
  await signedIn.getByRole("menuitem", { name: "Change go-live…" }).click();
  const dialog = signedIn.getByTestId("go-live-plan-dialog");
  await expect(dialog.getByLabel("Go-live time")).toHaveValue("08:00");
  await signedIn.evaluate(() => Promise.allSettled(document.getAnimations().map((animation) => animation.finished)));
  await signedIn.screenshot({ path: testInfo.outputPath("plan-dialog.png") });
  await dialog.getByLabel("Publish as soon as I approve").check();
  await dialog.getByRole("button", { name: "Save plan" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(approve).toHaveAccessibleName("Approve and publish");
  await signedIn.evaluate(() => Promise.allSettled(document.getAnimations().map((animation) => animation.finished)));
  await signedIn.screenshot({ path: testInfo.outputPath("preview-publish.png") });

  // Approving carries it out: the post is live, and the posts list celebrates it.
  await approve.click();
  await expect(signedIn).toHaveURL(/\/$/);
  await expect(signedIn.getByRole("dialog").filter({ hasText: "Boom! It’s out there." })).toBeVisible();
  expect(await statusOf(signedIn, post.id)).toBe("published");
  const history = await (await signedIn.request.get(`/v1/audit?postId=${post.id}&limit=20`)).json() as { entries: Array<{ action: string; actor: string }> };
  expect(history.entries.map((entry) => entry.action)).toEqual(expect.arrayContaining(["post.go_live_planned", "post.approved", "post.published", "post.go_live_applied"]));

  // Approve only: the plan stays, nothing goes live.
  const kept = await writer.write(slug("kept"));
  await writer.plan(kept.id, null);
  // The editor's publish flow names the plan and starts from it.
  await signedIn.goto(`/posts/${kept.id}`);
  await signedIn.getByRole("banner").getByRole("button", { name: "Publish", exact: true }).click();
  const flow = signedIn.getByRole("dialog", { name: "Publish" });
  await expect(flow.getByTestId("publish-plan")).toContainText("planned it to publish as soon as you approve it.");
  await signedIn.evaluate(() => Promise.allSettled(document.getAnimations().map((animation) => animation.finished)));
  await signedIn.screenshot({ path: testInfo.outputPath("publish-flow.png") });
  await signedIn.keyboard.press("Escape");
  await expect(flow).toHaveCount(0);
  await signedIn.goto(`/posts/${kept.id}?review=true`);
  await preview.getByRole("button", { name: "Approval options" }).click();
  await signedIn.getByRole("menuitem", { name: "Approve only, without going live" }).click();
  await expect(preview.getByText("Approved", { exact: true })).toBeVisible();
  expect(await statusOf(signedIn, kept.id)).toBe("draft");
});

test("CMS-030 a plan the CMS cannot carry out leaves the draft approved and says why, in the preview and in Review", async ({ signedIn, baseURL }, testInfo) => {
  const writer = await agent(signedIn, baseURL!, `hush-cms refused ${testInfo.project.name} ${crypto.randomUUID().slice(0, 8)}`);
  const suffix = `${testInfo.project.name}-${Date.now().toString(36)}`;
  const linked = await writer.write(`unplanned-${suffix}`);
  const post = await writer.write(`refused-${suffix}`, {
    markdown: validPost().markdown.replace("## How does it work?", `Start with [the first part](/blog/${linked.slug}).\n\n## How does it work?`),
  });
  await writer.plan(post.id, null);
  await signedIn.goto(`/posts/${post.id}?review=true`);
  const preview = signedIn.getByRole("dialog", { name: "Preview" });
  await preview.getByTestId("approve-with-plan").click();
  await expect(preview.getByTestId("plan-refusal")).toContainText(`internal link /blog/${linked.slug} points to ${linked.slug}, which is not live yet (a draft)`);
  await expect(preview.getByText("Approved", { exact: true })).toBeVisible();
  await signedIn.evaluate(() => Promise.allSettled(document.getAnimations().map((animation) => animation.finished)));
  await signedIn.screenshot({ path: testInfo.outputPath("refused.png") });
  expect(await statusOf(signedIn, post.id)).toBe("draft");
  // Review keeps it, saying why it is not live.
  await signedIn.goto("/review");
  await expect(signedIn.locator(`a[href^="/posts/${post.id}"]`).getByTestId("plan-line")).toContainText("Approved, but it could not go live");
});

test("CMS-031 a just-published post shows its title image until the website has built its card, and says it is going live", async ({ signedIn, draft, baseURL }, testInfo) => {
  const post = await draft({ image: "" });
  const title = await sharp({ create: { width: 1200, height: 630, channels: 3, background: "#5b47e0" } }).png().toBuffer();
  expect((await signedIn.request.put(`/v1/posts/${post.id}/media/title.png`, { data: title, headers: { "content-type": "image/png" } })).status()).toBe(200);
  expect((await signedIn.request.patch(`/v1/posts/${post.id}`, { data: { image: `media/${post.slug}/title.png` } })).status()).toBe(200);
  expect((await signedIn.request.post(`/v1/posts/${post.id}/publish`, { headers: { origin: baseURL! } })).status()).toBe(200);
  // The website has not built the card yet.
  let built = false;
  await signedIn.route(`https://clemii.com/blog/covers/${post.slug}-*`, (route) => built ? route.fallback() : route.fulfill({ status: 404 }));
  await signedIn.goto("/");
  const row = signedIn.getByRole("main").getByRole("listitem").filter({ has: signedIn.locator(`a[href="/posts/${post.id}"]`) });
  await row.scrollIntoViewIfNeeded();
  await expect(row.getByTestId("going-live")).toHaveText("Going live on clemii.com…");
  const fallback = row.locator('img[data-cover="fallback"]');
  await expect(fallback).toHaveAttribute("src", /^\/v1\/media\/[0-9a-f]{64}\/thumbnail$/);
  await expect.poll(() => fallback.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBe(800);
  await expect(fallback).toHaveCSS("opacity", "1");
  await signedIn.screenshot({ path: testInfo.outputPath("going-live.png") });
  // The editor does not link to the page that is not there yet.
  await signedIn.goto(`/posts/${post.id}`);
  await expect(status(signedIn)).toHaveText("Published - going live on clemii.com…");
  await expect(status(signedIn).getByRole("link")).toHaveCount(0);
  // Once the website has built it, the row shows its card.
  built = true;
  await signedIn.goto("/");
  // The list loads covers lazily, as they come into view.
  await row.scrollIntoViewIfNeeded();
  const cover = row.locator('img[data-cover="cover"]');
  await expect.poll(() => cover.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0), { timeout: 25_000 }).toBe(true);
});

test("the admin runs under its Content Security Policy without violations", async ({ signedIn, draft }) => {
  const violations: string[] = [];
  signedIn.on("console", (message) => { if (/Content.Security.Policy|Refused to/i.test(message.text())) violations.push(message.text()); });
  const post = await draft();
  // The posts list loads thumbnails from the website.
  await signedIn.goto("/");
  const thumbnail = signedIn.locator('main li img[src^="http"]').first();
  await thumbnail.scrollIntoViewIfNeeded();
  await expect.poll(() => thumbnail.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(800);
  const response = await signedIn.goto(`/posts/${post.id}`);
  expect(response!.headers()["content-security-policy"]).toContain("script-src 'self'");
  await expect(article(signedIn)).toBeVisible();
  await signedIn.getByRole("button", { name: "Preview" }).click();
  await expect(signedIn.frameLocator("iframe[title=Preview]").getByRole("heading", { level: 1 })).toBeVisible();
  // The analytics page draws its charts (Recharts) under the same policy.
  const { posts } = await (await signedIn.request.get("/v1/posts?status=published")).json() as { posts: Array<Post & { slug: string }> };
  await signedIn.goto(`/posts/${posts.find((live) => live.slug === "dictate-without-cloud")!.id}/analytics`);
  await expect(signedIn.getByRole("img", { name: /chart/i }).or(signedIn.locator(".recharts-surface")).first()).toBeVisible();
  expect(violations).toEqual([]);
});

test("the admin never scrolls sideways, also on a phone", async ({ signedIn, draft }) => {
  const post = await draft();
  for (const path of ["/", `/posts/${post.id}`]) {
    await signedIn.goto(path);
    await signedIn.waitForLoadState("networkidle");
    expect(await signedIn.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
});

test("CMS-026 an admin open across a deploy loads the new version instead of failing", async ({ signedIn, draft, browserName }) => {
  const post = await draft();
  // A file of an earlier build is gone after a deploy: the CMS answers 404, never the app's page.
  const stale = await signedIn.request.get("/assets/index-0ld8uild.js");
  expect(stale.status()).toBe(404);
  expect(stale.headers()["content-type"] ?? "").not.toContain("text/html");

  // WebKit keeps the simulated 404 in memory under the same name across the
  // reload; a real deploy names its scripts anew, so this half runs in Chromium.
  test.skip(browserName === "webkit", "the simulated deploy reuses file names");
  await signedIn.goto("/");
  await expect(signedIn.getByRole("heading", { name: "Posts", exact: true })).toBeVisible();
  // The deploy: the scripts this page knows are gone until it loads the new build.
  let deployed = true;
  signedIn.on("request", (request) => { if (request.isNavigationRequest() && request.frame() === signedIn.mainFrame()) deployed = false; });
  await signedIn.route("**/assets/*.js", (route) => (deployed ? route.fulfill({ status: 404, headers: { "cache-control": "no-store" }, body: "Not found." }) : route.continue()));
  // The admin's page names the new build's script, which is how the open admin learns of the deploy.
  await signedIn.route((url) => url.pathname === "/", async (route) => {
    if (!deployed || route.request().isNavigationRequest()) return route.continue();
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replace(/\/assets\/index-[\w-]+\.js/, "/assets/index-n3wbu1ld.js") });
  });
  await signedIn.locator(`a[href="/posts/${post.id}"][aria-label^="Edit"]`).click();
  await expect(signedIn).toHaveURL(new RegExp(`/posts/${post.id}$`));
  await expect(signedIn.getByRole("textbox", { name: "Post title" })).toBeVisible({ timeout: 15_000 });
  await expect(signedIn.getByText("Something went wrong!")).toHaveCount(0);
});

test("CMS-026 leaving the admin while a screen still loads goes where the owner went, never back", async ({ signedIn, draft }) => {
  const post = await draft();
  await signedIn.goto("/");
  await expect(signedIn.getByRole("heading", { name: "Posts", exact: true })).toBeVisible();
  // The editor's scripts are still on their way when the owner leaves for another address. The
  // browser cancels them as the page goes, which is no sign of a deploy: the admin must not reload.
  let loading = true;
  await signedIn.route("**/assets/*.js", (route) => { if (!loading) void route.continue(); });
  await signedIn.locator(`a[href="/posts/${post.id}"][aria-label^="Edit"]`).click();
  await expect(signedIn).toHaveURL(new RegExp(`/posts/${post.id}$`));
  loading = false;
  await signedIn.goto("/settings");
  await expect(signedIn.getByTestId("integrations")).toBeVisible();
  expect(new URL(signedIn.url()).pathname).toBe("/settings");
});
