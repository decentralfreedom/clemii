// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// hush-cms: the blog CMS for agents and scripts. Every command is one or a few
// calls of the generated client; the CMS decides what is allowed (token scopes,
// the owner's approval, the article contract), the CLI only reports it. Exit
// codes: 0 done, 1 refused or failed, 2 wrong usage.
import { formatArticle, readDraftContent, type FrontMatter } from "@clemii/article/file";
import { blogPath, type BlogLanguage } from "@clemii/article/taxonomy";
import { createHash } from "node:crypto";
import { mkdir, readdir } from "node:fs/promises";
import { hostname } from "node:os";
import { basename, dirname, extname, join } from "node:path";
import { parseArgs } from "node:util";
import {
  addSetMember, createSet, getSet, listSets, withdrawSet,
  archiveLink, clearGoLivePlan, createDraft, createLink, proposeUpdate, shortenLink, deletePost, getGoalCatalog, listGoals, listLinks, proposeGoal, getCaller, getMediaOriginal, getPost, getPostSearch, getPostSearchQueries, listMedia, listPosts, listRevisions, pollDeviceSignIn, previewPost, publishPost,
  restoreRevision, revokeCaller, schedulePost, setGoLivePlan, startDeviceSignIn, unpublishPost, updatePost, uploadMedia,
  type ChangeSet, type CreateDraftBody, type ListSetsState, type NewGoalObjective, type ListPostsLang, type ListPostsStatus, type NewTrackedLinkSharedOn, type Post, type Preview,
} from "./api/cms.generated";
import { cmsOrigin, connect } from "./api/fetcher";
import { CredentialError, deleteToken, promptToken, readToken, saveToken, storedToken } from "./credentials";

export const defaultUrl = "https://cms.clemii.com";

const usage = `hush-cms: the clemii blog CMS from the command line

Usage: hush-cms <command> [options]

Posts
  posts list [--lang en|de] [--status draft|scheduled|published]
  posts get <post>                   Fields, status, dates, the owner's approval and the go-live plan
  posts push <file.md> [--go-live now|<time>] [--note <why>] [--set <id>]
                                     Saves an article file as a draft, or updates the draft with
                                     its language and slug; uploads the images in media/<slug>/
                                     beside it. --go-live sets its go-live plan (see posts plan).
                                     For a scheduled or published post it proposes an update
                                     instead, with --note saying why; the owner applies it. An
                                     update (or a set going live on approval) may link to posts
                                     scheduled or planned to go live later: the owner approves it
                                     at once and the CMS applies it once they are all live
                                     --set adds the draft or the update to a change set, whose
                                     posts may link to each other (it has one go-live time, so
                                     no --go-live); pushing again lapses the set's approval
  posts plan <post> --now | --at <time> | --clear
                                     How the draft goes live once the owner approves it in the
                                     admin: --now publishes it on approval, --at schedules it for an
                                     ISO 8601 time (at once if that has passed by then); --clear
                                     removes the plan. The owner's Approve carries it out
  posts pull <post> [--out <dir>]    Writes <dir>/<lang>/<slug>.md and its images (default dir: .)
  posts check <post>                 What the article contract refuses (exit 1 if anything) and the
                                     posts it links to that are not live yet (it goes live after them)
  posts schedule <post> --at <time>  Goes live at an ISO 8601 time, such as 2026-12-01T08:00Z
  posts publish <post>
  posts unpublish <post>             Back to draft (the owner only)
  posts delete <post>                Drafts only
  posts revisions <post>
  posts restore <post> <revision-id>
  posts search <post> [--days <n> | --since <YYYY-MM-DD>] [--queries]
                                     Google Search Console (web search): impressions, clicks, CTR
                                     and average position per day and in total, over the last n
                                     days (default 28) or since a day, never before the first day
                                     the CMS has; --queries lists the searches instead (Google
                                     leaves out rare ones). Google lags two to three days.

Change sets (related drafts and updates the owner reviews and approves as one)
  sets create --title <title> --note <why> [--go-live now|<time>]
                                     Starts a set and prints its id; it goes live once the owner
                                     approves it (now), or at an ISO 8601 time after that
  sets get <id>                      Its posts, how each meets the contract inside the set, the
                                     links between them, the go-live time and the owner's approval
  sets list [--state open|applied|withdrawn]
  sets withdraw <id>                 Ends the set; its drafts and proposed updates stay as they are

Tracked links (campaign tags for the links you share)
  links list [--days <n> | --since <YYYY-MM-DD>] [--archived]
                                     Each link with its page views and downloads
  links create --to <post|path> --on <place> --campaign <name> [--who <name>] [--content <name>] [--name <text>] [--short <code>]
                                     Prints the link to share. <place>: reddit, linkedin, x,
                                     hackernews, producthunt, bluesky, youtube, newsletter, email,
                                     creator, partner, ad; creator, partner and ad need --who. Names are
                                     lowercase words joined by hyphens, e.g. launch-2026-12
  links shorten <id> [--short <code>]
                                     Gives a link made before short links its short link, once
  links archive <id>                 Keeps its numbers, stops listing it

Goals (objectives and key results, measured from the CMS's numbers)
  goals catalog                      What a key result can measure, and the posts, page types,
                                     channels, sources and campaigns that occur in the data
  goals list [--quarter <YYYY-Qn>]   Objectives with each key result's value, target and pace
  goals propose <file.json>          Proposes an objective (quarter, title, keyResults); the CMS
                                     checks it against the catalog, reads the baselines itself and
                                     keeps it as a draft until the owner approves it in the admin

Access
  auth login [--no-browser]          Signs in through the browser, as gh auth login: approve the
                                     code shown here at cms.clemii.com/device; the token goes to the
                                     macOS Keychain
  auth login --with-token            Reads a token from stdin instead, for scripts
  auth status                        The token's name, scopes and expiry
  auth logout                        Revokes the stored token and removes it from the Keychain

<post> is a post's id or its slug; add --lang when both languages use the slug.

A token is an agent's: it schedules or publishes a post only once the owner has
approved it as it is now, in the admin, and it changes drafts only. A go-live plan
puts nothing live by itself: the owner's approval carries it out.

Options
  --json                             Prints the CMS's JSON answer, errors included
  --url <url>                        The CMS (default: CLEMII_CMS_URL, else ${defaultUrl})
  -h, --help

CLEMII_CMS_TOKEN, when set, is used instead of the stored token.
`;

