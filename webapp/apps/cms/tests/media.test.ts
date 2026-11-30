// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// CMS media journeys (docs/user-journeys/cms.md) through the HTTP API.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { sql } from "drizzle-orm";
import { createApp } from "../src/app";
import { exportSite } from "../src/site/export";
import { LocalObjectStore } from "../src/storage/object-store";
import { createTestDatabase, serverUrl } from "./database";
import { credentials, ownerSession, validPost } from "./fixtures";

export const png = (width: number, height = 400) =>
  sharp({ create: { width, height, channels: 3, background: "#4a6fa5" } }).png().toBuffer();

describe.skipIf(!serverUrl)("CMS media", () => {
  let database: Awaited<ReturnType<typeof createTestDatabase>>;
  let app: ReturnType<typeof createApp>;
  let store: LocalObjectStore;
  let token = "";

  beforeAll(async () => {
    database = await createTestDatabase();
    store = new LocalObjectStore(await mkdtemp(join(tmpdir(), "hush-cms-media-")));
    app = createApp({ db: database.db, media: store });
    token = await ownerSession(database.db);
  });
  afterAll(async () => { await database?.drop(); });

  const call = (method: string, path: string, body?: RequestInit["body"], type = "application/json") => app.request(path, {
    method, body, headers: { ...credentials(token), ...(body ? { "content-type": type } : {}) },
  });
  const read = (response: Response) => response.json() as Promise<Record<string, any>>;

  test("CMS-MEDIA-001 publishes an article with its image as responsive WebP", async () => {
    const markdown = validPost().markdown.replace("## How does it work?",
      '![The Dictation settings on a Mac](media/with-image/dictation-settings.png "Our test Mac")\n\n## How does it work?');
    const post = await read(await call("POST", "/v1/posts", JSON.stringify(validPost({ slug: "with-image", keyword: "with image", markdown }))));
    const missing = await read(await call("POST", `/v1/posts/${post.id}/publish`));
    expect(missing.error.problems).toContain('image "media/with-image/dictation-settings.png" does not exist');

    const upload = await call("PUT", `/v1/posts/${post.id}/media/dictation-settings.png`, await png(1600), "image/png");
    expect(upload.status).toBe(200);
    expect(await read(upload)).toMatchObject({ name: "dictation-settings.png", width: 1600, height: 400, contentType: "image/png" });

    const published = await read(await call("POST", `/v1/posts/${post.id}/publish`));
    expect(published.status).toBe("published");
    const html: string = published.rendition.html;
    expect(html).toContain("<figure>");
    expect(html).toContain('alt="The Dictation settings on a Mac"');
    const paths = [...html.matchAll(/\/blog\/media\/[a-z0-9-]+\.webp/g)].map((match) => match[0]);
    expect(paths.some((path) => path.endsWith("-680.webp"))).toBe(true);
    expect(paths.some((path) => path.endsWith("-1360.webp"))).toBe(true);
    for (const path of new Set(paths)) {
      const bytes = await store.get(path.slice(1));
      expect(bytes, path).toBeDefined();
      const { format, width } = await sharp(bytes!).metadata();
      expect(format).toBe("webp");
      expect(path.endsWith(`-${width}.webp`)).toBe(true);
    }
  });

  test("CMS-MEDIA-002 refuses files that are not what they claim to be", async () => {
    const post = await read(await call("POST", "/v1/posts", JSON.stringify(validPost({ slug: "bad-media", keyword: "bad media" }))));
    const cases: Array<[string, RequestInit["body"], string, string]> = [
      ["Bad Name.png", await png(800), "image/png", "invalid_name"],
      ["shot.png", await png(800), "image/jpeg", "invalid_type"],
      ["shot.png", new TextEncoder().encode("<svg></svg>"), "image/png", "unreadable_image"],
    ];
    for (const [name, body, type, code] of cases) {
      const response = await call("PUT", `/v1/posts/${post.id}/media/${encodeURIComponent(name)}`, body, type);
      expect(response.status, code).toBe(422);
      expect((await read(response)).error.code).toBe(code);
    }
    const tooLarge = await call("PUT", `/v1/posts/${post.id}/media/huge.png`, new Uint8Array(10 * 1024 * 1024 + 1), "image/png");
    expect(tooLarge.status).toBe(413);
    expect((await read(await call("GET", `/v1/posts/${post.id}/media`))).media).toEqual([]);
  });

  test("CMS-MEDIA-003 publishes an article with a title image, the website's picture above it and its preview", async () => {
    const created = await read(await call("POST", "/v1/posts", JSON.stringify(validPost({ slug: "with-title-image", keyword: "with title image", image: "media/with-title-image/title.png" }))));
    expect(created.image).toBe("media/with-title-image/title.png");
    // Not uploaded yet, then the wrong shape: the contract says what a title image is.
    expect((await read(await call("POST", `/v1/posts/${created.id}/publish`))).error.problems).toContain('image "media/with-title-image/title.png" does not exist');
    await call("PUT", `/v1/posts/${created.id}/media/title.png`, await png(1600), "image/png");
    expect((await read(await call("POST", `/v1/posts/${created.id}/publish`))).error.problems)
      .toContain('image "media/with-title-image/title.png" is 1600x400; a title image is 1200x630 or larger in that shape');
    await call("PUT", `/v1/posts/${created.id}/media/title.png`, await png(2400, 1260), "image/png");

    const preview = await read(await call("POST", `/v1/posts/${created.id}/preview`, JSON.stringify({})));
    expect(preview.rendition.titleImage).toMatchObject({ width: 2400, height: 1260, alt: validPost().imageAlt, sizes: expect.any(String) });
    expect(preview.rendition.titleImage.srcset).toMatch(/^\/blog\/media\/with-title-image-title-[a-f0-9]{10}-680\.webp 680w, \S+-1360\.webp 1360w$/);
    const published = await read(await call("POST", `/v1/posts/${created.id}/publish`));
    expect(published.status).toBe("published");
    // A change that does not name the title image keeps it.
    const edited = await read(await call("PATCH", `/v1/posts/${created.id}`, JSON.stringify({ imageAlt: "A Mac with a dictation waveform, edited." })));
    expect(edited.image).toBe("media/with-title-image/title.png");
    // The website gets the field with the post's file and image.
    const file = (await exportSite(database.db)).files.find((entry) => entry.path === "en/with-title-image.md")!;
    expect(file.markdown).toContain('image: "media/with-title-image/title.png"');
    expect(file.media.map((entry) => entry.path)).toContain("en/media/with-title-image/title.png");

    // Without a title image the file carries no image field, as before title images existed.
    const plain = await read(await call("POST", "/v1/posts", JSON.stringify(validPost({ slug: "no-title-image", keyword: "no title image" }))));
    expect(plain.image).toBe("");
    await call("POST", `/v1/posts/${plain.id}/publish`);
    expect((await exportSite(database.db)).files.find((entry) => entry.path === "en/no-title-image.md")!.markdown).not.toContain("\nimage:");
  });

  test("CMS-MEDIA-004 a published post keeps its title image's thumbnail and says whether the website serves it yet", async () => {
    // As production runs: the CMS knows the website, whose cards it gives as covers.
    const site = createApp({ db: database.db, media: store }, { siteUrl: "https://clemii.com" });
    const as = (method: string, path: string, body?: RequestInit["body"], type = "application/json") => site.request(path, {
      method, body, headers: { ...credentials(token), ...(body ? { "content-type": type } : {}) },
    });
    const created = await read(await as("POST", "/v1/posts", JSON.stringify(validPost({ slug: "thumbnail-post", keyword: "thumbnail post", image: "media/thumbnail-post/title.png" }))));
    expect([created.thumbnail, created.onSite]).toEqual([null, null]);
    const { sha256 } = await read(await as("PUT", `/v1/posts/${created.id}/media/title.png`, await png(2400, 1260), "image/png"));
    const draft = await read(await as("GET", `/v1/posts/${created.id}`));
    expect(draft.thumbnail).toBe(`/v1/media/${sha256}/thumbnail`);
    expect(draft.cover).toBe(draft.thumbnail);

    // A small WebP, made once and kept.
    const thumbnail = await as("GET", draft.thumbnail);
    expect([thumbnail.status, thumbnail.headers.get("content-type")]).toEqual([200, "image/webp"]);
    expect(await sharp(new Uint8Array(await thumbnail.arrayBuffer())).metadata()).toMatchObject({ format: "webp", width: 800, height: 420 });
    expect((await as("GET", `/v1/media/${"0".repeat(64)}/thumbnail`)).status).toBe(404);

    // Published, the cover is the website's card, which it builds minutes later: the thumbnail stays to show meanwhile.
    const published = await read(await as("POST", `/v1/posts/${created.id}/publish`));
    expect(published.cover).toMatch(/^https:\/\/clemii\.com\/blog\/covers\/thumbnail-post-[a-f0-9]+-card\.webp$/);
    expect([published.thumbnail, published.onSite]).toEqual([draft.thumbnail, false]);
    // The scheduler sees the website serve the revision that published it (site/deploy.ts).
    await database.db.execute(sql`update site_state set notified_revision = revision`);
    expect((await read(await as("GET", `/v1/posts/${created.id}`))).onSite).toBe(true);
    // An edit to the live post leaves it served.
    const edited = await read(await as("PATCH", `/v1/posts/${created.id}`, JSON.stringify({ imageAlt: "A Mac with a dictation waveform, edited again." })));
    expect(edited.onSite).toBe(true);
    // Without the website's address the CMS cannot tell.
    expect((await read(await call("GET", `/v1/posts/${created.id}`))).onSite).toBeNull();
  });
});
