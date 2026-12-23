// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// CLI journeys (apps/cms/docs/user-journeys/cms.md): the real hush-cms command
// against the real CMS, started as its own process on a fresh PostgreSQL
// database, as an agent on a Mac uses it.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import postgres from "postgres";

const serverUrl = process.env.CLEMII_TEST_DATABASE_URL;
// CI provides PostgreSQL; never let the CLI journeys skip there.
if (process.env.CI && !serverUrl) throw new Error("CLEMII_TEST_DATABASE_URL is required in CI");

const cmsDir = join(import.meta.dir, "../../cms");
const fixtures = join(import.meta.dir, "fixtures");
const article = "en/dictate-from-the-terminal.md";
/** The admin's origin; the owner's requests come from it. */
const ownerOrigin = "http://127.0.0.1";

describe.skipIf(!serverUrl)("hush-cms CLI", () => {
  const databaseName = `hush_cms_cli_test_${crypto.randomUUID().replaceAll("-", "")}`;
  const admin = serverUrl ? postgres(serverUrl, { max: 1, onnotice: () => {} }) : undefined;
  let cms: ReturnType<typeof Bun.spawn> | undefined;
  let url = "";
  let work = "";
  const tokens = { agent: "", publisher: "" };
  const databaseUrl = () => Object.assign(new URL(serverUrl!), { pathname: `/${databaseName}` }).toString();
  let connection: ReturnType<typeof postgres> | undefined;
  /** A token made with the CMS's own command, as for the website build. */
  const token = (name: string, scopes: string) => {
    const created = Bun.spawnSync(["bun", "src/commands/create-token.ts", "--name", name, "--scopes", scopes], {
      cwd: cmsDir, env: { ...process.env, CMS_DATABASE_URL: databaseUrl() },
    });
    if (created.exitCode !== 0) throw new Error(created.stderr.toString());
    return created.stdout.toString().trim();
  };
  /** The test's database, for what only the owner does in the admin. */
  const database = () => (connection ??= postgres(databaseUrl(), { max: 1, onnotice: () => {} }));

  beforeAll(async () => {
    await admin!.unsafe(`create database ${databaseName}`);
    work = await mkdtemp(join(tmpdir(), "hush-cms-cli-"));
    await cp(fixtures, join(work, "content"), { recursive: true });
    const environment = {
      ...process.env, NODE_ENV: "test", CMS_DATABASE_URL: databaseUrl(), PORT: "0",
      CMS_MEDIA_DIR: join(work, "media"), CMS_BACKUP_DIR: join(work, "backups"), CMS_ADMIN_DIR: join(work, "no-admin"),
      CMS_SHUTDOWN_DRAIN_MS: "0",
      // The admin as in production, so its cross-site check applies to every request the CLI sends.
      CMS_PUBLIC_URL: ownerOrigin, CMS_ADMIN_GITHUB_IDS: "1", CMS_GITHUB_CLIENT_ID: "test", CMS_GITHUB_CLIENT_SECRET: "test",
    };
    cms = Bun.spawn(["bun", "src/index.ts"], { cwd: cmsDir, env: environment, stdout: "pipe", stderr: "inherit" });
    // The CMS migrates, then logs the port it listens on.
    const reader = (cms.stdout as ReadableStream<Uint8Array>).getReader();
    let log = "";
    while (!/"port":\d+/.test(log)) {
      const { value, done } = await reader.read();
      if (done) throw new Error(`The CMS stopped before listening:\n${log}`);
      log += new TextDecoder().decode(value);
    }
    reader.releaseLock();
    url = `http://127.0.0.1:${/"port":(\d+)/.exec(log)![1]}`;
    tokens.agent = token("hush-seo", "posts:read,posts:write");
    tokens.publisher = token("hush-seo-publisher", "posts:read,posts:write,posts:publish");
  }, 60_000);

  afterAll(async () => {
    cms?.kill();
    await cms?.exited;
    await connection?.end({ timeout: 5 });
    await admin?.unsafe(`drop database if exists ${databaseName} with (force)`);
    await admin?.end({ timeout: 5 });
    if (work) await rm(work, { recursive: true, force: true });
  });

  /** Runs hush-cms in the work directory as the given token. */
  async function cli(args: string[], options: { token?: string | null; stdin?: string } = {}) {
    const token = options.token === undefined ? tokens.agent : options.token;
    const environment: Record<string, string | undefined> = { ...process.env, CLEMII_CMS_URL: url, CLEMII_CMS_TOKEN: token ?? undefined };
    if (token === null) delete environment.CLEMII_CMS_TOKEN;
    const child = Bun.spawn(["bun", join(import.meta.dir, "../src/main.ts"), ...args], {
      cwd: work, env: environment, stdin: options.stdin === undefined ? "ignore" : new TextEncoder().encode(options.stdin), stdout: "pipe", stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    return { stdout, stderr, exitCode, json: () => JSON.parse(stdout) };
  }
  const file = (path: string) => join(work, "content", path);

  test("CMS-CLI-001 pushes an article file as a draft with its images, and again only when it changed", async () => {
    const created = await cli(["posts", "push", file(article)]);
    expect(created.stderr).toBe("");
    expect(created.exitCode).toBe(0);
    expect(created.stdout).toContain("Created draft en/dictate-from-the-terminal");
    expect(created.stdout).toContain("Uploaded terminal.png.");
    expect(created.stdout).toContain("It meets the article contract.");

    // The file says draft: false, yet a push never makes anything live.
    const post = (await cli(["posts", "get", "dictate-from-the-terminal", "--json"])).json();
    expect(post).toMatchObject({ status: "draft", publishedAt: null, keyword: "dictate in the terminal", secondaryKeywords: ["terminal dictation mac", "voice commands terminal"] });

    const again = await cli(["posts", "push", file(article), "--json"]);
    expect(again.json()).toMatchObject({ action: "unchanged", media: { uploaded: [], unchanged: ["terminal.png"] }, problems: [] });

    const source = await readFile(file(article), "utf8");
    await writeFile(file(article), source.replace("Only to download the model once.", "Only once, to download the model."));
    expect((await cli(["posts", "push", file(article)])).stdout).toContain("Updated draft en/dictate-from-the-terminal");
    const revisions = (await cli(["posts", "revisions", "dictate-from-the-terminal", "--json"])).json().revisions;
    expect(revisions.map((revision: { actor: string }) => revision.actor)).toEqual(["token:hush-seo", "token:hush-seo"]);
  });

  test("CMS-CLI-002 saves an incomplete draft and lists what the contract still refuses", async () => {
    await writeFile(file("en/work-in-progress.md"), "---\nslug: \"work-in-progress\"\ntitle: \"Too short\"\n---\n# Work in progress\n");
    const pushed = await cli(["posts", "push", file("en/work-in-progress.md")]);
    expect(pushed.exitCode).toBe(0);
    expect(pushed.stdout).toContain("Created draft en/work-in-progress");
    expect(pushed.stdout).toContain("The article contract still refuses:");

    const check = await cli(["posts", "check", "work-in-progress"]);
    expect(check.exitCode).toBe(1);
    expect(check.stdout).toContain("does not meet the article contract");

    await writeFile(file("en/typo.md"), "---\ntitel: \"Typo\"\n---\nBody\n");
    const refused = await cli(["posts", "push", file("en/typo.md")]);
    expect(refused.exitCode).toBe(1);
    expect(refused.stderr).toContain("front matter titel: unknown field");
  });

  test("CMS-CLI-011 an article linking to a draft meets the contract, and check and push name the link as pending", async () => {
    const source = await readFile(file(article), "utf8");
    await writeFile(file("en/terminal-next-steps.md"), source
      .replace('slug: "dictate-from-the-terminal"', 'slug: "terminal-next-steps"')
      .replace('keyword: "dictate in the terminal"', 'keyword: "terminal next steps"')
      .replace(/\n!\[[^\n]*\n/, "\n")
      .replace("## How does it work?", "Start with [dictating in the terminal](/blog/dictate-from-the-terminal).\n\n## How does it work?"));
    const pushed = await cli(["posts", "push", file("en/terminal-next-steps.md")]);
    expect(pushed.exitCode).toBe(0);
    expect(pushed.stdout).toContain("It meets the article contract.");
    expect(pushed.stdout).toContain("  - links to dictate-from-the-terminal, which is not live yet (a draft)");

    const check = await cli(["posts", "check", "terminal-next-steps"]);
    expect(check.exitCode).toBe(0);
    expect(check.stdout).toBe([
      "en/terminal-next-steps meets the article contract.",
      "It goes live only once the posts it links to are live (published, or scheduled at or before it):",
      "  - links to dictate-from-the-terminal, which is not live yet (a draft)",
      "",
    ].join("\n"));
    expect((await cli(["posts", "check", "terminal-next-steps", "--json"])).json()).toMatchObject({
      problems: [], pending: [{ link: "/blog/dictate-from-the-terminal", slug: "dictate-from-the-terminal", status: "draft", publishedAt: null }],
    });
  });

  test("CMS-CLI-012 a go-live plan is set with posts plan or push --go-live, shown by posts get and cleared again", async () => {
    const planned = await cli(["posts", "plan", "terminal-next-steps", "--now"]);
    expect(planned.stdout).toBe("en/terminal-next-steps: go-live plan publishes when the owner approves it, set by token:hush-seo.\n");
    expect((await cli(["posts", "get", "terminal-next-steps"])).stdout).toMatch(/^go-live plan\s+publishes when the owner approves it, set by token:hush-seo$/m);
    const timed = await cli(["posts", "plan", "terminal-next-steps", "--at", "2099-12-01T08:00Z"]);
    expect(timed.stdout).toBe("en/terminal-next-steps: go-live plan goes live at 2099-12-01 08:00 UTC once the owner approves it (at once if that has passed), set by token:hush-seo.\n");
    expect((await cli(["posts", "get", "terminal-next-steps", "--json"])).json().goLivePlan).toMatchObject({ publishAt: "2099-12-01T08:00:00.000Z", setBy: "token:hush-seo", refusal: null });

    // One choice at a time, and a time the CMS can read; a past time is the CMS's refusal.
    expect((await cli(["posts", "plan", "terminal-next-steps"])).exitCode).toBe(2);
    expect((await cli(["posts", "plan", "terminal-next-steps", "--now", "--clear"])).exitCode).toBe(2);
    const past = await cli(["posts", "plan", "terminal-next-steps", "--at", "2020-01-01T08:00Z"]);
    expect([past.exitCode, past.stderr]).toEqual([1, "hush-cms: Plan a time in the future, or plan to publish when approved.\n"]);

    // A push sets it with the content; an unreadable --go-live sends nothing.
    expect((await cli(["posts", "push", file("en/terminal-next-steps.md"), "--go-live", "tomorrow"])).exitCode).toBe(2);
    const pushed = await cli(["posts", "push", file("en/terminal-next-steps.md"), "--go-live", "now"]);
    expect(pushed.stdout).toContain("No change to draft en/terminal-next-steps");
    expect(pushed.stdout).toEndWith("Go-live plan: publishes when the owner approves it, set by token:hush-seo.\n");
    // Pushing the same plan again changes nothing.
    const { setAt } = (await cli(["posts", "get", "terminal-next-steps", "--json"])).json().goLivePlan;
    await cli(["posts", "push", file("en/terminal-next-steps.md"), "--go-live", "now"]);
    expect((await cli(["posts", "get", "terminal-next-steps", "--json"])).json().goLivePlan.setAt).toBe(setAt);

    expect((await cli(["posts", "plan", "terminal-next-steps", "--clear"])).stdout).toBe("en/terminal-next-steps: go-live plan none: the owner's approval only approves.\n");
  });

  test("CMS-CLI-003 finds posts by slug and asks for the language when both have it", async () => {
    await mkdir(file("de"), { recursive: true });
    await writeFile(file("de/work-in-progress.md"), "---\nslug: \"work-in-progress\"\nlang: \"de\"\n---\n# In Arbeit\n");
    expect((await cli(["posts", "push", file("de/work-in-progress.md")])).exitCode).toBe(0);

    const ambiguous = await cli(["posts", "get", "work-in-progress"]);
    expect(ambiguous.exitCode).toBe(2);
    expect(ambiguous.stderr).toContain('"work-in-progress" exists in');
    expect((await cli(["posts", "get", "work-in-progress", "--lang", "de", "--json"])).json()).toMatchObject({ lang: "de", status: "draft" });

    const list = await cli(["posts", "list", "--lang", "en", "--status", "draft"]);
    expect(list.stdout.split("\n")[0]).toMatch(/^STATUS\s+LANG\s+SLUG\s+GOES LIVE\s+TITLE$/);
    expect(list.stdout).toContain("dictate-from-the-terminal");
    expect(list.stdout).not.toContain("In Arbeit");
    expect((await cli(["posts", "delete", "work-in-progress", "--lang", "de"])).stdout).toContain("Deleted de/work-in-progress.");
  });

  test("CMS-CLI-004 an agent schedules or publishes only what the owner approved, and proposes changes to a live post", async () => {
    const unscoped = await cli(["posts", "schedule", "dictate-from-the-terminal", "--at", "2099-12-01T08:00Z"]);
    expect([unscoped.exitCode, unscoped.stderr]).toEqual([1, "hush-cms: The token lacks the posts:publish scope.\n"]);

    const publisher = { token: tokens.publisher };
    const unapproved = await cli(["posts", "schedule", "dictate-from-the-terminal", "--at", "2099-12-01T08:00Z"], publisher);
    expect(unapproved.exitCode).toBe(1);
    expect(unapproved.stderr).toContain("The owner has not approved this post.");
    expect((await cli(["posts", "get", "dictate-from-the-terminal"])).stdout).toMatch(/^approval\s+not approved by the owner$/m);

    // The owner approves the post as it is, as the admin does after their review.
    const { id, contentHash } = (await cli(["posts", "get", "dictate-from-the-terminal", "--json"])).json();
    await database()`insert into post_approvals (post_id, content_hash, approved_by) values (${id}, ${contentHash}, 'github:owner')`;
    expect((await cli(["posts", "get", "dictate-from-the-terminal"])).stdout).toMatch(/^approval\s+approved by github:owner, /m);

    const scheduled = await cli(["posts", "schedule", "dictate-from-the-terminal", "--at", "2099-12-01T08:00Z"], publisher);
    expect(scheduled.stdout).toBe("Scheduled /blog/dictate-from-the-terminal for 2099-12-01 08:00 UTC.\n");
    expect((await cli(["posts", "publish", "dictate-from-the-terminal"], publisher)).stdout).toBe("Published /blog/dictate-from-the-terminal.\n");

    const source = await readFile(file(article), "utf8");
    await writeFile(file(article), source.replace("Only once, to download the model.", "Once, to download the model."));
    // A live post is never changed by an agent: a push proposes an update, which says why, for the owner to apply.
    const unexplained = await cli(["posts", "push", file(article)]);
    expect(unexplained.exitCode).toBe(2);
    expect(unexplained.stderr).toContain("this becomes a proposed update for the owner: say why with --note");
    const proposed = await cli(["posts", "push", file(article), "--note", "Shorter answer."]);
    expect(proposed.stdout).toStartWith("Proposed an update to published en/dictate-from-the-terminal; readers see nothing of it until the owner reviews it and says yes in the admin: ");
    const after = (await cli(["posts", "get", "dictate-from-the-terminal", "--json"])).json();
    expect(after.markdown).toContain("Only once, to download the model.");
    expect(after.proposal).toMatchObject({ note: "Shorter answer.", proposedBy: "token:hush-seo", current: true });
    expect((await cli(["posts", "get", "dictate-from-the-terminal"])).stdout).toMatch(/^proposed update\s+"Shorter answer\." by token:hush-seo, .*waiting for the owner$/m);
    expect((await cli(["posts", "unpublish", "dictate-from-the-terminal"], publisher)).stderr).toContain("Only the owner unpublishes a post");
    await writeFile(file(article), source);
  });

  test("CMS-CLI-013 gathers a new article and a live post's update linking to it in a change set, shows it and withdraws it", async () => {
    const source = (await readFile(file(article), "utf8")).replace(/\n!\[[^\n]*\n/, "\n");
    const variant = (slug: string, keyword: string, link?: string) => source
      .replace('slug: "dictate-from-the-terminal"', `slug: "${slug}"`).replace('keyword: "dictate in the terminal"', `keyword: "${keyword}"`)
      .replace("## How does it work?", `${link ? `Next, read [the cluster article](/blog/${link}).\n\n` : ""}## How does it work?`);
    // A live pillar, as the owner published it.
    await writeFile(file("en/terminal-pillar.md"), variant("terminal-pillar", "terminal pillar"));
    await cli(["posts", "push", file("en/terminal-pillar.md")]);
    const pillar = (await cli(["posts", "get", "terminal-pillar", "--json"])).json();
    await database()`insert into post_approvals (post_id, content_hash, approved_by) values (${pillar.id}, ${pillar.contentHash}, 'github:owner')`;
    expect((await cli(["posts", "publish", "terminal-pillar"], { token: tokens.publisher })).exitCode).toBe(0);

    const created = await cli(["sets", "create", "--title", "Terminal cluster", "--note", "A cluster article and the pillar's link to it."]);
    expect(created.stdout).toMatch(/^Created change set [0-9a-f-]{36} "Terminal cluster"; it goes live as soon as the owner approves it\.\nAdd posts with: hush-cms posts push <file\.md> --set [0-9a-f-]{36}\n$/);
    const id = /change set ([0-9a-f-]{36})/.exec(created.stdout)![1]!;
    expect((await cli(["sets", "create", "--title", "No reason"])).exitCode).toBe(2);

    await writeFile(file("en/terminal-cluster.md"), variant("terminal-cluster", "terminal cluster"));
    const cluster = await cli(["posts", "push", file("en/terminal-cluster.md"), "--set", id]);
    expect(cluster.stdout).toContain(`Created draft en/terminal-cluster`);
    expect(cluster.stdout).toContain(`In change set "Terminal cluster" with 1 post: every post meets the article contract inside the set.\nThe owner reviews and approves the set as one at ${url}/sets/${id}\n`);

    // Outside the set, the live pillar may not link to the draft; inside it, it may.
    await writeFile(file("en/terminal-pillar.md"), variant("terminal-pillar", "terminal pillar", "terminal-cluster"));
    const alone = await cli(["posts", "push", file("en/terminal-pillar.md"), "--note", "Link the cluster article."]);
    expect([alone.exitCode, alone.stderr]).toEqual([1, expect.stringContaining("points to terminal-cluster, which is not live yet (a draft)")]);
    expect((await cli(["posts", "push", file("en/terminal-pillar.md"), "--set", id, "--go-live", "now"])).exitCode).toBe(2);
    const update = await cli(["posts", "push", file("en/terminal-pillar.md"), "--note", "Link the cluster article.", "--set", id]);
    expect(update.stdout).toBe([
      "Proposed an update to published en/terminal-pillar; readers see nothing of it until the owner approves the set.",
      `In change set "Terminal cluster" with 2 posts: every post meets the article contract inside the set.`,
      `The owner reviews and approves the set as one at ${url}/sets/${id}`, "",
    ].join("\n"));

    const shown = await cli(["sets", "get", id]);
    expect(shown.stdout).toMatch(/^status\s+waiting for the owner's review$/m);
    expect(shown.stdout).toMatch(/^new\s+draft\s+en\/terminal-cluster\s+meets it\s+-$/m);
    expect(shown.stdout).toMatch(/^update\s+published\s+en\/terminal-pillar\s+meets it\s+terminal-cluster$/m);
    expect(shown.stdout).toContain("Every post meets the article contract inside the set.");
    expect((await cli(["sets", "get", id, "--json"])).json()).toMatchObject({ status: "open", problems: [], approval: null });
    expect((await cli(["posts", "get", "terminal-cluster"])).stdout).toMatch(/^change set\s+"Terminal cluster" \([0-9a-f-]{36}\): goes live with the set$/m);
    // A post of a set goes live only with it.
    const planned = await cli(["posts", "plan", "terminal-cluster", "--now"]);
    expect([planned.exitCode, planned.stderr]).toEqual([1, expect.stringContaining("goes live with the change set \"Terminal cluster\"")]);

    const listed = await cli(["sets", "list", "--state", "open"]);
    expect(listed.stdout).toMatch(new RegExp(`^open\\s+2\\s+on approval\\s+${id}\\s+Terminal cluster$`, "m"));
    const withdrawn = await cli(["sets", "withdraw", id]);
    expect(withdrawn.stdout).toBe("Withdrew change set \"Terminal cluster\"; its drafts and proposed updates stay as they are.\n");
    // The draft and the update stay, outside any set.
    const after = (await cli(["posts", "get", "terminal-pillar", "--json"])).json();
    expect(after).toMatchObject({ changeSet: null, proposal: { note: "Link the cluster article.", current: true } });
    expect((await cli(["posts", "get", "terminal-cluster", "--json"])).json()).toMatchObject({ status: "draft", changeSet: null });
    expect((await cli(["sets", "withdraw", id])).stderr).toBe("hush-cms: This change set is withdrawn; it no longer changes.\n");
  });

  test("CMS-CLI-014 an update or a set may link to a scheduled post: the push says what it waits for, and posts get and sets get show it", async () => {
    const source = (await readFile(file(article), "utf8")).replace(/\n!\[[^\n]*\n/, "\n");
    const variant = (slug: string, keyword: string, link?: string) => source
      .replace('slug: "dictate-from-the-terminal"', `slug: "${slug}"`).replace('keyword: "dictate in the terminal"', `keyword: "${keyword}"`)
      .replace("## How does it work?", `${link ? `Next, read [the new article](/blog/${link}).\n\n` : ""}## How does it work?`);
    const publisher = { token: tokens.publisher };
    const approve = async (slug: string) => {
      const post = (await cli(["posts", "get", slug, "--json"])).json();
      await database()`insert into post_approvals (post_id, content_hash, approved_by) values (${post.id}, ${post.contentHash}, 'github:owner')`;
    };
    // A live pillar, and a new article the owner scheduled for later.
    for (const slug of ["waiting-pillar", "waiting-later"]) {
      await writeFile(file(`en/${slug}.md`), variant(slug, slug.replace("-", " ")));
      await cli(["posts", "push", file(`en/${slug}.md`)]);
      await approve(slug);
    }
    expect((await cli(["posts", "publish", "waiting-pillar"], publisher)).exitCode).toBe(0);
    expect((await cli(["posts", "schedule", "waiting-later", "--at", "2099-12-01T08:00Z"], publisher)).exitCode).toBe(0);

    // The update linking to it is accepted, and says what it waits for once approved.
    await writeFile(file("en/waiting-pillar.md"), variant("waiting-pillar", "waiting pillar", "waiting-later"));
    const proposed = await cli(["posts", "push", file("en/waiting-pillar.md"), "--note", "Link the article going live later."]);
    expect(proposed.exitCode).toBe(0);
    expect(proposed.stdout).toEndWith("It links to posts that are not live yet; once approved, it goes live after them:\n  - waits for waiting-later, goes live 2099-12-01 08:00 UTC\n");
    // The owner approves it in the admin: it waits for the article.
    const { id } = (await cli(["posts", "get", "waiting-pillar", "--json"])).json();
    await database()`update post_proposals set approved_hash = content_hash, approved_by = 'github:owner', approved_at = now() where post_id = ${id}`;
    expect((await cli(["posts", "get", "waiting-pillar"])).stdout)
      .toMatch(/^proposed update\s+"Link the article going live later\." by token:hush-seo, .*, approved by github:owner, waits for waiting-later, goes live 2099-12-01 08:00 UTC$/m);

    // In a set to go live on approval, the same link makes the set wait once approved.
    const created = await cli(["sets", "create", "--title", "Waiting set", "--note", "A new article linking to one going live later."]);
    const setId = /change set ([0-9a-f-]{36})/.exec(created.stdout)![1]!;
    await writeFile(file("en/waiting-cluster.md"), variant("waiting-cluster", "waiting cluster", "waiting-later"));
    const pushed = await cli(["posts", "push", file("en/waiting-cluster.md"), "--set", setId]);
    expect(pushed.stdout).toContain(`every post meets the article contract inside the set.\nOnce approved, it goes live after the posts it links to outside the set:\n  - waits for waiting-later, goes live 2099-12-01 08:00 UTC\nThe owner reviews`);
    expect((await cli(["sets", "get", setId])).stdout).toContain("Once approved, it goes live after the posts it links to outside the set:\n  - waits for waiting-later, goes live 2099-12-01 08:00 UTC");
  });

  test("CMS-CLI-005 pulls a post as an article file with its images that pushes back unchanged", async () => {
    const pulled = await cli(["posts", "pull", "dictate-from-the-terminal", "--out", "pulled"]);
    expect(pulled.stdout).toBe("Wrote pulled/en/dictate-from-the-terminal.md and 1 image.\n");
    const source = await readFile(join(work, "pulled/en/dictate-from-the-terminal.md"), "utf8");
    expect(source).toContain('draft: false');
    expect(source).toContain('keyword: "dictate in the terminal"');
    expect(await Bun.file(join(work, "pulled/en/media/dictate-from-the-terminal/terminal.png")).bytes())
      .toEqual(await Bun.file(file("en/media/dictate-from-the-terminal/terminal.png")).bytes());
    expect((await cli(["posts", "push", "pulled/en/dictate-from-the-terminal.md", "--json"])).json())
      .toMatchObject({ action: "unchanged", media: { uploaded: [] } });
  });

  test("CMS-CLI-006 reports refusals on stderr, or as the CMS's JSON with --json, and wrong usage with exit 2", async () => {
    const missing = await cli(["posts", "get", "no-such-post"]);
    expect([missing.exitCode, missing.stderr]).toEqual([1, 'hush-cms: No post has the slug "no-such-post".\n']);
    const forbidden = await cli(["posts", "publish", "dictate-from-the-terminal", "--json"]);
    expect(forbidden.exitCode).toBe(1);
    expect(forbidden.json()).toEqual({ error: { code: "forbidden", message: "The token lacks the posts:publish scope." } });
    expect((await cli(["posts", "schedule", "dictate-from-the-terminal", "--at", "tomorrow"])).exitCode).toBe(2);
    expect((await cli(["posts", "list", "--colour"])).exitCode).toBe(2);
    expect((await cli(["posts", "list"], { token: "hcms_unknownunknownunknownunknown" })).stderr).toContain("The token is unknown, expired or revoked.");
  });

  /** The owner, signed in to the admin: a session cookie, as GitHub sign-in sets it. */
  async function ownerCookie() {
    const token = crypto.randomUUID();
    const hash = new Bun.CryptoHasher("sha256").update(token).digest("hex");
    await database()`insert into admin_sessions (token_hash, github_user_id, github_login, expires_at) values (${hash}, 1, 'owner', now() + interval '1 day')`;
    return `__Host-cms_session=${token}`;
  }

  test("CMS-CLI-007 signs in through the browser like gh auth login: the owner approves the code, the token goes to the Keychain unseen", async () => {
    const status = await cli(["auth", "status"]);
    expect(status.stdout).toBe(`token:hush-seo on ${url}, from the environment: posts:read, posts:write; does not expire.\n`);

    if (process.platform !== "darwin") {
      const login = await cli(["auth", "login", "--no-browser"], { token: null });
      expect([login.exitCode, login.stderr]).toEqual([1, "hush-cms: Only macOS has a Keychain here; set CLEMII_CMS_TOKEN instead.\n"]);
      return;
    }
    // A Keychain item for this test's own origin, removed again below.
    const environment: Record<string, string | undefined> = { ...process.env, CLEMII_CMS_URL: url };
    delete environment.CLEMII_CMS_TOKEN;
    const login = Bun.spawn(["bun", join(import.meta.dir, "../src/main.ts"), "auth", "login", "--no-browser"], { cwd: work, env: environment, stdout: "pipe", stderr: "pipe" });
    try {
      // The CLI shows a one-time code and the page to approve it, then waits.
      const reader = (login.stderr as ReadableStream<Uint8Array>).getReader();
      let shown = "";
      while (!/Open \S+ to authorize/.test(shown)) shown += new TextDecoder().decode((await reader.read()).value);
      reader.releaseLock();
      const userCode = /one-time code: ([A-Z]{4}-[A-Z]{4})/.exec(shown)![1]!;
      expect(shown).toContain(`Open ${ownerOrigin}/device?code=${userCode} to authorize hush-cms.`);
      const approved = await fetch(`${url}/v1/auth/device/${userCode}/approve`, { method: "POST", headers: { cookie: await ownerCookie(), origin: ownerOrigin } });
      expect(approved.status).toBe(204);
      expect(await login.exited).toBe(0);
      const saved = await new Response(login.stdout).text();
      expect(saved).toMatch(new RegExp(`^Saved token:hush-cms on .+ for ${url.replaceAll(".", "\\.")} in the Keychain \\(posts:read, posts:write, posts:publish\\)\\.\n$`));
      expect((await cli(["auth", "status"], { token: null })).stdout).toMatch(/^token:hush-cms on .+, from the keychain: posts:read, posts:write, posts:publish; expires /);
      expect((await cli(["posts", "get", "dictate-from-the-terminal"], { token: null })).exitCode).toBe(0);

      // Signing in again replaces the stored token, and the one it replaces stops working.
      const scripted = token("script", "posts:read");
      const replaced = await cli(["auth", "login", "--with-token"], { token: null, stdin: `${scripted}\n` });
      expect(replaced.stdout).toBe(`Saved token:script for ${url} in the Keychain (posts:read).\n`);
      expect(replaced.stdout + replaced.stderr).not.toContain(scripted);
      const [device] = await database()`select revoked_at from api_tokens where name like 'hush-cms on %'`;
      expect(device!.revoked_at).not.toBeNull();
    } finally {
      login.kill();
      expect((await cli(["auth", "logout"], { token: null })).stdout).toBe(`Revoked the token for ${url} and removed it from the Keychain.\n`);
    }
    expect((await cli(["posts", "list"], { token: null })).stderr).toContain("Run hush-cms auth login");
    const [scriptToken] = await database()`select revoked_at from api_tokens where name = 'script'`;
    expect(scriptToken!.revoked_at).not.toBeNull();
    expect((await cli(["auth", "login", "--with-token"], { token: null, stdin: "hcms_unknownunknownunknownunknown\n" })).exitCode).toBe(1);
  }, 60_000);

  test("CMS-CLI-008 shows a post's Search Console numbers for the hush-seo skill", async () => {
    expect((await cli(["posts", "search", "dictate-from-the-terminal"])).stdout).toContain("No Search Console numbers yet");
    // What the scheduler's import leaves (cms/src/search/import.ts).
    const { id } = (await cli(["posts", "get", "dictate-from-the-terminal", "--json"])).json();
    await database()`insert into search_console_state (id, imported_at, imported_from, imported_through) values (1, now(), '2025-07-24', '2026-11-20')`;
    await database()`insert into search_daily (post_id, date, impressions, clicks, position) values
      (${id}, '2026-11-01', 300, 6, 6), (${id}, '2026-11-20', 100, 4, 10)`;
    const { stdout, exitCode } = await cli(["posts", "search", "dictate-from-the-terminal"]);
    expect(exitCode).toBe(0);
    // The position over the window is weighted by impressions: (300×6 + 100×10) / 400.
    expect(stdout).toContain("400 impressions, 10 clicks, CTR 2.5%, average position 7.0");
    expect(stdout).toMatch(/2026-11-20\s+100\s+4\s+10\.0/);
    const json = (await cli(["posts", "search", "dictate-from-the-terminal", "--days", "7", "--json"])).json();
    expect(json).toMatchObject({ from: "2026-11-14", to: "2026-11-20", totals: { impressions: 100, clicks: 4 } });
    expect((await cli(["posts", "search", "dictate-from-the-terminal", "--days", "0"])).exitCode).toBe(2);
    // Since a day, never before the first day the CMS has; and the searches the post was found for.
    expect((await cli(["posts", "search", "dictate-from-the-terminal", "--since", "2020-01-01", "--json"])).json()).toMatchObject({ from: "2025-07-24", totals: { impressions: 400 } });
    await database()`insert into search_queries (post_id, date, query, impressions, clicks, position) values
      (${id}, '2026-11-20', 'dictate in terminal', 80, 4, 9), (${id}, '2026-11-01', 'dictate in terminal', 20, 0, 13)`;
    const searches = await cli(["posts", "search", "dictate-from-the-terminal", "--queries"]);
    expect(searches.stdout).toContain("Google leaves out rare searches");
    expect(searches.stdout).toMatch(/dictate in terminal\s+100\s+4\s+4\.0%\s+9\.8/);
  });

  test("CMS-CLI-009 makes a tracked link for a post or a path, with its short code, lists it and archives it", async () => {
    const made = await cli(["links", "create", "--to", "dictate-from-the-terminal", "--on", "reddit", "--campaign", "launch-2026-12", "--name", "r/macapps", "--short", "macapps"]);
    expect(made.exitCode).toBe(0);
    // Without the website's address (CMS_SITE_URL) the CMS gives the path and the tags.
    expect(made.stdout.trim()).toBe("/blog/dictate-from-the-terminal?utm_source=reddit&utm_medium=social&utm_campaign=launch-2026-12");
    const creator = await cli(["links", "create", "--to", "/", "--on", "creator", "--campaign", "launch-2026-12", "--json"]);
    expect(creator.exitCode).toBe(1);
    expect(creator.json()).toMatchObject({ error: { code: "invalid_link" } });
    const list = await cli(["links", "list"]);
    // No short link without the CMS's CMS_SHORT_LINK_URL; the code is kept all the same.
    expect(list.stdout).toMatch(/r\/macapps\s+-\s+\/blog\/dictate-from-the-terminal\s+reddit\/social\/launch-2026-12\s+0\s+0/);
    const id = (await cli(["links", "list", "--json"])).json().links[0].id;
    expect((await cli(["links", "list", "--json"])).json().links[0]).toMatchObject({ shortCode: "macapps", shortUrl: null });
    // A code is never changed or reused.
    const again = await cli(["links", "shorten", id, "--short", "other", "--json"]);
    expect([again.exitCode, again.json().error.code]).toEqual([1, "link_has_short_code"]);
    const taken = await cli(["links", "create", "--to", "/", "--on", "x", "--campaign", "launch-2026-12", "--short", "macapps", "--json"]);
    expect([taken.exitCode, taken.json().error.code]).toEqual([1, "short_code_taken"]);
    expect((await cli(["links", "archive", id])).stdout).toContain("Archived r/macapps");
    expect((await cli(["links", "list"])).stdout).toContain("No tracked links yet");
  });

  test("CMS-CLI-010 reads the goals catalog and proposes an objective, which waits as a draft for the owner", async () => {
    const catalog = await cli(["goals", "catalog"]);
    expect(catalog.stdout).toContain("pageviews");
    expect(catalog.stdout).toContain("/blog/dictate-from-the-terminal");
    const post = (await cli(["posts", "get", "dictate-from-the-terminal", "--json"])).json();
    await writeFile(file("goal.json"), JSON.stringify({ quarter: "2026-Q4", title: "More readers from search", keyResults: [
      { title: "Google clicks", kind: "measured", metric: "clicks", scope: { postId: post.id }, target: 40 },
      { title: "Guest posts", kind: "manual", target: 2 },
    ] }));
    const proposed = await cli(["goals", "propose", file("goal.json")]);
    expect(proposed.stdout).toContain('Proposed "More readers from search" for 2026-Q4 as a draft');
    const list = await cli(["goals", "list", "--quarter", "2026-Q4"]);
    expect(list.stdout).toContain("More readers from search (draft, 2026-10-01 to 2026-12-31)");
    expect(list.stdout).toMatch(/Guest posts \(manual\)\s+-\s+2/);
    // A scope the data does not have is refused with the CMS's reason.
    await writeFile(file("bad-goal.json"), JSON.stringify({ quarter: "2026-Q4", title: "x", keyResults: [{ title: "y", kind: "measured", metric: "pageviews", scope: { source: "myspace" }, target: 1 }] }));
    const refused = await cli(["goals", "propose", file("bad-goal.json")]);
    expect(refused.exitCode).toBe(1);
    expect(refused.stderr).toContain("does not occur in the CMS's data");
  });
});