class Failure extends Error {
  constructor(message: string, readonly problems: string[] = [], readonly exitCode = 1, readonly body?: unknown) {
    super(message);
  }
}
const usageError = (message: string) => new Failure(`${message}\nRun hush-cms --help for the commands.`, [], 2);

type Answer = { status: number; data: unknown };
type Success<R extends Answer> = Extract<R, { status: 200 | 201 | 204 }>["data"];

/** The answer's data when the CMS accepted the call, else a Failure with its message and problems. */
function ok<R extends Answer>(answer: R): Success<R> {
  if (answer.status >= 200 && answer.status < 300) return answer.data as Success<R>;
  const error = (answer.data as { error?: { code?: string; message?: string; problems?: string[] } } | undefined)?.error;
  if (error?.message) throw new Failure(error.message, error.problems ?? [], 1, answer.data);
  throw new Failure(`The CMS answered ${answer.status}.`);
}

const imageTypes: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const day = (iso: string) => iso.slice(0, 10);

/** An ISO 8601 time such as 2026-12-01T08:00Z, or undefined. */
function isoTime(value: string | undefined) {
  const time = value ? new Date(value) : undefined;
  return value && time && !Number.isNaN(time.getTime()) && /^\d{4}-\d{2}-\d{2}T/.test(value) ? time : undefined;
}

/** A --go-live value: "now", or a time. */
function goLiveOption(value: string | undefined) {
  if (value === undefined) return undefined;
  if (value === "now") return { publishAt: null };
  const time = isoTime(value);
  if (!time) throw usageError(`--go-live is now or an ISO 8601 time such as 2026-12-01T08:00Z, not ${value}.`);
  return { publishAt: time.toISOString() };
}

/** The go-live plan in words. */
function planText(post: Post) {
  const plan = post.goLivePlan;
  if (!plan) return "none: the owner's approval only approves";
  const what = plan.publishAt ? `goes live at ${when(plan.publishAt)} once the owner approves it (at once if that has passed)` : "publishes when the owner approves it";
  const refusal = plan.refusal ? `; the owner approved it, but going live was refused ${when(plan.refusal.at)}: ${plan.refusal.message}${plan.refusal.problems.length ? ` (${plan.refusal.problems.join("; ")})` : ""}` : "";
  return `${what}, set by ${plan.setBy}${refusal}`;
}
const when = (iso: string | null) => iso ? `${iso.slice(0, 16).replace("T", " ")} UTC` : "";
const address = (post: Post) => blogPath(post.lang as BlogLanguage, post.slug);
const languages = ["en", "de"] as const;
const statuses = ["draft", "scheduled", "published"] as const;

function table(rows: string[][]) {
  const widths = rows[0]!.map((_, column) => Math.max(...rows.map((row) => row[column]!.length)));
  return rows.map((row) => row.map((cell, column) => column === row.length - 1 ? cell : cell.padEnd(widths[column]!)).join("  ")).join("\n");
}

/** A post by id, or by slug within --lang (or the only language that has it). */
async function findPost(reference: string | undefined, lang: string | undefined): Promise<Post> {
  if (!reference) throw usageError("Name a post by its id or slug.");
  if (uuid.test(reference)) return ok(await getPost(reference));
  const { posts } = ok(await listPosts(lang ? { lang: lang as ListPostsLang } : {}));
  const matches = posts.filter((post) => post.slug === reference);
  if (!matches.length) throw new Failure(`No post has the slug "${reference}"${lang ? ` in ${lang}` : ""}.`);
  if (matches.length > 1) throw usageError(`"${reference}" exists in ${matches.map((post) => post.lang).join(" and ")}; add --lang.`);
  return matches[0]!;
}

/** Uploads the images in media/<slug>/ beside the article that the CMS does not already hold, byte for byte. */
async function pushMedia(post: Post, file: string) {
  const directory = join(dirname(file), "media", post.slug);
  const names = (await readdir(directory).catch(() => [] as string[])).filter((name) => imageTypes[extname(name).toLowerCase()]).sort();
  if (!names.length) return { uploaded: [] as string[], unchanged: [] as string[] };
  const { media } = ok(await listMedia(post.id));
  const uploaded: string[] = [];
  const unchanged: string[] = [];
  for (const name of names) {
    const bytes = new Uint8Array(await Bun.file(join(directory, name)).arrayBuffer());
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    if (media.some((stored) => stored.name === name && stored.sha256 === sha256)) { unchanged.push(name); continue; }
    ok(await uploadMedia(post.id, name, new Blob([bytes]), { headers: { "content-type": imageTypes[extname(name).toLowerCase()]! } }));
    uploaded.push(name);
  }
  return { uploaded, unchanged };
}

/**
 * A live post is never changed by an agent: its changed fields become a
 * proposed update, which the owner applies in the admin. Its images must be
 * the ones it has; adding images to a live post is the owner's.
 */
