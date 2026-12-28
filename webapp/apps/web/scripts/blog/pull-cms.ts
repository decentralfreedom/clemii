// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Writes the CMS's published posts into a content directory in the hush-seo
// layout (<lang>/<slug>.md, <lang>/media/<slug>/<name>) plus revision.txt and
// links.json (redirects from former addresses, links to posts not on the site;
// build-blog.ts), so the blog generator builds them exactly as it builds files
// from the repo.
// Fails on any problem: a build must never ship an empty or partial blog.
//
//   CLEMII_CMS_URL=http://127.0.0.1:3100 CLEMII_CMS_TOKEN=... bun scripts/blog/pull-cms.ts <dir>
//
// On a Mac signed in with `hush-cms auth login`, both are optional: the URL
// defaults to the live CMS and the token comes from the CLI's Keychain item
// (apps/cms-cli/src/credentials.ts), so `bun run blog:pull` needs no setup.
import { withFormerNames } from "../../shared/former-names";
import { createHash } from "node:crypto";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { dirname, join, normalize } from "node:path";
import { z } from "zod";

const blogPathSchema = z.string().regex(/^(\/de)?\/blog\/[a-z0-9]+(-[a-z0-9]+)*$/);

const exportSchema = z.object({
  revision: z.number().int().nonnegative(),
  files: z.array(z.object({
    path: z.string().regex(/^(en|de)\/[a-z0-9]+(-[a-z0-9]+)*\.md$/),
    markdown: z.string().min(1),
    media: z.array(z.object({
      path: z.string().regex(/^(en|de)\/media\/[a-z0-9]+(-[a-z0-9]+)*\/[a-z0-9]+(-[a-z0-9]+)*\.(png|jpe?g|webp)$/),
      sha256: z.string().regex(/^[0-9a-f]{64}$/),
      contentType: z.string(),
    })),
  })),
  // Optional, so a website build still reads a CMS from before they existed.
  redirects: z.array(z.object({ from: blogPathSchema, to: blogPathSchema })).default([]),
  unlinked: z.array(blogPathSchema).default([]),
});

/** Waits between tries, about 1.5 minutes together: longer than the CMS takes to restart. */
const RETRY_WAITS = [1_000, 2_000, 5_000, 10_000, 15_000, 20_000, 40_000];

export async function pullFromCms(options: { url: string; token: string; dir: string; fetcher?: typeof fetch; retryWaits?: number[] }) {
  const fetcher = options.fetcher ?? fetch;
  // A merge that touches both redeploys the CMS while this build reads from it. Only a CMS that
  // is not there is asked again; any answer of its own still fails the build at once.
  const get = async (path: string, waits = options.retryWaits ?? RETRY_WAITS): Promise<Uint8Array<ArrayBuffer>> => {
    let problem: string;
    try {
      const response = await fetcher(new URL(path, options.url), {
        headers: { authorization: `Bearer ${options.token}` }, signal: AbortSignal.timeout(30_000),
      });
      if (response.ok) return new Uint8Array(await response.arrayBuffer());
      problem = `The CMS answered ${response.status} for ${path}`;
      if (![502, 503, 504].includes(response.status)) waits = [];
    } catch (error) {
      problem = `The CMS could not be reached for ${path}: ${error instanceof Error ? error.message : String(error)}`;
    }
    const [wait, ...rest] = waits;
    if (wait === undefined) throw new Error(problem);
    console.warn(`${problem}. Trying again in ${wait / 1000} s.`);
    await Bun.sleep(wait);
    return get(path, rest);
  };
  if ((await readdir(options.dir).catch(() => [])).length) throw new Error(`${options.dir} must be empty`);

  const site = exportSchema.parse(JSON.parse(new TextDecoder().decode(await get("/v1/site/export"))));
  const write = async (path: string, data: string | Uint8Array) => {
    const target = join(options.dir, normalize(path));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, data);
  };
  let images = 0;
  for (const file of site.files) {
    await write(file.path, file.markdown);
    for (const image of file.media) {
      const bytes = await get(`/v1/media/${image.sha256}`);
      if (createHash("sha256").update(bytes).digest("hex") !== image.sha256) throw new Error(`${image.path} does not match its hash`);
      await write(image.path, bytes);
      images += 1;
    }
  }
  await write("links.json", `${JSON.stringify({ redirects: site.redirects, unlinked: site.unlinked }, null, 2)}\n`);
  await write("revision.txt", `${site.revision}\n`);
  return { revision: site.revision, articles: site.files.length, images, redirects: site.redirects.length };
}

/** The token `hush-cms auth login` stored for this CMS origin, if any; never printed. */
function keychainToken(origin: string) {
  if (process.platform !== "darwin") return undefined;
  const found = Bun.spawnSync(["security", "find-generic-password", "-s", "hush-cms", "-a", origin, "-w"], { stderr: "ignore" });
  return found.exitCode === 0 ? found.stdout.toString().trim() || undefined : undefined;
}

if (import.meta.main) {
  const dir = Bun.argv[2];
  const env = withFormerNames(process.env);
  const url = env.CLEMII_CMS_URL ?? "https://cms.clemii.com";
  const token = env.CLEMII_CMS_TOKEN ?? keychainToken(new URL(url).origin);
  if (!dir || !token) {
    console.error("Usage: CLEMII_CMS_URL=... CLEMII_CMS_TOKEN=... bun scripts/blog/pull-cms.ts <empty directory>");
    console.error("On a Mac, `hush-cms auth login` once replaces both.");
    process.exit(1);
  }
  const result = await pullFromCms({ url, token, dir });
  console.info(`Pulled ${result.articles} published article${result.articles === 1 ? "" : "s"} and ${result.images} image${result.images === 1 ? "" : "s"} at site revision ${result.revision}.`);
}