async function proposeFromFile(post: Post, fields: CreateDraftBody, file: string, note: string | undefined, setId: string | undefined) {
  const directory = join(dirname(file), "media", post.slug);
  const names = (await readdir(directory).catch(() => [] as string[])).filter((name) => imageTypes[extname(name).toLowerCase()]).sort();
  const { media } = ok(await listMedia(post.id));
  for (const name of names) {
    const sha256 = createHash("sha256").update(new Uint8Array(await Bun.file(join(directory, name)).arrayBuffer())).digest("hex");
    if (!media.some((stored) => stored.name === name && stored.sha256 === sha256)) {
      throw new Failure(`${post.lang}/${post.slug} is ${post.status}: a proposed update keeps its images, and ${name} is new or changed. The owner adds images in the admin.`);
    }
  }
  const { lang: _lang, slug: _slug, ...rest } = fields;
  const changed = Object.fromEntries((Object.keys(rest) as Array<keyof typeof rest>)
    .filter((key) => JSON.stringify(rest[key]) !== JSON.stringify(post[key])).map((key) => [key, rest[key]]));
  if (!Object.keys(changed).length) {
    // The update proposed before joins the set as it is.
    const joined = setId && post.changeSet?.id !== setId ? (ok(await addSetMember(setId, { postId: post.id })), ok(await getPost(post.id))) : post;
    return { action: "unchanged" as const, post: joined, media: { uploaded: [], unchanged: names }, problems: [] as string[], pending: [] as Preview["pending"] };
  }
  if (!note?.trim()) throw usageError(`${post.lang}/${post.slug} is ${post.status}, so this becomes a proposed update for the owner: say why with --note "<what changed and why>".`);
  const proposed = ok(await proposeUpdate(post.id, { fields: changed, note: note.trim(), ...(setId ? { setId } : {}) }));
  return { action: "proposed" as const, post: proposed, media: { uploaded: [], unchanged: names }, problems: [] as string[], pending: [] as Preview["pending"] };
}

async function push(file: string | undefined, note?: string, goLive?: { publishAt: string | null }, setId?: string) {
  if (!file) throw usageError("Name the article file to push.");
  const source = Bun.file(file);
  if (!await source.exists()) throw new Failure(`${file} does not exist.`);
  const { content, problems: fileProblems } = readDraftContent(await source.text());
  if (!content) throw new Failure(`${file} is not an article file.`, fileProblems);
  // The file is the article: without an image field it has no title image.
  const fields = { image: "", ...content } as CreateDraftBody;
  const lang = fields.lang ?? "en";
  const existing = typeof fields.slug === "string"
    ? ok(await listPosts({ lang: lang as ListPostsLang })).posts.find((post) => post.slug === fields.slug)
    : undefined;
  if (existing && existing.status !== "draft") {
    if (goLive) throw new Failure(`${existing.lang}/${existing.slug} is ${existing.status}: it is live or going live already, so it takes no go-live plan.`);
    return proposeFromFile(existing, fields, file, note, setId);
  }
  let post = existing ?? ok(await createDraft(fields));
  // Images first: the CMS checks the post with its images, and a live one refuses an agent's change before anything is written.
  const media = await pushMedia(post, file);
  const changed = existing && (Object.keys(fields) as Array<keyof CreateDraftBody>)
    .some((key) => JSON.stringify(fields[key]) !== JSON.stringify(existing[key]));
  if (changed) post = ok(await updatePost(post.id, fields));
  // After the content: a plan names how this version goes live once the owner approves it.
  if (goLive) post = ok(await setGoLivePlan(post.id, goLive));
  // After the content: the set takes the draft as it is now; adding it again changes nothing.
  if (setId && post.changeSet?.id !== setId) {
    ok(await addSetMember(setId, { postId: post.id }));
    post = ok(await getPost(post.id));
  }
  const { problems, pending } = ok(await previewPost(post.id, {}));
  return { action: existing ? (changed ? "updated" : "unchanged") : "created", post, media, problems, pending };
}

/** Links to posts not live yet: the post may be approved, and goes live only once they are live by then. */
function pendingText(pending: Preview["pending"]) {
  return `It goes live only once the posts it links to are live (published, or scheduled at or before it):\n${pending.map((link) => `  - ${link.message}`).join("\n")}`;
}

async function pull(post: Post, outDir: string) {
  const published = post.publishedAt ? day(post.publishedAt) : day(new Date().toISOString());
  const front: FrontMatter = {
    title: post.title, description: post.description, slug: post.slug, lang: post.lang, keyword: post.keyword,
    secondaryKeywords: post.secondaryKeywords, type: post.type, cluster: post.cluster, author: post.author,
    published, updated: [published, day(post.updatedAt)].sort().at(-1)!,
    imageAlt: post.imageAlt, ...(post.image ? { image: post.image } : {}), schema: ["BlogPosting"], draft: post.status !== "published",
  };
  const file = join(outDir, post.lang, `${post.slug}.md`);
  await Bun.write(file, formatArticle({ front, body: post.markdown }));
  const { media } = ok(await listMedia(post.id));
  for (const image of media) {
    await mkdir(join(outDir, post.lang, "media", post.slug), { recursive: true });
    await Bun.write(join(outDir, post.lang, "media", post.slug, basename(image.name)), ok(await getMediaOriginal(image.sha256)) as unknown as Uint8Array);
  }
  return { file, images: media.map((image) => image.name) };
}

type Output = { json: unknown; text: string; exitCode?: number };

/** What an approved update or set waits for, one line each. */
const waitsText = (waits: ReadonlyArray<{ message: string }>) => waits.map((wait) => `  - ${wait.message}`).join("\n");

/** A set's go-live time in words. */
const setTime = (set: ChangeSet) => (set.publishAt ? `at ${when(set.publishAt)} once the owner approves it` : "as soon as the owner approves it");
const setStatusText: Record<ChangeSet["status"], string> = {
  open: "waiting for the owner's review",
  approved: "approved by the owner, waiting for its time",
  applied: "live",
  withdrawn: "withdrawn",
  outdated: "outdated: a live post changed after its update was proposed; push the update again",
};

/** Where the owner reviews a set. */
const setUrl = (id: string) => `${cmsOrigin()}/sets/${id}`;

/** Before the approval: what a set going live on approval would wait for, from its posts' checks. */
function setWaitsText(set: ChangeSet) {
  const waits = set.status === "open" && !set.publishAt
    ? [...new Map(set.members.flatMap((member) => member.check?.waits ?? []).map((wait) => [wait.slug, wait])).values()] : [];
  return waits.length ? [`Once approved, it goes live after the posts it links to outside the set:\n${waitsText(waits)}`] : [];
}

/** A set with its checks (sets get), as an agent reads it. */
function setText(set: ChangeSet) {
  const slugs = new Map(set.members.map((member) => [member.post.id, member.post.slug]));
  const lines = table([
    ["id", set.id], ["title", set.title], ["status", setStatusText[set.status]], ["note", set.note], ["goes live", setTime(set)],
    ["created by", `${set.createdBy}, ${when(set.createdAt)}`],
    ["approval", !set.approval ? "not approved by the owner"
      : `${set.approval.current ? "approved" : "lapsed: changed since it was approved"} by ${set.approval.approvedBy}, ${when(set.approval.approvedAt)}`],
    ...(set.refusal ? [[set.failedAt ? "failed" : "refused", set.failedAt
      ? `${when(set.failedAt)}: ${set.refusal.message} Not tried again until the owner tries it again or approves it again.`
      : `since ${when(set.refusal.at)}: ${set.refusal.message} Tried again every minute for 30 minutes, then it fails.`]] : []),
    ...(set.status === "approved" && set.waits.length ? [["waits for", set.waits.map((wait) => wait.message.replace(/^waits for /, "")).join("; ")]] : []),
  ]);
  const members = set.members.length
    ? table([["KIND", "STATUS", "POST", "CONTRACT", "LINKS TO"], ...set.members.map((member) => [
      member.kind === "draft" ? "new" : member.kind === "proposal" ? "update" : "no update",
      member.post.status, `${member.post.lang}/${member.post.slug}`,
      !member.check ? "-" : member.check.problems.length ? `${member.check.problems.length} problem${member.check.problems.length === 1 ? "" : "s"}` : "meets it",
      member.check?.links.map((id) => slugs.get(id)).join(", ") || "-",
    ])])
    : "No posts yet: add them with hush-cms posts push <file.md> --set " + set.id;
  const problems = set.problems === null ? []
    : set.problems.length ? [`The set cannot be approved yet:\n${set.problems.map((problem) => `  - ${problem}`).join("\n")}`]
    : set.members.length ? ["Every post meets the article contract inside the set."] : [];
  const refusal = set.refusal?.problems.length ? [`Going live was refused:\n${set.refusal.problems.map((problem) => `  - ${problem}`).join("\n")}`] : [];
  const waits = setWaitsText(set);
  return [lines, "", members, ...problems, ...waits, ...refusal, ...(set.status === "open" || set.status === "outdated" ? [`The owner reviews it at ${setUrl(set.id)}`] : [])].join("\n");
}

async function setsCommand(action: string | undefined, args: string[], values: Record<string, string | boolean | undefined>): Promise<Output> {
  switch (action) {
    case "create": {
      const title = values.title as string | undefined;
      const note = values.note as string | undefined;
      if (!title?.trim() || !note?.trim()) throw usageError("sets create needs --title and --note saying why.");
      const goLive = goLiveOption(values["go-live"] as string | undefined) ?? { publishAt: null };
      const set = ok(await createSet({ title: title.trim(), note: note.trim(), publishAt: goLive.publishAt }));
      return {
        json: set,
        text: `Created change set ${set.id} "${set.title}"; it goes live ${setTime(set)}.\nAdd posts with: hush-cms posts push <file.md> --set ${set.id}`,
      };
    }
    case "get": {
      if (!args[0]) throw usageError("sets get needs the set's id (hush-cms sets list).");
      const set = ok(await getSet(args[0]));
      return { json: set, text: setText(set) };
    }
    case "list": {
      const state = values.state as string | undefined;
      if (state && !["open", "applied", "withdrawn"].includes(state)) throw usageError(`--state is open, applied or withdrawn, not ${state}.`);
      const answer = ok(await listSets(state ? { state: state as ListSetsState } : {}));
      const rows = answer.sets.map((set) => [
        set.status, String(set.members.length),
        set.status === "approved" && set.waits.length ? `after ${set.waits.map((wait) => wait.slug).join(", ")}` : set.publishAt ? when(set.publishAt) : "on approval",
        set.id, set.title,
      ]);
      return { json: answer, text: rows.length ? table([["STATUS", "POSTS", "GOES LIVE", "ID", "TITLE"], ...rows]) : "No change sets." };
    }
    case "withdraw": {
      if (!args[0]) throw usageError("sets withdraw needs the set's id (hush-cms sets list).");
      const set = ok(await withdrawSet(args[0]));
      return { json: set, text: `Withdrew change set "${set.title}"; its drafts and proposed updates stay as they are.` };
    }
    default:
      throw usageError(action ? `Unknown command "sets ${action}".` : "sets needs a command: create, get, list or withdraw.");
  }
}

async function postsCommand(action: string | undefined, args: string[], values: Record<string, string | boolean | undefined>): Promise<Output> {
  const lang = values.lang as string | undefined;
  if (lang && !languages.includes(lang as never)) throw usageError(`--lang is en or de, not ${lang}.`);
  switch (action) {
    case "list": {
      const status = values.status as string | undefined;
      if (status && !statuses.includes(status as never)) throw usageError(`--status is draft, scheduled or published, not ${status}.`);
      const answer = ok(await listPosts({ lang: lang as ListPostsLang | undefined, status: status as ListPostsStatus | undefined }));
      const rows = answer.posts.map((post) => [post.status, post.lang, post.slug, when(post.publishedAt) || "-", post.title || "(untitled)"]);
      return { json: answer, text: rows.length ? table([["STATUS", "LANG", "SLUG", "GOES LIVE", "TITLE"], ...rows]) : "No posts." };
    }
    case "get": {
      const post = await findPost(args[0], lang);
      const lines = [
        ["id", post.id], ["status", post.status], ["address", address(post)], ["goes live", when(post.publishedAt) || "-"],
        ["title", post.title], ["description", post.description], ["keyword", post.keyword],
        ["secondary keywords", post.secondaryKeywords.join(", ") || "-"], ["type", post.type], ["cluster", post.cluster],
        ["author", post.author], ["title image", post.image || "-"], ["image alt", post.imageAlt], ["updated", when(post.updatedAt)],
        ["approval", !post.approval ? "not approved by the owner"
          : `${post.approval.current ? "approved" : "lapsed: changed since it was approved"} by ${post.approval.approvedBy}, ${when(post.approval.approvedAt)}`],
        ["go-live plan", planText(post)],
        ["change set", post.changeSet ? `"${post.changeSet.title}" (${post.changeSet.id}): goes live with the set` : "none"],
        ["proposed update", !post.proposal ? "none"
          : `"${post.proposal.note}" by ${post.proposal.proposedBy}, ${when(post.proposal.proposedAt)}${!post.proposal.current ? ", outdated: the live post changed since"
            : post.proposal.approval?.refusal ? `, approved by ${post.proposal.approval.approvedBy} but ${post.proposal.approval.failedAt ? `failed ${when(post.proposal.approval.failedAt)}` : `refused since ${when(post.proposal.approval.refusal.at)}`}: ${post.proposal.approval.refusal.message}${post.proposal.approval.refusal.problems.length ? ` (${post.proposal.approval.refusal.problems.join("; ")})` : ""}; ${post.proposal.approval.failedAt ? "not tried again until the owner approves it again or discards it" : "tried again every minute for 30 minutes, then it fails"}`
            : post.proposal.approval ? `, approved by ${post.proposal.approval.approvedBy}, ${post.proposal.waits.map((wait) => wait.message).join("; ")}`
            : ", waiting for the owner"}`],
      ];
      return { json: post, text: table(lines) };
    }
    case "push": {
      const setId = values.set as string | undefined;
      // A set has one go-live time for all its posts.
      if (setId && values["go-live"] !== undefined) throw usageError("A post in a change set goes live with the set: give the time to sets create, not --go-live.");
      if (setId && !uuid.test(setId)) throw usageError(`--set is a change set's id (hush-cms sets list), not ${setId}.`);
      const result = await push(args[0], values.note as string | undefined, goLiveOption(values["go-live"] as string | undefined), setId);
      const { post, media, problems } = result;
      // The set's own check: inside it, links between its posts are no problem.
      const set = post.changeSet ? ok(await getSet(post.changeSet.id)) : undefined;
      const inSet = set && `In change set "${set.title}" with ${set.members.length} post${set.members.length === 1 ? "" : "s"}: ${set.problems?.length
        ? `it cannot be approved yet:\n${set.problems.map((problem) => `  - ${problem}`).join("\n")}`
        : "every post meets the article contract inside the set."}${setWaitsText(set).map((line) => `\n${line}`).join("")}\nThe owner reviews and approves the set as one at ${setUrl(set.id)}`;
      if (result.action === "proposed") {
        return {
          json: { ...result, set },
          text: set ? `Proposed an update to ${post.status} ${post.lang}/${post.slug}; readers see nothing of it until the owner approves the set.\n${inSet}`
            : `Proposed an update to ${post.status} ${post.lang}/${post.slug}; readers see nothing of it until the owner reviews it and says yes in the admin: ${cmsOrigin()}/posts/${post.id}${post.proposal?.waits.length
              ? `\nIt links to posts that are not live yet; once approved, it goes live after them:\n${waitsText(post.proposal.waits)}` : ""}`,
        };
      }
      if (set && result.action === "unchanged" && post.status !== "draft") return { json: { ...result, set }, text: `No change to the update proposed for ${post.lang}/${post.slug}.\n${inSet}` };
      const lines = [`${result.action === "created" ? "Created" : result.action === "updated" ? "Updated" : "No change to"} ${post.status} ${post.lang}/${post.slug} (${post.id}).`];
      if (media.uploaded.length) lines.push(`Uploaded ${media.uploaded.join(", ")}.`);
      lines.push(problems.length ? `The article contract still refuses:\n${problems.map((problem) => `  - ${problem}`).join("\n")}` : "It meets the article contract.");
      if (result.pending.length) lines.push(pendingText(result.pending));
      if (values["go-live"] !== undefined) lines.push(`Go-live plan: ${planText(post)}.`);
      // Inside a set, its check is what counts: links to the set's posts are no problem there.
      if (set) return { json: { ...result, set }, text: [lines[0], ...media.uploaded.length ? [lines[1]!] : [], inSet].join("\n") };
      return { json: result, text: lines.join("\n") };
    }
    case "pull": {
      const post = await findPost(args[0], lang);
      const result = await pull(post, (values.out as string | undefined) ?? ".");
      return { json: result, text: `Wrote ${result.file}${result.images.length ? ` and ${result.images.length} image${result.images.length === 1 ? "" : "s"}` : ""}.` };
    }
    case "check": {
      const post = await findPost(args[0], lang);
      const preview = ok(await previewPost(post.id, {}));
      const lines = [preview.problems.length
        ? `${post.lang}/${post.slug} does not meet the article contract:\n${preview.problems.map((problem) => `  - ${problem}`).join("\n")}`
        : `${post.lang}/${post.slug} meets the article contract.`];
      // Pending links are no failure: the owner may approve the post, which goes live once they are live by then.
      if (preview.pending.length) lines.push(pendingText(preview.pending));
      return { json: { problems: preview.problems, pending: preview.pending }, text: lines.join("\n"), exitCode: preview.problems.length ? 1 : 0 };
    }
    case "plan": {
      const at = values.at as string | undefined;
      const chosen = [values.now === true, at !== undefined, values.clear === true].filter(Boolean).length;
      if (chosen !== 1) throw usageError("posts plan needs one of --now, --at <time> or --clear.");
      const time = at === undefined ? undefined : isoTime(at);
      if (at !== undefined && !time) throw usageError("Give the time with --at, in ISO 8601 such as 2026-12-01T08:00Z.");
      const post = await findPost(args[0], lang);
      const planned = values.clear ? ok(await clearGoLivePlan(post.id)) : ok(await setGoLivePlan(post.id, { publishAt: time?.toISOString() ?? null }));
      return { json: planned, text: `${planned.lang}/${planned.slug}: go-live plan ${planText(planned)}.` };
    }
    case "schedule": {
      const time = isoTime(values.at as string | undefined);
      if (!time) throw usageError("Give the time with --at, in ISO 8601 such as 2026-12-01T08:00Z.");
      const post = await findPost(args[0], lang);
      const scheduled = ok(await schedulePost(post.id, { publishedAt: time.toISOString() }));
      return { json: scheduled, text: `Scheduled ${address(scheduled)} for ${when(scheduled.publishedAt)}.` };
    }
    case "publish": {
      const published = ok(await publishPost((await findPost(args[0], lang)).id));
      return { json: published, text: `Published ${address(published)}.` };
    }
    case "unpublish": {
      const draft = ok(await unpublishPost((await findPost(args[0], lang)).id));
      return { json: draft, text: `${draft.lang}/${draft.slug} is a draft again.` };
    }
    case "delete": {
      const post = await findPost(args[0], lang);
      ok(await deletePost(post.id));
      return { json: { deleted: post.id }, text: `Deleted ${post.lang}/${post.slug}.` };
    }
    case "revisions": {
      const answer = ok(await listRevisions((await findPost(args[0], lang)).id));
      const rows = answer.revisions.map((revision) => [revision.id, when(revision.createdAt), revision.status, `${revision.actor}${revision.autosave ? " (autosave)" : ""}`]);
      return { json: answer, text: table([["REVISION", "SAVED", "STATUS", "BY"], ...rows]) };
    }
    case "restore": {
      if (!args[1]) throw usageError("Name the revision to restore.");
      const post = ok(await restoreRevision((await findPost(args[0], lang)).id, args[1]));
      return { json: post, text: `Restored revision ${args[1]} of ${post.lang}/${post.slug}.` };
    }
    case "search": {
      const days = values.days === undefined ? 28 : Number(values.days);
      if (!Number.isInteger(days) || days < 1 || days > 3650) throw usageError("--days is a whole number from 1 to 3650.");
      const since = values.since as string | undefined;
      if (since && !/^\d{4}-\d{2}-\d{2}$/.test(since)) throw usageError("--since is a day, such as 2026-01-01.");
      const post = await findPost(args[0], lang);
      if (values.queries) {
        const answer = ok(await getPostSearchQueries(post.id, { days, since, limit: 50 }));
        if (!answer.to) return { json: answer, text: "No Search Console numbers yet: the CMS has not imported them." };
        const rows = answer.queries.map((query) => [query.query, String(query.impressions), String(query.clicks), `${(query.ctr * 100).toFixed(1)}%`, query.position.toFixed(1)]);
        const header = `${post.lang}/${post.slug}, searches ${answer.from} to ${answer.to} (Search Console days; Google leaves out rare searches):`;
        return { json: answer, text: rows.length ? `${header}\n\n${table([["SEARCH", "IMPRESSIONS", "CLICKS", "CTR", "POSITION"], ...rows])}` : `${header}\nNo searches in these days.` };
      }
      const answer = ok(await getPostSearch(post.id, { days, since }));
      if (!answer.to) return { json: answer, text: "No Search Console numbers yet: the CMS has not imported them." };
      const { totals } = answer;
      const percent = (value: number) => `${(value * 100).toFixed(1)}%`;
      const position = (value: number | null) => (value === null ? "-" : value.toFixed(1));
      const summary = `${post.lang}/${post.slug}, ${answer.from} to ${answer.to} (Search Console days):\n`
        + `${totals.impressions} impressions, ${totals.clicks} clicks, CTR ${percent(totals.ctr)}, average position ${position(totals.position)}`;
      const rows = answer.days.map((day) => [day.date, String(day.impressions), String(day.clicks), position(day.position)]);
      return { json: answer, text: rows.length ? `${summary}\n\n${table([["DAY", "IMPRESSIONS", "CLICKS", "POSITION"], ...rows])}` : `${summary}\nNo impressions in these days.` };
    }
    default:
      throw usageError(action ? `Unknown command "posts ${action}".` : "posts needs a command.");
  }
}

async function goalsCommand(action: string | undefined, args: string[], values: Record<string, string | boolean | undefined>): Promise<Output> {
  const number = (value: number | null | undefined, digits = 0) => (value === null || value === undefined ? "-" : value.toFixed(digits));
  switch (action) {
    case "catalog": {
      const catalog = ok(await getGoalCatalog());
      const lines = [
        "Metrics:", ...catalog.metrics.map((metric) => `  ${metric.name.padEnd(12)} ${metric.label} (${metric.source}); scope: ${metric.scopes}${metric.note ? `; ${metric.note}` : ""}`),
        "Posts:", ...catalog.posts.map((post) => `  ${post.id}  ${post.path}  ${post.title}`),
        `Page types: ${catalog.pageTypes.join(", ") || "-"}`, `Channels: ${catalog.channels.join(", ") || "-"}`,
        `Sources: ${catalog.sources.join(", ") || "-"}`, `Campaigns: ${catalog.campaigns.join(", ") || "-"}`,
        `Search Console days: ${catalog.coverage.search ? `${catalog.coverage.search.from} to ${catalog.coverage.search.to}` : "none yet"}`,
        `Umami days: ${catalog.coverage.traffic ? `${catalog.coverage.traffic.from} to ${catalog.coverage.traffic.to}` : "none yet"}`,
      ];
      return { json: catalog, text: lines.join("\n") };
    }
    case "list": {
      const answer = ok(await listGoals({ quarter: values.quarter as string | undefined }));
      if (!answer.objectives.length) return { json: answer, text: `No goals for ${answer.quarter}.` };
      const blocks = answer.objectives.map((objective) => [
        `${objective.title} (${objective.status}, ${objective.period.from} to ${objective.period.to})`,
        table([["KEY RESULT", "VALUE", "TARGET", "PACE", "ON TRACK", "FROM"], ...objective.keyResults.map((keyResult) => {
          const digits = keyResult.metric === "ctr" || keyResult.metric === "conversion" ? 3 : keyResult.metric === "position" ? 1 : 0;
          return [
            `${keyResult.title}${keyResult.kind === "manual" ? " (manual)" : keyResult.measured?.taggedOnly ? " (tagged links)" : ""}`,
            number(keyResult.progress.value, digits), number(keyResult.target, digits), number(keyResult.progress.projected, digits),
            keyResult.progress.onTrack === null ? "-" : keyResult.progress.onTrack ? "yes" : "no", keyResult.measured?.from ?? "-",
          ];
        })]),
      ].join("\n"));
      return { json: answer, text: `${answer.quarter}\n\n${blocks.join("\n\n")}` };
    }
    case "propose": {
      if (!args[0]) throw usageError("goals propose needs a JSON file with quarter, title and keyResults (see hush-cms goals catalog).");
      const spec = await Bun.file(args[0]).json().catch(() => { throw usageError(`${args[0]} is not a JSON file.`); }) as NewGoalObjective;
      const objective = ok(await proposeGoal(spec));
      return { json: objective, text: `Proposed "${objective.title}" for ${objective.quarter} as a ${objective.status}: the owner approves it in the admin (Analytics, Goals).` };
    }
    default:
      throw usageError(action ? `Unknown command "goals ${action}".` : "goals needs a command.");
  }
}

async function linksCommand(action: string | undefined, args: string[], values: Record<string, string | boolean | undefined>): Promise<Output> {
  switch (action) {
    case "list": {
      const days = values.days === undefined ? 28 : Number(values.days);
      if (!Number.isInteger(days) || days < 1 || days > 3650) throw usageError("--days is a whole number from 1 to 3650.");
      const answer = ok(await listLinks({ days, since: values.since as string | undefined, archived: values.archived ? "true" : "false" }));
      if (!answer.links.length) return { json: answer, text: "No tracked links yet: make one with hush-cms links create." };
      const rows = answer.links.map((link) => [link.name, link.shortUrl ?? "-", link.path, `${link.source}/${link.medium}/${link.campaign}${link.content ? `/${link.content}` : ""}`, String(link.pageviews), String(link.downloads), link.id]);
      const window = answer.to ? `Page views and downloads ${answer.from} to ${answer.to}:` : "No page views imported yet.";
      return { json: answer, text: `${window}\n\n${table([["NAME", "SHORT LINK", "PAGE", "SOURCE/MEDIUM/CAMPAIGN", "PAGE VIEWS", "DOWNLOADS", "ID"], ...rows])}` };
    }
    case "create": {
      const to = values.to as string | undefined;
      const place = values.on as string | undefined;
      const campaign = values.campaign as string | undefined;
      if (!to || !place || !campaign) throw usageError("links create needs --to, --on and --campaign.");
      // A path stays a path; anything else names a post, whose address the blog decides.
      const destination = to.startsWith("/") ? to : await (async () => {
        const post = await findPost(to, values.lang as string | undefined);
        return blogPath(post.lang as BlogLanguage, post.slug);
      })();
      const link = ok(await createLink({
        name: (values.name as string | undefined) ?? `${place} ${campaign}`,
        path: destination, sharedOn: place as NewTrackedLinkSharedOn, campaign,
        ...(values.who ? { who: values.who as string } : {}), ...(values.content ? { content: values.content as string } : {}),
        ...(values.short ? { shortCode: values.short as string } : {}),
      }));
      // The short link reads clean where it is shared; the long one is what it leads to.
      return { json: link, text: link.shortUrl ?? link.url ?? `${link.path}${link.query}` };
    }
    case "shorten": {
      if (!args[0]) throw usageError("links shorten needs the link's id (hush-cms links list).");
      const link = ok(await shortenLink(args[0], values.short ? { shortCode: values.short as string } : {}));
      return { json: link, text: link.shortUrl ?? `Short code ${link.shortCode}; the CMS has no CMS_SHORT_LINK_URL to make it a link.` };
    }
    case "archive": {
      if (!args[0]) throw usageError("links archive needs the link's id (hush-cms links list).");
      const link = ok(await archiveLink(args[0]));
      return { json: link, text: `Archived ${link.name}; its numbers stay.` };
    }
    default:
      throw usageError(action ? `Unknown command "links ${action}".` : "links needs a command.");
  }
}

/**
 * The OAuth 2.0 Device Authorization Grant (RFC 8628), as `gh auth login`:
 * show a one-time code, open the page that approves it, poll until the owner
 * decides. Returns the new token.
 */
async function deviceSignIn(origin: string, openBrowser: boolean) {
  connect(origin);
  const start = ok(await startDeviceSignIn({ clientName: `hush-cms on ${hostname().replace(/\.local$/, "")}` }));
  process.stderr.write(`! First copy your one-time code: ${start.userCode}\nOpen ${start.verificationUriComplete} to authorize hush-cms.\n`);
  if (openBrowser) Bun.spawn(["open", start.verificationUriComplete], { stdout: "ignore", stderr: "ignore" });
  let interval = start.interval;
  const deadline = Date.now() + start.expiresIn * 1000;
  while (Date.now() < deadline) {
    await Bun.sleep(interval * 1000);
    const answer = await pollDeviceSignIn({ deviceCode: start.deviceCode });
    if (answer.status === 200) return answer.data.token;
    const error = (answer.data as { error?: { code?: string; message?: string } }).error;
    if (error?.code === "authorization_pending") continue;
    if (error?.code === "slow_down") { interval += 5; continue; }
    throw new Failure(error?.message ?? `The CMS answered ${answer.status}.`);
  }
  throw new Failure("The sign-in expired. Run hush-cms auth login again.");
}

/** Revokes a token on the CMS, best effort: an expired or revoked one is already harmless. */
async function revoke(origin: string, token: string) {
  connect(origin, token);
  await revokeCaller().catch(() => undefined);
}

async function authCommand(action: string | undefined, origin: string, values: Record<string, string | boolean | undefined>): Promise<Output> {
  switch (action) {
    case "login": {
      // Fail before the browser opens, not after the owner approved.
      if (process.platform !== "darwin") throw new CredentialError("Only macOS has a Keychain here; set CLEMII_CMS_TOKEN instead.");
      const token = values["with-token"] ? await promptToken() : await deviceSignIn(origin, values["no-browser"] !== true && !process.env.CI);
      connect(origin, token);
      const caller = ok(await getCaller());
      const previous = storedToken(origin);
      await saveToken(origin, token);
      // One stored token per CMS: the one it replaces stops working.
      if (previous && previous !== token) await revoke(origin, previous);
      return { json: caller, text: `Saved ${caller.actor} for ${origin} in the Keychain (${caller.scopes.join(", ")}).` };
    }
    case "status": {
      const stored = await readToken(origin);
      if (!stored) throw new Failure(`No token for ${origin}. Run hush-cms auth login, or set CLEMII_CMS_TOKEN.`);
      connect(origin, stored.token);
      const caller = ok(await getCaller());
      const expiry = caller.expiresAt ? `expires ${when(caller.expiresAt)}` : "does not expire";
      return { json: { ...caller, origin, source: stored.source }, text: `${caller.actor} on ${origin}, from the ${stored.source}: ${caller.scopes.join(", ")}; ${expiry}.` };
    }
    case "logout": {
      const stored = storedToken(origin);
      if (stored) await revoke(origin, stored);
      const removed = deleteToken(origin);
      return { json: { removed }, text: removed ? `Revoked the token for ${origin} and removed it from the Keychain.` : `No stored token for ${origin}.` };
    }
    default:
      throw usageError(action ? `Unknown command "auth ${action}".` : "auth needs a command: login, status or logout.");
  }
}

/** Runs one command line; returns the exit code. */
export async function run(argv: string[]): Promise<number> {
  let json = argv.includes("--json");
  try {
    const { values, positionals } = (() => {
      try {
        return parseArgs({
          args: argv, allowPositionals: true, strict: true,
          options: {
            json: { type: "boolean" }, url: { type: "string" }, help: { type: "boolean", short: "h" },
            lang: { type: "string" }, status: { type: "string" }, at: { type: "string" }, out: { type: "string" }, days: { type: "string" }, since: { type: "string" }, queries: { type: "boolean" },
            quarter: { type: "string" }, title: { type: "string" }, set: { type: "string" }, state: { type: "string" },
            to: { type: "string" }, on: { type: "string" }, campaign: { type: "string" }, who: { type: "string" }, content: { type: "string" }, name: { type: "string" }, archived: { type: "boolean" }, short: { type: "string" }, note: { type: "string" },
            "with-token": { type: "boolean" }, "no-browser": { type: "boolean" },
            now: { type: "boolean" }, clear: { type: "boolean" }, "go-live": { type: "string" },
          },
        });
      } catch (error) {
        throw usageError((error as Error).message);
      }
    })();
    json = values.json === true;
    const [group, action, ...args] = positionals;
    if (values.help || !group) {
      process.stdout.write(usage);
      return values.help ? 0 : 2;
    }
    const origin = new URL(values.url ?? process.env.CLEMII_CMS_URL ?? process.env.HUSH_CMS_URL ?? defaultUrl).origin;
    let output: Output;
    if (group === "auth") {
      output = await authCommand(action, origin, values);
    } else if (group === "posts" || group === "links" || group === "goals" || group === "sets") {
      const stored = await readToken(origin);
      if (!stored) throw new Failure(`No token for ${origin}. Run hush-cms auth login, or set CLEMII_CMS_TOKEN.`);
      connect(origin, stored.token);
      output = group === "posts" ? await postsCommand(action, args, values)
        : group === "sets" ? await setsCommand(action, args, values)
        : group === "links" ? await linksCommand(action, args, values) : await goalsCommand(action, args, values);
    } else {
      throw usageError(`Unknown command "${group}".`);
    }
    process.stdout.write(`${json ? JSON.stringify(output.json, null, 2) : output.text}\n`);
    return output.exitCode ?? 0;
  } catch (error) {
    const failure = error instanceof Failure ? error
      : error instanceof CredentialError ? new Failure(error.message)
      : error instanceof TypeError && /fetch|connect/i.test(error.message) ? new Failure(`Cannot reach the CMS: ${error.message}`)
      : new Failure(String((error as Error)?.message ?? error));
    if (json) {
      process.stdout.write(`${JSON.stringify(failure.body ?? { error: { message: failure.message, problems: failure.problems.length ? failure.problems : undefined } }, null, 2)}\n`);
    } else {
      process.stderr.write(`hush-cms: ${failure.message}\n${failure.problems.map((problem) => `  - ${problem}\n`).join("")}`);
    }
    return failure.exitCode;
  }
}
